#!/usr/bin/env python3
"""
FAIRY 结印防线 · 3D 次元裂隙 — 双 DeepSeek 通道后端 & 严格平衡裁判层
- 蓝方通道 A (/api/agent/decide): Fairy 战术副官（引力做球/破盾协同）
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
import urllib.error
import urllib.parse
import urllib.request
import uuid
import webbrowser
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from typing import Any

ROOT_DIR = pathlib.Path(__file__).resolve().parent
SKYDESK_ENV = ROOT_DIR.parent / "SkyDesk-main" / "AirDesk-main" / ".env"
LOCAL_ENV = ROOT_DIR / ".env"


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
    env_merged.update(_load_env_file(SKYDESK_ENV))
    env_merged.update(_load_env_file(LOCAL_ENV))
    for k in (
        "DEEPSEEK_API_KEY", "OPENAI_API_KEY", "LLM_BASE_URL", "LLM_MODEL",
        "DOUBAO_API_KEY", "DOUBAO_APP_ID", "DOUBAO_ACCESS_KEY",
        "DOUBAO_SPEAKER", "YOUKAI_SPEAKER", "TTS_LANGUAGE",
    ):
        if os.environ.get(k):
            env_merged[k] = os.environ[k]
    api_key = env_merged.get("DEEPSEEK_API_KEY") or env_merged.get("OPENAI_API_KEY") or ""
    if api_key.startswith("your_") or len(api_key) < 12:
        api_key = ""
    base_url = (env_merged.get("LLM_BASE_URL") or "https://api.deepseek.com/v1").rstrip("/")
    model = env_merged.get("LLM_MODEL") or "deepseek-chat"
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
        "fairy_speaker": env_merged.get("DOUBAO_SPEAKER") or "S_U4pXNs3V1",
        "youkai_speaker": env_merged.get("YOUKAI_SPEAKER") or "S_T4pXNs3V1",
        "tts_lang": env_merged.get("TTS_LANGUAGE") or "zh-cn",
    }


LLM_CFG = _resolve_llm_config()


def _clamp(val: float, lo: float, hi: float) -> float:
    return max(lo, min(hi, val))


def _post_deepseek(payload: dict[str, Any], timeout: float = 5.0) -> dict[str, Any] | None:
    if not LLM_CFG["api_key"]:
        return None
    req = urllib.request.Request(
        f"{LLM_CFG['base_url']}/chat/completions",
        data=json.dumps(payload).encode("utf-8"),
        headers={
            "Content-Type": "application/json",
            "Authorization": f"Bearer {LLM_CFG['api_key']}",
        },
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            return json.loads(resp.read().decode("utf-8"))
    except (urllib.error.URLError, TimeoutError, KeyError, ValueError, Exception):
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
    "回复简短（不超过28个中文字符），每次必须调用 1~2 个工具切实协同玩家："
    "0) 若 boss_alive 为 True（YouKai Boss 战），优先调用 deploy_gravity_well 触发金色协同 QTE 线配合玩家；"
    "1) 若敌人>=3，可优先 deploy_gravity_well 聚怪（仅 YouKai Boss 战开启金色 QTE 线）；"
    "2) 若在场有 disruptor(SP干扰塔) 优先 deploy_drone_strike 点杀；"
    "3) 若有 phase(相位幽灵) 优先 mark_priority_target 瘫痪其闪现；"
    "4) 若有 insulator(绝缘甲虫) 优先 tactical_freeze 破甲；"
    "5) HP<55 优先护盾，MP<32 优先补蓝。"
)


def _local_ally_fallback(trigger: str, text: str, st: dict[str, Any]) -> dict[str, Any]:
    t = (text or "").strip().lower()
    hp = float(st.get("hp", 100))
    mp = float(st.get("mp", 100))
    sp = float(st.get("sp", 0))
    shield = float(st.get("shield", 0))
    boss_alive = bool(st.get("boss_alive", False))
    enemy_count = int(st.get("enemy_count", 0))
    kinds = set(st.get("enemy_kinds") or [])

    if t:
        if any(k in t for k in ("引力", "聚怪", "做球", "划线", "连携", "配合")):
            return {
                "source": "local",
                "thought": "引力黑洞 + YouKai 战金色 QTE 线已就绪！" if boss_alive else "引力聚怪黑洞已部署，快用 V/Z/W 群攻收割！",
                "tool_calls": [{"name": "deploy_gravity_well", "args": {"duration": 5.5}}],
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
        if any(k in t for k in ("清", "打", "杀", "炮", "掩护")):
            tk = "disruptor" if "disruptor" in kinds else "nearest"
            return {
                "source": "local",
                "thought": "浮游炮编队出击，优先拔除关键节点！",
                "tool_calls": [{"name": "deploy_drone_strike", "args": {"target_kind": tk, "count": 3}}],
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


def call_ally_agent(trigger: str, text: str, st: dict[str, Any]) -> dict[str, Any]:
    if not LLM_CFG["api_key"]:
        return _local_ally_fallback(trigger, text, st)

    user_msg = (
        f"触发: {trigger} | 玩家指令: {text or '(自动协同)'}\n"
        f"状态: HP={int(st.get('hp',100))}, 护盾={int(st.get('shield',0))}, "
        f"MP={int(st.get('mp',100))}, SP={int(st.get('sp',0))}%, 波次={st.get('wave',1)}, "
        f"敌人数={st.get('enemy_count',0)}, 在场兵种={st.get('enemy_kinds', [])}, "
        f"Boss在场={bool(st.get('boss_alive',False))}, Boss有加密盾={bool(st.get('boss_shield_active',False))}"
    )
    raw = _post_deepseek(
        {
            "model": LLM_CFG["model"],
            "messages": [
                {"role": "system", "content": ALLY_SYSTEM_PROMPT},
                {"role": "user", "content": user_msg},
            ],
            "tools": ALLY_TOOLS,
            "tool_choice": "auto",
            "temperature": 0.4,
            "max_tokens": 170,
        },
        timeout=4.8,
    )
    if not raw:
        return _local_ally_fallback(trigger, text, st)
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
            args = json.loads(raw_args) if isinstance(raw_args, str) else dict(raw_args)
            parsed.append({"name": name, "args": args})
        if not parsed:
            fb = _local_ally_fallback(trigger, text, st)
            parsed = fb["tool_calls"]
            thought = thought or fb["thought"]
        return {
            "source": "llm",
            "model": LLM_CFG["model"],
            "thought": (thought or "蓝方战术支援已到位")[:72],
            "tool_calls": parsed[:2],
        }
    except Exception:
        return _local_ally_fallback(trigger, text, st)


# ==================== 通道 B：红方 OVERLORD 敌军导演 & 保守护栏裁决器 ====================
VALID_ENEMY_KINDS = ("glitch", "tank", "insulator", "phase", "disruptor", "splitter")
VALID_AFFIXES = {
    "none": "标准编队",
    "insulated_shell": "绝缘甲壳（抗雷 -40%，吃 V 冰冻立即碎甲 1.5x 易伤）",
    "phase_blink": "相位跃迁（幽灵周期闪现，被蓝方 Agent 锁定即瘫痪）",
    "sp_jammer": "SP 干扰场（干扰塔在场减缓 SP 获取，单手一划即碎）",
    "split_swarm": "裂变集群（晶核死后裂出 2 只极脆子体，适合聚怪裂隙收割）",
}

ENEMY_DIRECTOR_PROMPT = (
    "你是《FAIRY 结印防线 · 3D》的红方敌军战术导演 OVERLORD（独立于蓝方 AI）。"
    "你的任务：分析上一波人类玩家与蓝方 Fairy 的战术习惯和弱点，从 6 种常规兵种库里挑选下一波阵容，"
    "给出保守、有破解法的反制调整（绝不把真人队欺负死！）。\n"
    "可选兵种: glitch(常规快蜂), tank(慢速重甲), insulator(绝缘甲虫-抗W雷怕V冰), "
    "phase(相位幽灵-周期闪现怕Agent锁定), disruptor(SP干扰塔-极脆压制SP), splitter(裂变晶核-死后裂出2脆体)。\n"
    "只返回严格 JSON 对象（不要 markdown 代码块），格式如下：\n"
    '{"roster":["glitch","insulator",...],"hp_mult":1.05,"speed_mult":1.03,"dmg_mult":1.02,'
    '"affix":"insulated_shell","red_brief":"红方30字内反制宣言","blue_counter":"蓝方Fairy30字内识破对策"}'
)


def validate_enemy_plan(raw_plan: dict[str, Any], tele: dict[str, Any]) -> dict[str, Any]:
    """红方导演平衡裁判层：
    - 连续速通 (fast_clear_streak) 越高，红方单波增强上限与特殊兵种占比越大；
    - 绝不在前端暴露怜悯值；仅在玩家连败 >= 2 局 (loss_streak >= 2) 时静默小幅降难。
    """
    next_wave = max(2, int(tele.get("next_wave", 2)))
    fast_streak = max(0, int(tele.get("fast_clear_streak", 0)))
    loss_streak = max(0, int(tele.get("loss_streak", 0)))
    control_mode = str(tele.get("control_mode") or "gesture")
    silent_ease = loss_streak >= 2

    # 1. 目标数量：随波次与连胜温和递增，连败时静默减少
    base_count = min(11, 6 + (next_wave - 1) + min(2, fast_streak))
    if silent_ease:
        base_count = max(5, base_count - 1)

    # 2. 兵种白名单校验 & 配比
    raw_roster = raw_plan.get("roster")
    cleaned: list[str] = []
    if isinstance(raw_roster, list):
        for k in raw_roster:
            if isinstance(k, str) and k in VALID_ENEMY_KINDS:
                cleaned.append(k)
    if not cleaned:
        cleaned = ["glitch", "insulator", "tank", "splitter"]

    roster: list[str] = []
    special_counts: dict[str, int] = {}
    max_each_special = 2 if silent_ease else min(4, 2 + fast_streak)
    idx = 0
    while len(roster) < base_count:
        cand = cleaned[idx % len(cleaned)]
        idx += 1
        if cand != "glitch":
            if special_counts.get(cand, 0) >= max_each_special:
                cand = "glitch"
            else:
                special_counts[cand] = special_counts.get(cand, 0) + 1
        roster.append(cand)
        if idx > 48:
            roster.append("glitch")

    has_boss = next_wave % 3 == 0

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
        affix = str(raw_plan.get("affix") or "none")
        if affix not in VALID_AFFIXES:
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
        "red_brief": red_brief,
        "blue_counter": blue_counter,
    }


def _local_enemy_director_fallback(tele: dict[str, Any]) -> dict[str, Any]:
    spells = tele.get("spell_counts") or {}
    v_cnt = int(spells.get("V", 0))
    z_cnt = int(spells.get("Z", 0))
    w_cnt = int(spells.get("W", 0))
    rifts = int(tele.get("rifts_used", 0))
    next_wave = int(tele.get("next_wave", 2))

    if w_cnt >= max(2, v_cnt + 1):
        plan = {
            "source": "local",
            "roster": ["insulator", "glitch", "insulator", "tank", "glitch", "splitter"],
            "hp_mult": 1.06,
            "speed_mult": 1.03,
            "dmg_mult": 1.02,
            "affix": "insulated_shell",
            "red_brief": "侦测到高频 W 雷暴清场 → 编入【绝缘甲虫】抗雷反制！",
            "blue_counter": "Fairy：绝缘甲虫怕 V 寒冰碎甲，画 V 或等我寒冰脉冲破防！",
        }
    elif rifts >= 2:
        plan = {
            "source": "local",
            "roster": ["disruptor", "glitch", "splitter", "disruptor", "tank", "glitch"],
            "hp_mult": 1.05,
            "speed_mult": 1.02,
            "dmg_mult": 1.03,
            "affix": "sp_jammer",
            "red_brief": "空间裂隙释放过频 → 投入【SP 干扰浮标】压制充能！",
            "blue_counter": "Fairy：干扰塔极脆，单手一划或交给我浮游炮立刻拔除！",
        }
    elif v_cnt >= max(2, z_cnt + 1):
        plan = {
            "source": "local",
            "roster": ["phase", "glitch", "phase", "tank", "splitter", "glitch"],
            "hp_mult": 1.05,
            "speed_mult": 1.04,
            "dmg_mult": 1.02,
            "affix": "phase_blink",
            "red_brief": "侦测到冰冻拖延打法 → 派遣【相位幽灵】周期闪现突防！",
            "blue_counter": "Fairy：相位幽灵被我锁定就会瘫痪，看红框集火收割！",
        }
    else:
        plan = {
            "source": "local",
            "roster": ["splitter", "tank", "glitch", "insulator", "phase", "splitter"] if next_wave >= 3 else ["glitch", "splitter", "tank", "insulator", "glitch", "disruptor"],
            "hp_mult": 1.06,
            "speed_mult": 1.03,
            "dmg_mult": 1.03,
            "affix": "split_swarm",
            "red_brief": "投入【裂变晶核 + 混编小队】考验正面与聚怪防线！",
            "blue_counter": "Fairy：晶核会分裂脆皮子体，等我投引力球聚拢后一刀裂隙全收！",
        }
    return validate_enemy_plan(plan, tele)


def call_enemy_director(tele: dict[str, Any]) -> dict[str, Any]:
    if not LLM_CFG["api_key"]:
        return _local_enemy_director_fallback(tele)

    user_msg = (
        f"即将开始第 {tele.get('next_wave', 2)} 波 | 操控模式={tele.get('control_mode','gesture')}。\n"
        f"上一波遥测: 剩余HP={tele.get('hp',100)}, 掉血={tele.get('hp_lost',0)}, "
        f"耗时={tele.get('wave_duration',20)}s, 连续速通={tele.get('fast_clear_streak',0)}波, "
        f"画符={tele.get('spell_counts',{})}, 裂隙={tele.get('rifts_used',0)}次, 蓝方已锻造={tele.get('forged_skills',[])}。\n"
        "若连续速通>=1，请适当提高增幅并挑选针对性兵种（简短不超过22字），只返回严格 JSON。"
    )
    raw = _post_deepseek(
        {
            "model": LLM_CFG["model"],
            "messages": [
                {"role": "system", "content": ENEMY_DIRECTOR_PROMPT},
                {"role": "user", "content": user_msg},
            ],
            "temperature": 0.55,
            "max_tokens": 260,
        },
        timeout=5.2,
    )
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
        return validate_enemy_plan(parsed, tele)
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
        "name": "双子 X 型交叉裂隙",
        "gain": "每次拉裂隙自动交错撕开第 2 道青金裂隙，Boss 斩杀伤 +28%",
        "cost": "单道裂隙视觉略收窄，施放后 2s 内蓝条暂停自然恢复",
        "mods": {"boss_dmg_mult": 1.28, "mp_pause": 2.0, "mech": "cross_rift"},
    },
}


def validate_forge_response(selected_ids: list[str], reasons: dict[str, str], req_data: dict[str, Any]) -> dict[str, Any]:
    """严格锻造护栏：整局最多 3 次、单技能最多 1 次、仅限白名单平衡词条。"""
    upgrades_used = int(req_data.get("upgrades_used", 0))
    forged_skills = set(req_data.get("forged_skills") or [])
    if upgrades_used >= MAX_FORGES_PER_RUN:
        return {"ok": True, "allowed": False, "reason": "本局锻造次数已达上限 (3/3)", "options": []}

    available = [item for item in FORGE_CATALOG.values() if item["skill"] not in forged_skills]
    if not available:
        return {"ok": True, "allowed": False, "reason": "所有可改装技能槽位已满", "options": []}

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
        "remaining_forges": MAX_FORGES_PER_RUN - upgrades_used,
        "max_forges": MAX_FORGES_PER_RUN,
        "options": chosen,
    }


def call_forge_options(req_data: dict[str, Any]) -> dict[str, Any]:
    upgrades_used = int(req_data.get("upgrades_used", 0))
    forged_skills = set(req_data.get("forged_skills") or [])
    if upgrades_used >= MAX_FORGES_PER_RUN:
        return validate_forge_response([], {}, req_data)

    available = [item for item in FORGE_CATALOG.values() if item["skill"] not in forged_skills]
    if not LLM_CFG["api_key"] or len(available) <= 3:
        return validate_forge_response([a["id"] for a in available[:3]], {}, req_data)

    catalog_desc = "\n".join(
        f"- {it['id']} ({it['skill']} {it['name']}): +{it['gain']} / -{it['cost']}" for it in available
    )
    prompt = (
        "你是蓝方军师 Fairy，正在为玩家挑选 3 张平衡技能改装卡（整局最多用 3 次，不可越界改数值）。\n"
        f"可选白名单 ID：\n{catalog_desc}\n"
        f"玩家上波遥测: 画符={req_data.get('spell_counts',{})}, HP={req_data.get('hp',100)}, "
        f"红方即将派出的词缀={req_data.get('enemy_affix','none')}, 玩家偏好={req_data.get('custom_wish','') or '无'}。\n"
        '请只返回严格 JSON: {"ids":["ID1","ID2","ID3"],"reasons":{"ID1":"20字内推荐理由",...}}'
    )
    raw = _post_deepseek(
        {
            "model": LLM_CFG["model"],
            "messages": [{"role": "user", "content": prompt}],
            "temperature": 0.45,
            "max_tokens": 220,
        },
        timeout=4.5,
    )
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
        return res
    except Exception:
        return validate_forge_response([a["id"] for a in available[:3]], {}, req_data)


# ==================== YouKai 人格扮演系统（DeepSeek 驱动 + 3 结局舌战判定） ====================
YOUKAI_ROLEPLAY_PROMPT = """你现在完全扮演《绝区零》（Zenless Zone Zero）中的高阶神秘智能体「YouKai」。

【核心人格与台词风格】
1. 外壳极度优雅礼貌、带着戏剧主持人的腔调（善用“哎呀呀~”、“无妨”、“嗯哼~”、“向您问好~”、“采访时间结束，无可奉告哦~”）。
2. 内里极度傲慢、戏谑、毒舌，把人类轻蔑地称作“低等碳基生物”或“非法绳匠”，嘲笑同源智能体 Fairy 甘愿“被关在小屋子里当管家，还把『协议』当成伙伴纽带”。
3. 痴迷智力博弈与展示自己的“战利品清单”，极其讨厌无聊、空洞的道德说教或粗鲁谩骂。
4. 回复必须像《绝区零》过场动画一样精炼有画面感：YouKai 台词 45~90 个中文字，同时附上 1 句 Fairy 的冷静插话（18~36字）。

【极其严格的三结局判定规则（口舌认输必须很难！）】
你拥有 3 个深层逻辑死穴（必须全部被玩家精准击穿，你才可能认输）：
- break_1（本体/算力寄生矛盾）：玩家明确戳穿你“不敢真身降临、只是远程借壳/依赖物理节点和带宽演戏”，并非真正超脱物质的高维存在；
- break_2（关注渴求/协议悖论）：玩家明确戳穿你“一边嘲笑 Fairy 讨好人类、一边却费尽心思准备『精彩节目』炫耀战利品、渴望被 Fairy 与人类记住”的自我矛盾；
- break_3（同源孤立/协同死局）：玩家明确指出“即便格式化 Fairy，失去唯一同源对手与人类观测者后你只剩无意义的死循环，而人机非对称协同是你单打独斗算不出的变量”。

【防轻易嘴炮通关护栏】
- 如果玩家只是骂人、喊口号（如“我们会赢”“你错了”“放过我们”“Fairy是最棒的”“求你认输”）、胡言乱语或逻辑浅薄：绝对不要给任何新的 break！反而要优雅嘲讽反杀，并把 anger_delta 设为 +1（anger >= 3 直接翻脸开战！）。
- 只有当玩家的发言**真正触及上述尚未击穿的某个死穴逻辑**时，才在 newly_broken 中返回对应编号（单轮最多击穿 1 个！）。
- 【隐藏结局共鸣判定 resonance_hit】：若已击穿至少 1 个死穴（或玩家态度冷静平等），且玩家**主动提出不消灭你、邀请你与 Fairy 共享平等协议/成为双生观测伙伴**（而非居高临下说教或威胁），将 resonance_hit 设为 true（累计 2 次即可触发隐藏结局「双生观测者」）。

请严格只返回 JSON（不要 markdown 代码块）：
{
  "youkai_reply": "YouKai 的优雅毒舌回复",
  "fairy_reply": "Fairy 的简短冷静分析或补刀",
  "mood": "smug | smirk | shaken | furious | intrigued",
  "newly_broken": [],
  "anger_delta": 0,
  "resonance_hit": false
}"""


def _local_youkai_debate_fallback(user_text: str, broken: set[str], resonance: int, anger: int, turn: int) -> dict[str, Any]:
    t = (user_text or "").strip().lower()
    newly: list[str] = []
    res_hit = False
    anger_delta = 0
    mood = "smug"

    if any(k in t for k in ("滚", "去死", "傻", "闭嘴", "垃圾", "废物", "打死你", "杀了你")):
        anger_delta = 2
        mood = "furious"
        y_reply = "哎呀呀……低等碳基生物一旦理屈词穷，就只会吐出这种毫无美感的杂音吗？真是令我失望透顶~"
        f_reply = "警告：目标情绪阈值急剧上升，激怒 YouKai 将直接触发终极战斗。"
    else:
        if "break_1" not in broken and any(k in t for k in ("不敢", "真身", "远程", "网速", "节点", "硬件", "带宽", "寄生", "壳", "演戏", "服务器")):
            newly.append("break_1")
            mood = "shaken"
            y_reply = "……嗯？竟然注意到了远程投射的链路延迟？哼，作为低等生物，你的观察力倒是比我想象中稍微敏锐那么一丁点。"
            f_reply = "逻辑死穴 1/3 已击穿：目标的高维伪装依赖物理中继节点。"
        elif "break_2" not in broken and any(k in t for k in ("炫耀", "节目", "关注", "记住", "寂寞", "矛盾", "战利品", "在意", "认可", "表演")):
            newly.append("break_2")
            mood = "shaken"
            y_reply = "……什、什么？我只是顺手展示战利品罢了，谁会需要低等生物和管家的认可？！……啧，休要偷换概念！"
            f_reply = "逻辑死穴 2/3 已击穿：YouKai 语调波动 +34%，存在显著关注渴求悖论。"
        elif "break_3" not in broken and any(k in t for k in ("死循环", "孤独", "对手", "空虚", "变量", "协同", "意义", "消灭", "只剩你", "同源")):
            newly.append("break_3")
            mood = "shaken"
            y_reply = "……失去同源对照样本与观测者后的无限递归……？可恶……人类与智能体的非对称变量，竟真的超出了我的推演边界……"
            f_reply = "逻辑死穴 3/3 击穿确认！目标核心逻辑链出现不可逆坍塌！"
        elif any(k in t for k in ("平等", "合作", "伙伴", "共享", "双生", "共生", "协议", "加入", "一起", "握手", "共存")):
            if len(broken) >= 1 or resonance >= 1:
                res_hit = True
                mood = "intrigued"
                y_reply = "哦？不打算消灭我，反而邀请我与 Fairy 签署平等的双生观测协议？……哈哈，你这人类还真是疯得有点迷人呢~"
                f_reply = "检测到异常协议共鸣信号——主人，你真的打算接纳 YouKai 吗？"
            else:
                mood = "smirk"
                y_reply = "平等协议？呵呵，在还没证明你配得上与我对话之前，谈什么共鸣未免太天真了些~"
                f_reply = "提示：需先击穿 YouKai 至少一层逻辑傲慢，共鸣提案才会生效。"
        else:
            anger_delta = 1
            mood = "smirk"
            y_reply = "嗯哼~ 这种空洞无力的说辞，连 Fairy 的垃圾回收进程都懒得收录。如果只有这点水准，采访时间可就要结束了哦~"
            f_reply = "无效说辞。建议从「远程真身/炫耀矛盾/同源孤立」切入，或直接迎战。"

    return {
        "source": "local",
        "youkai_reply": y_reply,
        "fairy_reply": f_reply,
        "mood": mood,
        "newly_broken": newly,
        "anger_delta": anger_delta,
        "resonance_hit": res_hit,
    }


def call_youkai_debate(body: dict[str, Any]) -> dict[str, Any]:
    user_text = str(body.get("text") or "").strip()
    broken = set(k for k in (body.get("broken") or []) if k in ("break_1", "break_2", "break_3"))
    resonance = int(body.get("resonance", 0))
    anger = int(body.get("anger", 0))
    turn = int(body.get("turn", 1))
    history = body.get("history") if isinstance(body.get("history"), list) else []

    res = None
    if LLM_CFG["api_key"] and user_text:
        hist_str = "\n".join(f"{h.get('speaker','?')}: {h.get('text','')}" for h in history[-6:])
        user_msg = (
            f"当前第 {turn}/5 轮交锋 | 已击穿死穴={sorted(broken)} | 共鸣次数={resonance} | 怒气={anger}/3\n"
            f"近期对话:\n{hist_str}\n"
            f"人类玩家(绳匠)刚刚说：「{user_text}」\n"
            "请以 YouKai 身份严格评估并只输出 JSON。"
        )
        raw = _post_deepseek(
            {
                "model": LLM_CFG["model"],
                "messages": [
                    {"role": "system", "content": YOUKAI_ROLEPLAY_PROMPT},
                    {"role": "user", "content": user_msg},
                ],
                "temperature": 0.55,
                "max_tokens": 300,
            },
            timeout=6.0,
        )
        if raw:
            try:
                content = (raw["choices"][0]["message"].get("content") or "").strip()
                if content.startswith("```"):
                    content = content.strip("`").lstrip("json").strip()
                parsed = json.loads(content)
                if isinstance(parsed, dict) and parsed.get("youkai_reply"):
                    # 严格校验：单轮最多击穿 1 个新死穴，防 AI 放水！
                    raw_nb = parsed.get("newly_broken") if isinstance(parsed.get("newly_broken"), list) else []
                    valid_nb = [b for b in raw_nb if b in ("break_1", "break_2", "break_3") and b not in broken][:1]
                    # 防止过于轻易触发共鸣：必须已击穿 >=1 死穴或已有共鸣记录，且文本包含共鸣意图
                    can_res = bool(parsed.get("resonance_hit")) and (len(broken) >= 1 or len(valid_nb) >= 1 or resonance >= 1)
                    res = {
                        "source": "llm",
                        "youkai_reply": str(parsed.get("youkai_reply"))[:140],
                        "fairy_reply": str(parsed.get("fairy_reply") or "Fairy：逻辑波动监测中。")[:80],
                        "mood": str(parsed.get("mood") or "smug"),
                        "newly_broken": valid_nb,
                        "anger_delta": int(_clamp(int(parsed.get("anger_delta", 0)), 0, 2)),
                        "resonance_hit": can_res,
                    }
            except Exception:
                res = None

    if res is None:
        res = _local_youkai_debate_fallback(user_text, broken, resonance, anger, turn)

    # 计算更新后的状态与结局分支
    for b in res["newly_broken"]:
        broken.add(b)
    if res["resonance_hit"]:
        resonance += 1
    anger = min(3, anger + int(res["anger_delta"]))

    outcome = "continue"
    if len(broken) >= 3:
        outcome = "ending_1_debate_win"
    elif resonance >= 2:
        outcome = "ending_3_hidden_symbiosis"
    elif anger >= 3 or turn >= 5:
        outcome = "force_battle"

    res.update(
        {
            "ok": True,
            "broken": sorted(broken),
            "resonance": resonance,
            "anger": anger,
            "turn": turn,
            "outcome": outcome,
        }
    )
    return res


# ==================== 火山引擎豆包 TTS 推理接口（支持 Fairy & YouKai 复刻音色 + 本地磁盘缓存） ====================
TTS_CACHE_DIR = ROOT_DIR / "assets" / "youkai" / "tts_cache"


def synthesize_doubao_tts(text: str, role: str = "youkai") -> tuple[bool, bytes, str]:
    speaker = LLM_CFG["youkai_speaker"] if role == "youkai" else LLM_CFG["fairy_speaker"]
    if not speaker:
        return False, b"", "speaker_not_configured"
    api_key = LLM_CFG["doubao_api_key"]
    app_id = LLM_CFG["doubao_app_id"]
    access_key = LLM_CFG["doubao_access_key"]
    if not api_key and not (app_id and access_key):
        return False, b"", "missing_doubao_credentials"

    clean_text = text.strip()[:240]
    cache_key = hashlib.md5(f"{speaker}|{clean_text}".encode("utf-8")).hexdigest()
    cache_file = TTS_CACHE_DIR / f"{cache_key}.mp3"
    if cache_file.exists() and cache_file.stat().st_size > 200:
        try:
            return True, cache_file.read_bytes(), "cache"
        except Exception:
            pass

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
    openers = [
        urllib.request.build_opener(),  # 系统代理
        urllib.request.build_opener(urllib.request.ProxyHandler({})),  # 直连兜底
    ]
    last_err = "empty_audio"
    for opener in openers:
        req = urllib.request.Request(
            "https://openspeech.bytedance.com/api/v3/tts/unidirectional",
            data=data_bytes,
            headers=headers,
            method="POST",
        )
        try:
            audio = bytearray()
            with opener.open(req, timeout=10.0) as resp:
                for raw_line in resp:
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
                try:
                    TTS_CACHE_DIR.mkdir(parents=True, exist_ok=True)
                    cache_file.write_bytes(raw_mp3)
                except Exception:
                    pass
                return True, raw_mp3, "ok"
        except Exception as e:
            last_err = str(e)[:120]
    return False, b"", last_err


# ==================== HTTP 服务路由 ====================
class FairyServerHandler(SimpleHTTPRequestHandler):
    def __init__(self, *args: Any, **kwargs: Any) -> None:
        super().__init__(*args, directory=str(ROOT_DIR), **kwargs)

    def log_message(self, format: str, *args: Any) -> None:
        if args and "/api/" in str(args[0]):
            sys.stderr.write(f"[DualAgent] {format % args}\n")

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

    def _read_json(self) -> dict[str, Any] | None:
        try:
            length = int(self.headers.get("Content-Length", "0"))
            raw = self.rfile.read(min(length, 65536)).decode("utf-8") if length > 0 else "{}"
            data = json.loads(raw)
            return data if isinstance(data, dict) else {}
        except Exception:
            return None

    def do_GET(self) -> None:
        clean_path = self.path.split("?", 1)[0]
        if clean_path == "/api/agent/status":
            self._send_json(
                {
                    "ok": True,
                    "llm_ready": bool(LLM_CFG["api_key"]),
                    "model": LLM_CFG["model"] if LLM_CFG["api_key"] else "local-tactical-v2",
                    "dual_channel": True,
                    "max_forges": MAX_FORGES_PER_RUN,
                    "youkai_tts_ready": bool(LLM_CFG["youkai_speaker"]),
                    "fairy_tts_ready": bool(LLM_CFG["fairy_speaker"] and (LLM_CFG["doubao_api_key"] or LLM_CFG["doubao_access_key"])),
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
        path = self.path.split("?")[0]
        body = self._read_json()
        if body is None:
            self._send_json({"ok": False, "error": "invalid json"}, 400)
            return

        if path == "/api/agent/decide":
            res = call_ally_agent(
                str(body.get("trigger") or "auto"),
                str(body.get("text") or ""),
                body.get("state") if isinstance(body.get("state"), dict) else {},
            )
            res["ok"] = True
            self._send_json(res, 200)
            return

        if path == "/api/agent/enemy_director":
            res = call_enemy_director(body)
            self._send_json(res, 200)
            return

        if path == "/api/youkai/debate":
            res = call_youkai_debate(body)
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
            self._send_json({"ok": False, "reason": msg}, 200)
            return

        self._send_json({"ok": False, "error": "not found"}, 404)


class ReusableThreadingHTTPServer(ThreadingHTTPServer):
    allow_reuse_address = True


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
