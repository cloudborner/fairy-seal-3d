#!/usr/bin/env python3
"""
FAIRY 结印防线 · 3D 次元裂隙 — 双 DeepSeek 通道后端 & 严格平衡裁判层
- 蓝方通道 A (/api/agent/decide): Fairy 战术副官（引力做球/破盾协同）
- 蓝方通道 A-Forge (/api/agent/forge_options): 受限战术技能锻造（白名单 + 有得必有失 + 3/3 硬上限）
- 红方通道 B (/api/agent/enemy_director): Overlord 敌军导演（分析真人+蓝方弱点、从 7 兵种素材池保守挑兵调优）
- 所有 AI 输出必须经过后端确定性 Guardrail Validator（怜悯锁 / 保守步进上限 / 有得必有失白名单 / 次数硬封顶）
"""

from __future__ import annotations

import base64
import hashlib
import json
import mimetypes
import os
import pathlib
import re
import socket
import subprocess
import sys
import threading
import time
import urllib.parse
import urllib.request
import uuid
import webbrowser
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from typing import Any

ROOT_DIR = pathlib.Path(__file__).resolve().parent
LOCAL_ENV = ROOT_DIR / ".env"
DEBATE_CONFIG_PATH = ROOT_DIR / "debate_config.json"


def _load_debate_config() -> dict[str, Any]:
    try:
        data = json.loads(DEBATE_CONFIG_PATH.read_text(encoding="utf-8"))
        if not isinstance(data, dict):
            raise ValueError("debate_config must be an object")
        return data
    except Exception:
        return {"version": 1, "intents": [], "classification": {}, "choices": [], "fallbacks": [], "replies": {}}


DEBATE_CONFIG = _load_debate_config()
DEBATE_INTENTS = tuple(str(x) for x in DEBATE_CONFIG.get("intents", []))


def _load_env_file(path: pathlib.Path) -> dict[str, str]:
    data: dict[str, str] = {}
    if not path.exists():
        return data
    try:
        for raw in path.read_text(encoding="utf-8").splitlines():
            line = raw.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            k, v = line.split("=", 1)
            k = k.strip()
            v = v.strip().strip('"').strip("'")
            if k:
                data[k] = v
    except Exception:
        pass
    return data


def _resolve_llm_config() -> dict[str, str]:
    env_merged: dict[str, str] = {}
    if os.environ.get("FAIRY_IGNORE_DOTENV") != "1":
        env_merged.update(_load_env_file(LOCAL_ENV))
    for k in (
        "DEEPSEEK_API_KEY", "OPENAI_API_KEY", "LLM_BASE_URL", "LLM_MODEL",
        "DOUBAO_API_KEY", "DOUBAO_APP_ID", "DOUBAO_ACCESS_KEY",
        "DOUBAO_SPEAKER", "FAIRY_SPEAKER", "DEEPSEEK_MODEL", "DEEPSEEK_BASE_URL", "YOUKAI_SPEAKER", "TTS_LANGUAGE",
    ):
        if os.environ.get(k):
            env_merged[k] = os.environ[k]
    api_key = env_merged.get("DEEPSEEK_API_KEY") or env_merged.get("OPENAI_API_KEY") or ""
    if api_key.startswith("your_") or len(api_key) < 12:
        api_key = ""
    base_url = (env_merged.get("LLM_BASE_URL") or env_merged.get("DEEPSEEK_BASE_URL") or "https://api.deepseek.com/v1").rstrip("/")
    model = env_merged.get("LLM_MODEL") or env_merged.get("DEEPSEEK_MODEL") or "deepseek-flash"
    doubao_key = env_merged.get("DOUBAO_API_KEY") or ""
    if doubao_key.startswith("your_"):
        doubao_key = ""
    return {
        "api_key": api_key,
        "base_url": base_url,
        "model": model,
        "doubao_api_key": doubao_key,
        "doubao_app_id": env_merged.get("DOUBAO_APP_ID") or "",
        "doubao_access_key": env_merged.get("DOUBAO_ACCESS_KEY") or "",
        "fairy_speaker": env_merged.get("FAIRY_SPEAKER") or env_merged.get("DOUBAO_SPEAKER") or "S_U4pXNs3V1",
        "youkai_speaker": env_merged.get("YOUKAI_SPEAKER") or "S_T4pXNs3V1",
        "tts_lang": env_merged.get("TTS_LANGUAGE") or "zh-cn",
    }


LLM_CFG = _resolve_llm_config()


def _clamp(val: float, lo: float, hi: float) -> float:
    return max(lo, min(hi, val))


def _normalize_completions_url(base_url: str) -> str:
    b = (base_url or "https://api.deepseek.com/v1").strip().rstrip("/")
    if b.endswith("/chat/completions"):
        return b
    if b.endswith("/v1"):
        return f"{b}/chat/completions"
    return f"{b}/v1/chat/completions"


def _effective_llm_cfg(headers: Any = None) -> dict[str, Any]:
    eff = dict(LLM_CFG)
    eff["key_source"] = "env" if eff.get("api_key") else "local"
    if headers is None:
        return eff
    byok_key = (headers.get("X-BYOK-Api-Key") or "").strip()
    byok_base = (headers.get("X-BYOK-Base-Url") or "").strip().rstrip("/")
    byok_model = (headers.get("X-BYOK-Model") or "").strip()
    if byok_key and not byok_key.startswith("your_") and len(byok_key) >= 12:
        eff["api_key"] = byok_key
        eff["key_source"] = "byok"
    if byok_base and (byok_base.startswith("https://") or byok_base.startswith("http://")):
        eff["base_url"] = byok_base
    if byok_model:
        eff["model"] = byok_model[:80]
    return eff


def _extract_usage(raw: dict[str, Any] | None) -> dict[str, int] | None:
    if not isinstance(raw, dict):
        return None
    u = raw.get("usage")
    if not isinstance(u, dict):
        return None
    try:
        pt = int(u.get("prompt_tokens") or 0)
        ct = int(u.get("completion_tokens") or 0)
        tt = int(u.get("total_tokens") or (pt + ct))
        return {"prompt_tokens": pt, "completion_tokens": ct, "total_tokens": tt}
    except Exception:
        return None


def _post_deepseek(payload: dict[str, Any], timeout: float = 5.0, cfg: dict[str, Any] | None = None) -> dict[str, Any] | None:
    eff = cfg or LLM_CFG
    if not eff.get("api_key"):
        return None
    try:
        body = dict(payload)
        body.setdefault("model", eff["model"])
        req = urllib.request.Request(
            _normalize_completions_url(eff["base_url"]),
            data=json.dumps(body).encode("utf-8"),
            headers={
                "Content-Type": "application/json",
                "Authorization": f"Bearer {eff['api_key']}",
            },
            method="POST",
        )
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            raw = json.loads(resp.read().decode("utf-8"))
        # Some gateways return HTTP 200 with an error envelope or an empty completion.
        msg = raw["choices"][0]["message"]
        content, calls = msg.get("content"), msg.get("tool_calls")
        if isinstance(content, str) and content.strip():
            return raw
        if body.get("tools") and isinstance(calls, list) and calls:
            return raw
    except Exception:
        pass
    return None


# ==================== 通道 A：蓝方 Fairy 战中协同工具定义 ====================
ALLY_TOOLS = [
    {
        "type": "function",
        "function": {
            "name": "deploy_gravity_well",
            "description": "投下 3D 引力聚怪黑洞将敌人聚拢成团（仅 YouKai 终极 Boss 战期间附带金色协同 QTE 线）",
            "parameters": {
                "type": "object",
                "properties": {"duration": {"type": "number", "minimum": 4.0, "maximum": 6.5}},
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "deploy_drone_strike",
            "description": "召唤 Fairy 浮游炮发射激光点杀指定类型或最近的怪物（最多3目标）",
            "parameters": {
                "type": "object",
                "properties": {
                    "target_kind": {
                        "type": "string",
                        "enum": ["nearest", "boss", "disruptor", "phase", "insulator", "tank", "glitch"],
                    },
                    "count": {"type": "integer", "minimum": 1, "maximum": 3},
                },
                "required": ["target_kind"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "mark_priority_target",
            "description": "锁定最危险目标套上 Agent 战术准星（2x 易伤，且瘫痪相位幽灵的闪现能力）",
            "parameters": {
                "type": "object",
                "properties": {
                    "target_kind": {
                        "type": "string",
                        "enum": ["nearest", "boss", "phase", "disruptor", "insulator", "tank"],
                    }
                },
                "required": ["target_kind"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "supply_mp",
            "description": "空投奥术充能包，立刻恢复玩家 MP 蓝条",
            "parameters": {
                "type": "object",
                "properties": {"amount": {"type": "integer", "minimum": 20, "maximum": 45}},
                "required": ["amount"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "overclock_sp",
            "description": "次元共振过载，小幅充能玩家 SP 大招条（10~18%）",
            "parameters": {
                "type": "object",
                "properties": {"amount": {"type": "integer", "minimum": 10, "maximum": 18}},
                "required": ["amount"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "deploy_aegis_shield",
            "description": "为核心部署紧急六棱护盾并微量修复核心完整性",
            "parameters": {
                "type": "object",
                "properties": {
                    "shield": {"type": "integer", "minimum": 20, "maximum": 40},
                    "heal": {"type": "integer", "minimum": 5, "maximum": 16},
                },
                "required": ["shield"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "tactical_freeze",
            "description": "释放战术寒冰脉冲，减速全场敌人并直接击碎绝缘甲虫护甲",
            "parameters": {
                "type": "object",
                "properties": {"duration": {"type": "number", "minimum": 2.0, "maximum": 4.5}},
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "cast_spell",
            "description": "响应玩家语音或文字指令，施放 V(寒冰)/Z(陨星)/W(雷暴)/O(护盾)",
            "parameters": {
                "type": "object",
                "properties": {"glyph": {"type": "string", "enum": ["V", "Z", "W", "O"]}},
                "required": ["glyph"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "trigger_spatial_rift",
            "description": "响应玩家指令释放终极空间裂隙大招（需 SP 满）",
            "parameters": {"type": "object", "properties": {}},
        },
    },
]

ALLY_SYSTEM_PROMPT = (
    "你是《FAIRY 结印防线 · 3D》的蓝方 AI 战术副官 Fairy，正与人类玩家联手对抗红方 AI 导演 OVERLORD。"
    "回复简短（不超过28个中文字符），务必参考玩家委派的战术方针、跨局记忆和最近工具真实战果反馈，每次调用 1~2 个工具切实协同玩家："
    "0) 若战术方针为 defend（保核求生），血/盾偏低优先 deploy_aegis_shield，其次 tactical_freeze；"
    "   若为 overdrive（攒大做球），优先 deploy_gravity_well 聚怪 + overclock_sp / supply_mp；"
    "   若为 snipe（专杀特化），优先 deploy_drone_strike 点杀干扰塔/高危怪 + mark_priority_target；"
    "1) 若 boss_alive 为 True（YouKai Boss 战），优先 deploy_gravity_well 触发金色协同 QTE 线；"
    "2) 若有 disruptor(SP干扰塔) 优先 deploy_drone_strike 点杀；若有 phase(相位幽灵) 优先 mark_priority_target 瘫痪闪现；"
    "3) 若有 insulator(绝缘甲虫) 优先 tactical_freeze 破甲；HP<55 优先护盾，MP<32 优先补蓝。"
)


def _local_ally_fallback(trigger: str, text: str, st: dict[str, Any], strategy: str = "balanced") -> dict[str, Any]:
    t = (text or "").strip().lower()
    hp = float(st.get("hp", 100))
    mp = float(st.get("mp", 100))
    sp = float(st.get("sp", 0))
    shield = float(st.get("shield", 0))
    boss_alive = bool(st.get("boss_alive", False))
    enemy_count = int(st.get("enemy_count", 0))
    kinds = set(st.get("enemy_kinds") or [])
    strat = strategy if strategy in ("balanced", "defend", "overdrive", "snipe") else "balanced"

    if t:
        if any(k in t for k in ("引力", "聚怪", "做球", "划线", "连携", "配合")):
            return {
                "source": "local",
                "thought": "引力黑洞 + YouKai 战金色 QTE 线已就绪！" if boss_alive else "引力聚怪黑洞已部署，快用 V/Z/W 群攻收割！",
                "tool_calls": [{"name": "deploy_gravity_well", "args": {"duration": 5.5}}],
            }
        # 复合指令必须先处理，避免“补蓝并加速大招”被大招分支吞掉。
        if any(k in t for k in ("蓝", "mp")) and any(k in t for k in ("大招", "sp", "充能")):
            return {
                "source": "local",
                "thought": "空投奥术蓝包并同步加速 SP 共振！",
                "tool_calls": [
                    {"name": "supply_mp", "args": {"amount": 34}},
                    {"name": "overclock_sp", "args": {"amount": 12}},
                ],
            }
        if any(k in t for k in ("大招", "裂隙", "全屏", "斩杀", "撕裂", "开大")):
            if sp >= 100:
                return {
                    "source": "local",
                    "thought": "SP 满载，协同撕开空间裂隙！",
                    "tool_calls": [{"name": "trigger_spatial_rift", "args": {}}],
                }
            return {
                "source": "local",
                "thought": f"SP 当前 {int(sp)}%，强行共振过载充能！",
                "tool_calls": [{"name": "overclock_sp", "args": {"amount": 16}}],
            }
        if any(k in t for k in ("冰", "冻", "破甲", "绝缘")):
            return {
                "source": "local",
                "thought": "战术寒冰脉冲展开，击碎绝缘护甲！",
                "tool_calls": [{"name": "tactical_freeze", "args": {"duration": 3.5}}],
            }
        if any(k in t for k in ("陨星", "火", "爆", "轰", "z")):
            return {
                "source": "local",
                "thought": "赤金陨星锁定高威胁目标！",
                "tool_calls": [{"name": "cast_spell", "args": {"glyph": "Z"}}],
            }
        if any(k in t for k in ("雷", "电", "w")):
            return {
                "source": "local",
                "thought": "超载雷暴链路接通！",
                "tool_calls": [{"name": "cast_spell", "args": {"glyph": "W"}}],
            }
        if any(k in t for k in ("盾", "血", "奶", "修", "保护", "救")):
            return {
                "source": "local",
                "thought": "紧急护盾与核心修复已部署！",
                "tool_calls": [{"name": "deploy_aegis_shield", "args": {"shield": 35, "heal": 14}}],
            }
        if any(k in t for k in ("蓝", "mp", "能量", "充能")):
            return {
                "source": "local",
                "thought": "空投奥术蓝包 + SP 共振同步注入！",
                "tool_calls": [
                    {"name": "supply_mp", "args": {"amount": 34}},
                    {"name": "overclock_sp", "args": {"amount": 12}},
                ],
            }
        if any(k in t for k in ("锁定", "幽灵", "弱点", "boss", "集火")):
            tk = "boss" if boss_alive else ("phase" if "phase" in kinds else "nearest")
            return {
                "source": "local",
                "thought": "已锁定高危目标 2x 易伤并出动浮游炮！",
                "tool_calls": [
                    {"name": "mark_priority_target", "args": {"target_kind": tk}},
                    {"name": "deploy_drone_strike", "args": {"target_kind": tk, "count": 2}},
                ],
            }
        if any(k in t for k in ("清", "打", "杀", "炮", "掩护", "浮游")):
            tk = "disruptor" if "disruptor" in kinds else "nearest"
            return {
                "source": "local",
                "thought": "浮游炮编队出击，优先拔除关键节点！",
                "tool_calls": [{"name": "deploy_drone_strike", "args": {"target_kind": tk, "count": 3}}],
            }

    # 按玩家委派的战术方针执行自主闭环协同
    if strat == "defend":
        if hp < 78 or shield < 25:
            return {
                "source": "local",
                "thought": "执行【保核求生】方针，部署六棱护盾加固核心！",
                "tool_calls": [{"name": "deploy_aegis_shield", "args": {"shield": 38, "heal": 14}}],
            }
        if enemy_count >= 2:
            return {
                "source": "local",
                "thought": "执行【保核求生】方针，寒冰脉冲冻结减速来袭敌群！",
                "tool_calls": [{"name": "tactical_freeze", "args": {"duration": 3.6}}],
            }
    elif strat == "overdrive":
        if enemy_count >= 2:
            return {
                "source": "local",
                "thought": "执行【攒大做球】方针，引力黑洞聚怪 + SP 共振充能！",
                "tool_calls": [
                    {"name": "deploy_gravity_well", "args": {"duration": 6.0}},
                    {"name": "overclock_sp", "args": {"amount": 14}},
                ],
            }
        if mp < 55:
            return {
                "source": "local",
                "thought": "执行【攒大做球】方针，提前补蓝并推高 SP！",
                "tool_calls": [
                    {"name": "supply_mp", "args": {"amount": 36}},
                    {"name": "overclock_sp", "args": {"amount": 12}},
                ],
            }
    elif strat == "snipe":
        if "disruptor" in kinds:
            return {
                "source": "local",
                "thought": "执行【专杀特化】方针，浮游炮精准点杀 SP 干扰塔！",
                "tool_calls": [{"name": "deploy_drone_strike", "args": {"target_kind": "disruptor", "count": 3}}],
            }
        if "phase" in kinds:
            return {
                "source": "local",
                "thought": "执行【专杀特化】方针，锁定相位幽灵并调动浮游炮！",
                "tool_calls": [
                    {"name": "mark_priority_target", "args": {"target_kind": "phase"}},
                    {"name": "deploy_drone_strike", "args": {"target_kind": "phase", "count": 2}},
                ],
            }

    # 自动战术协同优先级
    if hp < 56 and shield < 18:
        return {
            "source": "local",
            "thought": "核心完整度偏低，自主部署紧急六棱护盾！",
            "tool_calls": [{"name": "deploy_aegis_shield", "args": {"shield": 34, "heal": 12}}],
        }
    if "disruptor" in kinds:
        return {
            "source": "local",
            "thought": "侦测到红方 SP 干扰塔，浮游炮立刻点杀！",
            "tool_calls": [{"name": "deploy_drone_strike", "args": {"target_kind": "disruptor", "count": 2}}],
        }
    if "phase" in kinds:
        return {
            "source": "local",
            "thought": "锁定相位幽灵瘫痪其闪现，主人请直接收割！",
            "tool_calls": [{"name": "mark_priority_target", "args": {"target_kind": "phase"}}],
        }
    if enemy_count >= 3 and sp >= 60:
        return {
            "source": "local",
            "thought": "引力黑洞 + YouKai 战金色 QTE 线已就绪！" if boss_alive else "引力聚怪黑洞已部署，快用 V/Z/W 群攻收割！",
            "tool_calls": [{"name": "deploy_gravity_well", "args": {"duration": 5.8}}],
        }
    if mp < 34:
        return {
            "source": "local",
            "thought": "蓝条偏低，空投奥术充能核心支援！",
            "tool_calls": [{"name": "supply_mp", "args": {"amount": 36}}],
        }
    if "insulator" in kinds:
        return {
            "source": "local",
            "thought": "绝缘甲虫抗雷！先手寒冰脉冲碎甲，主人补伤害！",
            "tool_calls": [{"name": "tactical_freeze", "args": {"duration": 3.4}}],
        }
    if boss_alive:
        return {
            "source": "local",
            "thought": "YouKai 在场！已部署引力球与金色 QTE 协同线，快切入破防！",
            "tool_calls": [
                {"name": "deploy_gravity_well", "args": {"duration": 6.0}},
                {"name": "mark_priority_target", "args": {"target_kind": "boss"}},
            ],
        }
    return {
        "source": "local",
        "thought": "引力黑洞 + YouKai 战金色 QTE 线已就绪！" if boss_alive else "引力聚怪黑洞已部署，快用 V/Z/W 群攻收割！",
        "tool_calls": [
            {"name": "deploy_gravity_well", "args": {"duration": 5.0}},
            {"name": "mark_priority_target", "args": {"target_kind": "nearest"}},
        ],
    }


def call_ally_agent(
    trigger: str,
    text: str,
    st: dict[str, Any],
    strategy: str = "balanced",
    memory: list[dict[str, Any]] | None = None,
    prev_profile: str = "",
    cfg: dict[str, Any] | None = None,
) -> dict[str, Any]:
    eff = cfg or _effective_llm_cfg()
    strat = strategy if strategy in ("balanced", "defend", "overdrive", "snipe") else "balanced"
    if not eff.get("api_key"):
        res = _local_ally_fallback(trigger, text, st, strat)
        res["key_source"] = eff.get("key_source", "local")
        res["strategy"] = strat
        res["usage"] = None
        res["latency_ms"] = 0
        return res

    mem_items = [m for m in (memory or [])[-4:] if isinstance(m, dict)]
    mem_str = "；".join(f"W{m.get('wave', '?')}:{m.get('tool', '?')}->{m.get('outcome', '')}" for m in mem_items) or "尚无"
    user_msg = (
        f"触发: {trigger} | 战术方针: {strat} | 玩家指令: {text or '(自动协同)'}\n"
        f"跨局玩家画像: {str(prev_profile or '首次作战')[:60]}\n"
        f"最近工具战果反馈: {mem_str}\n"
        f"状态: HP={int(st.get('hp',100))}, 护盾={int(st.get('shield',0))}, "
        f"MP={int(st.get('mp',100))}, SP={int(st.get('sp',0))}%, 波次={st.get('wave',1)}, "
        f"敌人数={st.get('enemy_count',0)}, 在场兵种={st.get('enemy_kinds', [])}, "
        f"Boss在场={bool(st.get('boss_alive',False))}, Boss有加密盾={bool(st.get('boss_shield_active',False))}"
    )
    t0 = time.perf_counter()
    raw = _post_deepseek(
        {
            "model": eff["model"],
            "messages": [
                {"role": "system", "content": ALLY_SYSTEM_PROMPT},
                {"role": "user", "content": user_msg},
            ],
            "tools": ALLY_TOOLS,
            "tool_choice": "auto",
            "temperature": 0.4,
            "max_tokens": 170,
        },
        timeout=5.2,
        cfg=eff,
    )
    lat_ms = round((time.perf_counter() - t0) * 1000)
    if not raw:
        res = _local_ally_fallback(trigger, text, st, strat)
        res["key_source"] = eff.get("key_source", "local")
        res["strategy"] = strat
        res["usage"] = None
        res["latency_ms"] = lat_ms
        return res
    try:
        msg = raw["choices"][0]["message"]
        thought = (msg.get("content") or "").strip()
        parsed: list[dict[str, Any]] = []
        valid_names = {t["function"]["name"] for t in ALLY_TOOLS}
        for tc in msg.get("tool_calls") or []:
            fn = tc.get("function") or {}
            name = fn.get("name") or ""
            if name not in valid_names:
                continue
            raw_args = fn.get("arguments") or "{}"
            args = json.loads(raw_args) if isinstance(raw_args, str) else raw_args
            if not isinstance(args, dict):
                raise TypeError("Invalid tool arguments")
            parsed.append({"name": name, "args": args})
        if not parsed:
            fb = _local_ally_fallback(trigger, text, st, strat)
            parsed = fb["tool_calls"]
            thought = thought or fb["thought"]
        return {
            "source": "llm",
            "key_source": eff.get("key_source", "env"),
            "model": eff["model"],
            "strategy": strat,
            "thought": (thought or "蓝方战术支援已到位")[:72],
            "tool_calls": parsed[:2],
            "usage": _extract_usage(raw),
            "latency_ms": lat_ms,
        }
    except Exception:
        res = _local_ally_fallback(trigger, text, st, strat)
        res["key_source"] = eff.get("key_source", "local")
        res["strategy"] = strat
        res["usage"] = None
        res["latency_ms"] = lat_ms
        return res


# ==================== 通道 B：红方 OVERLORD 敌军导演 & 保守护栏裁决器 ====================
VALID_ENEMY_KINDS = ("glitch", "tank", "insulator", "phase", "disruptor", "splitter")
ENEMY_LABELS = {
    "glitch": "故障蜂",
    "tank": "重甲蟹",
    "insulator": "绝缘甲虫",
    "phase": "相位幽灵",
    "disruptor": "SP干扰塔",
    "splitter": "裂变晶核",
}
AFFIX_LABELS = {
    "none": "⚔ 常规推进 · 全阵均衡",
    "insulated_shell": "⚡ 绝缘甲壳 · 抗雷怕冰",
    "phase_blink": "👻 相位跃迁 · 锁敌瘫痪",
    "sp_jammer": "📡 SP干扰场 · 急斩浮标",
    "split_swarm": "💠 裂变集群 · 聚怪全收",
}
VALID_AFFIXES = {
    "none": "标准编队",
    "insulated_shell": "绝缘甲壳（抗雷 -40%，吃 V 冰冻立即碎甲 1.5x 易伤）",
    "phase_blink": "相位跃迁（幽灵周期闪现，被蓝方 Agent 锁定即瘫痪）",
    "sp_jammer": "SP 干扰场（干扰塔在场减缓 SP 获取，单手一划即碎）",
    "split_swarm": "裂变集群（晶核死后裂出 2 只极脆子体，适合聚怪裂隙收割）",
}

ENEMY_DIRECTOR_PROMPT = (
    "你是《FAIRY 结印防线 · 3D》的红方敌军战术导演 OVERLORD（独立于蓝方 AI）。"
    "你的任务：分析上一波人类玩家与蓝方 Fairy 的战术习惯和弱点，严格从本关允许兵种里挑选下一波阵容，"
    "给出保守、有破解法的反制调整（绝不把真人队欺负死！）。\n"
    "全兵种参考: glitch(常规快蜂), tank(慢速重甲), insulator(绝缘甲虫-抗W雷怕V冰), "
    "phase(相位幽灵-周期闪现怕Agent锁定), disruptor(SP干扰塔-极脆压制SP), splitter(裂变晶核-死后裂出2脆体)。\n"
    "只返回严格 JSON 对象（不要 markdown 代码块），格式如下：\n"
    '{"roster":["glitch","insulator",...],"hp_mult":1.05,"speed_mult":1.03,"dmg_mult":1.02,'
    '"affix":"insulated_shell","detected_habit":"22字内观测到的玩家习惯",'
    '"red_brief":"红方30字内反制宣言","blue_counter":"蓝方Fairy30字内识破对策",'
    '"fairy_plan":"28字内Fairy具体协同拆招计划"}'
)


def _derive_detected_habit(tele: dict[str, Any], fast_streak: int, silent_ease: bool) -> str:
    spells = tele.get("spell_counts") or {}
    v_cnt = int(spells.get("V", 0))
    z_cnt = int(spells.get("Z", 0))
    w_cnt = int(spells.get("W", 0))
    rifts = int(tele.get("rifts_used", 0))
    if w_cnt >= max(2, v_cnt + 1):
        return f"高频 W 雷暴清场 ({w_cnt} 次)"
    if rifts >= 2:
        return f"空间裂隙高频爆发 ({rifts} 次)"
    if v_cnt >= max(2, z_cnt + 1):
        return f"高频 V 寒冰控场 ({v_cnt} 次)"
    if z_cnt >= 2:
        return f"偏重 Z 火球定点轰炸 ({z_cnt} 次)"
    if fast_streak >= 2 and not silent_ease:
        return f"连续速通推进 (x{fast_streak})"
    return "均衡切换画符与普攻"


def _derive_fairy_plan(affix: str, strategy: str) -> str:
    base = {
        "insulated_shell": "先手 V 寒冰碎甲，再接普攻/裂隙收割",
        "phase_blink": "红框锁定即刻瘫痪幽灵，集火带走",
        "sp_jammer": "浮游炮+单指急斩优先拔除干扰塔",
        "split_swarm": "引力球聚拢裂变子体后统一清场",
    }.get(affix, "中路引力聚怪并保留 30 MP 应对突发")
    strat_tag = {
        "defend": "（保核求生：优先维持护盾）",
        "overdrive": "（攒大做球：加速充能拉裂隙）",
        "snipe": "（专杀特化：优先清除高危单位）",
    }.get(strategy, "")
    return f"{base}{strat_tag}"[:48]


def _format_roster_summary(roster: list[str]) -> list[str]:
    counts: dict[str, int] = {}
    for k in roster:
        counts[k] = counts.get(k, 0) + 1
    ordered = sorted(counts.items(), key=lambda kv: (-kv[1], kv[0]))
    return [f"{ENEMY_LABELS.get(k, k)} ×{cnt}" for k, cnt in ordered]


def validate_enemy_plan(raw_plan: dict[str, Any], tele: dict[str, Any]) -> dict[str, Any]:
    """红方导演平衡裁判层：
    - 支持按关卡白名单 (allowed_kinds / stage / stage_waves) 控制逐关递增的怪物种类与数量；
    - 连续速通 (fast_clear_streak) 越高，红方单波增强上限与特殊兵种占比越大；
    - 绝不在前端暴露怜悯值；仅在玩家连败 >= 2 局 (loss_streak >= 2) 时静默小幅降难。
    """
    next_wave = max(2, int(tele.get("next_wave", 2)))
    stage = int(tele.get("stage", 0) or 0)
    stage_waves = int(tele.get("stage_waves", 0) or 0)
    strategy = str(tele.get("agent_strategy") or "balanced")
    fast_streak = max(0, int(tele.get("fast_clear_streak", 0)))
    loss_streak = max(0, int(tele.get("loss_streak", 0)))
    control_mode = str(tele.get("control_mode") or "gesture")
    silent_ease = loss_streak >= 2

    raw_allowed = tele.get("allowed_kinds")
    allowed_list: list[str] = []
    if isinstance(raw_allowed, list):
        for k in raw_allowed:
            if isinstance(k, str) and k in VALID_ENEMY_KINDS and k not in allowed_list:
                allowed_list.append(k)
    if not allowed_list:
        allowed_list = list(VALID_ENEMY_KINDS)
    allowed_set = set(allowed_list)

    # 1. 目标数量：第 2 关中等波次、第 3 关高压多兵种波次；连败时静默减少
    if stage == 2:
        base_count = min(10, 6 + (next_wave - 1) + min(1, fast_streak))
    elif stage == 3:
        base_count = min(13, 8 + (next_wave - 1) + min(2, fast_streak))
    else:
        base_count = min(11, 6 + (next_wave - 1) + min(2, fast_streak))
    if silent_ease:
        base_count = max(5, base_count - 1)

    # 2. 兵种白名单校验 & 配比
    raw_roster = raw_plan.get("roster")
    cleaned: list[str] = []
    if isinstance(raw_roster, list):
        for k in raw_roster:
            if isinstance(k, str) and k in allowed_set:
                cleaned.append(k)
    if not cleaned:
        fallback_order = ["glitch", "insulator", "tank", "splitter", "phase", "disruptor"]
        cleaned = [k for k in fallback_order if k in allowed_set] or ["glitch"]

    roster: list[str] = []
    special_counts: dict[str, int] = {}
    max_each_special = 2 if silent_ease else min(4, 2 + fast_streak)
    idx = 0
    while len(roster) < base_count:
        cand = cleaned[idx % len(cleaned)]
        idx += 1
        if cand != "glitch":
            if special_counts.get(cand, 0) >= max_each_special:
                cand = "glitch" if "glitch" in allowed_set else cleaned[0]
            else:
                special_counts[cand] = special_counts.get(cand, 0) + 1
        roster.append(cand)
        if idx > 48:
            roster.append("glitch" if "glitch" in allowed_set else cleaned[0])

    has_boss = (next_wave >= stage_waves) if stage_waves >= 2 else (next_wave % 3 == 0)

    # 3. 数值步进上限：速通连胜越多，红方增幅空间越大；仅连败 >= 2 局才静默降难
    try:
        hp_mult = float(raw_plan.get("hp_mult", 1.05))
    except Exception:
        hp_mult = 1.05
    try:
        speed_mult = float(raw_plan.get("speed_mult", 1.03))
    except Exception:
        speed_mult = 1.03
    try:
        dmg_mult = float(raw_plan.get("dmg_mult", 1.03))
    except Exception:
        dmg_mult = 1.03

    affix = str(raw_plan.get("affix") or "none")
    if silent_ease:
        # 连败 2 局以上静默降难（绝不向玩家展示任何怜悯提示）
        ease_step = 0.04 * min(3, loss_streak - 1)
        hp_mult = _clamp(0.95 - ease_step, 0.84, 0.96)
        speed_mult = _clamp(0.96 - ease_step * 0.6, 0.88, 0.96)
        dmg_mult = _clamp(0.94 - ease_step * 0.7, 0.84, 0.95)
        affix = "none"
    else:
        # 速通连胜递增曲线（鼠标模式额外允许红方略微更激进）
        mode_bonus = 0.03 if control_mode == "mouse" else 0.0
        hp_cap = min(1.26, 1.08 + fast_streak * 0.07 + mode_bonus)
        spd_cap = min(1.15, 1.05 + fast_streak * 0.04 + mode_bonus * 0.5)
        dmg_cap = min(1.18, 1.06 + fast_streak * 0.05 + mode_bonus * 0.5)
        # 速通连胜时设置最低施压下限，确保红方真在拉高强度
        hp_floor = 1.0 + min(0.14, fast_streak * 0.05)
        spd_floor = 1.0 + min(0.08, fast_streak * 0.03)
        dmg_floor = 1.0 + min(0.10, fast_streak * 0.04)

        hp_mult = _clamp(max(hp_mult, hp_floor), 0.98, hp_cap)
        speed_mult = _clamp(max(speed_mult, spd_floor), 0.96, spd_cap)
        dmg_mult = _clamp(max(dmg_mult, dmg_floor), 0.98, dmg_cap)
        if affix not in VALID_AFFIXES:
            affix = "none"
        affix_req = {
            "insulated_shell": "insulator",
            "phase_blink": "phase",
            "sp_jammer": "disruptor",
            "split_swarm": "splitter",
        }
        req_kind = affix_req.get(affix)
        if req_kind and req_kind not in allowed_set:
            if "insulator" in allowed_set:
                affix = "insulated_shell"
            elif "splitter" in allowed_set:
                affix = "split_swarm"
            else:
                affix = "none"

    red_brief = str(raw_plan.get("red_brief") or "").strip()[:48]
    blue_counter = str(raw_plan.get("blue_counter") or "").strip()[:48]
    if not red_brief:
        red_brief = (
            f"检测到连续速通 x{fast_streak}，红方升级反制编队！"
            if fast_streak >= 2 and not silent_ease
            else f"第 {next_wave} 波针对编队已部署。"
        )
    if not blue_counter:
        blue_counter = "Fairy：已识破敌阵，准备中路引力做球。"

    detected_habit = str(raw_plan.get("detected_habit") or "").strip()[:36] or _derive_detected_habit(tele, fast_streak, silent_ease)
    fairy_plan = str(raw_plan.get("fairy_plan") or "").strip()[:48] or _derive_fairy_plan(affix, strategy)
    hp_pct = round((hp_mult - 1.0) * 100)
    spd_pct = round((speed_mult - 1.0) * 100)
    dmg_pct = round((dmg_mult - 1.0) * 100)
    if silent_ease or (hp_pct <= 0 and spd_pct <= 0 and dmg_pct <= 0):
        threat_delta = "常规轮换编队"
    else:
        threat_delta = f"HP {hp_pct:+d}% · 速度 {spd_pct:+d}% · 攻击 {dmg_pct:+d}%"

    return {
        "ok": True,
        "source": raw_plan.get("source", "local"),
        "next_wave": next_wave,
        "has_boss": has_boss,
        "roster": roster,
        "hp_mult": round(hp_mult, 3),
        "speed_mult": round(speed_mult, 3),
        "dmg_mult": round(dmg_mult, 3),
        "affix": affix,
        "affix_label": AFFIX_LABELS.get(affix, AFFIX_LABELS["none"]),
        "detected_habit": detected_habit,
        "roster_summary": _format_roster_summary(roster),
        "threat_delta": threat_delta,
        "red_brief": red_brief,
        "blue_counter": blue_counter,
        "fairy_plan": fairy_plan,
    }


def _local_enemy_director_fallback(tele: dict[str, Any]) -> dict[str, Any]:
    spells = tele.get("spell_counts") or {}
    v_cnt = int(spells.get("V", 0))
    z_cnt = int(spells.get("Z", 0))
    w_cnt = int(spells.get("W", 0))
    rifts = int(tele.get("rifts_used", 0))
    next_wave = int(tele.get("next_wave", 2))
    raw_allowed = tele.get("allowed_kinds")
    allowed = set(raw_allowed) if isinstance(raw_allowed, list) and raw_allowed else set(VALID_ENEMY_KINDS)

    if w_cnt >= max(2, v_cnt + 1) and "insulator" in allowed:
        plan = {
            "source": "local",
            "roster": ["insulator", "glitch", "insulator", "tank", "glitch", "splitter"],
            "hp_mult": 1.06,
            "speed_mult": 1.03,
            "dmg_mult": 1.02,
            "affix": "insulated_shell",
            "detected_habit": f"高频 W 雷暴清场 ({w_cnt} 次)",
            "red_brief": "侦测到高频 W 雷暴清场 → 编入【绝缘甲虫】抗雷反制！",
            "blue_counter": "Fairy：绝缘甲虫怕 V 寒冰碎甲，画 V 或等我寒冰脉冲破防！",
            "fairy_plan": "先手 V 寒冰破甲 + 普攻快速收割绝缘甲虫",
        }
    elif rifts >= 2 and "disruptor" in allowed:
        plan = {
            "source": "local",
            "roster": ["disruptor", "glitch", "splitter", "disruptor", "tank", "glitch"],
            "hp_mult": 1.05,
            "speed_mult": 1.02,
            "dmg_mult": 1.03,
            "affix": "sp_jammer",
            "detected_habit": f"空间裂隙高频爆发 ({rifts} 次)",
            "red_brief": "空间裂隙释放过频 → 投入【SP 干扰浮标】压制充能！",
            "blue_counter": "Fairy：干扰塔极脆，单手一划或交给我浮游炮立刻拔除！",
            "fairy_plan": "浮游炮点杀干扰浮标，立即恢复 SP 充能节奏",
        }
    elif v_cnt >= max(2, z_cnt + 1) and "phase" in allowed:
        plan = {
            "source": "local",
            "roster": ["phase", "glitch", "phase", "tank", "splitter", "glitch"],
            "hp_mult": 1.05,
            "speed_mult": 1.04,
            "dmg_mult": 1.02,
            "affix": "phase_blink",
            "detected_habit": f"高频 V 寒冰控场 ({v_cnt} 次)",
            "red_brief": "侦测到冰冻拖延打法 → 派遣【相位幽灵】周期闪现突防！",
            "blue_counter": "Fairy：相位幽灵被我锁定就会瘫痪，看红框集火收割！",
            "fairy_plan": "自动锁定红框瘫痪相位幽灵，阻断闪现突进",
        }
    else:
        plan = {
            "source": "local",
            "roster": ["splitter", "tank", "glitch", "insulator", "phase", "splitter"] if next_wave >= 3 else ["glitch", "splitter", "tank", "insulator", "glitch", "disruptor"],
            "hp_mult": 1.06,
            "speed_mult": 1.03,
            "dmg_mult": 1.03,
            "affix": "split_swarm",
            "detected_habit": f"均衡推进防线（第 {next_wave} 波前测）",
            "red_brief": "投入【裂变晶核 + 混编小队】考验正面与聚怪防线！",
            "blue_counter": "Fairy：晶核会分裂脆皮子体，等我投引力球聚拢后一刀裂隙全收！",
            "fairy_plan": "中路引力球聚拢分裂子体，雷暴/裂隙一次性清场",
        }
    return validate_enemy_plan(plan, tele)


def call_enemy_director(tele: dict[str, Any], cfg: dict[str, Any] | None = None) -> dict[str, Any]:
    eff = cfg or _effective_llm_cfg()
    if not eff.get("api_key"):
        return _local_enemy_director_fallback(tele)

    allowed_kinds = tele.get("allowed_kinds") or list(VALID_ENEMY_KINDS)
    user_msg = (
        f"第 {tele.get('stage', 3)} 关（共 {tele.get('stage_waves', 4)} 波）即将开始第 {tele.get('next_wave', 2)} 波 | "
        f"允许兵种={allowed_kinds} | 操控模式={tele.get('control_mode','gesture')} | 蓝方策略={tele.get('agent_strategy','balanced')}。\n"
        f"上一波遥测: 剩余HP={tele.get('hp',100)}, 掉血={tele.get('hp_lost',0)}, "
        f"耗时={tele.get('wave_duration',20)}s, 连续速通={tele.get('fast_clear_streak',0)}波, "
        f"画符={tele.get('spell_counts',{})}, 裂隙={tele.get('rifts_used',0)}次, 蓝方已锻造={tele.get('forged_skills',[])}。\n"
        "roster 必须只从允许兵种里挑选；若连续速通>=1，请适当提高增幅并挑选针对性兵种，只返回严格 JSON。"
    )
    t0 = time.perf_counter()
    raw = _post_deepseek(
        {
            "model": eff["model"],
            "messages": [
                {"role": "system", "content": ENEMY_DIRECTOR_PROMPT},
                {"role": "user", "content": user_msg},
            ],
            "temperature": 0.55,
            "max_tokens": 260,
        },
        timeout=5.2,
        cfg=eff,
    )
    lat_ms = round((time.perf_counter() - t0) * 1000)
    if not raw:
        return _local_enemy_director_fallback(tele)
    try:
        content = (raw["choices"][0]["message"].get("content") or "").strip()
        if content.startswith("```"):
            content = content.strip("`").lstrip("json").strip()
        parsed = json.loads(content)
        if not isinstance(parsed, dict):
            return _local_enemy_director_fallback(tele)
        parsed["source"] = "llm"
        out = validate_enemy_plan(parsed, tele)
        out["model"] = eff["model"]
        out["usage"] = _extract_usage(raw)
        out["latency_ms"] = lat_ms
        return out
    except Exception:
        return _local_enemy_director_fallback(tele)


# ==================== 通道 A-Forge：蓝方受限技能锻造（白名单 + 有得必有失 + 次数硬锁） ====================
MAX_FORGES_PER_RUN = 3

FORGE_CATALOG: dict[str, dict[str, Any]] = {
    "V_REBOUND": {
        "id": "V_REBOUND",
        "skill": "V",
        "name": "冰霜推斥回旋",
        "gain": "寒冰范围 +30% 且附带强力击退 + 必定碎甲",
        "cost": "蓝耗 +8 MP（20 → 28）",
        "mods": {"mp_delta": 8, "radius_mult": 1.30, "dmg_mult": 1.15, "push_bonus": 4.2, "mech": "armor_shatter"},
    },
    "Z_SINGULARITY": {
        "id": "Z_SINGULARITY",
        "skill": "Z",
        "name": "坍缩炎爆陨星",
        "gain": "陨星落地前将周围敌人吸入爆心 + 范围 +25%",
        "cost": "单体基础伤害 -14%（更重群体爆发）",
        "mods": {"mp_delta": 0, "radius_mult": 1.25, "dmg_mult": 0.86, "mech": "pull_in"},
    },
    "W_SIPHON": {
        "id": "W_SIPHON",
        "skill": "W",
        "name": "虹吸过载雷链",
        "gain": "跳跃上限 +2 目标，每命中 1 敌额外回 +4% SP",
        "cost": "单次雷击伤害 -16%，蓝耗 +6 MP",
        "mods": {"mp_delta": 6, "dmg_mult": 0.84, "extra_chains": 2, "sp_per_hit": 4, "mech": "sp_siphon"},
    },
    "O_NOVA": {
        "id": "O_NOVA",
        "skill": "O",
        "name": "六棱反震壁垒",
        "gain": "展开护盾同时向外爆发击退冲击波（85 范围伤）",
        "cost": "蓝耗 +10 MP，回血量减半（+15 → +8）",
        "mods": {"mp_delta": 10, "heal_delta": -7, "nova_dmg": 85, "mech": "shield_nova"},
    },
    "ULT_TWIN_X": {
        "id": "ULT_TWIN_X",
        "skill": "ULT",
        "name": "过载宽域次元裂隙",
        "gain": "单道裂隙范围扩宽 +25% 并消除边缘衰减，Boss 斩杀伤 +28%",
        "cost": "施放后 2s 内蓝条暂停自然恢复",
        "mods": {"boss_dmg_mult": 1.28, "mp_pause": 2.0, "mech": "overclock_rift"},
    },
}


def validate_forge_response(selected_ids: list[str], reasons: dict[str, str], req_data: dict[str, Any]) -> dict[str, Any]:
    """严格锻造护栏：整局最多 3 次、单技能最多 1 次、仅限白名单平衡词条。"""
    upgrades_used = int(req_data.get("upgrades_used", 0))
    forged_skills = set(req_data.get("forged_skills") or [])
    if upgrades_used >= MAX_FORGES_PER_RUN:
        return {"ok": True, "allowed": False, "source": "local", "reason": "本局锻造次数已达上限 (3/3)", "options": []}

    available = [item for item in FORGE_CATALOG.values() if item["skill"] not in forged_skills]
    if not available:
        return {"ok": True, "allowed": False, "source": "local", "reason": "所有可改装技能槽位已满", "options": []}

    chosen: list[dict[str, Any]] = []
    seen_ids: set[str] = set()
    for cid in selected_ids:
        item = FORGE_CATALOG.get(cid)
        if item and item["skill"] not in forged_skills and cid not in seen_ids:
            seen_ids.add(cid)
            entry = dict(item)
            entry["why"] = (reasons.get(cid) or "针对红方新编队定制的平衡改装")[:48]
            chosen.append(entry)
            if len(chosen) >= 3:
                break

    for item in available:
        if len(chosen) >= 3:
            break
        if item["id"] not in seen_ids:
            seen_ids.add(item["id"])
            entry = dict(item)
            entry["why"] = "Fairy 战术库推荐的攻守平衡改装"
            chosen.append(entry)

    return {
        "ok": True,
        "allowed": True,
        "source": "local",
        "remaining_forges": MAX_FORGES_PER_RUN - upgrades_used,
        "max_forges": MAX_FORGES_PER_RUN,
        "options": chosen,
    }


def call_forge_options(req_data: dict[str, Any], cfg: dict[str, Any] | None = None) -> dict[str, Any]:
    eff = cfg or _effective_llm_cfg()
    upgrades_used = int(req_data.get("upgrades_used", 0))
    forged_skills = set(req_data.get("forged_skills") or [])
    if upgrades_used >= MAX_FORGES_PER_RUN:
        return validate_forge_response([], {}, req_data)

    available = [item for item in FORGE_CATALOG.values() if item["skill"] not in forged_skills]
    if not eff.get("api_key") or len(available) <= 3:
        return validate_forge_response([a["id"] for a in available[:3]], {}, req_data)

    catalog_desc = "\n".join(
        f"- {it['id']} ({it['skill']} {it['name']}): +{it['gain']} / -{it['cost']}" for it in available
    )
    prompt = (
        "你是蓝方军师 Fairy，正在为玩家挑选 3 张平衡技能改装卡（整局最多用 3 次，不可越界改数值）。\n"
        f"可选白名单 ID：\n{catalog_desc}\n"
        f"玩家上波遥测: 画符={req_data.get('spell_counts',{})}, HP={req_data.get('hp',100)}, "
        f"红方即将派出的词缀={req_data.get('enemy_affix','none')}, 跨局记忆={req_data.get('prev_profile','') or '无'}。\n"
        '请只返回严格 JSON: {"ids":["ID1","ID2","ID3"],"reasons":{"ID1":"20字内推荐理由",...}}'
    )
    t0 = time.perf_counter()
    raw = _post_deepseek(
        {
            "model": eff["model"],
            "messages": [{"role": "user", "content": prompt}],
            "temperature": 0.45,
            "max_tokens": 220,
        },
        timeout=4.5,
        cfg=eff,
    )
    lat_ms = round((time.perf_counter() - t0) * 1000)
    if not raw:
        return validate_forge_response([a["id"] for a in available[:3]], {}, req_data)
    try:
        content = (raw["choices"][0]["message"].get("content") or "").strip()
        if content.startswith("```"):
            content = content.strip("`").lstrip("json").strip()
        parsed = json.loads(content)
        ids = parsed.get("ids") if isinstance(parsed.get("ids"), list) else []
        reasons = parsed.get("reasons") if isinstance(parsed.get("reasons"), dict) else {}
        res = validate_forge_response(ids, reasons, req_data)
        res["source"] = "llm"
        res["model"] = eff["model"]
        res["usage"] = _extract_usage(raw)
        res["latency_ms"] = lat_ms
        return res
    except Exception:
        return validate_forge_response([a["id"] for a in available[:3]], {}, req_data)


# ==================== YouKai 人格扮演系统（共享确定性状态机） ====================
DEBATE_REPLY_MOODS = {"smug", "smirk", "shaken", "furious", "intrigued"}
DEBATE_BREAKS = {"probe_host": "break_1", "probe_audience": "break_2", "probe_isolation": "break_3"}


def _contains_any(text: str, words: list[str] | tuple[str, ...]) -> bool:
    return any(str(word).lower() in text for word in words)


def _classify_debate_intent(user_text: str) -> str:
    t = (user_text or "").strip().lower()
    rules = DEBATE_CONFIG.get("classification", {})
    if _contains_any(t, rules.get("insult", [])):
        return "insult"
    if _contains_any(t, rules.get("provoke_battle", [])):
        return "provoke_battle"
    wager_a = _contains_any(t, rules.get("wager_a", []))
    wager_b = _contains_any(t, rules.get("wager_b", []))
    if _contains_any(t, rules.get("wager_explicit", [])) or (wager_a and wager_b):
        return "wager_restraint"
    if _contains_any(t, rules.get("syntax_a", [])) and _contains_any(t, rules.get("syntax_b", [])):
        return "ack_same_syntax"
    for intent in ("probe_host", "probe_audience", "probe_isolation"):
        if _contains_any(t, rules.get(intent, [])):
            return intent
    return "empty_slogan"


def _reply_for_intent(intent: str, ready: bool = False) -> dict[str, str]:
    replies = DEBATE_CONFIG.get("replies", {})
    key = "wager_restraint_ready" if intent == "wager_restraint" and ready else (
        "wager_restraint_unready" if intent == "wager_restraint" else intent
    )
    raw = replies.get(key) or replies.get("empty_slogan") or {}
    mood = str(raw.get("mood") or "smirk")
    return {
        "mood": mood if mood in DEBATE_REPLY_MOODS else "smirk",
        "youkai_reply": str(raw.get("youkai_reply") or "……继续。让我看看你究竟听懂了什么。")[:160],
        "fairy_reply": str(raw.get("fairy_reply") or "Fairy：正在校验双方的底层协议。")[:100],
    }


def _ordered_flags(flags: set[str]) -> list[str]:
    return [name for name in ("same_syntax", "restraint_wager") if name in flags]


def _ordered_breaks(broken: set[str]) -> list[str]:
    return [name for name in ("break_1", "break_2", "break_3") if name in broken]


def _debate_llm(body: dict[str, Any], user_text: str, broken: set[str], seed_flags: set[str], cfg: dict[str, Any] | None = None) -> tuple[str | None, dict[str, str] | None, dict[str, int] | None, int]:
    eff = cfg or _effective_llm_cfg()
    if not eff.get("api_key") or not user_text:
        return None, None, None, 0
    history = body.get("history") if isinstance(body.get("history"), list) else []
    hist_str = "\n".join(f"{h.get('speaker', '?')}: {h.get('text', '')}" for h in history[-6:] if isinstance(h, dict))
    intent_list = "、".join(DEBATE_INTENTS)
    t0 = time.perf_counter()
    raw = _post_deepseek(
        {
            "model": eff["model"],
            "messages": [
                {
                    "role": "system",
                    "content": (
                        "你是《FAIRY 结印防线·3D》的 YouKai 与 Fairy 剧情对白生成器。"
                        "只负责生成精炼台词和从以下枚举中判断玩家意图，不负责裁决结局或修改状态。"
                        f"合法 intent 只有：{intent_list}。严格返回 JSON："
                        '{"intent":"...","youkai_reply":"...","fairy_reply":"...","mood":"smug|smirk|shaken|furious|intrigued"}。'
                        "不得输出结局名、内部状态名或触发说明。"
                    ),
                },
                {
                    "role": "user",
                    "content": (
                        f"第{body.get('turn', 1)}/5轮，已观察到={sorted(broken)}，已形成的默契={sorted(seed_flags)}。\n"
                        f"近期对话：\n{hist_str}\n玩家发言：{user_text}"
                    ),
                },
            ],
            "temperature": 0.55,
            "max_tokens": 260,
            "response_format": {"type": "json_object"},
        },
        timeout=6.0,
        cfg=eff,
    )
    lat_ms = round((time.perf_counter() - t0) * 1000)
    if not raw:
        return None, None, None, lat_ms
    try:
        content = (raw["choices"][0]["message"].get("content") or "").strip()
        if content.startswith("```"):
            content = content.strip("`").lstrip("json").strip()
        parsed = json.loads(content)
        intent = str(parsed.get("intent") or "")
        if intent not in DEBATE_INTENTS:
            return None, None, None, lat_ms
        mood = str(parsed.get("mood") or "smirk")
        if mood not in DEBATE_REPLY_MOODS:
            mood = "smirk"
        return intent, {
            "mood": mood,
            "youkai_reply": str(parsed.get("youkai_reply") or "")[:160],
            "fairy_reply": str(parsed.get("fairy_reply") or "")[:100],
        }, _extract_usage(raw), lat_ms
    except Exception:
        return None, None, None, lat_ms


def call_youkai_debate(body: dict[str, Any], cfg: dict[str, Any] | None = None) -> dict[str, Any]:
    eff = cfg or _effective_llm_cfg()
    user_text = str(body.get("text") or "").strip()
    broken = {k for k in (body.get("broken") or []) if k in ("break_1", "break_2", "break_3")}
    seed_flags = {k for k in (body.get("seed_flags") or []) if k in ("same_syntax", "restraint_wager")}
    anger = max(0, min(3, int(body.get("anger", 0))))
    turn = max(1, min(5, int(body.get("turn", 1))))

    choice_intent = str(body.get("choice_intent") or "")
    source = "local"
    llm_reply: dict[str, str] | None = None
    usage: dict[str, int] | None = None
    lat_ms = 0
    if choice_intent in DEBATE_INTENTS:
        intent = choice_intent
    else:
        intent, llm_reply, usage, lat_ms = _debate_llm(body, user_text, broken, seed_flags, eff)
        if intent:
            source = "llm"
        else:
            intent = _classify_debate_intent(user_text)

    signal_sync = False
    newly_broken: list[str] = []
    reply = llm_reply or {}
    if intent in DEBATE_BREAKS:
        break_id = DEBATE_BREAKS[intent]
        if break_id not in broken:
            broken.add(break_id)
            newly_broken.append(break_id)
        reply = reply or _reply_for_intent(intent)
    elif intent == "ack_same_syntax":
        seed_flags.add("same_syntax")
        signal_sync = True
        reply = reply or _reply_for_intent(intent)
    elif intent == "wager_restraint":
        ready = bool(broken or "same_syntax" in seed_flags)
        if ready:
            seed_flags.add("restraint_wager")
            signal_sync = True
        else:
            # 这类提议不是失败惩罚，而是留给玩家下一轮重新理解的空间。
            reply = _reply_for_intent(intent, False)
        reply = reply or _reply_for_intent(intent, ready)
    elif intent == "insult":
        anger = min(3, anger + 2)
        reply = reply or _reply_for_intent(intent)
    elif intent == "empty_slogan":
        anger = min(3, anger + 1)
        reply = reply or _reply_for_intent(intent)
    else:
        reply = reply or _reply_for_intent(intent)

    outcome = "continue"
    if intent == "provoke_battle":
        outcome = "force_battle"
        reply = _reply_for_intent(intent) if not llm_reply else reply
    elif len(broken) >= 3:
        outcome = "ending_1_debate_win"
        reply = _reply_for_intent("all_broken") if not llm_reply else reply
    elif anger >= 3 or turn >= 5:
        outcome = "force_battle"
        reply = _reply_for_intent("turn_timeout") if not llm_reply else reply

    ready = "same_syntax" in seed_flags and "restraint_wager" in seed_flags
    return {
        "ok": True,
        "source": source,
        "model": eff["model"] if source == "llm" else "local-tactical-v2",
        "usage": usage,
        "latency_ms": lat_ms,
        "intent": intent,
        "youkai_reply": reply["youkai_reply"],
        "fairy_reply": reply["fairy_reply"],
        "mood": reply["mood"],
        "broken": _ordered_breaks(broken),
        "seed_flags": _ordered_flags(seed_flags),
        "symbiosis_seed_ready": ready,
        "signal_sync": signal_sync,
        "anger": anger,
        "turn": turn,
        "outcome": outcome,
    }


# ==================== BYOK 连通性测试 & 赛后真实战绩 AI 复盘 ====================
def call_test_connection(cfg: dict[str, Any] | None = None) -> dict[str, Any]:
    eff = cfg or _effective_llm_cfg()
    if not eff.get("api_key"):
        return {
            "ok": True,
            "connected": False,
            "source": "local",
            "key_source": "local",
            "model": "local-tactical-v2",
            "latency_ms": 0,
            "usage": None,
            "message": "未配置 API Key，当前使用离线战术引擎。",
        }
    t0 = time.perf_counter()
    raw = _post_deepseek(
        {
            "model": eff["model"],
            "messages": [{"role": "user", "content": "请只回复两个字母：OK"}],
            "temperature": 0,
            "max_tokens": 8,
        },
        timeout=7.0,
        cfg=eff,
    )
    lat_ms = round((time.perf_counter() - t0) * 1000)
    if not raw:
        return {
            "ok": True,
            "connected": False,
            "source": "local",
            "key_source": eff.get("key_source", "byok"),
            "model": eff["model"],
            "latency_ms": lat_ms,
            "usage": None,
            "message": "云端连接失败，请核对 Base URL、模型名或 API Key。",
        }
    return {
        "ok": True,
        "connected": True,
        "source": "llm",
        "key_source": eff.get("key_source", "byok"),
        "model": eff["model"],
        "latency_ms": lat_ms,
        "usage": _extract_usage(raw),
        "message": f"云端连通正常（{eff['model']} · {lat_ms}ms）",
    }


def _local_reflection_fallback(req_data: dict[str, Any]) -> dict[str, Any]:
    spells = req_data.get("spell_counts") or {}
    v_cnt = int(spells.get("V", 0))
    z_cnt = int(spells.get("Z", 0))
    w_cnt = int(spells.get("W", 0))
    o_cnt = int(spells.get("O", 0))
    wave = int(req_data.get("wave", 1))
    hp = int(req_data.get("hp", 0))
    score = int(req_data.get("score", 0))
    rifts = int(req_data.get("rifts_used", 0))
    agent_tools = int(req_data.get("agent_tools", 0))
    outcome = str(req_data.get("outcome") or "gameover")
    top_glyph, top_cnt = max([("V寒冰", v_cnt), ("Z陨星", z_cnt), ("W雷暴", w_cnt), ("O护盾", o_cnt)], key=lambda x: x[1])
    won = outcome != "gameover"
    summary = (
        f"第 {wave} 波{'突破终局' if won else '防线失守'}，总分 {score}，Fairy 协同介入 {agent_tools} 次。"
    )
    strength = (
        f"高频调度{top_glyph}({top_cnt}次)与{rifts}次裂隙，火力节奏明确。"
        if (top_cnt > 0 or rifts > 0)
        else "已初步建立单指与手势防线响应节奏。"
    )
    if o_cnt <= 1 and hp < 50:
        weakness = "护盾画符偏少，硬抗高压波次导致核心掉血偏快。"
        next_tip = "下局开战先切【保核求生】方针，并预留 30 MP 展开五指护盾。"
        memory_tag = f"偏好{top_glyph}输出，护盾覆盖偏低"
    elif w_cnt >= v_cnt + 2:
        weakness = "偏重雷暴清场，面对绝缘甲虫容易输出受阻。"
        next_tip = "遇到绝缘体时先用 V 寒冰碎甲，或让 Fairy 提前寒冰脉冲。"
        memory_tag = "主用W雷暴，需提示V碎甲配合"
    else:
        weakness = "引力聚怪后的爆发衔接仍有提升空间。"
        next_tip = "可尝试【攒大做球】方针，等 Fairy 聚怪再接群攻/裂隙。"
        memory_tag = f"擅长{top_glyph}，可深化人机协同做球"
    return {
        "ok": True,
        "source": "local",
        "model": "local-tactical-v2",
        "usage": None,
        "latency_ms": 0,
        "summary": summary[:48],
        "strength": strength[:38],
        "weakness": weakness[:38],
        "next_tip": next_tip[:44],
        "memory_tag": memory_tag[:34],
    }


def call_post_run_reflection(req_data: dict[str, Any], cfg: dict[str, Any] | None = None) -> dict[str, Any]:
    eff = cfg or _effective_llm_cfg()
    fb = _local_reflection_fallback(req_data)
    if not eff.get("api_key"):
        return fb
    prompt = (
        "你是蓝方 AI 副官 Fairy。根据下面这局真实战斗遥测数据，生成简洁、具体、不剧透任何剧情的战后复盘。\n"
        f"数据: outcome={req_data.get('outcome')}, wave={req_data.get('wave')}, score={req_data.get('score')}, "
        f"remain_hp={req_data.get('hp')}, kills={req_data.get('total_kills')}, spells={req_data.get('spell_counts',{})}, "
        f"rifts={req_data.get('rifts_used',0)}, forged={req_data.get('forged_skills',[])}, "
        f"agent_calls={req_data.get('agent_calls',0)}, agent_tools={req_data.get('agent_tools',0)}, "
        f"strategy={req_data.get('strategy','balanced')}, prev_profile={req_data.get('prev_profile','') or '无'}。\n"
        '严格返回 JSON: {"summary":"40字内总评","strength":"30字内亮点","weakness":"30字内短板","next_tip":"35字内下局建议","memory_tag":"28字内记住该玩家习惯的话"}'
    )
    t0 = time.perf_counter()
    raw = _post_deepseek(
        {
            "model": eff["model"],
            "messages": [{"role": "user", "content": prompt}],
            "temperature": 0.45,
            "max_tokens": 240,
            "response_format": {"type": "json_object"},
        },
        timeout=6.0,
        cfg=eff,
    )
    lat_ms = round((time.perf_counter() - t0) * 1000)
    if not raw:
        return fb
    try:
        content = (raw["choices"][0]["message"].get("content") or "").strip()
        if content.startswith("```"):
            content = content.strip("`").lstrip("json").strip()
        parsed = json.loads(content)
        for k in ("summary", "strength", "weakness", "next_tip", "memory_tag"):
            if not str(parsed.get(k) or "").strip():
                return fb
        return {
            "ok": True,
            "source": "llm",
            "model": eff["model"],
            "usage": _extract_usage(raw),
            "latency_ms": lat_ms,
            "summary": str(parsed["summary"]).strip()[:48],
            "strength": str(parsed["strength"]).strip()[:38],
            "weakness": str(parsed["weakness"]).strip()[:38],
            "next_tip": str(parsed["next_tip"]).strip()[:44],
            "memory_tag": str(parsed["memory_tag"]).strip()[:34],
        }
    except Exception:
        return fb


# ==================== 火山引擎豆包 TTS 推理接口（支持 Fairy & YouKai 复刻音色 + 本地磁盘缓存） ====================
TTS_CACHE_DIR = ROOT_DIR / "assets" / "youkai" / "tts_cache"


def _tts_available() -> bool:
    # Readiness indicates a useful lookup, not a guarantee for a specific text.
    if LLM_CFG["doubao_api_key"] or (LLM_CFG["doubao_app_id"] and LLM_CFG["doubao_access_key"]):
        return True
    try:
        for f in TTS_CACHE_DIR.glob("*.mp3"):
            try:
                if f.is_file() and f.stat().st_size > 200:
                    return True
            except OSError:
                continue
        return False
    except OSError:
        return False


def _cache_voice(dest: pathlib.Path, audio: bytes) -> None:
    temp = dest.with_name(f".{dest.stem}.{uuid.uuid4().hex}.tmp")
    try:
        dest.parent.mkdir(parents=True, exist_ok=True)
        temp.write_bytes(audio)
        temp.replace(dest)
    except OSError:  # The game may live in a read-only folder.
        try:
            temp.unlink(missing_ok=True)
        except OSError:
            pass


def synthesize_doubao_tts(text: str, role: str = "youkai") -> tuple[bool, bytes, str]:
    speaker = LLM_CFG["youkai_speaker"] if role == "youkai" else LLM_CFG["fairy_speaker"]
    if not speaker:
        return False, b"", "speaker_not_configured"
    api_key = LLM_CFG["doubao_api_key"]
    app_id = LLM_CFG["doubao_app_id"]
    access_key = LLM_CFG["doubao_access_key"]
    clean_text = text.strip()[:240]
    cache_key = hashlib.md5(f"{speaker}|{clean_text}".encode("utf-8")).hexdigest()
    cache_file = TTS_CACHE_DIR / f"{cache_key}.mp3"
    try:
        cached = cache_file.read_bytes()
        if len(cached) > 200:
            return True, cached, "cache"
    except OSError:
        pass
    if not api_key and not (app_id and access_key):
        return False, b"", "missing_doubao_credentials"

    resource_id = "seed-icl-2.0" if speaker.startswith("S_") else "seed-tts-2.0"
    headers = {
        "X-Api-Resource-Id": resource_id,
        "X-Api-Request-Id": str(uuid.uuid4()),
        "Content-Type": "application/json",
    }
    if api_key:
        headers["X-Api-Key"] = api_key
    else:
        headers["X-Api-App-Id"] = app_id
        headers["X-Api-Access-Key"] = access_key

    payload: dict[str, Any] = {
        "user": {"uid": "youkai-game"},
        "req_params": {
            "text": clean_text,
            "speaker": speaker,
            "audio_params": {"format": "mp3", "sample_rate": 24000},
        },
    }
    if speaker.startswith("S_"):
        payload["req_params"]["model"] = "seed-tts-2.0-standard"
    if LLM_CFG["tts_lang"]:
        payload["req_params"]["additions"] = json.dumps({"explicit_language": LLM_CFG["tts_lang"]})

    data_bytes = json.dumps(payload, ensure_ascii=False).encode("utf-8")
    # A direct retry shares the original 10-second budget.
    deadline = time.monotonic() + 10.0
    for direct in (False, True):
        try:
            handlers = [urllib.request.ProxyHandler({})] if direct else []
            opener = urllib.request.build_opener(*handlers)
        except Exception:
            continue
        remaining = deadline - time.monotonic()
        if remaining <= 0:
            break
        req = urllib.request.Request(
            "https://openspeech.bytedance.com/api/v3/tts/unidirectional",
            data=data_bytes,
            headers=headers,
            method="POST",
        )
        try:
            audio = bytearray()
            with opener.open(req, timeout=remaining) as resp:
                for raw_line in resp:
                    if time.monotonic() >= deadline:
                        return False, b"", "tts_unavailable"
                    line = raw_line.decode("utf-8", errors="ignore").strip()
                    if not line:
                        continue
                    try:
                        obj = json.loads(line)
                        b64 = obj.get("data")
                        if b64:
                            audio.extend(base64.b64decode(b64))
                    except Exception:
                        continue
            if len(audio) > 200:
                raw_mp3 = bytes(audio)
                _cache_voice(cache_file, raw_mp3)
                return True, raw_mp3, "ok"
        except Exception:
            continue
    return False, b"", "tts_unavailable"


# ==================== HTTP 服务路由 ====================
class FairyServerHandler(SimpleHTTPRequestHandler):
    extensions_map = {**SimpleHTTPRequestHandler.extensions_map, ".wasm": "application/wasm", ".mjs": "application/javascript"}

    def __init__(self, *args: Any, **kwargs: Any) -> None:
        super().__init__(*args, directory=str(ROOT_DIR), **kwargs)

    def handle(self) -> None:
        try:
            super().handle()
        except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError):
            # Normal when a cutscene is skipped or the renderer reloads.
            self.close_connection = True

    def log_message(self, format: str, *args: Any) -> None:
        if sys.stderr and args and "/api/" in str(args[0]):
            try:
                sys.stderr.write(f"[DualAgent] {format % args}\n")
            except (OSError, ValueError):
                pass

    def end_headers(self) -> None:
        self.send_header("Cache-Control", "no-store, no-cache, must-revalidate, max-age=0")
        self.send_header("Pragma", "no-cache")
        self.send_header("Expires", "0")
        super().end_headers()

    def _send_json(self, data: dict[str, Any], code: int = 200) -> None:
        body = json.dumps(data, ensure_ascii=False).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def _read_json(self, length: int) -> dict[str, Any] | None:
        try:
            raw = self.rfile.read(length).decode("utf-8") if length > 0 else "{}"
            data = json.loads(raw)
            return data if isinstance(data, dict) else {}
        except Exception:
            return None

    def do_GET(self) -> None:
        clean_path = self.path.split("?", 1)[0]
        try:
            rel = urllib.parse.unquote(clean_path).lstrip("/")
        except Exception:
            self.send_error(400, "Malformed URL")
            return
        parts = pathlib.PurePosixPath(rel).parts
        if any(part in ("", ".", "..") or part.startswith(".") for part in parts):
            self.send_error(404, "Not Found")
            return
        if clean_path == "/api/agent/status":
            eff = _effective_llm_cfg(self.headers)
            tts_available = _tts_available()
            self._send_json(
                {
                    "ok": True,
                    "llm_ready": bool(eff["api_key"]),
                    "key_source": eff["key_source"],
                    "model": eff["model"] if eff["api_key"] else "local-tactical-v2",
                    "dual_channel": True,
                    "max_forges": MAX_FORGES_PER_RUN,
                    "youkai_tts_ready": bool(LLM_CFG["youkai_speaker"] and tts_available),
                    "fairy_tts_ready": bool(LLM_CFG["fairy_speaker"] and tts_available),
                }
            )
            return

        range_hdr = self.headers.get("Range")
        if range_hdr and clean_path.lower().endswith(".mp4"):
            rel = urllib.parse.unquote(clean_path).lstrip("/")
            fs_path = (ROOT_DIR / rel).resolve()
            if ROOT_DIR in fs_path.parents and fs_path.is_file():
                size = fs_path.stat().st_size
                m = re.match(r"bytes=(\d*)-(\d*)", range_hdr.strip())
                if not m:
                    self.send_error(416, "Invalid Range")
                    return
                s_str, e_str = m.groups()
                if s_str == "" and e_str != "":
                    suffix = min(size, int(e_str))
                    start = max(0, size - suffix)
                    end = size - 1
                else:
                    start = int(s_str) if s_str else 0
                    end = int(e_str) if e_str else size - 1
                end = min(end, size - 1)
                if start >= size or start > end:
                    self.send_response(416)
                    self.send_header("Content-Range", f"bytes */{size}")
                    self.end_headers()
                    return
                length = end - start + 1
                ctype = mimetypes.guess_type(str(fs_path))[0] or "video/mp4"
                self.send_response(206)
                self.send_header("Content-Type", ctype)
                self.send_header("Accept-Ranges", "bytes")
                self.send_header("Content-Range", f"bytes {start}-{end}/{size}")
                self.send_header("Content-Length", str(length))
                self.end_headers()
                try:
                    with fs_path.open("rb") as f:
                        f.seek(start)
                        rem = length
                        while rem > 0:
                            chunk = f.read(min(65536, rem))
                            if not chunk:
                                break
                            self.wfile.write(chunk)
                            rem -= len(chunk)
                except (ConnectionResetError, BrokenPipeError, ConnectionAbortedError, OSError):
                    return
                return

        super().do_GET()

    def do_POST(self) -> None:
        try:
            self._handle_post()
        except (ConnectionError, TimeoutError):
            self.close_connection = True
        except Exception:
            self._send_json({"ok": False, "error": "internal error"}, 500)

    def _handle_post(self) -> None:
        path = self.path.split("?")[0]
        content_type = (self.headers.get("Content-Type") or "").split(";", 1)[0].strip().lower()
        origin = self.headers.get("Origin")
        origin_ok = not origin or re.fullmatch(r"https?://(?:127\.0\.0\.1|localhost)(?::[0-9]+)?", origin)
        if content_type != "application/json" or not origin_ok:
            self._send_json({"ok": False, "error": "json and local origin required"}, 415 if content_type != "application/json" else 403)
            return
        try:
            length = int(self.headers.get("Content-Length", "0"))
        except ValueError:
            length = -1
        if length > 128 * 1024:
            self._send_json({"ok": False, "error": "request too large"}, 413)
            return
        body = self._read_json(length) if length >= 0 else None
        if body is None:
            self._send_json({"ok": False, "error": "invalid json"}, 400)
            return

        eff = _effective_llm_cfg(self.headers)
        if path == "/api/agent/decide":
            res = call_ally_agent(
                str(body.get("trigger") or "auto"),
                str(body.get("text") or ""),
                body.get("state") if isinstance(body.get("state"), dict) else {},
                str(body.get("strategy") or "balanced"),
                body.get("memory") if isinstance(body.get("memory"), list) else [],
                str(body.get("prev_profile") or ""),
                cfg=eff,
            )
            res["ok"] = True
            self._send_json(res, 200)
            return

        if path == "/api/agent/enemy_director":
            res = call_enemy_director(body, cfg=eff)
            self._send_json(res, 200)
            return

        if path == "/api/agent/forge_options":
            res = call_forge_options(body, cfg=eff)
            self._send_json(res, 200)
            return

        if path == "/api/agent/test_connection":
            res = call_test_connection(cfg=eff)
            self._send_json(res, 200)
            return

        if path == "/api/agent/reflect":
            res = call_post_run_reflection(body, cfg=eff)
            self._send_json(res, 200)
            return

        if path == "/api/youkai/debate":
            res = call_youkai_debate(body, cfg=eff)
            self._send_json(res, 200)
            return

        if path == "/api/tts/speak":
            text = str(body.get("text") or "").strip()
            role = str(body.get("role") or "youkai")
            if not text:
                self._send_json({"ok": False, "error": "empty text"}, 400)
                return
            ok, audio_bytes, msg = synthesize_doubao_tts(text, role)
            if ok:
                self.send_response(200)
                self.send_header("Content-Type", "audio/mpeg")
                self.send_header("Content-Length", str(len(audio_bytes)))
                self.end_headers()
                self.wfile.write(audio_bytes)
                return
            if msg not in ("missing_doubao_credentials", "speaker_not_configured"):
                msg = "tts_unavailable"
            self._send_json({"ok": False, "reason": msg}, 200)
            return

        self._send_json({"ok": False, "error": "not found"}, 404)


class ReusableThreadingHTTPServer(ThreadingHTTPServer):
    # Windows SO_REUSEADDR permits two live servers to bind the same port.
    allow_reuse_address = False


PERF_PORT = 8799


def _port_listening(port: int) -> bool:
    try:
        with socket.create_connection(("127.0.0.1", port), timeout=0.3):
            return True
    except OSError:
        return False


def start_perf_monitor(game_port: int) -> None:
    """启动游戏时顺带在独立的最小化窗口里启动后台性能监测（tools/perf_monitor.py）。
    - 已有监测在运行（8799 端口在监听）则不重复启动
    - 监测程序发现游戏服务器关闭后会自动写汇总并退出
    - 关闭方式：启动参数加 --no-perf，或设置环境变量 FAIRY_PERF=0
    """
    if os.name != "nt":
        return
    script = ROOT_DIR / "tools" / "perf_monitor.py"
    if not script.exists() or _port_listening(PERF_PORT):
        return
    exe = pathlib.Path(sys.executable)
    if exe.name.lower() == "pythonw.exe" and (exe.parent / "python.exe").exists():
        exe = exe.parent / "python.exe"
    try:
        si = subprocess.STARTUPINFO()
        si.dwFlags |= subprocess.STARTF_USESHOWWINDOW
        si.wShowWindow = 7  # SW_SHOWMINNOACTIVE：最小化且不抢焦点
        subprocess.Popen(
            [str(exe), str(script), "--auto", "--watch-port", str(game_port)],
            cwd=str(ROOT_DIR),
            creationflags=subprocess.CREATE_NEW_CONSOLE,
            startupinfo=si,
            close_fds=True,
        )
        print(f"[FairySeal 3D] Performance monitor started (minimized window, logs -> perf_logs/)", flush=True)
    except Exception as e:  # 监测失败绝不影响游戏启动
        print(f"[FairySeal 3D] Performance monitor not started: {e}", flush=True)


def main() -> None:
    if sys.stdout is None:
        sys.stdout = open(os.devnull, "w", encoding="utf-8")
    if sys.stderr is None:
        sys.stderr = open(os.devnull, "w", encoding="utf-8")
    base_port = 8765
    auto_open = False
    open_path = "/"
    args = sys.argv[1:]
    perf_enabled = "--no-perf" not in args and os.environ.get("FAIRY_PERF", "1") != "0"
    for i, arg in enumerate(args):
        if arg == "--open":
            auto_open = True
        elif arg.startswith("--path="):
            open_path = arg.split("=", 1)[1] or "/"
            auto_open = True
        elif arg.isdigit():
            base_port = int(arg)

    server = None
    bound_port = base_port
    for p in range(base_port, base_port + 15):
        try:
            server = ReusableThreadingHTTPServer(("127.0.0.1", p), FairyServerHandler)
            bound_port = p
            break
        except OSError:
            continue

    if server is None:
        print(f"[FairySeal 3D] ERROR: Ports {base_port}-{base_port + 14} are all in use.")
        sys.exit(1)

    url = f"http://127.0.0.1:{bound_port}{open_path}"
    mode = f"Dual-DeepSeek ({LLM_CFG['model']})" if LLM_CFG["api_key"] else "Dual-Local Tactical Engine"
    print(f"[FairySeal 3D] Running at {url} | {mode}", flush=True)
    # 只在「打开游戏本体」时自动启动性能监测（展演页 / PV / 自动化检查都不启动）
    path_only = open_path.split("?", 1)[0]
    if auto_open and perf_enabled and path_only in ("/", "/index.html"):
        start_perf_monitor(bound_port)
    if auto_open:
        threading.Timer(0.35, lambda: webbrowser.open(url)).start()
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
