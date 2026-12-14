// Lifecycle utilities shared by the battle loop; no DOM or gameplay dependencies.
export function createRunScope(clock = () => performance.now(), timers = globalThis) {
  const jobs = new Set();
  const waiters = new Set();
  let controller = new AbortController();
  let paused = false;
  function start(job) {
    job.started = clock();
    job.id = timers.setTimeout(() => {
      if (!jobs.delete(job)) return;
      job.fn();
    }, job.left);
  }
  return {
    get signal() { return controller.signal; },
    after(ms, fn) {
      const job = { id: null, started: 0, left: Math.max(0, ms), fn };
      jobs.add(job);
      if (!paused) start(job);
    },
    pause() {
      if (paused) return;
      paused = true;
      const t = clock();
      for (const job of jobs) {
        timers.clearTimeout(job.id);
        job.id = null;
        job.left = Math.max(0, job.left - (t - job.started));
      }
    },
    resume() {
      if (!paused) return;
      paused = false;
      for (const job of jobs) start(job);
      for (const resolve of waiters) resolve(true);
      waiters.clear();
    },
    whenRunning(signal) {
      if (signal !== controller.signal || signal.aborted) return Promise.resolve(false);
      if (!paused) return Promise.resolve(true);
      return new Promise((resolve) => waiters.add(resolve));
    },
    reset() {
      controller.abort();
      controller = new AbortController();
      for (const job of jobs) timers.clearTimeout(job.id);
      jobs.clear();
      for (const resolve of waiters) resolve(false);
      waiters.clear();
      paused = false;
    },
  };
}

export function createPool(factory, capacity, destroy = () => {}) {
  const free = [];
  const borrowed = new Set();
  return {
    acquire() {
      const value = free.pop() ?? factory();
      borrowed.add(value);
      return value;
    },
    release(value) {
      if (!borrowed.delete(value)) return;
      if (free.length < capacity) free.push(value);
      else destroy(value);
    },
  };
}

// Dispose only owned resources, not shared shaders/geometry or texture assets.
// A tree may have several children referencing one material.
export function disposeOwnedTree(root) {
  const geometries = new Set();
  const materials = new Set();
  function visit(obj) {
    if (!obj || obj.userData?.noDispose) return;
    if (obj.geometry && !obj.geometry.userData?.shared) geometries.add(obj.geometry);
    for (const material of (Array.isArray(obj.material) ? obj.material : [obj.material])) {
      if (material && !material.userData?.shared) materials.add(material);
    }
    for (const child of obj.children) visit(child);
  }
  visit(root);
  for (const geometry of geometries) geometry.dispose();
  for (const material of materials) material.dispose();
}
