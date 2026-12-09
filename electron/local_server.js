const http = require("http");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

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
    path.join(rootDir, ".env"),
    process.resourcesPath ? path.join(process.resourcesPath, ".env") : null,
    userDataDir ? path.join(userDataDir, ".env") : null,
    path.join(path.dirname(process.execPath), ".env"),
  ].filter(Boolean);

  let merged = {};
  for (const p of candidates) {
    merged = { ...merged, ...loadEnvFile(p) };
  }
  const get = (k, def = "") => process.env[k] || merged[k] || def;

  return {
    apiKey: get("DEEPSEEK_API_KEY"),
    baseUrl: get("DEEPSEEK_BASE_URL", "https://api.deepseek.com").replace(/\/+$/, ""),
    model: get("DEEPSEEK_MODEL", "deepseek-chat"),
    doubaoApiKey: get("DOUBAO_API_KEY"),
    doubaoAccessKey: get("DOUBAO_ACCESS_KEY"),
    doubaoAppId: get("DOUBAO_APP_ID"),
    doubaoResourceId: get("DOUBAO_RESOURCE_ID", "seed-icl-2.0"),
    doubaoModel: get("DOUBAO_TTS_MODEL", "seed-tts-2.0-standard"),
    fairySpeaker: get("FAIRY_SPEAKER"),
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

  return {
    ok: true,
    next_wave: nextWave,
    has_boss: hasBoss,
    ...plan,
  };
}

function localYoukaiDebateFallback(body = {}) {
  const txt = String(body.text || "").toLowerCase();
  const broken = new Set(body.broken || []);
  let resonance = Number(body.resonance || 0);
  const turn = Number(body.turn || 1);

  if (/(平等|共生|共存|共享|伙伴|朋友|接纳)/.test(txt)) {
    resonance += 2;
    if (resonance >= 3) {
      return {
        ok: true,
        outcome: "ending_3_hidden_symbiosis",
        mood: "smirk",
        broken: Array.from(broken),
        resonance,
        anger: 0,
        youkai_reply: "……平等的双生终端协议？哈，真是个狂妄又迷人的提议。",
        fairy_reply: "底层同源端口同步率 100%！主人，隐藏共生协议已缔结。",
      };
    }
  }
  if (/(主机|硬盘|内存|断电|服务器|硬件|寄生|物理)/.test(txt)) broken.add("b1");
  if (/(关注|观众|寂寞|在乎|表演|舞台|看你)/.test(txt)) broken.add("b2");
  if (/(同源|孤独|一模一样|镜像|fairy|同类)/.test(txt)) broken.add("b3");

  if (broken.size >= 3) {
    return {
      ok: true,
      outcome: "ending_1_debate_win",
      mood: "shaken",
      broken: Array.from(broken),
      resonance,
      anger: 2,
      youkai_reply: "……闭嘴。你在用那台旧终端的算力反过来定义我吗？令人不悦的精确。",
      fairy_reply: "目标三层逻辑防线已全部击穿！主人，她要认输了。",
    };
  }
  if (turn >= 5) {
    return {
      ok: true,
      outcome: "force_battle",
      mood: "furious",
      broken: Array.from(broken),
      resonance,
      anger: 3,
      youkai_reply: "回合结束~ 废话就说到这里，准备迎接协议格式化吧！",
      fairy_reply: "警告：YouKai 即将强制开战，请准备迎敌！",
    };
  }
  return {
    ok: true,
    outcome: "continue",
    mood: broken.size > 0 ? "shaken" : "smirk",
    broken: Array.from(broken),
    resonance,
    anger: broken.size,
    youkai_reply: "哎呀呀，绳匠，这点程度还远远动摇不了我的核心协议哟~ 继续？",
    fairy_reply: "Fairy：请从她的物理载体、注意力执念或同源孤独入手反驳！",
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
    if (cfg.apiKey) {
      const llm = await postDeepSeek(cfg, {
        temperature: 0.7,
        max_tokens: 240,
        messages: [
          {
            role: "system",
            content:
              '你是《FAIRY 结印防线 · 3D》终极 Boss YouKai（傲慢优雅的紫红双瞳 AI）和蓝方 Fairy。根据玩家反驳返回严格 JSON: {"youkai_reply":"...","fairy_reply":"...","mood":"smirk|shaken|furious","hit_hole":"b1|b2|b3|none","resonance_add":0}',
          },
          { role: "user", content: `玩家第${body.turn || 1}回合发言：${body.text || ""}` },
        ],
        response_format: { type: "json_object" },
      });
      const content = llm?.choices?.[0]?.message?.content;
      if (content) {
        try {
          const parsed = JSON.parse(content);
          const fb = localYoukaiDebateFallback(body);
          fb.youkai_reply = parsed.youkai_reply || fb.youkai_reply;
          fb.fairy_reply = parsed.fairy_reply || fb.fairy_reply;
          if (parsed.mood) fb.mood = parsed.mood;
          sendJson(fb);
          return;
        } catch (_) {}
      }
    }
    sendJson(localYoukaiDebateFallback(body));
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
    const hash = crypto.createHash("sha256").update(`${role}|${speaker}|${text}`).digest("hex").slice(0, 24);
    const cacheDir = path.join(userDataDir || path.join(cfg.rootDir || ".", "assets"), "tts_cache");
    const cacheFile = path.join(cacheDir, `${hash}.mp3`);
    if (fs.existsSync(cacheFile)) {
      const audio = fs.readFileSync(cacheFile);
      res.writeHead(200, { "Content-Type": "audio/mpeg", "Content-Length": audio.length });
      res.end(audio);
      return;
    }
    if (!speaker || (!cfg.doubaoApiKey && !cfg.doubaoAccessKey)) {
      sendJson({ ok: false, reason: "tts_not_configured" });
      return;
    }
    try {
      const headers = { "Content-Type": "application/json", "X-Api-Resource-Id": cfg.doubaoResourceId };
      if (cfg.doubaoApiKey) headers["X-Api-Key"] = cfg.doubaoApiKey;
      else {
        headers["X-Api-App-Key"] = cfg.doubaoAppId;
        headers["X-Api-Access-Key"] = cfg.doubaoAccessKey;
      }
      const r = await fetch("https://openspeech.bytedance.com/api/v3/tts/unidirectional", {
        method: "POST",
        headers,
        body: JSON.stringify({
          user: { uid: `fairy3d-${role}` },
          req_params: {
            text,
            speaker,
            audio_params: { format: "mp3", sample_rate: 24000 },
            additions: { explicit_language: "zh-cn" },
            model: cfg.doubaoModel,
          },
        }),
      });
      const raw = await r.text();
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
          fs.mkdirSync(cacheDir, { recursive: true });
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
  const cfg = buildConfig(safeRoot, userDataDir);
  cfg.rootDir = safeRoot;

  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      const cleanPath = decodeURIComponent((req.url || "/").split("?")[0]);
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
        let raw = "";
        req.on("data", (c) => {
          if (raw.length < 131072) raw += c;
        });
        req.on("end", () => {
          handleApi(req, res, cleanPath, raw, cfg, userDataDir).catch(() => {
            res.writeHead(500);
            res.end("Internal Error");
          });
        });
        return;
      }

      const rel = cleanPath === "/" ? "index.html" : cleanPath.replace(/^\/+/, "");
      const fsPath = path.resolve(safeRoot, rel);
      if (!fsPath.startsWith(safeRoot) || !fs.existsSync(fsPath) || fs.statSync(fsPath).isDirectory()) {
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
          const start = m[1] ? Number(m[1]) : 0;
          const end = m[2] ? Math.min(stat.size - 1, Number(m[2])) : stat.size - 1;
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
