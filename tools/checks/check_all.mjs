#!/usr/bin/env node
/**
 * FAIRY 结印防线 3D — 零依赖自动化不变量与契约检查 (C1, C3-C8, C11-C12)
 * Run: node tools/checks/check_all.mjs (or `npm run check`)
 */
import fs from "fs";
import os from "os";
import path from "path";
import http from "http";
import { execFileSync, spawn, spawnSync } from "child_process";
import { createRequire } from "module";
import { fileURLToPath } from "url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, "..", "..");
const errors = [];
const passes = [];

function ok(name, detail = "") {
  passes.push(detail ? `${name}: ${detail}` : name);
}

function fail(name, detail) {
  errors.push(`${name}: ${detail}`);
}

function readUtf8(relPath) {
  return fs.readFileSync(path.join(ROOT, relPath), "utf-8");
}

function httpRequest({ port, method = "GET", reqPath = "/", headers = {}, body = null }) {
  // Always send Content-Length like browser fetch does: Python's BaseHTTPRequestHandler cannot read chunked bodies.
  const finalHeaders = body !== null ? { ...headers, "Content-Length": Buffer.byteLength(body) } : headers;
  return new Promise((resolve, reject) => {
    const req = http.request(
      { host: "127.0.0.1", port, method, path: reqPath, headers: finalHeaders, timeout: 6000 },
      (res) => {
        const chunks = [];
        res.on("data", (c) => chunks.push(c));
        res.on("end", () => {
          const bytes = Buffer.concat(chunks);
          resolve({
            status: res.statusCode,
            headers: res.headers,
            body: bytes.toString("utf-8"),
            bytes,
          });
        });
      }
    );
    req.on("error", reject);
    req.on("timeout", () => {
      req.destroy(new Error("timeout"));
    });
    if (body !== null) req.write(body);
    req.end();
  });
}

// ---------- C1: DOM ID & Null-Safety Guard ----------
function checkDomIds() {
  const indexHtml = readUtf8("index.html");
  const gameJs = readUtf8("game3d.js");
  const indexIds = new Set([...indexHtml.matchAll(/\bid\s*=\s*"([^"]+)"/g)].map((m) => m[1]));

  const uiBlockMatch = gameJs.match(/const ui\s*=\s*\{([\s\S]*?)\n\};/);
  const aliasMap = new Map();
  if (uiBlockMatch) {
    for (const line of uiBlockMatch[1].split(/\r?\n/)) {
      const m = line.match(/^\s*([A-Za-z0-9_]+)\s*:\s*\$\("([^"]+)"\)/);
      if (m) aliasMap.set(m[2], m[1]);
    }
  }

  const unguardedMissing = [];
  for (const m of gameJs.matchAll(/\$\("([^"]+)"\)/g)) {
    const domId = m[1];
    if (indexIds.has(domId)) continue;
    const alias = aliasMap.get(domId);
    if (!alias) {
      unguardedMissing.push(`${domId} (direct $() not in index.html)`);
      continue;
    }
    const accRe = new RegExp(`(?<!if\\s*\\(\\s*ui\\.${alias}\\s*\\)\\s*)\\bui\\.${alias}\\s*\\.`, "g");
    const lines = gameJs.split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (!line.includes(`ui.${alias}.`)) continue;
      const winStart = Math.max(0, i - 5);
      const nearby = lines.slice(winStart, i + 1).join("\n");
      if (
        nearby.includes(`if (ui.${alias})`) ||
        nearby.includes(`ui.${alias} &&`) ||
        nearby.includes(`!ui.${alias}`) ||
        line.includes(`ui.${alias}?.`) ||
        /card-\$\{/.test(line)
      ) {
        continue;
      }
      if (accRe.test(line)) {
        unguardedMissing.push(`ui.${alias} (#${domId}) at game3d.js:${i + 1}`);
      }
    }
  }

  const scHtml = readUtf8("showcase.html");
  const scJs = readUtf8("showcase.js");
  const scIds = new Set([...scHtml.matchAll(/\bid\s*=\s*"([^"]+)"/g)].map((m) => m[1]));
  const scLines = scJs.split(/\r?\n/);
  for (let i = 0; i < scLines.length; i++) {
    const m = scLines[i].match(/const\s+([A-Za-z0-9_]+)\s*=\s*document\.getElementById\("([^"]+)"\)/);
    if (!m) continue;
    const [, varName, domId] = m;
    if (scIds.has(domId)) continue;
    const nextBlock = scLines.slice(i, i + 4).join("\n");
    if (!nextBlock.includes(`if (${varName})`) && !nextBlock.includes(`${varName}?.`)) {
      unguardedMissing.push(`showcase.js #${domId} (${varName})`);
    }
  }

  if (unguardedMissing.length > 0) {
    fail("C1 DOM Guard", `Unguarded missing IDs: ${unguardedMissing.join("; ")}`);
  } else {
    ok("C1 DOM Guard", `${indexIds.size} index IDs & ${scIds.size} showcase IDs verified`);
  }
}

// ---------- C3: Asset Reference Existence ----------
function checkAssets() {
  const filesToScan = ["index.html", "game3d.js", "prologue.js", "showcase.html", "showcase.js", "style.css", "showcase.css", "agent_lab.html", "agent_lab.mjs", "agent_lab.css"];
  const referenced = new Set();
  const re = /(?:\.\/)?(assets\/[A-Za-z0-9_/\-\.]+\.(?:png|jpg|jpeg|svg|mp3|mp4|wav|ico))/g;
  for (const rel of filesToScan) {
    const txt = readUtf8(rel);
    for (const m of txt.matchAll(re)) {
      referenced.add(m[1]);
    }
  }
  const missing = [];
  for (const assetRel of referenced) {
    if (!fs.existsSync(path.join(ROOT, assetRel))) missing.push(assetRel);
  }
  if (/\.png\b/i.test(readUtf8("index.html"))) {
    fail("C3 Index SVG-Only", "index.html must use SVG/canvas instead of .png references");
  }
  if (missing.length > 0) {
    fail("C3 Assets", `Missing referenced files: ${missing.join(", ")}`);
  } else {
    ok("C3 Assets", `${referenced.size} literal asset references exist on disk & index.html is PNG-free`);
  }
}

// ---------- C4/C5: Electron Packaging & Secret Hygiene ----------
function checkPackagingAndSecrets() {
  const pkg = JSON.parse(readUtf8("package.json"));
  const buildFiles = (pkg.build && pkg.build.files) || [];
  const forbiddenPatterns = ["assets/video", "showcase", "animations", ".env", "*.py"];
  const badGlobs = buildFiles.filter((g) => forbiddenPatterns.some((p) => String(g).includes(p)));
  if (badGlobs.length > 0) {
    fail("C4 Electron Glob", `Pure-game package.json includes forbidden globs: ${badGlobs.join(", ")}`);
  } else {
    ok("C4 Electron Glob", `${buildFiles.length} clean build.files entries`);
  }

  for (const asset of ["agent_tools.json", "agent_runtime.mjs"]) {
    if (!buildFiles.includes(asset) || !fs.existsSync(path.join(ROOT, asset))) fail("C4 Agent", "Missing " + asset);
  }
  for (const asset of ["hand_worker.js", "vendor/mediapipe/hands/hand_landmark_lite.tflite",
    "vendor/mediapipe/hands/hands_solution_wasm_bin.js", "vendor/mediapipe/hands/hands_solution_wasm_bin.wasm"]) {
    if (!buildFiles.includes(asset) || !fs.existsSync(path.join(ROOT, asset))) fail("C4 Hands", "Missing " + asset);
  }
  if (!buildFiles.includes("eye_tracks.mjs")) fail("C4 Eye Tracks", "Missing eye_tracks.mjs in package");
  if (!buildFiles.includes("battle_look.js")) fail("C4 Battle Look", "Missing battle_look.js in package");
  if (!buildFiles.includes("render_quality.mjs")) fail("C4 Render Quality", "Missing render_quality.mjs in package");
  if (!buildFiles.includes("battle_runtime.js")) fail("C4 Runtime Module", "Missing battle_runtime.js in build.files");
  const gitignore = readUtf8(".gitignore");
  for (const reqIgnore of [".env", "node_modules/", "dist_electron/"]) {
    if (!gitignore.includes(reqIgnore)) fail("C5 Gitignore", `Missing '${reqIgnore}' in .gitignore`);
  }

  const asarPath = path.join(ROOT, "dist_electron", "win-unpacked", "resources", "app.asar");
  if (fs.existsSync(asarPath)) {
    const sizeMb = fs.statSync(asarPath).size / (1024 * 1024);
    if (sizeMb > 100) {
      fail("C5 app.asar Size", `Expected pure-game app.asar <= 100 MB, got ${sizeMb.toFixed(2)} MB`);
    } else {
      ok("C5 app.asar Size", `${sizeMb.toFixed(2)} MB (<= 100 MB pure-game bound)`);
    }
    const freshnessFiles = ["agent_tools.json", "agent_runtime.mjs", "index.html", "style.css", "game3d.js", "hand_worker.js", "battle_look.js", "render_quality.mjs", "battle_runtime.js", "recognizer.js",
      "audio.js", "ai_eye.js", "eye_tracks.mjs", "assets/svg/fairy_eye.svg", "assets/svg/youkai_eye.svg", "prologue.js", "tutorial.js", "stage_art.js", "phase2_cutscene.js",
      "perf_probe.js", "electron/main.js", "electron/local_server.js", "debate_config.json", "package.json"];
    const latestSourceMtime = Math.max(...freshnessFiles.map((rel) => fs.statSync(path.join(ROOT, rel)).mtimeMs));
    const asarMtime = fs.statSync(asarPath).mtimeMs;
    if (asarMtime + 1000 < latestSourceMtime) {
      fail("C5 Build Freshness", `dist_electron app.asar predates source changes (${new Date(asarMtime).toISOString()} < ${new Date(latestSourceMtime).toISOString()})`);
    } else {
      ok("C5 Build Freshness", "Electron app.asar is newer than packaged source inputs");
    }
  } else {
    fail("C5 Build Freshness", "dist_electron/win-unpacked/resources/app.asar is missing");
  }

  const trackedOut = execFileSync("git", ["ls-files"], { cwd: ROOT, encoding: "utf-8" });
  const tracked = trackedOut.split(/\r?\n/).filter(Boolean);
  const trackedEnv = tracked.filter((f) => path.basename(f) === ".env" || (f.endsWith(".env") && !f.endsWith(".env.example")));
  if (trackedEnv.length > 0) {
    fail("C5 Secret Hygiene", `Tracked .env file(s): ${trackedEnv.join(", ")}`);
  }
  const secretRe = /\bsk-[A-Za-z0-9]{20,}\b|(?:DEEPSEEK_API_KEY|DOUBAO_API_KEY|DOUBAO_ACCESS_KEY)[ \t]*=[ \t]*["']?[A-Za-z0-9\-_]{16,}/;
  const leaky = [];
  for (const rel of tracked) {
    if (!/\.(js|mjs|py|html|css|json|md|txt|bat|example)$/.test(rel)) continue;
    const abs = path.join(ROOT, rel);
    if (!fs.existsSync(abs)) continue;
    const content = readUtf8(rel);
    if (secretRe.test(content)) leaky.push(rel);
  }
  if (leaky.length > 0) {
    fail("C5 Secret Scan", `Potential secret literal in tracked files: ${leaky.join(", ")}`);
  } else {
    ok("C5 Secret Hygiene", `${tracked.length} tracked files clean`);
  }
}

// ---------- C6: Dual-Backend API Route Parity ----------
function checkRouteParity() {
  const gameJs = readUtf8("game3d.js");
  const serverPy = readUtf8("server.py");
  const localJs = readUtf8("electron/local_server.js");

  const feRoutes = new Set([...gameJs.matchAll(/fetch\(\s*["'](\/api\/[^"']+)["']/g)].map((m) => m[1]));
  const pyRoutes = new Set([...serverPy.matchAll(/path\s*==\s*["'](\/api\/[^"']+)["']/g)].map((m) => m[1]));
  const nodeRoutes = new Set([...localJs.matchAll(/cleanPath\s*===\s*["'](\/api\/[^"']+)["']/g)].map((m) => m[1]));

  const routeIssues = [];
  for (const r of feRoutes) {
    if (!pyRoutes.has(r)) routeIssues.push(`missing in server.py: ${r}`);
    if (!nodeRoutes.has(r)) routeIssues.push(`missing in local_server.js: ${r}`);
  }
  for (const r of pyRoutes) {
    if (!feRoutes.has(r)) routeIssues.push(`dead route in server.py: ${r}`);
  }
  for (const r of nodeRoutes) {
    if (!feRoutes.has(r)) routeIssues.push(`dead route in local_server.js: ${r}`);
  }

  if (routeIssues.length > 0) {
    fail("C6 Route Parity", routeIssues.join("; "));
  } else {
    ok("C6 Route Parity", `All ${feRoutes.size} /api/* routes aligned across frontend, Python, and Electron`);
  }
}

// Ask the OS for a free loopback port so C7 never collides with a running dev server.
function getFreePort() {
  return new Promise((resolve, reject) => {
    const probe = http.createServer();
    probe.unref();
    probe.on("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const { port } = probe.address();
      probe.close(() => resolve(port));
    });
  });
}

// ---------- C7: Offline Contract Smoke Tests (Electron Node + Pythonw) ----------
async function checkBackendContracts() {
  // This CLI exits after its checks. Never pass provider configuration to either backend.
  process.env.FAIRY_IGNORE_DOTENV = "1";
  for (const k of ["DEEPSEEK_API_KEY", "OPENAI_API_KEY", "DOUBAO_API_KEY", "DOUBAO_ACCESS_KEY", "HTTP_PROXY", "HTTPS_PROXY", "http_proxy", "https_proxy"]) {
    process.env[k] = "";
  }

  // 1. Electron Node backend
  const localModPath = path.join(ROOT, "electron", "local_server.js");
  const { startLocalServer } = createRequire(__filename)(localModPath);
  const nodeRoot = fs.mkdtempSync(path.join(os.tmpdir(), "fairy-c7-node-"));
  fs.writeFileSync(path.join(nodeRoot, "index.html"), "<html>FAIRY</html>");
  const { server: srv1, port: port1 } = await startLocalServer({ rootDir: nodeRoot });
  let nodeReplay = null;
  const replayCases = [
    ["probe_host", "probe_audience", "probe_isolation"],
    ["wager_restraint"],
    ["ack_same_syntax", "wager_restraint"],
    ["insult", "insult"],
  ];
  try {
    const nodeErrBase = errors.length;
    const st = await httpRequest({ port: port1, reqPath: "/api/agent/status" });
    const stJson = JSON.parse(st.body);
    if (st.status !== 200 || stJson.ok !== true || typeof stJson.llm_ready !== "boolean") {
      fail("C7 Node Status", `Unexpected status: ${st.status} ${st.body}`);
    }
    const dec = await httpRequest({
      port: port1,
      method: "POST",
      reqPath: "/api/agent/decide",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        trigger: "auto",
        text: "",
        strategy: "defend",
        memory: [{ wave: 1, tool: "tactical_freeze", outcome: "冻结3敌" }],
        state: { hp: 70, shield: 10, mp: 60, sp: 10, enemy_count: 3, boss_alive: false },
      }),
    });
    const decJson = JSON.parse(dec.body);
    if (!decJson.ok || !Array.isArray(decJson.tool_calls) || typeof decJson.thought !== "string" || decJson.strategy !== "defend") {
      fail("C7 Node Decide", `Invalid schema: ${dec.body}`);
    }
    const tst = await httpRequest({
      port: port1,
      method: "POST",
      reqPath: "/api/agent/test_connection",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    const tstJson = JSON.parse(tst.body);
    if (tst.status !== 200 || !tstJson.ok || tstJson.connected !== false || tstJson.source !== "local") {
      fail("C7 Node Test Connection", `Invalid schema: ${tst.status} ${tst.body}`);
    }
    const ref = await httpRequest({
      port: port1,
      method: "POST",
      reqPath: "/api/agent/reflect",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ outcome: "gameover", wave: 4, score: 3200, hp: 0, total_kills: 28, spells_cast: 12, rifts_used: 2, spell_counts: { V: 2, Z: 2, W: 7, O: 1 }, agent_tools: 6 }),
    });
    const refJson = JSON.parse(ref.body);
    if (ref.status !== 200 || !refJson.ok || !refJson.summary || !refJson.strength || !refJson.weakness || !refJson.next_tip || !refJson.memory_tag) {
      fail("C7 Node Reflect", `Invalid schema: ${ref.status} ${ref.body}`);
    }
    const dir = await httpRequest({
      port: port1,
      method: "POST",
      reqPath: "/api/agent/enemy_director",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ next_wave: 6, spell_counts: { V: 2, Z: 1, W: 3 } }),
    });
    const dirJson = JSON.parse(dir.body);
    if (!dirJson.ok || !Array.isArray(dirJson.roster) || dirJson.has_boss !== true) {
      fail("C7 Node Director", `Invalid schema: ${dir.body}`);
    }
    const dirStage2 = await httpRequest({
      port: port1,
      method: "POST",
      reqPath: "/api/agent/enemy_director",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ stage: 2, stage_waves: 3, next_wave: 3, allowed_kinds: ["glitch", "tank", "insulator", "splitter"], agent_strategy: "defend", spell_counts: { V: 3, Z: 0, W: 1 } }),
    });
    const dirS2Json = JSON.parse(dirStage2.body);
    const s2Allowed = new Set(["glitch", "tank", "insulator", "splitter"]);
    if (
      dirStage2.status !== 200 || !dirS2Json.ok || dirS2Json.has_boss !== true ||
      !Array.isArray(dirS2Json.roster) || dirS2Json.roster.some((k) => !s2Allowed.has(k)) ||
      !dirS2Json.detected_habit || !dirS2Json.affix_label ||
      !Array.isArray(dirS2Json.roster_summary) || !dirS2Json.roster_summary.length || !dirS2Json.fairy_plan
    ) {
      fail("C7 Node Stage2 Director", `Invalid stage-scoped schema: ${dirStage2.status} ${dirStage2.body}`);
    }
    const frg = await httpRequest({
      port: port1,
      method: "POST",
      reqPath: "/api/agent/forge_options",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ upgrades_used: 0, forged_skills: [], spell_counts: { V: 2, Z: 1 }, hp: 82, enemy_affix: "none" }),
    });
    const frgJson = JSON.parse(frg.body);
    if (
      frg.status !== 200 || !frgJson.ok || frgJson.allowed !== true ||
      frgJson.remaining_forges !== 3 || frgJson.max_forges !== 3 ||
      !Array.isArray(frgJson.options) || frgJson.options.length !== 3 ||
      frgJson.options.some((o) => !o.id || !o.skill || !o.name || !o.gain || !o.cost || !o.mods)
    ) {
      fail("C7 Node Forge Open", `Invalid schema: ${frg.status} ${frg.body}`);
    }
    const frgCap = await httpRequest({
      port: port1,
      method: "POST",
      reqPath: "/api/agent/forge_options",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ upgrades_used: 3, forged_skills: ["V", "Z", "W"] }),
    });
    const frgCapJson = JSON.parse(frgCap.body);
    if (frgCap.status !== 200 || !frgCapJson.ok || frgCapJson.allowed !== false || !Array.isArray(frgCapJson.options) || frgCapJson.options.length !== 0) {
      fail("C7 Node Forge Cap", `Expected cap rejection: ${frgCap.status} ${frgCap.body}`);
    }
    const deb = await httpRequest({
      port: port1,
      method: "POST",
      reqPath: "/api/youkai/debate",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text: "你只是远程借壳演戏", broken: [], resonance: 0, turn: 1 }),
    });
    const debJson = JSON.parse(deb.body);
    if (!debJson.ok || !debJson.youkai_reply || !debJson.fairy_reply || !debJson.outcome) {
      fail("C7 Node Debate", `Invalid schema: ${deb.body}`);
    }
    const idx = await httpRequest({ port: port1, reqPath: "/index.html" });
    if (idx.status !== 200 || !idx.body.includes("FAIRY")) {
      fail("C7 Node Static", `GET /index.html failed: ${idx.status}`);
    }
    const replayCases = [
      ["probe_host", "probe_audience", "probe_isolation"],
      ["wager_restraint"],
      ["ack_same_syntax", "wager_restraint"],
      ["insult", "insult"],
    ];
    async function replayDebate(port, intents) {
      let state = { broken: [], seed_flags: [], anger: 0 };
      const result = [];
      for (let i = 0; i < intents.length; i++) {
        const intent = intents[i];
        const r = await httpRequest({
          port,
          method: "POST",
          reqPath: "/api/youkai/debate",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            text: intent,
            choice_intent: intent,
            broken: state.broken,
            seed_flags: state.seed_flags,
            anger: state.anger,
            turn: i + 1,
            history: [],
          }),
        });
        const json = JSON.parse(r.body);
        if (r.status !== 200 || !json.ok) throw new Error(`debate replay ${intent}: ${r.status} ${r.body}`);
        result.push({
          intent: json.intent,
          broken: json.broken,
          seed_flags: json.seed_flags,
          symbiosis_seed_ready: json.symbiosis_seed_ready,
          signal_sync: json.signal_sync,
          anger: json.anger,
          outcome: json.outcome,
        });
        state = { broken: json.broken, seed_flags: json.seed_flags, anger: json.anger };
      }
      return result;
    }
    nodeReplay = [];
    for (const intents of replayCases) nodeReplay.push(await replayDebate(port1, intents));
    if (nodeReplay[2][1].symbiosis_seed_ready !== true || nodeReplay[2][1].outcome === "ending_3_hidden_symbiosis") {
      fail("C7 Node Debate Replay", "same_syntax + restraint_wager did not produce a seed without ending the debate");
    }
    if (nodeReplay[3][1].outcome !== "force_battle" || nodeReplay[3][1].anger < 3) {
      fail("C7 Node Debate Replay", "two insults did not deterministically force battle");
    }
    if (errors.length === nodeErrBase) ok("C7 Node Contracts", "offline API, static route and four debate replays verified on an isolated root");
  } catch (err) {
    fail("C7 Node Contracts", String(err));
  } finally {
    await new Promise((r) => srv1.close(r));
    try {
      fs.unlinkSync(path.join(nodeRoot, "index.html"));
      fs.rmdirSync(nodeRoot);
    } catch (_) {}
  }

  // 2. Python backend (testing pythonw stdout/stderr=None safety + Range 206 + offline APIs)
  const pyExeCandidates = process.platform === "win32" ? ["pythonw", "python"] : ["python3", "python"];
  const pyExe = pyExeCandidates.find((p) => spawnSync(p, ["-c", "pass"], {
    stdio: "ignore", windowsHide: true, timeout: 5000,
  }).status === 0);
  if (!pyExe) {
    fail("C7 Python Server", `No usable Python interpreter: ${pyExeCandidates.join(", ")}`);
    return;
  }
  // Range validates byte serving independently of the optional cloud-audit media bundle.
  const rangeDir = fs.mkdtempSync(path.join(ROOT, "range-check-"));
  const rangeFile = path.join(rangeDir, "sample.mp4");
  fs.writeFileSync(rangeFile, Buffer.concat([Buffer.alloc(1024, 65), Buffer.alloc(1024, 66)]));
  const pyPort = await getFreePort();
  const child = spawn(pyExe, ["server.py", String(pyPort)], {
    cwd: ROOT,
    env: {
      ...process.env,
      DEEPSEEK_API_KEY: "your_offline_test",
      OPENAI_API_KEY: "your_offline_test",
      DOUBAO_API_KEY: "disabled",
      DOUBAO_ACCESS_KEY: "disabled",
      FAIRY_IGNORE_DOTENV: "1",
    },
    stdio: "ignore",
    windowsHide: true,
  });

  let spawnError;
  child.on("error", (err) => { spawnError = err; });
  try {
    let up = false;
    for (let i = 0; i < 20; i++) {
      await new Promise((r) => setTimeout(r, 200));
      if (spawnError) throw spawnError;
      try {
        const probe = await httpRequest({ port: pyPort, reqPath: "/api/agent/status" });
        if (probe.status === 200) {
          up = true;
          break;
        }
      } catch (_) {}
    }
    if (!up) {
      fail("C7 Python Server", `Failed to respond on port ${pyPort} via ${pyExe}`);
    } else {
      const pyErrBase = errors.length;
      const sc = await httpRequest({ port: pyPort, reqPath: "/showcase.html" });
      if (sc.status !== 200) fail("C7 Python Showcase", `Status ${sc.status}`);

      const vid = await httpRequest({
        port: pyPort,
        reqPath: `/${path.basename(rangeDir)}/sample.mp4`,
        headers: { Range: "bytes=1024-2047" },
      });
      if (vid.status !== 206 || vid.headers["content-range"] !== "bytes 1024-2047/2048" || vid.body !== "B".repeat(1024)) {
        fail("C7 Python Range 206", `Incorrect partial response: status ${vid.status}, range ${vid.headers["content-range"]}`);
      }

      // Keep the fixture sanity check and also verify byte streaming of the declared showcase media.
      const videoPath = sc.body.match(/<source\b[^>]*src="\.\/(assets\/video\/[A-Za-z0-9_.-]+\.mp4)"/i)?.[1];
      if (!videoPath || !fs.existsSync(path.join(ROOT, videoPath))) {
        fail("C7 Python Showcase Range", "Missing declared showcase MP4");
      } else {
        const audioVisual = fs.openSync(path.join(ROOT, videoPath), "r");
        try {
          const size = fs.fstatSync(audioVisual).size;
          const length = Math.min(513, size);
          const expected = Buffer.alloc(length);
          const start = size - length;
          fs.readSync(audioVisual, expected, 0, length, start);
          const media = await httpRequest({
            port: pyPort, reqPath: `/${videoPath}`, headers: { Range: `bytes=${start}-${size - 1}` },
          });
          if (length === 0 || media.status !== 206 || media.headers["content-range"] !== `bytes ${start}-${size - 1}/${size}` ||
              !media.bytes.equals(expected)) fail("C7 Python Showcase Range", "Partial bytes do not match the showcase media");
        } finally {
          fs.closeSync(audioVisual);
        }
      }

      const deb = await httpRequest({
        port: pyPort,
        method: "POST",
        reqPath: "/api/youkai/debate",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: "测试", broken: [], resonance: 0, turn: 1 }),
      });
      const debJson = JSON.parse(deb.body);
      if (!debJson.ok || !debJson.youkai_reply || !debJson.fairy_reply) {
        fail("C7 Python Debate", `Invalid schema: ${deb.body}`);
      }

      // Same payloads & schema assertions as the Node backend above (dual-backend parity).
      const pyDec = await httpRequest({
        port: pyPort,
        method: "POST",
        reqPath: "/api/agent/decide",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          trigger: "auto",
          text: "",
          strategy: "defend",
          memory: [{ wave: 1, tool: "tactical_freeze", outcome: "冻结3敌" }],
          state: { hp: 70, shield: 10, mp: 60, sp: 10, enemy_count: 3, boss_alive: false },
        }),
      });
      const pyDecJson = JSON.parse(pyDec.body);
      if (pyDec.status !== 200 || !pyDecJson.ok || !Array.isArray(pyDecJson.tool_calls) || typeof pyDecJson.thought !== "string" || pyDecJson.strategy !== "defend") {
        fail("C7 Python Decide", `Invalid schema: ${pyDec.status} ${pyDec.body}`);
      }
      const pyTst = await httpRequest({
        port: pyPort,
        method: "POST",
        reqPath: "/api/agent/test_connection",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
      const pyTstJson = JSON.parse(pyTst.body);
      if (pyTst.status !== 200 || !pyTstJson.ok || pyTstJson.connected !== false || pyTstJson.source !== "local") {
        fail("C7 Python Test Connection", `Invalid schema: ${pyTst.status} ${pyTst.body}`);
      }
      const pyRef = await httpRequest({
        port: pyPort,
        method: "POST",
        reqPath: "/api/agent/reflect",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ outcome: "gameover", wave: 4, score: 3200, hp: 0, total_kills: 28, spells_cast: 12, rifts_used: 2, spell_counts: { V: 2, Z: 2, W: 7, O: 1 }, agent_tools: 6 }),
      });
      const pyRefJson = JSON.parse(pyRef.body);
      if (pyRef.status !== 200 || !pyRefJson.ok || !pyRefJson.summary || !pyRefJson.strength || !pyRefJson.weakness || !pyRefJson.next_tip || !pyRefJson.memory_tag) {
        fail("C7 Python Reflect", `Invalid schema: ${pyRef.status} ${pyRef.body}`);
      }

      const pyDir = await httpRequest({
        port: pyPort,
        method: "POST",
        reqPath: "/api/agent/enemy_director",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ next_wave: 6, spell_counts: { V: 2, Z: 1, W: 3 } }),
      });
      const pyDirJson = JSON.parse(pyDir.body);
      if (pyDir.status !== 200 || !pyDirJson.ok || !Array.isArray(pyDirJson.roster) || pyDirJson.has_boss !== true) {
        fail("C7 Python Director", `Invalid schema: ${pyDir.status} ${pyDir.body}`);
      }
      const pyDirStage2 = await httpRequest({
        port: pyPort,
        method: "POST",
        reqPath: "/api/agent/enemy_director",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ stage: 2, stage_waves: 3, next_wave: 3, allowed_kinds: ["glitch", "tank", "insulator", "splitter"], agent_strategy: "defend", spell_counts: { V: 3, Z: 0, W: 1 } }),
      });
      const pyDirS2Json = JSON.parse(pyDirStage2.body);
      const pyS2Allowed = new Set(["glitch", "tank", "insulator", "splitter"]);
      if (
        pyDirStage2.status !== 200 || !pyDirS2Json.ok || pyDirS2Json.has_boss !== true ||
        !Array.isArray(pyDirS2Json.roster) || pyDirS2Json.roster.some((k) => !pyS2Allowed.has(k)) ||
        !pyDirS2Json.detected_habit || !pyDirS2Json.affix_label ||
        !Array.isArray(pyDirS2Json.roster_summary) || !pyDirS2Json.roster_summary.length || !pyDirS2Json.fairy_plan
      ) {
        fail("C7 Python Stage2 Director", `Invalid stage-scoped schema: ${pyDirStage2.status} ${pyDirStage2.body}`);
      }

      const pyFrg = await httpRequest({
        port: pyPort,
        method: "POST",
        reqPath: "/api/agent/forge_options",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ upgrades_used: 0, forged_skills: [], spell_counts: { V: 2, Z: 1 }, hp: 82, enemy_affix: "none" }),
      });
      const pyFrgJson = JSON.parse(pyFrg.body);
      if (
        pyFrg.status !== 200 || !pyFrgJson.ok || pyFrgJson.allowed !== true ||
        pyFrgJson.remaining_forges !== 3 || pyFrgJson.max_forges !== 3 ||
        !Array.isArray(pyFrgJson.options) || pyFrgJson.options.length !== 3 ||
        pyFrgJson.options.some((o) => !o.id || !o.skill || !o.name || !o.gain || !o.cost || !o.mods)
      ) {
        fail("C7 Python Forge Open", `Invalid schema: ${pyFrg.status} ${pyFrg.body}`);
      }
      const pyFrgCap = await httpRequest({
        port: pyPort,
        method: "POST",
        reqPath: "/api/agent/forge_options",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ upgrades_used: 3, forged_skills: ["V", "Z", "W"] }),
      });
      const pyFrgCapJson = JSON.parse(pyFrgCap.body);
      if (pyFrgCap.status !== 200 || !pyFrgCapJson.ok || pyFrgCapJson.allowed !== false || !Array.isArray(pyFrgCapJson.options) || pyFrgCapJson.options.length !== 0) {
        fail("C7 Python Forge Cap", `Expected cap rejection: ${pyFrgCap.status} ${pyFrgCap.body}`);
      }

      const pyReplay = [];
      for (const intents of replayCases) {
        let state = { broken: [], seed_flags: [], anger: 0 };
        const turns = [];
        for (let i = 0; i < intents.length; i++) {
          const intent = intents[i];
          const rr = await httpRequest({
            port: pyPort,
            method: "POST",
            reqPath: "/api/youkai/debate",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ text: intent, choice_intent: intent, broken: state.broken, seed_flags: state.seed_flags, anger: state.anger, turn: i + 1, history: [] }),
          });
          const jj = JSON.parse(rr.body);
          if (rr.status !== 200 || !jj.ok) throw new Error(`python debate replay ${intent}: ${rr.status} ${rr.body}`);
          turns.push({
            intent: jj.intent,
            broken: jj.broken,
            seed_flags: jj.seed_flags,
            symbiosis_seed_ready: jj.symbiosis_seed_ready,
            signal_sync: jj.signal_sync,
            anger: jj.anger,
            outcome: jj.outcome,
          });
          state = { broken: jj.broken, seed_flags: jj.seed_flags, anger: jj.anger };
        }
        pyReplay.push(turns);
      }
      if (nodeReplay && JSON.stringify(pyReplay) !== JSON.stringify(nodeReplay)) {
        fail("C7 Debate Parity", `Python and Electron replay state diverged: ${JSON.stringify({ node: nodeReplay, python: pyReplay })}`);
      }
      if (errors.length === pyErrBase) ok("C7 Python Contracts", `${path.basename(pyExe)} boot on free port ${pyPort}, Range 206 & four dual-backend debate replays verified`);
    }
  } catch (err) {
    fail("C7 Python Contracts", String(err));
  } finally {
    try {
      child.kill();
    } catch (_) {}
    fs.rmSync(rangeDir, { recursive: true, force: true });
  }
}

// ---------- C8: Zero-Spoiler Copy Guard ----------
function checkSpoilers() {
  const files = ["index.html", "game3d.js", "showcase.html", "showcase.js", "agent_lab.html", "agent_lab.mjs"];
  const combined = files.map(readUtf8).join("\n");
  const forbidden = [
    "btn-boss-symbiosis",
    "隐藏分支",
    "隐藏结局",
    "隐藏结局条件",
    "共鸣值",
    "正确答案",
    "错误答案",
  ];
  const hits = forbidden.filter((w) => combined.includes(w));
  if (hits.length > 0) {
    fail("C8 Spoiler Guard", `Player-facing files contain spoiler copy: ${hits.join(", ")}`);
  } else {
    ok("C8 Spoiler Guard", "index.html, game3d.js and showcase files clean of route-revealing copy");
  }
}

// ---------- C11: Syntax & Core Gameplay Invariants ----------
function checkSyntaxAndInvariants() {
  const jsFiles = [
    "game3d.js",
    "hand_worker.js",
    "agent_runtime.mjs",
    "agent_lab.mjs",
    "battle_look.js",
    "battle_runtime.js",
    "render_quality.mjs",
    "recognizer.js",
    "audio.js",
    "ai_eye.js",
    "eye_tracks.mjs",
    "phase2_cutscene.js",
    "tutorial.js",
    "prologue.js",
    "stage_art.js",
    "perf_probe.js",
    "showcase.js",
    "electron/local_server.js",
    "electron/main.js",
  ];
  for (const rel of jsFiles) {
    const r = spawnSync(process.execPath, ["--check", path.join(ROOT, rel)], { encoding: "utf-8" });
    if (r.status !== 0) {
      fail("C11 JS Syntax", `${rel}: ${r.stderr || r.stdout}`);
    }
  }
  const candidates = process.platform === "win32" ? ["python", "python3"] : ["python3", "python"];
  const exe = candidates.find((p) => spawnSync(p, ["-c", "pass"], { stdio: "ignore", timeout: 5000 }).status === 0);
  const py = exe ? spawnSync(exe, ["-c", "import sys,pathlib; compile(pathlib.Path(sys.argv[1]).read_bytes(), sys.argv[1], 'exec')",
    path.join(ROOT, "server.py")], { encoding: "utf-8" }) : { status: -1, stderr: "No usable Python interpreter" };
  if (py.status !== 0) {
    fail("C11 Python Syntax", `server.py: ${py.stderr || py.stdout}`);
  }

  const gameJs = readUtf8("game3d.js");
  const p2Js = readUtf8("phase2_cutscene.js");
  const hasStages =
    /const STAGE_CONFIG\s*=/.test(gameJs) &&
    /1:\s*\{[\s\S]{0,180}waves:\s*1\b/.test(gameJs) &&
    /2:\s*\{[\s\S]{0,180}waves:\s*3\b/.test(gameJs) &&
    /3:\s*\{[\s\S]{0,180}waves:\s*4\b/.test(gameJs);
  if (!hasStages) fail("C11 Stage Waves", "STAGE_CONFIG must define Stage 1=1 wave, Stage 2=3 waves, Stage 3=4 waves");
  if (!/const YOUKAI_SHIELD_SEQS\s*=\s*\[\s*\["V",\s*"W",\s*"Z"\]/.test(gameJs) || !/const YOUKAI_SHIELD_SEQS\s*=\s*\[\s*\["V",\s*"W",\s*"Z"\]/.test(p2Js)) {
    fail("C11 YouKai 3-Step Shield", "YouKai half-HP shield must require 3 gestures in both game3d.js and phase2_cutscene.js");
  }
  if (!/pairs\s*=\s*\[\["V",\s*"W"\],\s*\["V",\s*"Z"\],\s*\["W",\s*"Z"\]\]/.test(gameJs)) {
    fail("C11 MidBoss 2-Step Shield", "mid_boss shield must keep 2-gesture sequences");
  }
  if (!/fairy3d_bgm_vol_v2[\s\S]{0,180}:\s*0\.30?\b/.test(gameJs)) fail("C11 BGM Volume", "Default BGM volume !== 0.3");
  const qteGate = gameJs.match(/function qteGateOpen\(\) \{([^}]+)\}/)?.[1] || "";
  if (!/game\.gravityWell\.qteEnabled\s*&&\s*hasYoukaiBoss\(\)/.test(qteGate) || qteGate.includes("||")) {
    fail("C11 QTE Guard", "QTE must be strictly gated on hasYoukaiBoss()");
  }
  const solo = gameJs.slice(gameJs.indexOf("function triggerSpatialRiftUltimate("), gameJs.indexOf("function getGravityWellScreenLine("));
  if (!solo.includes("game.riftSecondary = null") || (gameJs.match(/game\.riftSecondary\s*=\s*\{/g) || []).length !== 1 ||
      !/function triggerCoopQte\([^)]*\) \{\s*if \([^\n]*!qteGateOpen\(\)\) return;[^]*?game\.riftSecondary = \{/.test(gameJs)) {
    fail("C11 Rift Guard", "Ordinary SP must be single, secondary rift requires Boss QTE");
  }
  const ultim = gameJs.match(/if \(ui\.bossUltStatus\) \{([\s\S]{1,450}?)\n          \}/)?.[1] || "";
  if (!ultim || !/冷却中/.test(ultim) || !/蓄力中/.test(ultim) ||
      /\b[68]s\b|[68]\s*秒|Math\.floor|toFixed|%/.test(ultim)) {
    fail("C11 Ultimate UI", "Ultimate status must present qualitative states, not countdowns or numeric progress text");
  }
  if (!errors.some((e) => e.startsWith("C11"))) {
    ok("C11 Syntax & Invariants", `${jsFiles.length} JS + 1 Py files compile; core gameplay invariants hold`);
  }
}

// ---------- C12: Doc Budget & Backtick Path Guard ----------
function checkDocs() {
  const agentsPath = path.join(ROOT, "AGENTS.md");
  if (fs.existsSync(agentsPath)) {
    const bytes = fs.statSync(agentsPath).size;
    if (bytes > 1500) {
      fail("C12 Doc Budget", `fairy_seal_3d/AGENTS.md is ${bytes} B (> 1500 B budget)`);
    } else {
      ok("C12 AGENTS Budget", `fairy_seal_3d/AGENTS.md is ${bytes} B (<= 1500 B)`);
    }
  }
  const mdFiles = ["README.md", "AGENTS.md"].filter((f) => fs.existsSync(path.join(ROOT, f)));
  const broken = [];
  for (const rel of mdFiles) {
    const txt = readUtf8(rel);
    for (const m of txt.matchAll(/`([A-Za-z0-9_.\-\/]+\.(?:js|mjs|py|html|css|json|bat|md|txt|ico|png|svg|mp3|mp4))`/g)) {
      const target = m[1];
      if (target.startsWith("http") || target.includes("*")) continue;
      if (!fs.existsSync(path.join(ROOT, target))) {
        broken.push(`${rel} -> \`${target}\``);
      }
    }
  }
  if (broken.length > 0) {
    fail("C12 Backtick Paths", `Broken local file references: ${broken.join(", ")}`);
  } else {
    ok("C12 Doc Paths", `${mdFiles.length} markdown doc(s) have 0 dangling local paths`);
  }
}

async function main() {
  checkDomIds();
  checkAssets();
  checkPackagingAndSecrets();
  checkRouteParity();
  await checkBackendContracts();
  checkSpoilers();
  checkSyntaxAndInvariants();
  checkDocs();

  console.log("=== FAIRY SEAL 3D INVARIANT CHECKS ===");
  for (const p of passes) console.log(`  [PASS] ${p}`);
  if (errors.length > 0) {
    console.error(`\nFAILED (${errors.length} issue(s)):`);
    for (const e of errors) console.error(`  [FAIL] ${e}`);
    process.exit(1);
  }
  console.log(`\nALL CHECKS PASSED (${passes.length}/${passes.length})`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
