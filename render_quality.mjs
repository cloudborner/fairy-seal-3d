// Quality selection runs locally. Do not persist hardware identifiers or probe benchmarks.
export function initialQuality(saved, legacy) {
  if (["auto", "high", "eco"].includes(saved)) return saved;
  return legacy === "1" ? "eco" : legacy === "0" ? "high" : "auto";
}

export function detectGraphics(gl) {
  let device = "";
  try {
    const info = gl.getExtension("WEBGL_debug_renderer_info");
    if (info) device = gl.getParameter(info.UNMASKED_RENDERER_WEBGL) || "";
  } catch (_) { /* Privacy settings can hide the adapter. */ }
  // Prefer a conservative initial choice on unified memory, integrated or unknown GPUs.
  const discrete = /GeForce (?:RTX|GTX 16)|Radeon (?:RX [5-9]\d{3}|Pro W)|Intel.*Arc.*A[57]\d\d/i.test(device);
  return { discrete, cores: navigator.hardwareConcurrency, memory: navigator.deviceMemory };
}

export function qualityPlan(choice, hardware, width, height, dpr) {
  const ratio = Math.min(2, dpr || 1);
  const nativePixels = width * height * ratio * ratio;
  const limited = hardware.overloaded || hardware.constrained || !hardware.discrete || hardware.cores <= 4 || hardware.memory <= 4 || nativePixels > 4_200_000;
  const eco = choice === "eco" || (choice === "auto" && limited);
  // Only scale 3D. HTML, pointer coordinates and the 2D gesture overlay stay in CSS pixels.
  const reduced = choice === "auto" && hardware.constrained;
  const pixels = reduced ? 921_600 : 1_166_400;
  const scale = eco ? Math.min(ratio, 1, Math.sqrt(pixels / (width * height))) : ratio;
  return { eco, scale, eye: eco ? 640 : 1024, bloom: reduced ? 0.42 : eco ? 0.55 : 1 };
}

// Two consecutive slow 2.5-second windows, excluding transitions and stalls.
// Count elapsed time, not samples, so even severely overloaded GPUs can step down.
export function createPacingCheck() {
  let last, elapsed = 0, slow = 0, windows = 0;
  return (now, playing) => {
    const dt = now - last;
    last = now;
    if (!playing || !(dt > 0) || dt > 250) {
      elapsed = slow = windows = 0;
      return false;
    }
    elapsed += dt;
    if (dt > 20) slow += dt;
    if (elapsed < 2500) return false;
    windows = slow > elapsed * 0.35 ? windows + 1 : 0;
    elapsed = slow = 0;
    return windows >= 2;
  };
}

// Keep input and simulation on requestAnimationFrame. Limit expensive presentation work separately.
export function createFrameClock() {
  let last = -Infinity;
  let due = -Infinity;
  let scene;
  return (ts, state, rate) => {
    const reset = scene !== state || ts - last > 250;
    if (!reset && ts + 0.6 < due) return 0;
    const period = 1000 / rate;
    const dt = reset ? period : ts - last;
    scene = state;
    last = ts;
    // Drop missed frames, never queue a burst of catch-up draws.
    due = reset || ts >= due + period ? ts + period : due + period;
    return dt / 1000;
  };
}

// Opt-in only (?profile=1). Query a single sampled frame at a time. No synchronous readback.
export function createRenderProfile(gl) {
  const ext = gl.getExtension("EXT_disjoint_timer_query_webgl2");
  let pending = null;
  let count = 0;
  const metrics = { gpuMs: null, submitMs: 0, overlayMs: 0, samples: 0 };
  let start, submitted, active;
  return {
    metrics,
    begin() {
      if (ext && pending) {
        const disjoint = gl.getParameter(ext.GPU_DISJOINT_EXT);
        if (disjoint || gl.getQueryParameter(pending, gl.QUERY_RESULT_AVAILABLE)) {
          metrics.gpuMs = disjoint ? null : gl.getQueryParameter(pending, gl.QUERY_RESULT) / 1e6;
          gl.deleteQuery(pending);
          pending = null;
        }
      }
      active = ext && !pending && count++ % 12 === 0 && gl.createQuery();
      if (active) gl.beginQuery(ext.TIME_ELAPSED_EXT, active);
      start = performance.now();
    },
    submitted() {
      submitted = performance.now();
      if (active) {
        gl.endQuery(ext.TIME_ELAPSED_EXT);
        pending = active;
      }
      metrics.submitMs = submitted - start;
    },
    end() {
      metrics.overlayMs = performance.now() - submitted;
      metrics.samples++;
    },
  };
}
