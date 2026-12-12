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
  const candidates = [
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

  return {
    apiKey: get("DEEPSEEK_API_KEY"),
    baseUrl: getAlias(["DEEPSEEK_BASE_URL", "LLM_BASE_URL"], "https://api.deepseek.com").replace(/\/+$/, ""),
    model: getAlias(["DEEPSEEK_MODEL", "LLM_MODEL"], "deepseek-flash"),
    doubaoApiKey: get("DOUBAO_API_KEY"),
    doubaoAccessKey: get("DOUBAO_ACCESS_KEY"),
    doubaoAppId: get("DOUBAO_APP_ID"),
    doubaoResourceId: get("DOUBAO_RESOURCE_ID", "seed-icl-2.0"),
    doubaoModel: get("DOUBAO_TTS_MODEL", "seed-tts-2.0-standard"),
    fairySpeaker: getAlias(["FAIRY_SPEAKER", "DOUBAO_SPEAKER"], ""),
    youkaiSpeaker: get("YOUKAI_SPEAKER", "S_T4pXNs3V1"),
  };
}

function localAllyFallback(trigger, text, st = {}) {
  const t = String(text || "").trim().toLowerCase();
  const hp = Number(st.hp ?? 100);
  const mp = Number(st.mp ?? 100);
  const sp = Number(st.sp ?? 0);
  const shield = Number(st.shield ?? 0);
  const bossAlive = Boolean(st.boss_alive);
  const enemyCount = Number(st.enemy_count ?? 0);
  const kinds = new Set(st.enemy_kinds || []);

  if (t) {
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
    if (/(引力|聚怪|做球|划线|连携|配合)/.test(t)) {
      return {
        source: "local",
        thought: bossAlive
          ? "引力黑洞 + YouKai 战金色 QTE 线已就绪！"
          : "引力聚怪黑洞已部署，快用 V/Z/W 群攻收割！",
        tool_calls: [{ name: "deploy_gravity_well", args: { duration: 5.8 } }],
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
    if (/(清|打|杀|炮|掩护|浮游)/.test(t)) {
      const tk = kinds.has("disruptor") ? "disruptor" : "nearest";
      return {
        source: "local",
        thought: "浮游炮编队出击，优先拔除关键节点！",
        tool_calls: [{ name: "deploy_drone_strike", args: { target_kind: tk, count: 3 } }],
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
  if (enemyCount >= 3) {
    return {
      source: "local",
      thought: "引力聚怪黑洞已部署，快用 V/Z/W 群攻收割！",
      tool_calls: [{ name: "deploy_gravity_well", args: { duration: 5.5 } }],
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

function localEnemyDirectorFallback(tele = {}) {
  const spells = tele.spell_counts || {};
  const vCnt = Number(spells.V || 0);
  const zCnt = Number(spells.Z || 0);
  const wCnt = Number(spells.W || 0);
  const rifts = Number(tele.rifts_used || 0);
  const nextWave = Number(tele.next_wave || 2);
  const hasBoss = nextWave === 3 || nextWave >= 6;

  let plan;
  if (wCnt >= Math.max(2, vCnt + 1)) {
    plan = {
      source: "local",
      roster: ["insulator", "glitch", "insulator", "tank", "glitch", "splitter"],
      hp_mult: 1.06,
      speed_mult: 1.03,
      dmg_mult: 1.02,
      affix: "insulated_shell",
      red_brief: "侦测到高频 W 雷暴清场 → 编入【绝缘甲虫】抗雷反制！",
      blue_counter: "Fairy：绝缘甲虫怕 V 寒冰碎甲，画 V 或等我寒冰脉冲破防！",
    };
  } else if (rifts >= 2) {
    plan = {
      source: "local",
      roster: ["disruptor", "glitch", "splitter", "disruptor", "tank", "glitch"],
      hp_mult: 1.05,
      speed_mult: 1.02,
      dmg_mult: 1.03,
      affix: "sp_jammer",
      red_brief: "空间裂隙释放过频 → 投入【SP 干扰浮标】压制充能！",
      blue_counter: "Fairy：干扰塔极脆，单手一划或交给我浮游炮立刻拔除！",
    };
  } else if (vCnt >= Math.max(2, zCnt + 1)) {
    plan = {
      source: "local",
      roster: ["phase", "glitch", "phase", "tank", "splitter", "glitch"],
      hp_mult: 1.05,
      speed_mult: 1.04,
      dmg_mult: 1.02,
      affix: "phase_blink",
      red_brief: "侦测到冰冻控场打法 → 派遣【相位幽灵】周期闪现突防！",
      blue_counter: "Fairy：相位幽灵被我锁定就会瘫痪，看红框集火收割！",
    };
  } else {
    plan = {
      source: "local",
      roster: nextWave >= 3
        ? ["splitter", "tank", "glitch", "insulator", "phase", "splitter"]
        : ["tank", "insulator", "splitter", "glitch", "tank", "disruptor"],
      hp_mult: 1.06,
      speed_mult: 1.03,
      dmg_mult: 1.03,
      affix: "split_swarm",
      red_brief: "投入【裂变晶核 + 混编小队】考验正面与聚怪防线！",
      blue_counter: "Fairy：晶核会分裂子体，适合 W 大范围雷暴或裂隙一锅端！",
    };
  }

  return validateEnemyPlan(plan, tele);
}

function validateEnemyPlan(rawPlan = {}, tele = {}) {
  const nextWave = Math.max(2, Number(tele.next_wave || 2));
  const fastStreak = Math.max(0, Number(tele.fast_clear_streak || 0));
  const lossStreak = Math.max(0, Number(tele.loss_streak || 0));
  const controlMode = String(tele.control_mode || "gesture");
  const silentEase = lossStreak >= 2;
  let baseCount = Math.min(11, 6 + (nextWave - 1) + Math.min(2, fastStreak));
  if (silentEase) baseCount = Math.max(5, baseCount - 1);
  const validKinds = new Set(["glitch", "tank", "insulator", "phase", "disruptor", "splitter"]);
  const cleaned = Array.isArray(rawPlan.roster) ? rawPlan.roster.filter((k) => typeof k === "string" && validKinds.has(k)) : [];
  const source = cleaned.length ? cleaned : ["glitch", "insulator", "tank", "splitter"];
  const maxEachSpecial = silentEase ? 2 : Math.min(4, 2 + fastStreak);
  const specialCounts = {};
  const roster = [];
  let idx = 0;
  while (roster.length < baseCount) {
    let kind = source[idx++ % source.length];
    if (kind !== "glitch") {
      if ((specialCounts[kind] || 0) >= maxEachSpecial) kind = "glitch";
      else specialCounts[kind] = (specialCounts[kind] || 0) + 1;
    }
    roster.push(kind);
    if (idx > 48) roster.push("glitch");
  }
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
  }
  return {
    ok: true,
    source: rawPlan.source || "local",
    next_wave: nextWave,
    has_boss: nextWave % 3 === 0,
    roster,
    hp_mult: Number(hp.toFixed(3)),
    speed_mult: Number(speed.toFixed(3)),
    dmg_mult: Number(dmg.toFixed(3)),
    affix,
    red_brief: String(rawPlan.red_brief || (fastStreak >= 2 && !silentEase ? `检测到连续速通 x${fastStreak}，红方升级反制编队！` : `第 ${nextWave} 波针对编队已部署。`)).slice(0, 48),
    blue_counter: String(rawPlan.blue_counter || "Fairy：已识破敌阵，准备中路引力做球。").slice(0, 48),
  };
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
  const llm = await postDeepSeek(cfg, {
    temperature: 0.55,
    max_tokens: 260,
    messages: [
      { role: "system", content: `你是《FAIRY 结印防线·3D》的 YouKai 与 Fairy 剧情对白生成器。只负责对白和意图判断，不负责裁决结局或修改状态。合法 intent 只有：${intentList}。严格返回 JSON：{"intent":"...","youkai_reply":"...","fairy_reply":"...","mood":"smug|smirk|shaken|furious|intrigued"}。不得输出结局名、内部状态名或触发说明。` },
      { role: "user", content: `第${body.turn || 1}/5轮，已观察到=${JSON.stringify([...broken])}，已形成的默契=${JSON.stringify([...seedFlags])}。玩家发言：${String(body.text || "")}` },
    ],
    response_format: { type: "json_object" },
  });
  try {
    const content = llm?.choices?.[0]?.message?.content;
    if (!content) return null;
    const parsed = JSON.parse(String(content).replace(/^```json\s*|```$/g, "").trim());
    if (!DEBATE_CONFIG.intents.includes(parsed.intent)) return null;
    return {
      intent: parsed.intent,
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
  if (!intent) {
    const llm = await llmDebate(cfg, body, broken, seedFlags);
    if (llm) {
      intent = llm.intent;
      reply = llm.reply;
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



async function postDeepSeek(cfg, payload) {
  if (!cfg.apiKey) return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 14000);
  try {
    const resp = await fetch(`${cfg.baseUrl}/v1/chat/completions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${cfg.apiKey}`,
      },
      body: JSON.stringify({ model: cfg.model, ...payload }),
      signal: controller.signal,
    });
    if (!resp.ok) return null;
    return await resp.json();
  } catch (_) {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function handleApi(req, res, cleanPath, rawBody, cfg, userDataDir) {
  let body = {};
  try {
    body = rawBody ? JSON.parse(rawBody) : {};
  } catch (_) {
    res.writeHead(400, { "Content-Type": "application/json; charset=utf-8" });
    res.end(JSON.stringify({ ok: false, error: "invalid json" }));
    return;
  }

  const sendJson = (obj) => {
    const buf = Buffer.from(JSON.stringify(obj), "utf-8");
    res.writeHead(200, {
      "Content-Type": "application/json; charset=utf-8",
      "Content-Length": buf.length,
      "Cache-Control": "no-store",
    });
    res.end(buf);
  };

  if (cleanPath === "/api/agent/decide") {
    const st = body.state && typeof body.state === "object" ? body.state : {};
    const result = localAllyFallback(String(body.trigger || "auto"), String(body.text || ""), st);
    result.ok = true;
    sendJson(result);
    return;
  }

  if (cleanPath === "/api/agent/enemy_director") {
    sendJson(localEnemyDirectorFallback(body));
    return;
  }

  if (cleanPath === "/api/youkai/debate") {
    sendJson(await callYoukaiDebate(cfg, body));
    return;
  }

  if (cleanPath === "/api/tts/speak") {
    const text = String(body.text || "").trim();
    const role = String(body.role || "youkai");
    if (!text) {
      sendJson({ ok: false, reason: "empty text" });
      return;
    }
    const speaker = role === "fairy" ? cfg.fairySpeaker : cfg.youkaiSpeaker;
    const hash = crypto.createHash("md5").update(`${speaker}|${text.slice(0, 240)}`).digest("hex");
    const cacheDirs = [
      userDataDir ? path.join(userDataDir, "tts_cache") : null,
      path.join(cfg.rootDir || ".", "assets", "youkai", "tts_cache"),
    ].filter(Boolean);
    const cacheFile = path.join(cacheDirs[0], `${hash}.mp3`);
    const cachedFile = cacheDirs.map((dir) => path.join(dir, `${hash}.mp3`)).find((file) => fs.existsSync(file));
    if (cachedFile) {
      const audio = fs.readFileSync(cachedFile);
      res.writeHead(200, { "Content-Type": "audio/mpeg", "Content-Length": audio.length });
      res.end(audio);
      return;
    }
    if (!speaker || (!cfg.doubaoApiKey && !cfg.doubaoAccessKey)) {
      sendJson({ ok: false, reason: "tts_not_configured" });
      return;
    }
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
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 10000);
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
      const raw = await r.text();
      clearTimeout(timer);
      const chunks = [];
      for (const line of raw.split(/\r?\n/)) {
        const s = line.trim();
        if (!s) continue;
        try {
          const obj = JSON.parse(s);
          if (obj.data) chunks.push(Buffer.from(obj.data, "base64"));
        } catch (_) {}
      }
      if (chunks.length > 0) {
        const audioBuf = Buffer.concat(chunks);
        try {
          fs.mkdirSync(cacheDirs[0], { recursive: true });
          fs.writeFileSync(cacheFile, audioBuf);
        } catch (_) {}
        res.writeHead(200, { "Content-Type": "audio/mpeg", "Content-Length": audioBuf.length });
        res.end(audioBuf);
        return;
      }
    } catch (_) {}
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
      let cleanPath;
      try {
        cleanPath = decodeURIComponent((req.url || "/").split("?")[0]);
      } catch (_) {
        res.writeHead(400, { "Content-Type": "text/plain; charset=utf-8" });
        res.end("Malformed URL");
        return;
      }
      if (req.method === "GET" && cleanPath === "/api/agent/status") {
        const payload = Buffer.from(
          JSON.stringify({
            ok: true,
            llm_ready: Boolean(cfg.apiKey),
            model: cfg.apiKey ? cfg.model : "local-tactical-v2",
            dual_channel: true,
            youkai_tts_ready: Boolean(cfg.youkaiSpeaker),
            fairy_tts_ready: Boolean(cfg.fairySpeaker && (cfg.doubaoApiKey || cfg.doubaoAccessKey)),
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
        let raw = "";
        let tooLarge = false;
        req.on("data", (c) => {
          if (raw.length + c.length > 131072) tooLarge = true;
          else if (!tooLarge) raw += c;
        });
        req.on("end", () => {
          if (tooLarge) {
            res.writeHead(413, { "Content-Type": "application/json; charset=utf-8" });
            res.end(JSON.stringify({ ok: false, error: "request too large" }));
            return;
          }
          handleApi(req, res, cleanPath, raw, cfg, userDataDir).catch(() => {
            res.writeHead(500);
            res.end("Internal Error");
          });
        });
        return;
      }

      const rel = cleanPath === "/" ? "index.html" : cleanPath.replace(/^\/+/, "");
      const parts = rel.split(/[\\/]+/);
      const fsPath = path.resolve(safeRoot, rel);
      const rootPrefix = safeRoot.endsWith(path.sep) ? safeRoot : safeRoot + path.sep;
      if (parts.some((part) => !part || part === "." || part === ".." || part.startsWith(".")) ||
          !(fsPath === safeRoot || fsPath.startsWith(rootPrefix)) || !fs.existsSync(fsPath) || fs.statSync(fsPath).isDirectory()) {
        res.writeHead(404);
        res.end("Not Found");
        return;
      }
      const ext = path.extname(fsPath).toLowerCase();
      const ctype = MIME_TYPES[ext] || "application/octet-stream";
      const stat = fs.statSync(fsPath);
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
          fs.createReadStream(fsPath, { start, end }).pipe(res);
          return;
        }
      }
      res.writeHead(200, {
        "Content-Type": ctype,
        "Content-Length": stat.size,
        "Accept-Ranges": "bytes",
        "Cache-Control": "no-store",
      });
      fs.createReadStream(fsPath).pipe(res);
    });

    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      resolve({ server, port: addr.port, url: `http://127.0.0.1:${addr.port}/index.html` });
    });
  });
}

module.exports = { startLocalServer };
