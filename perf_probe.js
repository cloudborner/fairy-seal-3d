/**
 * 性能监测探针（配合 tools/perf_monitor.py 使用）
 * - 每秒把帧率、帧耗时、draw call、三角面、JS 堆、当前游戏在做什么（label）发给本机监测程序
 * - 游戏状态 / 波次 / 过场镜头 / 教程步骤等变化时自动打事件标记；其它关键动作由 mark() 显式打点
 * - 监测程序由 server.py 随游戏自动启动，可能比页面晚 1~2s 就绪：页面打开后 60s 内每 3s 探测一次；
 *   之后只有曾经连上过（localStorage 有记录）才每 20s 重试，没开监测时基本静默
 * - 只发往 127.0.0.1，不经过游戏服务器，不影响 /api/* 路由
 */
const PERF_ENDPOINT = "http://127.0.0.1:8799";
const AUTO_KEY = "fairy3d_perf_auto";
const RETRY_MS = 20000;
const EARLY_RETRY_MS = 3000;
const EARLY_WINDOW_MS = 60000;
const WATCH_FIELDS = ["label", "state", "wave", "p2shot", "tutStep", "shield", "qte", "locked", "siphon"];

export function createPerfProbe({ renderer, getStatus }) {
  const S = {
    connected: false,
    probing: false,
    probedOnce: false,
    lastProbeAt: -1e9,
    bornAt: performance.now(),
    auto: false,
    queue: [],
    frames: [],
    winStart: 0,
    prev: null,
    calls: 0,
    tris: 0,
  };
  try { S.auto = localStorage.getItem(AUTO_KEY) === "1"; } catch (_) {}

  async function probe() {
    if (S.probing) return;
    S.probing = true;
    S.probedOnce = true;
    S.lastProbeAt = performance.now();
    try {
      const r = await fetch(`${PERF_ENDPOINT}/ping`, { cache: "no-store" });
      S.connected = r.ok;
    } catch (_) {
      S.connected = false;
    } finally {
      S.probing = false;
    }
    if (S.connected) {
      S.auto = true;
      try { localStorage.setItem(AUTO_KEY, "1"); } catch (_) {}
      S.prev = null;
      S.winStart = performance.now();
      S.frames.length = 0;
      console.info("[perf] 已连接本机性能监测程序");
      mark("probe_connected", { ua: navigator.userAgent.slice(0, 120) });
    }
  }

  function mark(name, data = null) {
    if (!S.connected) return;
    S.queue.push({ k: "ev", t: Date.now(), name, data });
    if (S.queue.length > 600) S.queue.splice(0, S.queue.length - 600);
  }

  function flush() {
    if (!S.connected || S.queue.length === 0) return;
    const body = JSON.stringify(S.queue);
    S.queue = [];
    fetch(`${PERF_ENDPOINT}/ingest`, { method: "POST", mode: "no-cors", body, keepalive: body.length < 60000 })
      .catch(() => { S.connected = false; });
  }

  function diffStatus(st) {
    if (!S.prev) {
      S.prev = { ...st };
      return;
    }
    for (const f of WATCH_FIELDS) {
      if (st[f] !== S.prev[f]) mark(`change:${f}`, { from: S.prev[f], to: st[f] });
    }
    S.prev = { ...st };
  }

  // 每帧在 composer.render() 之后调用；renderer.info 需设置 autoReset=false 并在渲染前手动 reset
  function frame(rawDtSec) {
    const nowMs = performance.now();
    if (!S.connected) {
      const early = nowMs - S.bornAt < EARLY_WINDOW_MS;
      const wait = early ? EARLY_RETRY_MS : RETRY_MS;
      if (!S.probedOnce || ((early || S.auto) && nowMs - S.lastProbeAt > wait)) probe();
      return;
    }
    S.frames.push(rawDtSec * 1000);
    const info = renderer && renderer.info;
    if (info) {
      S.calls = info.render.calls;
      S.tris = info.render.triangles;
    }
    let st = null;
    try { st = getStatus(); } catch (_) {}
    if (st) diffStatus(st);
    if (nowMs - S.winStart < 1000) return;
    const n = S.frames.length;
    const sorted = [...S.frames].sort((a, b) => a - b);
    const hb = {
      k: "hb",
      t: Date.now(),
      fps: +(n * 1000 / (nowMs - S.winStart)).toFixed(1),
      frameAvg: n ? +(S.frames.reduce((a, b) => a + b, 0) / n).toFixed(2) : 0,
      frameP95: n ? +sorted[Math.min(n - 1, Math.floor(n * 0.95))].toFixed(2) : 0,
      frameMax: n ? +sorted[n - 1].toFixed(2) : 0,
      calls: S.calls,
      tris: S.tris,
      geos: info ? info.memory.geometries : null,
      texs: info ? info.memory.textures : null,
      heapMb: performance.memory ? +(performance.memory.usedJSHeapSize / 1048576).toFixed(1) : null,
      status: st,
    };
    S.queue.push(hb);
    S.frames.length = 0;
    S.winStart = nowMs;
    flush();
  }

  window.addEventListener("pagehide", flush);
  return { frame, mark, flush, isConnected: () => S.connected };
}
