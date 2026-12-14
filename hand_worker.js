// Classic worker: all model, graph and WASM files are served locally.
const locateFile = name => new URL("./vendor/mediapipe/hands/" + name, self.location.href).href;
self.createMediapipeSolutionsPackedAssets = { locateFile };
importScripts(locateFile("hands.js"));

let detector, landmarks;
async function setup(options) {
  // The bundled 0.4 worker loader passes binary model data to importScripts
  // and omits the GL handle for texture upload. Keep these two shims local to
  // this exact version. Unsupported versions fall back to the page adapter.
  if (self.VERSION !== "0.4.1675469240") throw new Error("Unsupported Hands worker");
  detector = new Hands({ locateFile });
  const solution = detector.h;
  const files = solution.h.files;
  solution.h.files = opts => files(opts).filter(f => !f.data);
  // Explicit modelComplexity loads the correct .tflite through the option handler.
  detector.setOptions(options);
  detector.onResults(result => {
    landmarks = result.multiHandLandmarks?.[0] || null;
    result.image?.close?.();
  });
  await detector.initialize();
  solution.K = solution.i.GL.currentContext.GLctx;
}

self.onmessage = async ({ data }) => {
  try {
    if (data.options) {
      await setup(data.options);
      postMessage({ ready: true });
    } else {
      landmarks = null;
      await detector.send({ image: data.frame });
      postMessage({ landmarks });
    }
  } catch {
    postMessage({ error: true });
  } finally {
    data.frame?.close();
  }
};
