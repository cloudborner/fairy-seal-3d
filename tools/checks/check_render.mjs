/**
 * 从项目根目录运行：node tools/checks/check_render.mjs
 * 或 node tools/checks/check_render.mjs path/to/fairy_seal_3d
 * 需 Node 22.15+（registerHooks）；只加载项目自带的 Three.js，离线、无 npm 依赖。
 * 用模拟时钟、DOM、音频与绘图调用核对演出约束；不代表 GPU 帧率或音画观感。
 */
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { readFileSync } from 'node:fs';
import { resolve, sep } from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';

const base = pathToFileURL(resolve(process.argv[2] || '.') + sep).href;
const source = path => new URL(path, base).href;
registerHooks({
  resolve(id, context, next) {
    if (id === 'three') id = 'vendor/three/build/three.module.js';
    else if (id.startsWith('three/addons/')) id = id.replace('three/addons/', 'vendor/three/examples/jsm/');
    else return next(id, context);
    return { url: source(id), shortCircuit: true };
  },
  load(url, context, next) {
    if (!url.startsWith(base)) return next(url, context);
    return { format: 'module', shortCircuit: true, source: readFileSync(fileURLToPath(url), 'utf8') };
  },
});
const T = await import('three');
const { createPhase2Cutscene } = await import(source('phase2_cutscene.js'));
const { createPrologue } = await import(source('prologue.js'));
const { createStageArtRenderer } = await import(source('stage_art.js'));
const noop = () => {};
globalThis.window = { devicePixelRatio: 1, innerWidth: 1280, innerHeight: 720 };
globalThis.document = { body: { classList: { toggle: noop } }, getElementById: () => null };
let simTime = 0;
Object.defineProperty(globalThis, 'performance', { value: { now: () => simTime * 1000 }, configurable: true });

function checkCutscenes(hz, skip, longVoice = false) {
  const camera = new T.PerspectiveCamera(48, 16 / 9, 0.1, 140);
  const scene = new T.Scene();
  const boss = {
    mesh: new T.Group(), pushVel: new T.Vector3(), uniforms: { uMap: { value: null } },
    visualRoot: new T.Group(),
  };
  boss.mesh.position.set(0, 4, -20);
  boss.mesh.add(boss.visualRoot);
  scene.add(boss.mesh);
  const game = { enemies: [boss], riftAnim: {}, cinematicToken: 0 };
  const bloom = { strength: 0.76, radius: 0.42, threshold: 0.25 };
  let pass, impact = 0, uploads = 0, elapsed = 0, draws = 0, voices = 0, frame = 0;
  const tex = { set needsUpdate(flag) { if (flag) uploads++; } };
  const combatTex = {};
  const eye = { setState: noop, render(now, dt) { elapsed += dt; draws++; } };
  const callbacks = new Proxy({}, { get: (_, key) => {
    if (key === 'playScriptVoice') return () => {
      voices++;
      const end = simTime + (longVoice ? 3.33 : 0.75);
      return { get done() { return simTime >= end; } };
    };
    if (key === 'spawnLightning3D') return () => assert.notEqual(game.state, 'boss_ult_cutscene');
    return noop;
  } });
  const basePosition = new T.Vector3(0, 6.7, 17.8);
  const core = new T.Vector3(0, 0.95, 7.6);
  let eco = hz <= 60;
  let warmed = 0;
  const composer = {
    addPass(p) { pass = p; }, readBuffer: { height: 720 }, renderToScreen: true,
    render(dt) {
      assert.equal(dt, 0);
      assert.equal(this.renderToScreen, false);
      assert(pass.enabled && scene.getObjectByName("ultBeamGroup").visible);
      warmed++;
    },
  };
  const clip = createPhase2Cutscene({
    isEco: () => eco,
    scene, camera, composer,
    bloomPass: bloom, coreLight: new T.PointLight(), horizonLight: new T.PointLight(),
    rimLight: new T.DirectionalLight(), pylonStripMat: new T.MeshBasicMaterial(),
    BASE_CAM_POS: basePosition, BASE_CAM_LOOK: new T.Vector3(0, 1.35, -7.2), CORE_POS: core,
    game, youkaiBossEye: eye, youkaiBossTex: tex, combatTex, audio: callbacks, bgm: callbacks,
    fx: callbacks, hooks: callbacks,
  });
  clip.warmup({ compile: noop });
  assert.equal(warmed, 1);
  assert(composer.renderToScreen && !pass.enabled);
  const beam = scene.getObjectByName('ultBeamGroup');
  assert(!beam.visible && !clip.isActive());
  const particles = scene.children.find(o => o.isPoints);
  const axis = new T.Vector3().subVectors(core, new T.Vector3(0, 5.2, -16.5)).normalize();
  const beamQ = beam.quaternion.clone();
  let beamFrames = 0;
  const shots = new Set();
  for (const mode of ['start', 'startUltimate', 'startUltimate']) {
    const first = frame, before = draws, beforeTime = elapsed;
    assert(clip[mode](boss, { onImpact() { impact++; } }));
    assert.equal(pass.uniforms.uEco.value, Number(eco));
    eco = !eco;
    assert(!clip[mode](boss));
    while (clip.isActive()) {
      frame++;
      simTime += 1 / hz;
      assert(frame - first < 55 * hz);
      assert(clip.update(simTime, 1 / hz));
      assert.equal(draws, uploads);
      if (frame === first + 1) assert.equal(draws, before + 1);
      const { shot, ct } = clip.debugInfo();
      if (shot) shots.add(shot);
      assert(camera.position.toArray().every(Number.isFinite));
      assert(camera.fov >= 32 && camera.fov <= 58);
      assert(bloom.strength <= 0.761 && bloom.threshold >= 0.249);
      assert(!scene.getObjectByName('p2TiltRing'));
      assert(!particles.visible || (particles.geometry.drawRange.count > 0 && particles.geometry.drawRange.count <= 260));
      if (beam.visible) {
        beamFrames++;
        assert(Math.abs(beam.children[2].material.uniforms.uTravel.value - (ct - 2.12)) <= 0.00501); // debugInfo rounds ct to 0.01s.
        assert.equal(shot === 'U3' || shot === 'U4', true);
        assert(ct >= 2.11 && ct <= 3.46);
        assert(beam.quaternion.equals(beamQ));
        assert(new T.Vector3(0, 1, 0).applyQuaternion(beam.quaternion).dot(axis) > 0.999999);
        assert.equal(beam.scale.y, 1);
        assert.equal(beam.scale.x, beam.scale.z);
      }
      if (skip && frame - first === 2) clip.skip();
    }
    if (!skip && !longVoice) {
      const length = (frame - first) / hz;
      if (mode === 'start') assert(Math.abs(length - 22) < 1 / hz + 0.001);
      else assert(length >= 4 && length <= 4.5); // 主时间轴 + 既有命中顿帧
    }
    assert(Math.abs((frame - first) / hz - (elapsed - beforeTime)) < 1 / 30 + 1e-6);
    assert.equal(camera.fov, 48);
    assert(camera.position.equals(basePosition));
    assert.equal(pass.enabled, false);
    assert.equal(game.state, 'playing');
    assert.equal(boss.uniforms.uMap.value, combatTex);
    assert.equal(beam.visible || particles.visible, false);
  }
  assert.equal(impact, 2);
  if (!skip) {
    assert.equal(shots.size, 11);
    assert.equal(voices, 10);
    assert(beamFrames > 0);
    assert(Math.abs(draws / (frame / hz) - Math.min(hz, 30)) < 1);
  }
  clip.reset();
  assert(!clip.isActive());
}
for (const hz of [20, 30, 48, 60, 75, 120, 144]) {
  checkCutscenes(hz, false);
  checkCutscenes(hz, true);
}
checkCutscenes(60, false, true);
console.log('PASS: 11 shots, seven refresh rates, long voices, skip/replay, beam axis, return camera, impact, particle pool.');

function stageMotion(hz) {
  document.createElement = () => ({});
  const rotations = [];
  const canvas = () => {
    const ctx = new Proxy({
      rotate(a) { rotations.push(a); },
      createRadialGradient: () => ({ addColorStop: noop }),
      createLinearGradient: () => ({ addColorStop: noop }),
    }, { get: (o, k) => o[k] ?? noop });
    return { clientWidth: 430, clientHeight: 700, getContext: () => ctx };
  };
  const canvases = [canvas(), canvas(), canvas()];
  const art = createStageArtRenderer({ canvases });
  let previous;
  for (let i = 0; i <= hz * 4; i++) {
    rotations.length = 0;
    art.render(3600 + i / hz, i === 0 ? 0 : 1 / hz, Math.ceil(i / hz) % 4);
    assert.equal(rotations.length, 5);
    if (previous) rotations.forEach((a, j) => assert(Math.abs(a - previous[j]) <= 1.001 / hz));
    previous = [...rotations];
  }
  window.devicePixelRatio = 2;
  art.resize();
  assert.equal(canvases[0].width, 860);
  window.devicePixelRatio = 1;
  return previous;
}
const angles = stageMotion(30);
for (const hz of [60, 120, 144]) {
  stageMotion(hz).forEach((a, k) => assert(Math.abs(a - angles[k]) < 1e-8));
}
console.log('PASS: stage hover after 1 hour, continuous phase, equal rotation over time, DPR resize.');

let images = 0, decoded = 0, done = 0, callback;
class FakeElement {
  constructor(tag) {
    this.style = { setProperty: noop };
    this.classList = { add: noop, remove: noop };
    this.children = [];
    this.dataset = {};
    if (tag === 'img') images++;
  }
  set innerHTML(value) { this.children = []; }
  decode() { decoded++; return Promise.resolve(); }
  addEventListener() {}
  appendChild(child) { this.children.push(child); child.parentNode = this; }
  remove() {
    if (!this.parentNode) return;
    const siblings = this.parentNode.children;
    siblings.splice(siblings.indexOf(this), 1);
    this.parentNode = null;
  }
}
const dom = new Map();
document.createElement = tag => new FakeElement(tag);
document.getElementById = id => {
  if (!dom.has(id)) dom.set(id, new FakeElement('div'));
  return dom.get(id);
};
globalThis.requestAnimationFrame = cb => cb();
const comic = createPrologue({
  game: {}, audio: { enabled: false }, bgm: { play: noop }, playScriptVoice: noop,
  runBlackFadeTransition(out, hold, enter, cb) {
    assert.deepEqual([out, hold, enter], [350, 80, 350]);
    callback = cb;
  },
});
const stage = dom.get('prologue-stage');
comic.start({ onDone: () => done++ });
assert.equal(images, 2);
for (let i = 0; i < 20; i++) {
  comic.advance();
  assert(stage.children.length <= 2);
}
assert.equal(images, 10);
assert.equal(decoded, 9);
assert.equal(typeof callback, 'function');
comic.start({ replay: true, onDone: () => done++ });
callback();
assert.equal(done, 0);
assert(comic.isActive());
comic.skip();
comic.skip();
assert.equal(done, 1);
assert.equal(stage.children.length, 0);
console.log('PASS: ten panels, one-image lookahead, rapid page changes, stale callback, skip/replay.');

// The shield and deck share one set of uniforms and must reset between runs.
const { createBattleLook } = await import(source('battle_look.js'));
const look = createBattleLook(null);
const arch = { color: new T.Color() }, halo = { color: new T.Color() };
const fight = { shield: 25, enemies: [], isFinalBossFight: false };
look.cast("V");
assert.ok(look.update(fight, 1, 0.05, arch, halo));
assert.ok(look.deck.uniforms.uCast.value > 0);
fight.shield = 0;
look.update(fight, 1.05, 0.05, arch, halo);
assert.equal(look.shield.uniforms.uHit.value, 1);
look.reset();
assert.equal(look.update(fight, 2, 0.05, arch, halo), false);
assert.equal(look.deck.uniforms.uCast.value, 0);
console.log("PASS: deck response, shield ripple and restart cleanup");


// Reference sheets are data only. The running game loads two shared atlases.
const eyeSheets = [];
globalThis.Image = class {
  async decode() {
    const svg = readFileSync(fileURLToPath(this.src), "utf8");
    assert(!/id="ambient"/.test(svg), "eye atlas must exclude full-frame ambient background");
    assert(/id="(?:disk|rim)"/.test(svg), "eye atlas must preserve the circular eye disk/rim");
    assert(svg.includes('viewBox="0 0 2048 1600"'));
    assert(!/<script|<foreignObject|<text|onload=/i.test(svg));
    eyeSheets.push(this.src);
  }
};
function eyeCanvas() {
  const canvas = {width: 512, height: 512, draws: 0};
  const grad = { addColorStop: noop };
  const ctx = new Proxy({canvas, drawImage() { canvas.draws++; }, createRadialGradient: () => grad}, {
    get: (target, k) => target[k] ?? noop,
  });
  canvas.getContext = () => ctx;
  return canvas;
}
document.createElement = eyeCanvas;
const { DynamicAiEye, LegacyBossEye } = await import(source("ai_eye.js"));
const tracks = await import(source("eye_tracks.mjs"));
for (const role of ["fairy", "youkai"]) {
  const html = readFileSync(fileURLToPath(source("tools/expressions/" +
    (role === "fairy" ? "Fairy" : "YouKai") + "-Expressions-Dedup.html")), "utf8");
  const data = JSON.parse(html.match(/<script id="scene-data" type="application\/json">([\s\S]*?)<\/script>/)[1]);
  const clips = data.scenes.filter(c => Number.isInteger(c.card) && c.frames?.length).sort((a,b) => a.card-b.card);
  assert.deepEqual(tracks[role], clips.map(c => ({step: !!c.step, frames: c.frames})));
  const canvas = eyeCanvas(), eye = new DynamicAiEye(canvas, role);
  eye.render(1, 0.016);
  const initial = canvas.draws;
  eye.render(1.01, 0.01);
  assert(initial > 0 && canvas.draws === initial);
  eye.render(1.02, 0.01, true);
  assert.equal(canvas.draws, initial*2, "already scheduled texture draws must not be throttled again");
  let now = 2;
  for (const mood of ["smirk", "shaken", "dying", "intrigued", "furious"]) {
    eye.setState({ mood, speaking: true });
    for (let i=0; i<90; i++) {
      eye.render(now += 1/30, 1/30);
      assert(eye.frame.every(Number.isFinite));
    }
  }
}
assert.equal(eyeSheets.length, 2);
const transEye = new DynamicAiEye(eyeCanvas(), "youkai");
transEye.setState({ mood: "smug", speaking: false });
transEye.render(10, 0.016, true);
assert(transEye.frame[2] < 270, `smug should map to open round eye, got yM=${transEye.frame[2]}`);
transEye.setState({ mood: "smirk", speaking: true });
transEye.render(10.15, 0.15, true);
assert(transEye.frame[2] > 280 && transEye.frame[2] < 490, `smug->smirk mid-transition should ease smoothly, got yM=${transEye.frame[2]}`);
transEye.render(10.55, 0.40, true);
assert(transEye.frame[2] > 500, `smirk should settle to sinister crescent smile, got yM=${transEye.frame[2]}`);
const legacyBossCanvas = eyeCanvas();
const legacyBossEye = new LegacyBossEye(legacyBossCanvas, "youkai");
for (const mood of ["smug", "smirk", "shaken", "furious", "intrigued", "dying"]) {
  legacyBossEye.setState({ mood, speaking: true, hitFlash: 0.25, frozen: mood === "shaken" });
  legacyBossEye.render(3.0, 1/30);
}
assert.ok(legacyBossCanvas.draws === 0 && legacyBossEye.mood === "dying");
console.log("PASS: supplied eye keyframes, shared SVG layers, smooth expression transitions, offscreen warmup and LegacyBossEye");
