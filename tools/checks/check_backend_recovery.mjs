#!/usr/bin/env node
// No external services or project media: both servers run in a fresh fixture directory.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { isDeepStrictEqual } from "node:util";

const root = fileURLToPath(new URL("../../", import.meta.url));
const env = { FAIRY_IGNORE_DOTENV: "1", FAIRY_SPEAKER: "a", YOUKAI_SPEAKER: "b" };
for (const name of ["PATH", "SystemRoot", "TEMP", "TMP", "TMPDIR", "LANG"]) {
  if (process.env[name]) env[name] = process.env[name];
}
const py = (process.platform === "win32" ? ["python", "python3"] : ["python3", "python"]).find(name =>
  spawnSync(name, ["-B", "-c", "pass"], { env, timeout: 5000, stdio: "ignore", windowsHide: true }).status === 0
);
if (!py) throw new Error("Python 3 required");
const dir = mkdtempSync(path.join(os.tmpdir(), "fairy-recover-"));
const children = [];
let checks = 0;

async function launch(command, args) {
  const child = spawn(command, args, { cwd: dir, env, stdio: ["ignore", "pipe", "ignore"], windowsHide: true });
  const closed = once(child, "close");
  children.push({ child, closed });
  const reader = createInterface({ input: child.stdout });
  let timer;
  try {
    const [first] = await Promise.race([
      once(reader, "line"),
      closed.then(() => { throw new Error("Server exited before startup"); }),
      new Promise((_, reject) => { timer = setTimeout(() => reject(new Error("Startup timeout")), 10000); }),
    ]);
    const port = Number(first);
    assert.ok(Number.isInteger(port) && port > 0);
    return port;
  } finally {
    clearTimeout(timer);
    reader.close();
  }
}

// An interrupted transfer is a normal outcome of restarting or skipping a scene.
function cancelStream(port, resource) {
  return new Promise((resolve, reject) => {
    const req = http.get({ host: "127.0.0.1", port, path: resource, agent: false }, res => {
      if (res.statusCode !== 200) { res.resume(); reject(new Error("Missing fixture")); return; }
      res.once("data", () => { res.destroy(); resolve(); });
      res.once("error", reject);
    });
    req.setTimeout(5000, () => req.destroy(new Error("Stream timeout")));
    req.once("error", reject);
  });
}

try {
  mkdirSync(path.join(dir, "electron"), { recursive: true });
  for (const file of ["server.py", "debate_config.json", "agent_tools.json", "electron/local_server.js"]) {
    copyFileSync(path.join(root, file), path.join(dir, file));
  }
  writeFileSync(path.join(dir, "clip.mp4"), Buffer.alloc(1024 * 1024, 1));
  const cache = path.join(dir, "assets", "youkai", "tts_cache");
  const ports = await Promise.all([
    launch(process.execPath, ["-e", `
      globalThis.fetch = async () => { throw Error("Offline"); };
      const { startLocalServer } = require("./electron/local_server.js");
      startLocalServer({ rootDir: process.cwd() }).then(({port}) => console.log(port));
    `]),
    launch(py, ["-B", "-c", `
import server, urllib.request
def offline(*args, **kwargs): raise OSError("Offline")
urllib.request.urlopen = urllib.request.build_opener = offline
srv = server.ReusableThreadingHTTPServer(("127.0.0.1", 0), server.FairyServerHandler)
print(srv.server_port, flush=True)
srv.serve_forever()
    `]),
  ]);
  async function pair(route, body, status = 200) {
    const responses = await Promise.all(ports.map(async port => {
      const url = "http://127.0.0.1:" + port;
      const r = await fetch(url + route, {
        signal: AbortSignal.timeout(5000),
        ...(body ? { method: "POST", headers: { "Content-Type": "application/json", Origin: url },
          body: JSON.stringify(body) } : {}),
      });
      assert.equal(r.status, status);
      const mime = r.headers.get("content-type").split(";")[0];
      const data = mime === "application/json" ? await r.json() : Buffer.from(await r.arrayBuffer());
      return { mime, data };
    }));
    assert.ok(isDeepStrictEqual(...responses), "Backend response mismatch: " + route);
    checks++;
    return responses[0].data;
  }
  const status = () => pair("/api/agent/status");
  const speak = role => pair("/api/tts/speak", { role, text: "测试音频" });
  const initial = await status();
  assert.equal(initial.llm_ready, false);
  assert.equal(initial.fairy_tts_ready, false);
  assert.equal(initial.youkai_tts_ready, false);
  assert.equal((await pair("/api/agent/test_connection", {})).connected, false);
  assert.equal((await pair("/api/tts/speak", { text: "" }, 400)).ok, false);
  mkdirSync(cache, { recursive: true });
  for (const [role, speaker] of [["fairy", "a"], ["youkai", "b"]]) {
    const filename = createHash("md5").update(speaker + "|测试音频").digest("hex") + ".mp3";
    const clip = path.join(cache, filename);
    assert.equal((await speak(role)).ok, false);
    writeFileSync(clip, Buffer.alloc(8));
    assert.equal((await speak(role)).ok, false);
    const payload = Buffer.alloc(1024, speaker);
    writeFileSync(clip, payload);
    assert.equal((await status())[role + "_tts_ready"], true);
    const parallel = await Promise.all(Array.from({ length: 4 }, () => speak(role)));
    assert.ok(parallel.every(b => Buffer.isBuffer(b) && b.equals(payload)));
  }
  for (let i = 0; i < 3; ++i) {
    await Promise.all(ports.map(port => cancelStream(port, "/clip.mp4")));
    const next = await pair("/api/agent/decide", { text: "锁定", state: { hp: 72 } });
    assert.ok(next.ok && next.source === "local" && next.tool_calls.length);
  }
  rmSync(cache, { recursive: true });
  assert.ok(isDeepStrictEqual(initial, await status()));
  console.log("Backend recovery: " + checks + " paired checks, 6 interrupted media transfers passed.");
} finally {
  for (const {child} of children) child.kill();
  await Promise.allSettled(children.map(c => c.closed));
  rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
}
