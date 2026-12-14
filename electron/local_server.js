const http = require("http");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

function loadDebateConfig(rootDir) {
  const candidates = [
    path.join(rootDir, "debate_config.json"),
    path.join(__dirname, "..", "debate_config.json"),
  ];
  for (const file of candidates) {
    try {
      const data = JSON.parse(fs.readFileSync(file, "utf8"));
      if (data && Array.isArray(data.intents)) return data;
    } catch (_) {}
  }
  return { version: 1, intents: [], classification: {}, choices: [], fallbacks: [], replies: {} };
}

let DEBATE_CONFIG = null;
const DEBATE_BREAKS = { probe_host: "break_1", probe_audience: "break_2", probe_isolation: "break_3" };
const DEBATE_MOODS = new Set(["smug", "smirk", "shaken", "furious", "intrigued"]);

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".wasm": "application/wasm",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".mp3": "audio/mpeg",
  ".wav": "audio/wav",
  ".mp4": "video/mp4",
};

function loadEnvFile(filePath) {
  const out = {};
  if (!filePath || !fs.existsSync(filePath)) return out;
  try {
    const lines = fs.readFileSync(filePath, "utf-8").split(/\r?\n/);
    for (const raw of lines) {
      const line = raw.trim();
      if (!line || line.startsWith("#") || !line.includes("=")) continue;
      const idx = line.indexOf("=");
      const k = line.slice(0, idx).trim();
      const v = line.slice(idx + 1).trim().replace(/^['"]|['"]$/g, "");
      if (k) out[k] = v;
    }
  } catch (_) {}
  return out;
}

function buildConfig(rootDir, userDataDir) {
  const candidates = process.env.FAIRY_IGNORE_DOTENV === "1" ? [] : [
    process.env.PORTABLE_EXECUTABLE_DIR ? path.join(process.env.PORTABLE_EXECUTABLE_DIR, ".env") : null,
    path.join(rootDir, ".env"),
    process.resourcesPath ? path.join(process.resourcesPath, ".env") : null,
    userDataDir ? path.join(userDataDir, ".env") : null,
    path.join(path.dirname(process.execPath), ".env"),
  ].filter(Boolean);

  let merged = {};
  for (const p of candidates) {
    merged = { ...merged, ...loadEnvFile(p) };
  }
  const get = (k, def = "") => Object.prototype.hasOwnProperty.call(process.env, k)
    ? process.env[k]
    : (merged[k] || def);
  const getAlias = (keys, def = "") => {
    for (const k of keys) {
      if (Object.prototype.hasOwnProperty.call(process.env, k)) return process.env[k];
      if (merged[k]) return merged[k];
    }
    return def;
  };

  const apiKey = get("DEEPSEEK_API_KEY");
  const doubaoKey = get("DOUBAO_API_KEY");
  return {
    apiKey: apiKey.startsWith("your_") || apiKey.length < 12 ? "" : apiKey,
    baseUrl: getAlias(["DEEPSEEK_BASE_URL", "LLM_BASE_URL"], "https://api.deepseek.com").replace(/\/+$/, ""),
    model: getAlias(["DEEPSEEK_MODEL", "LLM_MODEL"], "deepseek-flash"),
    doubaoApiKey: doubaoKey.startsWith("your_") ? "" : doubaoKey,
    doubaoAccessKey: get("DOUBAO_ACCESS_KEY"),
    doubaoAppId: get("DOUBAO_APP_ID"),
    doubaoResourceId: get("DOUBAO_RESOURCE_ID", "seed-icl-2.0"),
    doubaoModel: get("DOUBAO_TTS_MODEL", "seed-tts-2.0-standard"),
    fairySpeaker: getAlias(["FAIRY_SPEAKER", "DOUBAO_SPEAKER"], "S_U4pXNs3V1"),
    youkaiSpeaker: get("YOUKAI_SPEAKER", "S_T4pXNs3V1"),
  };
}

function normalizeCompletionsUrl(baseUrl) {
  const b = String(baseUrl || "https://api.deepseek.com").trim().replace(/\/+$/, "");
  if (b.endsWith("/chat/completions")) return b;
  if (b.endsWith("/v1")) return `${b}/chat/completions`;
  return `${b}/v1/chat/completions`;
}

function effectiveConfig(baseCfg, headers = {}) {
  const eff = {
    ...baseCfg,
    keySource: baseCfg.apiKey ? "env" : "local",
  };
  const hKey = String(headers["x-byok-api-key"] || "").trim();
  const hBase = String(headers["x-byok-base-url"] || "").trim().replace(/\/+$/, "");
  const hModel = String(headers["x-byok-model"] || "").trim();
  if (hKey && !hKey.startsWith("your_") && hKey.length >= 12) {
    eff.apiKey = hKey;
    eff.keySource = "byok";
  }
  if (hBase && (hBase.startsWith("https://") || hBase.startsWith("http://"))) {
    eff.baseUrl = hBase;
  }
  if (hModel) {
    eff.model = hModel.slice(0, 80);
  }
  return eff;
}

function extractUsage(raw) {
  const u = raw && typeof raw === "object" ? raw.usage : null;
  if (!u || typeof u !== "object") return null;
  const pt = Math.max(0, Math.trunc(Number(u.prompt_tokens || 0)));
  const ct = Math.max(0, Math.trunc(Number(u.completion_tokens || 0)));
  const tt = Math.max(pt + ct, Math.trunc(Number(u.total_tokens || 0)));
  return { prompt_tokens: pt, completion_tokens: ct, total_tokens: tt };
}

const ALLY_TOOLS = [
  {
    type: "function",
    function: {
      name: "deploy_gravity_well",
      description: "投下 3D 引力聚怪黑洞将敌人聚拢成团（仅 YouKai 终极 Boss 战期间附带金色协同 QTE 线）",
      parameters: { type: "object", properties: { duration: { type: "number", minimum: 4.0, maximum: 6.5 } } },
    },
  },
  {
    type: "function",
    function: {
      name: "deploy_drone_strike",
      description: "召唤 Fairy 浮游炮发射激光点杀指定类型或最近的怪物（最多3目标）",
      parameters: {
        type: "object",
        properties: {
          target_kind: { type: "string", enum: ["nearest", "boss", "disruptor", "phase", "insulator", "tank", "glitch"] },
          count: { type: "integer", minimum: 1, maximum: 3 },
        },
        required: ["target_kind"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "mark_priority_target",
      description: "锁定最危险目标套上 Agent 战术准星（2x 易伤，且瘫痪相位幽灵的闪现能力）",
      parameters: {
        type: "object",
        properties: {
          target_kind: { type: "string", enum: ["nearest", "boss", "phase", "disruptor", "insulator", "tank"] },
        },
        required: ["target_kind"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "supply_mp",
      description: "空投奥术充能包，立刻恢复玩家 MP 蓝条",
      parameters: { type: "object", properties: { amount: { type: "integer", minimum: 20, maximum: 45 } }, required: ["amount"] },
    },
  },
  {
    type: "function",
    function: {
      name: "overclock_sp",
      description: "次元共振过载，小幅充能玩家 SP 大招条（10~18%）",
      parameters: { type: "object", properties: { amount: { type: "integer", minimum: 10, maximum: 18 } }, required: ["amount"] },
    },
  },
  {
    type: "function",
    function: {
      name: "deploy_aegis_shield",
      description: "为核心部署紧急六棱护盾并微量修复核心完整性",
      parameters: {
        type: "object",
        properties: { shield: { type: "integer", minimum: 20, maximum: 40 }, heal: { type: "integer", minimum: 5, maximum: 16 } },
        required: ["shield"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "tactical_freeze",
      description: "释放战术寒冰脉冲，减速全场敌人并直接击碎绝缘甲虫护甲",
      parameters: { type: "object", properties: { duration: { type: "number", minimum: 2.0, maximum: 4.5 } } },
    },
  },
  {
    type: "function",
    function: {
      name: "cast_spell",
      description: "响应玩家语音或文字指令，施放 V(寒冰)/Z(陨星)/W(雷暴)/O(护盾)",
      parameters: { type: "object", properties: { glyph: { type: "string", enum: ["V", "Z", "W", "O"] } }, required: ["glyph"] },
    },
  },
  {
    type: "function",
    function: { name: "trigger_spatial_rift", description: "响应玩家指令释放终极空间裂隙大招（需 SP 满）", parameters: { type: "object", properties: {} } },
  },
];

const ALLY_SYSTEM_PROMPT =
  "你是《FAIRY 结印防线 · 3D》的蓝方 AI 战术副官 Fairy，正与人类玩家联手对抗红方 AI 导演 OVERLORD。" +
  "回复简短（不超过28个中文字符），务必参考玩家委派的战术方针、跨局记忆和最近工具真实战果反馈，每次调用 1~2 个工具切实协同玩家：" +
  "0) 若战术方针为 defend（保核求生），血/盾偏低优先 deploy_aegis_shield，其次 tactical_freeze；" +
  "   若为 overdrive（攒大做球），优先 deploy_gravity_well 聚怪 + overclock_sp / supply_mp；" +
  "   若为 snipe（专杀特化），优先 deploy_drone_strike 点杀干扰塔/高危怪 + mark_priority_target；" +
  "1) 若 boss_alive 为 True（YouKai Boss 战），优先 deploy_gravity_well 触发金色协同 QTE 线；" +
  "2) 若有 disruptor 优先 deploy_drone_strike 点杀；若有 phase 优先 mark_priority_target；" +
  "3) 若有 insulator 优先 tactical_freeze 破甲；HP<55 优先护盾，MP<32 优先补蓝。";

const ENEMY_LABELS = {
  glitch: "故障蜂",
  tank: "重甲蟹",
  insulator: "绝缘甲虫",
  phase: "相位幽灵",
  disruptor: "SP干扰塔",
  splitter: "裂变晶核",
};

const AFFIX_LABELS = {
  none: "⚔ 常规推进 · 全阵均衡",
  insulated_shell: "⚡ 绝缘甲壳 · 抗雷怕冰",
  phase_blink: "👻 相位跃迁 · 锁敌瘫痪",
  sp_jammer: "📡 SP干扰场 · 急斩浮标",
  split_swarm: "💠 裂变集群 · 聚怪全收",
};

const ENEMY_DIRECTOR_PROMPT =
  "你是《FAIRY 结印防线 · 3D》的红方敌军战术导演 OVERLORD（独立于蓝方 AI）。" +
  "你的任务：分析上一波人类玩家与蓝方 Fairy 的战术习惯和弱点，严格从本关允许兵种里挑选下一波阵容，给出保守、有破解法的反制调整（绝不把真人队欺负死！）。\n" +
  "全兵种参考: glitch(常规快蜂), tank(慢速重甲), insulator(绝缘甲虫-抗W雷怕V冰), phase(相位幽灵-周期闪现怕Agent锁定), disruptor(SP干扰塔-极脆压制SP), splitter(裂变晶核-死后裂出2脆体)。\n" +
  '只返回严格 JSON 对象（不要 markdown 代码块），格式：{"roster":["glitch","insulator",...],"hp_mult":1.05,"speed_mult":1.03,"dmg_mult":1.02,"affix":"insulated_shell","detected_habit":"22字内观测到的玩家习惯","red_brief":"红方30字内反制宣言","blue_counter":"蓝方Fairy30字内识破对策","fairy_plan":"28字内Fairy具体协同拆招计划"}';

function localAllyFallback(trigger, text, st = {}, strategy = "balanced") {
  const t = String(text || "").trim().toLowerCase();
  const hp = Number(st.hp ?? 100);
  const mp = Number(st.mp ?? 100);
  const sp = Number(st.sp ?? 0);
  const shield = Number(st.shield ?? 0);
  const bossAlive = Boolean(st.boss_alive);
  const enemyCount = Number(st.enemy_count ?? 0);
  const kinds = new Set(st.enemy_kinds || []);
  const strat = ["balanced", "defend", "overdrive", "snipe"].includes(strategy) ? strategy : "balanced";

  if (t) {
    if (/(引力|聚怪|做球|划线|连携|配合)/.test(t)) {
      return {
        source: "local",
        thought: bossAlive
          ? "引力黑洞 + YouKai 战金色 QTE 线已就绪！"
          : "引力聚怪黑洞已部署，快用 V/Z/W 群攻收割！",
        tool_calls: [{ name: "deploy_gravity_well", args: { duration: 5.5 } }],
      };
    }
    if (/(蓝|mp)/.test(t) && /(大招|sp|充能)/.test(t)) {
      return {
        source: "local",
        thought: "空投奥术蓝包并同步加速 SP 共振！",
        tool_calls: [
          { name: "supply_mp", args: { amount: 34 } },
          { name: "overclock_sp", args: { amount: 12 } },
        ],
      };
    }
    if (/(大招|裂隙|全屏|斩杀|撕裂|开大)/.test(t)) {
      if (sp >= 100) {
        return {
          source: "local",
          thought: "SP 满载，协同撕开空间裂隙！",
          tool_calls: [{ name: "trigger_spatial_rift", args: {} }],
        };
      }
      return {
        source: "local",
        thought: `SP 当前 ${Math.floor(sp)}%，强行共振过载充能！`,
        tool_calls: [{ name: "overclock_sp", args: { amount: 16 } }],
      };
    }
    if (/(冰|冻|破甲|绝缘)/.test(t)) {
      return {
        source: "local",
        thought: "战术寒冰脉冲展开，击碎绝缘护甲！",
        tool_calls: [{ name: "tactical_freeze", args: { duration: 3.5 } }],
      };
    }
    if (/(陨星|火|爆|轰|z)/.test(t)) {
      return {
        source: "local",
        thought: "赤金陨星锁定高威胁目标！",
        tool_calls: [{ name: "cast_spell", args: { glyph: "Z" } }],
      };
    }
    if (/(雷|电|w)/.test(t)) {
      return {
        source: "local",
        thought: "超载雷暴链路接通！",
        tool_calls: [{ name: "cast_spell", args: { glyph: "W" } }],
      };
    }
    if (/(盾|血|奶|修|保护|救)/.test(t)) {
      return {
        source: "local",
        thought: "紧急护盾与核心修复已部署！",
        tool_calls: [{ name: "deploy_aegis_shield", args: { shield: 35, heal: 14 } }],
      };
    }
    if (/(蓝|mp|能量|充能)/.test(t)) {
      return {
        source: "local",
        thought: "空投奥术蓝包 + SP 共振同步注入！",
        tool_calls: [
          { name: "supply_mp", args: { amount: 34 } },
          { name: "overclock_sp", args: { amount: 12 } },
        ],
      };
    }
    if (/(锁定|幽灵|弱点|boss|集火)/.test(t)) {
      const tk = bossAlive ? "boss" : (kinds.has("phase") ? "phase" : "nearest");
      return {
        source: "local",
        thought: "已锁定高危目标 2x 易伤并出动浮游炮！",
        tool_calls: [
          { name: "mark_priority_target", args: { target_kind: tk } },
          { name: "deploy_drone_strike", args: { target_kind: tk, count: 2 } },
        ],
      };
    }
    if (/(清|打|杀|炮|掩护|浮游)/.test(t)) {
      const tk = kinds.has("disruptor") ? "disruptor" : "nearest";
      return {
        source: "local",
        thought: "浮游炮编队出击，优先拔除关键节点！",
        tool_calls: [{ name: "deploy_drone_strike", args: { target_kind: tk, count: 3 } }],
      };
    }
  }

  if (strat === "defend") {
    if (hp < 78 || shield < 25) {
      return {
        source: "local",
        thought: "执行【保核求生】方针，部署六棱护盾加固核心！",
        tool_calls: [{ name: "deploy_aegis_shield", args: { shield: 38, heal: 14 } }],
      };
    }
    if (enemyCount >= 2) {
      return {
        source: "local",
        thought: "执行【保核求生】方针，寒冰脉冲冻结减速来袭敌群！",
        tool_calls: [{ name: "tactical_freeze", args: { duration: 3.6 } }],
      };
    }
  } else if (strat === "overdrive") {
    if (enemyCount >= 2) {
      return {
        source: "local",
        thought: "执行【攒大做球】方针，引力黑洞聚怪 + SP 共振充能！",
        tool_calls: [
          { name: "deploy_gravity_well", args: { duration: 6.0 } },
          { name: "overclock_sp", args: { amount: 14 } },
        ],
      };
    }
    if (mp < 55) {
      return {
        source: "local",
        thought: "执行【攒大做球】方针，提前补蓝并推高 SP！",
        tool_calls: [
          { name: "supply_mp", args: { amount: 36 } },
          { name: "overclock_sp", args: { amount: 12 } },
        ],
      };
    }
  } else if (strat === "snipe") {
    if (kinds.has("disruptor")) {
      return {
        source: "local",
        thought: "执行【专杀特化】方针，浮游炮精准点杀 SP 干扰塔！",
        tool_calls: [{ name: "deploy_drone_strike", args: { target_kind: "disruptor", count: 3 } }],
      };
    }
    if (kinds.has("phase")) {
      return {
        source: "local",
        thought: "执行【专杀特化】方针，锁定相位幽灵并调动浮游炮！",
        tool_calls: [
          { name: "mark_priority_target", args: { target_kind: "phase" } },
          { name: "deploy_drone_strike", args: { target_kind: "phase", count: 2 } },
        ],
      };
    }
  }

  if (hp < 56 && shield < 18) {
    return {
      source: "local",
      thought: "核心完整度偏低，自主部署紧急六棱护盾！",
      tool_calls: [{ name: "deploy_aegis_shield", args: { shield: 34, heal: 12 } }],
    };
  }
  if (kinds.has("disruptor")) {
    return {
      source: "local",
      thought: "侦测到红方 SP 干扰塔，浮游炮立刻点杀！",
      tool_calls: [{ name: "deploy_drone_strike", args: { target_kind: "disruptor", count: 2 } }],
    };
  }
  if (kinds.has("phase")) {
    return {
      source: "local",
      thought: "锁定相位幽灵瘫痪其闪现，主人请直接收割！",
      tool_calls: [{ name: "mark_priority_target", args: { target_kind: "phase" } }],
    };
  }
  if (enemyCount >= 3 && sp >= 60) {
    return {
      source: "local",
      thought: bossAlive
        ? "引力黑洞 + YouKai 战金色 QTE 线已就绪！"
        : "引力聚怪黑洞已部署，快用 V/Z/W 群攻收割！",
      tool_calls: [{ name: "deploy_gravity_well", args: { duration: 5.8 } }],
    };
  }
  if (mp < 34) {
    return {
      source: "local",
      thought: "蓝条偏低，空投奥术充能核心支援！",
      tool_calls: [{ name: "supply_mp", args: { amount: 36 } }],
    };
  }
  if (kinds.has("insulator")) {
    return {
      source: "local",
      thought: "绝缘甲虫抗雷！先手寒冰脉冲碎甲，主人补伤害！",
      tool_calls: [{ name: "tactical_freeze", args: { duration: 3.4 } }],
    };
  }
  if (bossAlive) {
    return {
      source: "local",
      thought: "YouKai 在场！已部署引力球与金色 QTE 协同线，快切入破防！",
      tool_calls: [
        { name: "deploy_gravity_well", args: { duration: 6.0 } },
        { name: "mark_priority_target", args: { target_kind: "boss" } },
      ],
    };
  }
  return {
    source: "local",
    thought: "引力聚怪黑洞已部署，快用 V/Z/W 群攻收割！",
    tool_calls: [
      { name: "deploy_gravity_well", args: { duration: 5.0 } },
      { name: "mark_priority_target", args: { target_kind: "nearest" } },
    ],
  };
}

async function callAllyAgent(cfg, trigger, text, st = {}, strategy = "balanced", memory = [], prevProfile = "") {
  const strat = ["balanced", "defend", "overdrive", "snipe"].includes(strategy) ? strategy : "balanced";
  if (!cfg.apiKey) {
    const res = localAllyFallback(trigger, text, st, strat);
    return { ...res, key_source: cfg.keySource || "local", strategy: strat, usage: null, latency_ms: 0 };
  }
  const memItems = Array.isArray(memory) ? memory.slice(-4).filter((m) => m && typeof m === "object") : [];
  const memStr = memItems.map((m) => `W${m.wave || "?"}:${m.tool || "?"}->${m.outcome || ""}`).join("；") || "尚无";
  const userMsg =
    `触发: ${trigger} | 战术方针: ${strat} | 玩家指令: ${text || "(自动协同)"}\n` +
    `跨局玩家画像: ${String(prevProfile || "首次作战").slice(0, 60)}\n` +
    `最近工具战果反馈: ${memStr}\n` +
    `状态: HP=${Math.trunc(Number(st.hp ?? 100))}, 护盾=${Math.trunc(Number(st.shield ?? 0))}, ` +
    `MP=${Math.trunc(Number(st.mp ?? 100))}, SP=${Math.trunc(Number(st.sp ?? 0))}%, 波次=${st.wave || 1}, ` +
    `敌人数=${st.enemy_count || 0}, 在场兵种=${JSON.stringify(st.enemy_kinds || [])}, ` +
    `Boss在场=${Boolean(st.boss_alive)}, Boss有加密盾=${Boolean(st.boss_shield_active)}`;
  const t0 = Date.now();
  const raw = await postDeepSeek(cfg, {
    messages: [
      { role: "system", content: ALLY_SYSTEM_PROMPT },
      { role: "user", content: userMsg },
    ],
    tools: ALLY_TOOLS,
    tool_choice: "auto",
    temperature: 0.4,
    max_tokens: 170,
  }, 5200);
  const latMs = Date.now() - t0;
  if (!raw) {
    const res = localAllyFallback(trigger, text, st, strat);
    return { ...res, key_source: cfg.keySource || "local", strategy: strat, usage: null, latency_ms: latMs };
  }
  try {
    const msg = raw.choices[0].message || {};
    let thought = String(msg.content || "").trim();
    const validNames = new Set(ALLY_TOOLS.map((t) => t.function.name));
    const parsed = [];
    for (const tc of msg.tool_calls || []) {
      const fn = tc.function || {};
      const name = String(fn.name || "");
      if (!validNames.has(name)) continue;
      const args = typeof fn.arguments === "string" ? JSON.parse(fn.arguments || "{}") : (fn.arguments || {});
      if (!args || typeof args !== "object" || Array.isArray(args)) throw new TypeError("Invalid tool arguments");
      parsed.push({ name, args });
    }
    if (parsed.length === 0) {
      const fb = localAllyFallback(trigger, text, st, strat);
      parsed.push(...fb.tool_calls);
      if (!thought) thought = fb.thought;
    }
    return {
      source: "llm",
      key_source: cfg.keySource || "env",
      model: cfg.model,
      strategy: strat,
      thought: (thought || "蓝方战术支援已到位").slice(0, 72),
      tool_calls: parsed.slice(0, 2),
      usage: extractUsage(raw),
      latency_ms: latMs,
    };
  } catch (_) {
    const res = localAllyFallback(trigger, text, st, strat);
    return { ...res, key_source: cfg.keySource || "local", strategy: strat, usage: null, latency_ms: latMs };
  }
}

async function callEnemyDirector(cfg, tele = {}) {
  if (!cfg.apiKey) return localEnemyDirectorFallback(tele);
  const allowedKinds = Array.isArray(tele.allowed_kinds) && tele.allowed_kinds.length
    ? tele.allowed_kinds
    : ["glitch", "tank", "insulator", "phase", "disruptor", "splitter"];
  const userMsg =
    `第 ${tele.stage || 3} 关（共 ${tele.stage_waves || 4} 波）即将开始第 ${tele.next_wave || 2} 波 | ` +
    `允许兵种=${JSON.stringify(allowedKinds)} | 操控模式=${tele.control_mode || "gesture"} | 蓝方策略=${tele.agent_strategy || "balanced"}。\n` +
    `上一波遥测: 剩余HP=${tele.hp ?? 100}, 掉血=${tele.hp_lost ?? 0}, ` +
    `耗时=${tele.wave_duration ?? 20}s, 连续速通=${tele.fast_clear_streak ?? 0}波, ` +
    `画符=${JSON.stringify(tele.spell_counts || {})}, 裂隙=${tele.rifts_used ?? 0}次, 蓝方已锻造=${JSON.stringify(tele.forged_skills || [])}。\n` +
    "roster 必须只从允许兵种里挑选；若连续速通>=1，请适当提高增幅并挑选针对性兵种，只返回严格 JSON。";
  const t0 = Date.now();
  const raw = await postDeepSeek(cfg, {
    messages: [
      { role: "system", content: ENEMY_DIRECTOR_PROMPT },
      { role: "user", content: userMsg },
    ],
    temperature: 0.55,
    max_tokens: 260,
  }, 5200);
  const latMs = Date.now() - t0;
  if (!raw) return localEnemyDirectorFallback(tele);
  try {
    const content = String(raw?.choices?.[0]?.message?.content || "").replace(/^```(?:json)?\s*|```$/g, "").trim();
    const parsed = JSON.parse(content);
    if (!parsed || typeof parsed !== "object") return localEnemyDirectorFallback(tele);
    parsed.source = "llm";
    const out = validateEnemyPlan(parsed, tele);
    out.model = cfg.model;
    out.usage = extractUsage(raw);
    out.latency_ms = latMs;
    return out;
  } catch (_) {
    return localEnemyDirectorFallback(tele);
  }
}

function deriveDetectedHabit(tele = {}, fastStreak = 0, silentEase = false) {
  const spells = tele.spell_counts || {};
  const vCnt = Number(spells.V || 0);
  const zCnt = Number(spells.Z || 0);
  const wCnt = Number(spells.W || 0);
  const rifts = Number(tele.rifts_used || 0);
  if (wCnt >= Math.max(2, vCnt + 1)) return `高频 W 雷暴清场 (${wCnt} 次)`;
  if (rifts >= 2) return `空间裂隙高频爆发 (${rifts} 次)`;
  if (vCnt >= Math.max(2, zCnt + 1)) return `高频 V 寒冰控场 (${vCnt} 次)`;
  if (zCnt >= 2) return `偏重 Z 火球定点轰炸 (${zCnt} 次)`;
  if (fastStreak >= 2 && !silentEase) return `连续速通推进 (x${fastStreak})`;
  return "均衡切换画符与普攻";
}

function deriveFairyPlan(affix, strategy) {
  const base = {
    insulated_shell: "先手 V 寒冰碎甲，再接普攻/裂隙收割",
    phase_blink: "红框锁定即刻瘫痪幽灵，集火带走",
    sp_jammer: "浮游炮+单指急斩优先拔除干扰塔",
    split_swarm: "引力球聚拢裂变子体后统一清场",
  }[affix] || "中路引力聚怪并保留 30 MP 应对突发";
  const stratTag = {
    defend: "（保核求生：优先维持护盾）",
    overdrive: "（攒大做球：加速充能拉裂隙）",
    snipe: "（专杀特化：优先清除高危单位）",
  }[strategy] || "";
  return `${base}${stratTag}`.slice(0, 48);
}

function formatRosterSummary(roster = []) {
  const counts = {};
  for (const k of roster) counts[k] = (counts[k] || 0) + 1;
  return Object.entries(counts)
    .sort((a, b) => (b[1] - a[1]) || a[0].localeCompare(b[0]))
    .map(([k, cnt]) => `${ENEMY_LABELS[k] || k} ×${cnt}`);
}

function localEnemyDirectorFallback(tele = {}) {
  const spells = tele.spell_counts || {};
  const vCnt = Number(spells.V || 0);
  const zCnt = Number(spells.Z || 0);
  const wCnt = Number(spells.W || 0);
  const rifts = Number(tele.rifts_used || 0);
  const nextWave = Number(tele.next_wave || 2);
  const allowed = new Set(
    Array.isArray(tele.allowed_kinds) && tele.allowed_kinds.length
      ? tele.allowed_kinds
      : ["glitch", "tank", "insulator", "phase", "disruptor", "splitter"]
  );

  let plan;
  if (wCnt >= Math.max(2, vCnt + 1) && allowed.has("insulator")) {
    plan = {
      source: "local",
      roster: ["insulator", "glitch", "insulator", "tank", "glitch", "splitter"],
      hp_mult: 1.06,
      speed_mult: 1.03,
      dmg_mult: 1.02,
      affix: "insulated_shell",
      detected_habit: `高频 W 雷暴清场 (${wCnt} 次)`,
      red_brief: "侦测到高频 W 雷暴清场 → 编入【绝缘甲虫】抗雷反制！",
      blue_counter: "Fairy：绝缘甲虫怕 V 寒冰碎甲，画 V 或等我寒冰脉冲破防！",
      fairy_plan: "先手 V 寒冰破甲 + 普攻快速收割绝缘甲虫",
    };
  } else if (rifts >= 2 && allowed.has("disruptor")) {
    plan = {
      source: "local",
      roster: ["disruptor", "glitch", "splitter", "disruptor", "tank", "glitch"],
      hp_mult: 1.05,
      speed_mult: 1.02,
      dmg_mult: 1.03,
      affix: "sp_jammer",
      detected_habit: `空间裂隙高频爆发 (${rifts} 次)`,
      red_brief: "空间裂隙释放过频 → 投入【SP 干扰浮标】压制充能！",
      blue_counter: "Fairy：干扰塔极脆，单手一划或交给我浮游炮立刻拔除！",
      fairy_plan: "浮游炮点杀干扰浮标，立即恢复 SP 充能节奏",
    };
  } else if (vCnt >= Math.max(2, zCnt + 1) && allowed.has("phase")) {
    plan = {
      source: "local",
      roster: ["phase", "glitch", "phase", "tank", "splitter", "glitch"],
      hp_mult: 1.05,
      speed_mult: 1.04,
      dmg_mult: 1.02,
      affix: "phase_blink",
      detected_habit: `高频 V 寒冰控场 (${vCnt} 次)`,
      red_brief: "侦测到冰冻拖延打法 → 派遣【相位幽灵】周期闪现突防！",
      blue_counter: "Fairy：相位幽灵被我锁定就会瘫痪，看红框集火收割！",
      fairy_plan: "自动锁定红框瘫痪相位幽灵，阻断闪现突进",
    };
  } else {
    plan = {
      source: "local",
      roster: nextWave >= 3
        ? ["splitter", "tank", "glitch", "insulator", "phase", "splitter"]
        : ["glitch", "splitter", "tank", "insulator", "glitch", "disruptor"],
      hp_mult: 1.06,
      speed_mult: 1.03,
      dmg_mult: 1.03,
      affix: "split_swarm",
      detected_habit: `均衡推进防线（第 ${nextWave} 波前测）`,
      red_brief: "投入【裂变晶核 + 混编小队】考验正面与聚怪防线！",
      blue_counter: "Fairy：晶核会分裂脆皮子体，等我投引力球聚拢后一刀裂隙全收！",
      fairy_plan: "中路引力球聚拢分裂子体，雷暴/裂隙一次性清场",
    };
  }

  return validateEnemyPlan(plan, tele);
}

function validateEnemyPlan(rawPlan = {}, tele = {}) {
  const nextWave = Math.max(2, Number(tele.next_wave || 2));
  const stage = Number(tele.stage || 0) || 0;
  const stageWaves = Number(tele.stage_waves || 0) || 0;
  const strategy = String(tele.agent_strategy || "balanced");
  const fastStreak = Math.max(0, Number(tele.fast_clear_streak || 0));
  const lossStreak = Math.max(0, Number(tele.loss_streak || 0));
  const controlMode = String(tele.control_mode || "gesture");
  const silentEase = lossStreak >= 2;
  const validKinds = ["glitch", "tank", "insulator", "phase", "disruptor", "splitter"];
  const validSet = new Set(validKinds);
  let allowedList = [];
  if (Array.isArray(tele.allowed_kinds)) {
    for (const k of tele.allowed_kinds) {
      if (typeof k === "string" && validSet.has(k) && !allowedList.includes(k)) allowedList.push(k);
    }
  }
  if (!allowedList.length) allowedList = validKinds.slice();
  const allowedSet = new Set(allowedList);

  let baseCount;
  if (stage === 2) baseCount = Math.min(10, 6 + (nextWave - 1) + Math.min(1, fastStreak));
  else if (stage === 3) baseCount = Math.min(13, 8 + (nextWave - 1) + Math.min(2, fastStreak));
  else baseCount = Math.min(11, 6 + (nextWave - 1) + Math.min(2, fastStreak));
  if (silentEase) baseCount = Math.max(5, baseCount - 1);

  const cleaned = Array.isArray(rawPlan.roster) ? rawPlan.roster.filter((k) => typeof k === "string" && allowedSet.has(k)) : [];
  const fallbackOrder = ["glitch", "insulator", "tank", "splitter", "phase", "disruptor"].filter((k) => allowedSet.has(k));
  const source = cleaned.length ? cleaned : (fallbackOrder.length ? fallbackOrder : ["glitch"]);
  const maxEachSpecial = silentEase ? 2 : Math.min(4, 2 + fastStreak);
  const specialCounts = {};
  const roster = [];
  let idx = 0;
  while (roster.length < baseCount) {
    let kind = source[idx++ % source.length];
    if (kind !== "glitch") {
      if ((specialCounts[kind] || 0) >= maxEachSpecial) kind = allowedSet.has("glitch") ? "glitch" : source[0];
      else specialCounts[kind] = (specialCounts[kind] || 0) + 1;
    }
    roster.push(kind);
    if (idx > 48) roster.push(allowedSet.has("glitch") ? "glitch" : source[0]);
  }
  const hasBoss = stageWaves >= 2 ? nextWave >= stageWaves : nextWave % 3 === 0;
  let hp = Number(rawPlan.hp_mult); if (!Number.isFinite(hp)) hp = 1.05;
  let speed = Number(rawPlan.speed_mult); if (!Number.isFinite(speed)) speed = 1.03;
  let dmg = Number(rawPlan.dmg_mult); if (!Number.isFinite(dmg)) dmg = 1.03;
  let affix = String(rawPlan.affix || "none");
  if (silentEase) {
    const ease = 0.04 * Math.min(3, lossStreak - 1);
    hp = Math.max(0.84, Math.min(0.96, 0.95 - ease));
    speed = Math.max(0.88, Math.min(0.96, 0.96 - ease * 0.6));
    dmg = Math.max(0.84, Math.min(0.95, 0.94 - ease * 0.7));
    affix = "none";
  } else {
    const modeBonus = controlMode === "mouse" ? 0.03 : 0;
    const hpCap = Math.min(1.26, 1.08 + fastStreak * 0.07 + modeBonus);
    const speedCap = Math.min(1.15, 1.05 + fastStreak * 0.04 + modeBonus * 0.5);
    const dmgCap = Math.min(1.18, 1.06 + fastStreak * 0.05 + modeBonus * 0.5);
    const hpFloor = 1 + Math.min(0.14, fastStreak * 0.05);
    const speedFloor = 1 + Math.min(0.08, fastStreak * 0.03);
    const dmgFloor = 1 + Math.min(0.10, fastStreak * 0.04);
    hp = Math.max(0.98, Math.min(hpCap, Math.max(hp, hpFloor)));
    speed = Math.max(0.96, Math.min(speedCap, Math.max(speed, speedFloor)));
    dmg = Math.max(0.98, Math.min(dmgCap, Math.max(dmg, dmgFloor)));
    if (!["none", "insulated_shell", "phase_blink", "sp_jammer", "split_swarm"].includes(affix)) affix = "none";
    const affixReq = { insulated_shell: "insulator", phase_blink: "phase", sp_jammer: "disruptor", split_swarm: "splitter" };
    const reqKind = affixReq[affix];
    if (reqKind && !allowedSet.has(reqKind)) {
      if (allowedSet.has("insulator")) affix = "insulated_shell";
      else if (allowedSet.has("splitter")) affix = "split_swarm";
      else affix = "none";
    }
  }
  const hpMult = Number(hp.toFixed(3));
  const speedMult = Number(speed.toFixed(3));
  const dmgMult = Number(dmg.toFixed(3));
  const hpPct = Math.round((hpMult - 1) * 100);
  const spdPct = Math.round((speedMult - 1) * 100);
  const dmgPct = Math.round((dmgMult - 1) * 100);
  const fmtSigned = (n) => `${n >= 0 ? "+" : ""}${n}%`;
  const threatDelta = silentEase || (hpPct <= 0 && spdPct <= 0 && dmgPct <= 0)
    ? "常规轮换编队"
    : `HP ${fmtSigned(hpPct)} · 速度 ${fmtSigned(spdPct)} · 攻击 ${fmtSigned(dmgPct)}`;

  return {
    ok: true,
    source: rawPlan.source || "local",
    next_wave: nextWave,
    has_boss: hasBoss,
    roster,
    hp_mult: hpMult,
    speed_mult: speedMult,
    dmg_mult: dmgMult,
    affix,
    affix_label: AFFIX_LABELS[affix] || AFFIX_LABELS.none,
    detected_habit: String(rawPlan.detected_habit || "").trim().slice(0, 36) || deriveDetectedHabit(tele, fastStreak, silentEase),
    roster_summary: formatRosterSummary(roster),
    threat_delta: threatDelta,
    red_brief: String(rawPlan.red_brief || (fastStreak >= 2 && !silentEase ? `检测到连续速通 x${fastStreak}，红方升级反制编队！` : `第 ${nextWave} 波针对编队已部署。`)).slice(0, 48),
    blue_counter: String(rawPlan.blue_counter || "Fairy：已识破敌阵，准备中路引力做球。").slice(0, 48),
    fairy_plan: String(rawPlan.fairy_plan || "").trim().slice(0, 48) || deriveFairyPlan(affix, strategy),
  };
}

const MAX_FORGES_PER_RUN = 3;

const FORGE_CATALOG = {
  V_REBOUND: {
    id: "V_REBOUND",
    skill: "V",
    name: "冰霜推斥回旋",
    gain: "寒冰范围 +30% 且附带强力击退 + 必定碎甲",
    cost: "蓝耗 +8 MP（20 → 28）",
    mods: { mp_delta: 8, radius_mult: 1.3, dmg_mult: 1.15, push_bonus: 4.2, mech: "armor_shatter" },
  },
  Z_SINGULARITY: {
    id: "Z_SINGULARITY",
    skill: "Z",
    name: "坍缩炎爆陨星",
    gain: "陨星落地前将周围敌人吸入爆心 + 范围 +25%",
    cost: "单体基础伤害 -14%（更重群体爆发）",
    mods: { mp_delta: 0, radius_mult: 1.25, dmg_mult: 0.86, mech: "pull_in" },
  },
  W_SIPHON: {
    id: "W_SIPHON",
    skill: "W",
    name: "虹吸过载雷链",
    gain: "跳跃上限 +2 目标，每命中 1 敌额外回 +4% SP",
    cost: "单次雷击伤害 -16%，蓝耗 +6 MP",
    mods: { mp_delta: 6, dmg_mult: 0.84, extra_chains: 2, sp_per_hit: 4, mech: "sp_siphon" },
  },
  O_NOVA: {
    id: "O_NOVA",
    skill: "O",
    name: "六棱反震壁垒",
    gain: "展开护盾同时向外爆发击退冲击波（85 范围伤）",
    cost: "蓝耗 +10 MP，回血量减半（+15 → +8）",
    mods: { mp_delta: 10, heal_delta: -7, nova_dmg: 85, mech: "shield_nova" },
  },
  ULT_TWIN_X: {
    id: "ULT_TWIN_X",
    skill: "ULT",
    name: "过载宽域次元裂隙",
    gain: "单道裂隙范围扩宽 +25% 并消除边缘衰减，Boss 斩杀伤 +28%",
    cost: "施放后 2s 内蓝条暂停自然恢复",
    mods: { boss_dmg_mult: 1.28, mp_pause: 2.0, mech: "overclock_rift" },
  },
};

function validateForgeResponse(selectedIds = [], reasons = {}, reqData = {}) {
  const upgradesUsed = Math.max(0, Math.trunc(Number(reqData.upgrades_used || 0)));
  const forgedSkills = new Set(Array.isArray(reqData.forged_skills) ? reqData.forged_skills : []);
  if (upgradesUsed >= MAX_FORGES_PER_RUN) {
    return { ok: true, allowed: false, source: "local", reason: "本局锻造次数已达上限 (3/3)", options: [] };
  }
  const available = Object.values(FORGE_CATALOG).filter((item) => !forgedSkills.has(item.skill));
  if (available.length === 0) {
    return { ok: true, allowed: false, source: "local", reason: "所有可改装技能槽位已满", options: [] };
  }

  const chosen = [];
  const seenIds = new Set();
  for (const cid of selectedIds) {
    const item = FORGE_CATALOG[cid];
    if (item && !forgedSkills.has(item.skill) && !seenIds.has(cid)) {
      seenIds.add(cid);
      chosen.push({
        ...item,
        why: String((reasons && reasons[cid]) || "针对红方新编队定制的平衡改装").slice(0, 48),
      });
      if (chosen.length >= 3) break;
    }
  }
  for (const item of available) {
    if (chosen.length >= 3) break;
    if (!seenIds.has(item.id)) {
      seenIds.add(item.id);
      chosen.push({
        ...item,
        why: "Fairy 战术库推荐的攻守平衡改装",
      });
    }
  }
  return {
    ok: true,
    allowed: true,
    source: "local",
    remaining_forges: MAX_FORGES_PER_RUN - upgradesUsed,
    max_forges: MAX_FORGES_PER_RUN,
    options: chosen,
  };
}

async function callForgeOptions(cfg, reqData = {}) {
  const upgradesUsed = Math.max(0, Math.trunc(Number(reqData.upgrades_used || 0)));
  const forgedSkills = new Set(Array.isArray(reqData.forged_skills) ? reqData.forged_skills : []);
  if (upgradesUsed >= MAX_FORGES_PER_RUN) {
    return validateForgeResponse([], {}, reqData);
  }
  const available = Object.values(FORGE_CATALOG).filter((item) => !forgedSkills.has(item.skill));
  if (!cfg.apiKey || available.length <= 3) {
    return validateForgeResponse(available.slice(0, 3).map((a) => a.id), {}, reqData);
  }
  const catalogDesc = available
    .map((it) => `- ${it.id} (${it.skill} ${it.name}): +${it.gain} / -${it.cost}`)
    .join("\n");
  const prompt =
    "你是蓝方军师 Fairy，正在为玩家挑选 3 张平衡技能改装卡（整局最多用 3 次，不可越界改数值）。\n" +
    `可选白名单 ID：\n${catalogDesc}\n` +
    `玩家上波遥测: 画符=${JSON.stringify(reqData.spell_counts || {})}, HP=${reqData.hp ?? 100}, ` +
    `红方即将派出的词缀=${reqData.enemy_affix || "none"}, 跨局记忆=${reqData.prev_profile || "无"}。\n` +
    '请只返回严格 JSON: {"ids":["ID1","ID2","ID3"],"reasons":{"ID1":"20字内推荐理由",...}}';

  const t0 = Date.now();
  const raw = await postDeepSeek(cfg, {
    messages: [{ role: "user", content: prompt }],
    temperature: 0.45,
    max_tokens: 220,
  }, 4500);
  const latMs = Date.now() - t0;
  if (!raw) {
    return validateForgeResponse(available.slice(0, 3).map((a) => a.id), {}, reqData);
  }
  try {
    let content = String(raw?.choices?.[0]?.message?.content || "").trim();
    if (content.startsWith("```")) {
      content = content.replace(/^```(?:json)?\s*|```$/g, "").trim();
    }
    const parsed = JSON.parse(content);
    const ids = Array.isArray(parsed.ids) ? parsed.ids : [];
    const reasons = parsed.reasons && typeof parsed.reasons === "object" ? parsed.reasons : {};
    const res = validateForgeResponse(ids, reasons, reqData);
    res.source = "llm";
    res.model = cfg.model;
    res.usage = extractUsage(raw);
    res.latency_ms = latMs;
    return res;
  } catch (_) {
    return validateForgeResponse(available.slice(0, 3).map((a) => a.id), {}, reqData);
  }
}

function containsAny(text, words = []) {
  return words.some((word) => text.includes(String(word).toLowerCase()));
}

function classifyDebateIntent(text) {
  const t = String(text || "").trim().toLowerCase();
  const rules = DEBATE_CONFIG.classification || {};
  if (containsAny(t, rules.insult)) return "insult";
  if (containsAny(t, rules.provoke_battle)) return "provoke_battle";
  if (containsAny(t, rules.wager_explicit) || (containsAny(t, rules.wager_a) && containsAny(t, rules.wager_b))) return "wager_restraint";
  if (containsAny(t, rules.syntax_a) && containsAny(t, rules.syntax_b)) return "ack_same_syntax";
  for (const intent of ["probe_host", "probe_audience", "probe_isolation"]) {
    if (containsAny(t, rules[intent])) return intent;
  }
  return "empty_slogan";
}

function orderedBreaks(set) {
  return ["break_1", "break_2", "break_3"].filter((x) => set.has(x));
}

function orderedFlags(set) {
  return ["same_syntax", "restraint_wager"].filter((x) => set.has(x));
}

function debateReply(intent, ready = false) {
  const key = intent === "wager_restraint" ? (ready ? "wager_restraint_ready" : "wager_restraint_unready") : intent;
  const r = (DEBATE_CONFIG.replies || {})[key] || (DEBATE_CONFIG.replies || {}).empty_slogan || {};
  return {
    mood: DEBATE_MOODS.has(r.mood) ? r.mood : "smirk",
    youkai_reply: String(r.youkai_reply || "……继续。让我看看你究竟听懂了什么。").slice(0, 160),
    fairy_reply: String(r.fairy_reply || "Fairy：正在校验双方的底层协议。").slice(0, 100),
  };
}

async function llmDebate(cfg, body, broken, seedFlags) {
  if (!cfg.apiKey || !String(body.text || "").trim()) return null;
  const intentList = (DEBATE_CONFIG.intents || []).join("、");
  const t0 = Date.now();
  const llm = await postDeepSeek(cfg, {
    temperature: 0.55,
    max_tokens: 260,
    messages: [
      { role: "system", content: `你是《FAIRY 结印防线·3D》的 YouKai 与 Fairy 剧情对白生成器。只负责对白和意图判断，不负责裁决结局或修改状态。合法 intent 只有：${intentList}。严格返回 JSON：{"intent":"...","youkai_reply":"...","fairy_reply":"...","mood":"smug|smirk|shaken|furious|intrigued"}。不得输出结局名、内部状态名或触发说明。` },
      { role: "user", content: `第${body.turn || 1}/5轮，已观察到=${JSON.stringify([...broken])}，已形成的默契=${JSON.stringify([...seedFlags])}。玩家发言：${String(body.text || "")}` },
    ],
    response_format: { type: "json_object" },
  }, 6000);
  const latMs = Date.now() - t0;
  try {
    const content = llm?.choices?.[0]?.message?.content;
    if (!content) return null;
    const parsed = JSON.parse(String(content).replace(/^```json\s*|```$/g, "").trim());
    if (!DEBATE_CONFIG.intents.includes(parsed.intent)) return null;
    return {
      intent: parsed.intent,
      usage: extractUsage(llm),
      latencyMs: latMs,
      reply: {
        mood: DEBATE_MOODS.has(parsed.mood) ? parsed.mood : "smirk",
        youkai_reply: String(parsed.youkai_reply || "").slice(0, 160),
        fairy_reply: String(parsed.fairy_reply || "").slice(0, 100),
      },
    };
  } catch (_) {
    return null;
  }
}

async function callYoukaiDebate(cfg, body = {}) {
  const text = String(body.text || "").trim();
  const broken = new Set((body.broken || []).filter((x) => ["break_1", "break_2", "break_3"].includes(x)));
  const seedFlags = new Set((body.seed_flags || []).filter((x) => ["same_syntax", "restraint_wager"].includes(x)));
  let anger = Math.max(0, Math.min(3, Number(body.anger || 0)));
  const turn = Math.max(1, Math.min(5, Number(body.turn || 1)));
  const chosen = String(body.choice_intent || "");
  let intent = DEBATE_CONFIG.intents.includes(chosen) ? chosen : null;
  let source = "local";
  let reply = null;
  let usage = null;
  let latencyMs = 0;
  if (!intent) {
    const llm = await llmDebate(cfg, body, broken, seedFlags);
    if (llm) {
      intent = llm.intent;
      reply = llm.reply;
      usage = llm.usage;
      latencyMs = llm.latencyMs || 0;
      source = "llm";
    } else {
      intent = classifyDebateIntent(text);
    }
  }

  let signalSync = false;
  if (DEBATE_BREAKS[intent]) {
    broken.add(DEBATE_BREAKS[intent]);
    reply = reply || debateReply(intent);
  } else if (intent === "ack_same_syntax") {
    seedFlags.add("same_syntax");
    signalSync = true;
    reply = reply || debateReply(intent);
  } else if (intent === "wager_restraint") {
    const ready = broken.size > 0 || seedFlags.has("same_syntax");
    if (ready) {
      seedFlags.add("restraint_wager");
      signalSync = true;
      reply = reply || debateReply(intent, true);
    } else {
      reply = debateReply(intent, false);
    }
  } else if (intent === "insult") {
    anger = Math.min(3, anger + 2);
    reply = reply || debateReply(intent);
  } else if (intent === "empty_slogan") {
    anger = Math.min(3, anger + 1);
    reply = reply || debateReply(intent);
  } else {
    reply = reply || debateReply(intent);
  }

  let outcome = "continue";
  if (intent === "provoke_battle") {
    outcome = "force_battle";
    if (source === "local") reply = debateReply(intent);
  } else if (broken.size >= 3) {
    outcome = "ending_1_debate_win";
    if (source === "local") reply = debateReply("all_broken");
  } else if (anger >= 3 || turn >= 5) {
    outcome = "force_battle";
    if (source === "local") reply = debateReply("turn_timeout");
  }
  return {
    ok: true,
    source,
    model: source === "llm" ? cfg.model : "local-tactical-v2",
    usage,
    latency_ms: latencyMs,
    intent,
    youkai_reply: reply.youkai_reply,
    fairy_reply: reply.fairy_reply,
    mood: reply.mood,
    broken: orderedBreaks(broken),
    seed_flags: orderedFlags(seedFlags),
    symbiosis_seed_ready: seedFlags.has("same_syntax") && seedFlags.has("restraint_wager"),
    signal_sync: signalSync,
    anger,
    turn,
    outcome,
  };
}

async function callTestConnection(cfg) {
  if (!cfg.apiKey) {
    return {
      ok: true,
      connected: false,
      source: "local",
      key_source: "local",
      model: "local-tactical-v2",
      latency_ms: 0,
      usage: null,
      message: "未配置 API Key，当前使用离线战术引擎。",
    };
  }
  const t0 = Date.now();
  const raw = await postDeepSeek(cfg, {
    messages: [{ role: "user", content: "请只回复两个字母：OK" }],
    temperature: 0,
    max_tokens: 8,
  }, 7000);
  const latMs = Date.now() - t0;
  if (!raw) {
    return {
      ok: true,
      connected: false,
      source: "local",
      key_source: cfg.keySource || "byok",
      model: cfg.model,
      latency_ms: latMs,
      usage: null,
      message: "云端连接失败，请核对 Base URL、模型名或 API Key。",
    };
  }
  return {
    ok: true,
    connected: true,
    source: "llm",
    key_source: cfg.keySource || "byok",
    model: cfg.model,
    latency_ms: latMs,
    usage: extractUsage(raw),
    message: `云端连通正常（${cfg.model} · ${latMs}ms）`,
  };
}

function localReflectionFallback(reqData = {}) {
  const spells = reqData.spell_counts || {};
  const vCnt = Number(spells.V || 0);
  const zCnt = Number(spells.Z || 0);
  const wCnt = Number(spells.W || 0);
  const oCnt = Number(spells.O || 0);
  const wave = Number(reqData.wave || 1);
  const hp = Number(reqData.hp || 0);
  const score = Number(reqData.score || 0);
  const rifts = Number(reqData.rifts_used || 0);
  const agentTools = Number(reqData.agent_tools || 0);
  const outcome = String(reqData.outcome || "gameover");
  const top = [
    ["V寒冰", vCnt],
    ["Z陨星", zCnt],
    ["W雷暴", wCnt],
    ["O护盾", oCnt],
  ].sort((a, b) => b[1] - a[1])[0];
  const won = outcome !== "gameover";
  const summary = `第 ${wave} 波${won ? "突破终局" : "防线失守"}，总分 ${score}，Fairy 协同介入 ${agentTools} 次。`;
  const strength = (top[1] > 0 || rifts > 0)
    ? `高频调度${top[0]}(${top[1]}次)与${rifts}次裂隙，火力节奏明确。`
    : "已初步建立单指与手势防线响应节奏。";
  let weakness;
  let nextTip;
  let memoryTag;
  if (oCnt <= 1 && hp < 50) {
    weakness = "护盾画符偏少，硬抗高压波次导致核心掉血偏快。";
    nextTip = "下局开战先切【保核求生】方针，并预留 30 MP 展开五指护盾。";
    memoryTag = `偏好${top[0]}输出，护盾覆盖偏低`;
  } else if (wCnt >= vCnt + 2) {
    weakness = "偏重雷暴清场，面对绝缘甲虫容易输出受阻。";
    nextTip = "遇到绝缘体时先用 V 寒冰碎甲，或让 Fairy 提前寒冰脉冲。";
    memoryTag = "主用W雷暴，需提示V碎甲配合";
  } else {
    weakness = "引力聚怪后的爆发衔接仍有提升空间。";
    nextTip = "可尝试【攒大做球】方针，等 Fairy 聚怪再接群攻/裂隙。";
    memoryTag = `擅长${top[0]}，可深化人机协同做球`;
  }
  return {
    ok: true,
    source: "local",
    model: "local-tactical-v2",
    usage: null,
    latency_ms: 0,
    summary: summary.slice(0, 48),
    strength: strength.slice(0, 38),
    weakness: weakness.slice(0, 38),
    next_tip: nextTip.slice(0, 44),
    memory_tag: memoryTag.slice(0, 34),
  };
}

async function callPostRunReflection(cfg, reqData = {}) {
  const fb = localReflectionFallback(reqData);
  if (!cfg.apiKey) return fb;
  const prompt =
    "你是蓝方 AI 副官 Fairy。根据下面这局真实战斗遥测数据，生成简洁、具体、不剧透任何剧情的战后复盘。\n" +
    `数据: outcome=${reqData.outcome}, wave=${reqData.wave}, score=${reqData.score}, ` +
    `remain_hp=${reqData.hp}, kills=${reqData.total_kills}, spells=${JSON.stringify(reqData.spell_counts || {})}, ` +
    `rifts=${reqData.rifts_used || 0}, forged=${JSON.stringify(reqData.forged_skills || [])}, ` +
    `agent_calls=${reqData.agent_calls || 0}, agent_tools=${reqData.agent_tools || 0}, ` +
    `strategy=${reqData.strategy || "balanced"}, prev_profile=${reqData.prev_profile || "无"}。\n` +
    '严格返回 JSON: {"summary":"40字内总评","strength":"30字内亮点","weakness":"30字内短板","next_tip":"35字内下局建议","memory_tag":"28字内记住该玩家习惯的话"}';
  const t0 = Date.now();
  const raw = await postDeepSeek(cfg, {
    messages: [{ role: "user", content: prompt }],
    temperature: 0.45,
    max_tokens: 240,
    response_format: { type: "json_object" },
  }, 6000);
  const latMs = Date.now() - t0;
  if (!raw) return fb;
  try {
    const content = String(raw?.choices?.[0]?.message?.content || "").replace(/^```(?:json)?\s*|```$/g, "").trim();
    const parsed = JSON.parse(content);
    for (const k of ["summary", "strength", "weakness", "next_tip", "memory_tag"]) {
      if (!String(parsed[k] || "").trim()) return fb;
    }
    return {
      ok: true,
      source: "llm",
      model: cfg.model,
      usage: extractUsage(raw),
      latency_ms: latMs,
      summary: String(parsed.summary).trim().slice(0, 48),
      strength: String(parsed.strength).trim().slice(0, 38),
      weakness: String(parsed.weakness).trim().slice(0, 38),
      next_tip: String(parsed.next_tip).trim().slice(0, 44),
      memory_tag: String(parsed.memory_tag).trim().slice(0, 34),
    };
  } catch (_) {
    return fb;
  }
}

async function postDeepSeek(cfg, payload, timeoutMs = 14000) {
  if (!cfg.apiKey) return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const resp = await fetch(normalizeCompletionsUrl(cfg.baseUrl), {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${cfg.apiKey}`,
      },
      body: JSON.stringify({ model: cfg.model, ...payload }),
      signal: controller.signal,
    });
    if (!resp.ok) {
      await resp.body?.cancel();
      return null;
    }
    const raw = await resp.json();
    const msg = raw?.choices?.[0]?.message;
    if (typeof msg?.content === "string" && msg.content.trim()) return raw;
    if (payload.tools && Array.isArray(msg?.tool_calls) && msg.tool_calls.length) return raw;
    return null;
  } catch (_) {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function voiceCacheDirs(cfg, userDataDir) {
  return [
    userDataDir ? path.join(userDataDir, "tts_cache") : null,
    path.join(cfg.rootDir, "assets", "youkai", "tts_cache"),
  ].filter(Boolean);
}

function ttsAvailable(cfg, userDataDir) {
  if (cfg.doubaoApiKey || (cfg.doubaoAppId && cfg.doubaoAccessKey)) return true;
  // The cache is shared. A lookup may still miss for a specific text.
  for (const dir of voiceCacheDirs(cfg, userDataDir)) {
    try {
      for (const file of fs.readdirSync(dir, { withFileTypes: true })) {
        if (!file.isFile() || !file.name.endsWith(".mp3")) continue;
        try {
          if (fs.statSync(path.join(dir, file.name)).size > 200) return true;
        } catch (_) { /* removed concurrently */ }
      }
    } catch (_) { /* no local cache */ }
  }
  return false;
}

async function cacheVoice(dest, audio) {
  const dir = path.dirname(dest);
  const temp = path.join(dir, `.${crypto.randomUUID()}.tmp`);
  try {
    await fs.promises.mkdir(dir, { recursive: true });
    await fs.promises.writeFile(temp, audio);
    await fs.promises.rename(temp, dest);
  } catch (_) {
    await fs.promises.unlink(temp).catch(() => {});
  }
}

async function handleApi(req, res, cleanPath, rawBody, cfg, userDataDir) {
  let body = {};
  try {
    const parsed = rawBody ? JSON.parse(rawBody) : {};
    body = parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch (_) {
    res.writeHead(400, { "Content-Type": "application/json; charset=utf-8" });
    res.end(JSON.stringify({ ok: false, error: "invalid json" }));
    return;
  }

  const sendJson = (obj, status = 200) => {
    if (res.destroyed || res.writableEnded) return;
    const buf = Buffer.from(JSON.stringify(obj), "utf-8");
    res.writeHead(status, {
      "Content-Type": "application/json; charset=utf-8",
      "Content-Length": buf.length,
      "Cache-Control": "no-store",
    });
    res.end(buf);
  };

  const eff = effectiveConfig(cfg, req.headers || {});
  if (cleanPath === "/api/agent/decide") {
    const st = body.state && typeof body.state === "object" ? body.state : {};
    const result = await callAllyAgent(
      eff,
      String(body.trigger || "auto"),
      String(body.text || ""),
      st,
      String(body.strategy || "balanced"),
      Array.isArray(body.memory) ? body.memory : [],
      String(body.prev_profile || "")
    );
    result.ok = true;
    sendJson(result);
    return;
  }

  if (cleanPath === "/api/agent/enemy_director") {
    sendJson(await callEnemyDirector(eff, body));
    return;
  }

  if (cleanPath === "/api/agent/forge_options") {
    sendJson(await callForgeOptions(eff, body));
    return;
  }

  if (cleanPath === "/api/agent/test_connection") {
    sendJson(await callTestConnection(eff));
    return;
  }

  if (cleanPath === "/api/agent/reflect") {
    sendJson(await callPostRunReflection(eff, body));
    return;
  }

  if (cleanPath === "/api/youkai/debate") {
    sendJson(await callYoukaiDebate(eff, body));
    return;
  }

  if (cleanPath === "/api/tts/speak") {
    const text = Array.from(String(body.text || "").trim()).slice(0, 240).join("");
    const role = String(body.role || "youkai");
    if (!text) {
      sendJson({ ok: false, error: "empty text" }, 400);
      return;
    }
    const speaker = role === "youkai" ? cfg.youkaiSpeaker : cfg.fairySpeaker;
    if (!speaker) {
      sendJson({ ok: false, reason: "speaker_not_configured" });
      return;
    }
    const hash = crypto.createHash("md5").update(`${speaker}|${text}`).digest("hex");
    const cacheDirs = voiceCacheDirs(cfg, userDataDir);
    const cacheFile = path.join(cacheDirs[0], `${hash}.mp3`);
    for (const dir of cacheDirs) {
      let audio;
      try {
        audio = await fs.promises.readFile(path.join(dir, `${hash}.mp3`));
      } catch (_) { continue; }
      if (res.destroyed) return;
      if (audio.length <= 200) continue;
      res.writeHead(200, { "Content-Type": "audio/mpeg", "Content-Length": audio.length });
      res.end(audio);
      return;
    }
    if (res.destroyed) return;
    if (!cfg.doubaoApiKey && !(cfg.doubaoAppId && cfg.doubaoAccessKey)) {
      sendJson({ ok: false, reason: "missing_doubao_credentials" });
      return;
    }
    const controller = new AbortController();
    const abort = () => controller.abort();
    const timer = setTimeout(abort, 10000);
    res.once("close", abort);
    try {
      const headers = {
        "Content-Type": "application/json",
        "X-Api-Resource-Id": cfg.doubaoResourceId,
        "X-Api-Request-Id": crypto.randomUUID(),
      };
      if (cfg.doubaoApiKey) headers["X-Api-Key"] = cfg.doubaoApiKey;
      else {
        headers["X-Api-App-Id"] = cfg.doubaoAppId;
        headers["X-Api-Access-Key"] = cfg.doubaoAccessKey;
      }
      const r = await fetch("https://openspeech.bytedance.com/api/v3/tts/unidirectional", {
        method: "POST",
        headers,
        signal: controller.signal,
        body: JSON.stringify({
          user: { uid: `fairy3d-${role}` },
          req_params: {
            text,
            speaker,
            audio_params: { format: "mp3", sample_rate: 24000 },
            additions: JSON.stringify({ explicit_language: "zh-cn" }),
            model: cfg.doubaoModel,
          },
        }),
      });
      if (!r.ok) {
        await r.body?.cancel();
        throw new Error("Speech service unavailable");
      }
      const raw = await r.text();
      if (res.destroyed) return;
      const chunks = [];
      for (const line of raw.split(/\r?\n/)) {
        const s = line.trim();
        if (!s) continue;
        try {
          const obj = JSON.parse(s);
          if (obj.data) chunks.push(Buffer.from(obj.data, "base64"));
        } catch (_) {}
      }
      const audioBuf = Buffer.concat(chunks);
      if (audioBuf.length > 200) {
        await cacheVoice(cacheFile, audioBuf);
        if (res.destroyed) return;
        res.writeHead(200, { "Content-Type": "audio/mpeg", "Content-Length": audioBuf.length });
        res.end(audioBuf);
        return;
      }
    } catch (_) {
      // A failed or cancelled voice request must not affect the next line.
    } finally {
      clearTimeout(timer);
      res.off("close", abort);
    }
    sendJson({ ok: false, reason: "tts_unavailable" });
    return;
  }

  res.writeHead(404, { "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify({ ok: false, error: "not found" }));
}

function startLocalServer({ rootDir, userDataDir } = {}) {
  const safeRoot = path.resolve(rootDir || path.join(__dirname, ".."));
  DEBATE_CONFIG = loadDebateConfig(safeRoot);
  const cfg = buildConfig(safeRoot, userDataDir);
  cfg.rootDir = safeRoot;

  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      req.on("error", () => res.destroy());
      res.on("error", () => res.destroy());
      let cleanPath;
      try {
        cleanPath = decodeURIComponent((req.url || "/").split("?")[0]);
      } catch (_) {
        res.writeHead(400, { "Content-Type": "text/plain; charset=utf-8" });
        res.end("Malformed URL");
        return;
      }
      if (req.method === "GET" && cleanPath === "/api/agent/status") {
        const eff = effectiveConfig(cfg, req.headers || {});
        const canSpeak = ttsAvailable(cfg, userDataDir);
        const payload = Buffer.from(
          JSON.stringify({
            ok: true,
            llm_ready: Boolean(eff.apiKey),
            key_source: eff.keySource,
            model: eff.apiKey ? eff.model : "local-tactical-v2",
            dual_channel: true,
            max_forges: MAX_FORGES_PER_RUN,
            youkai_tts_ready: Boolean(cfg.youkaiSpeaker && canSpeak),
            fairy_tts_ready: Boolean(cfg.fairySpeaker && canSpeak),
          }),
          "utf-8"
        );
        res.writeHead(200, {
          "Content-Type": "application/json; charset=utf-8",
          "Content-Length": payload.length,
          "Cache-Control": "no-store",
        });
        res.end(payload);
        return;
      }

      if (req.method === "POST" && cleanPath.startsWith("/api/")) {
        const contentType = String(req.headers["content-type"] || "").split(";", 1)[0].trim().toLowerCase();
        const origin = req.headers.origin;
        const originOk = !origin || /^https?:\/\/(127\.0\.0\.1|localhost)(?::\d+)?$/.test(origin);
        if (contentType !== "application/json" || !originOk) {
          res.writeHead(contentType !== "application/json" ? 415 : 403, { "Content-Type": "application/json; charset=utf-8" });
          res.end(JSON.stringify({ ok: false, error: "json and local origin required" }));
          return;
        }
        // Count bytes, not JS code units. A Chinese character may straddle TCP chunks.
        const chunks = [];
        const maxJsonBytes = 128 * 1024;
        let bytes = 0;
        req.on("data", (c) => {
          bytes += c.length;
          if (bytes <= maxJsonBytes) chunks.push(c);
        });
        req.on("end", () => {
          if (bytes > maxJsonBytes) {
            res.writeHead(413, { "Content-Type": "application/json; charset=utf-8" });
            res.end(JSON.stringify({ ok: false, error: "request too large" }));
            return;
          }
          const raw = Buffer.concat(chunks, bytes).toString("utf8");
          handleApi(req, res, cleanPath, raw, cfg, userDataDir).catch(() => {
            if (res.destroyed || res.writableEnded) return;
            if (res.headersSent) return res.destroy();
            res.writeHead(500, { "Content-Type": "application/json; charset=utf-8" });
            res.end(JSON.stringify({ ok: false, error: "internal error" }));
          });
        });
        return;
      }

      const rel = cleanPath === "/" ? "index.html" : cleanPath.replace(/^\/+/, "");
      const parts = rel.split(/[\\/]+/);
      const fsPath = path.resolve(safeRoot, rel);
      const rootPrefix = safeRoot.endsWith(path.sep) ? safeRoot : safeRoot + path.sep;
      let stat;
      if (!parts.some((part) => !part || part === "." || part === ".." || part.startsWith(".")) &&
          fsPath.startsWith(rootPrefix)) {
        try { stat = fs.statSync(fsPath); } catch (_) { /* missing or removed */ }
      }
      if (!stat?.isFile()) {
        res.writeHead(404);
        res.end("Not Found");
        return;
      }
      const ext = path.extname(fsPath).toLowerCase();
      const ctype = MIME_TYPES[ext] || "application/octet-stream";
      // A skipped cutscene may close the response before a file has opened.
      const streamFile = (opts) => {
        const stream = fs.createReadStream(fsPath, opts);
        stream.on("error", () => res.destroy());
        res.once("close", () => stream.destroy());
        stream.pipe(res);
      };
      const range = req.headers.range;
      if (range) {
        const m = /bytes=(\d*)-(\d*)/.exec(range);
        if (m) {
          let start;
          let end;
          if (m[1] === "" && m[2] !== "") {
            const suffix = Math.min(stat.size, Number(m[2]));
            start = Math.max(0, stat.size - suffix);
            end = stat.size - 1;
          } else {
            start = m[1] ? Number(m[1]) : 0;
            end = m[2] ? Math.min(stat.size - 1, Number(m[2])) : stat.size - 1;
          }
          if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || start >= stat.size || start > end) {
            res.writeHead(416, { "Content-Range": `bytes */${stat.size}` });
            res.end();
            return;
          }
          res.writeHead(206, {
            "Content-Type": ctype,
            "Accept-Ranges": "bytes",
            "Content-Range": `bytes ${start}-${end}/${stat.size}`,
            "Content-Length": end - start + 1,
            "Cache-Control": "no-store",
          });
          streamFile({ start, end });
          return;
        }
      }
      res.writeHead(200, {
        "Content-Type": ctype,
        "Content-Length": stat.size,
        "Accept-Ranges": "bytes",
        "Cache-Control": "no-store",
      });
      streamFile();
    });

    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      resolve({ server, port: addr.port, url: `http://127.0.0.1:${addr.port}/index.html` });
    });
  });
}

module.exports = { startLocalServer };
