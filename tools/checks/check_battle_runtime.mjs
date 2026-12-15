// From the project root: node tools/checks/check_battle_runtime.mjs
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
const source = readFileSync("game3d.js", "utf8");
const binary = Buffer.from(readFileSync("battle_runtime.js")).toString("base64");
const { createRunScope, createPool, disposeOwnedTree } = await import("data:text/javascript;base64," + binary);
const calls = [];
const jobs = new Map();
let now = 0, id = 0;
const timers = {
  setTimeout(f, dt) { jobs.set(++id, { when: now + dt, f }); return id; },
  clearTimeout(n) { jobs.delete(n); },
};
function advance(dt) {
  const end = now + dt;
  while (true) {
    const [n, j] = [...jobs].sort((a, b) => a[1].when - b[1].when)[0] || [];
    if (!j || j.when > end) break;
    jobs.delete(n);
    now = j.when;
    j.f();
  }
  now = end;
}

const scope = createRunScope(() => now, timers);
const s1 = scope.signal;
scope.after(100, () => calls.push("first"));
advance(40);
scope.pause();
const w1 = scope.whenRunning(s1);
scope.after(25, () => calls.push("scheduled during pause"));
advance(900);
assert.deepEqual(calls, []);
scope.resume();
assert.equal(await w1, true);
advance(25);
assert.deepEqual(calls, ["scheduled during pause"]);
advance(35);
assert.deepEqual(calls, ["scheduled during pause", "first"]);
scope.after(1000, () => calls.push("stale"));
scope.pause();
const w2 = scope.whenRunning(s1);
scope.reset();
advance(1600);
assert.equal(await w2, false);
assert.equal(s1.aborted, true);
assert.notEqual(scope.signal, s1);
assert(!calls.includes("stale"));

const dropped = [];
const pool = createPool(() => ({}), 1, v => dropped.push(v));
const one = pool.acquire(), two = pool.acquire();
pool.release(one);
pool.release(two);
pool.release(two);
assert.deepEqual(dropped, [two]);
assert.equal(pool.acquire(), one);

const events = [];
const disposable = (name, shared) => ({ userData: { shared }, dispose: () => events.push(name) });
const geo = disposable("oneGeometry");
const mat = disposable("oneMaterial");
const shared = disposable("shared", true);
const evil = disposable("persistent rig");
disposeOwnedTree({ children: [
  { children: [], geometry: geo, material: [mat, shared] },
  { children: [], geometry: geo, material: mat },
  { children: [{ children: [], geometry: evil }], userData: { noDispose: true } },
] });
assert.deepEqual(events, ["oneGeometry", "oneMaterial"]);

function section(from, to) {
  const lo = source.indexOf(from), hi = source.indexOf(to, lo);
  assert.ok(lo >= 0 && hi > lo);
  return source.slice(lo, hi);
}

// Test the actual eligibility predicate with stale flags, tutorial, mid-boss and death states.
const qte = vm.createContext({ game: { enemies: [], gravityWell: { qteEnabled: true } } });
vm.runInContext(section("function hasYoukaiBoss()", "const BOSS_QTE"), qte);
const eligible = () => vm.runInContext("qteGateOpen()", qte);
assert.equal(eligible(), false);
qte.game.enemies.push({ kind: "mid_boss", hp: 100 });
assert.equal(eligible(), false);
const boss = { kind: "boss", hp: 1 };
qte.game.enemies.push(boss);
assert.equal(eligible(), true);
qte.game.tutorial = {};
assert.equal(eligible(), false);
qte.game.tutorial = null;
qte.game.gravityWell.qteEnabled = false;
assert.equal(eligible(), false);
qte.game.gravityWell.qteEnabled = true;
boss.hp = 0;
assert.equal(eligible(), false);
console.log("PASS: only a living YouKai with an active QTE flag outside of tutorial allows the second rift");

const actions = [];
let startComic, skipTutorial, done = false;
const g = { stage: 1, state: "stage_select", controlMode: "mouse" };
const ctx = vm.createContext({
  game: g, syncStageSelectUI() {}, hideAllMenuScreens() {},
  openModeSelectForTutorial() { g.state = "mode_select"; actions.push("mode"); },
  prologue: { isDone: () => done },
  runPrologueComic(cb) { actions.push("comic"); startComic = cb; },
  setControlMode(mode) { actions.push(mode); },
  tutorial: { start({ onSkip }) { skipTutorial = onSkip; actions.push("tutorial"); } },
  resetGame() { actions.push("battle"); },
});
vm.runInContext(section("function startStage(stageId", "// 默认记录第一个未通关关卡"), ctx);
vm.runInContext("startStage(1);", ctx);
assert.deepEqual(actions, ["comic"]);
assert.equal(g.state, "prologue");
done = true;
startComic();
assert.equal(g.state, "mode_select");
vm.runInContext("startStage(1, { mode:'mouse', skipModePrompt:true });", ctx);
assert.deepEqual(actions, ["comic", "mode", "mouse", "tutorial"]);
vm.runInContext("startStage(1, { mode:'gesture', skipModePrompt:true }); startStage(2);", ctx);
assert.deepEqual(actions.slice(4), ["gesture", "tutorial", "mouse", "battle"]);
// Permission denial or a manual mode switch supersedes the tutorial entry mode.
vm.runInContext("startStage(1, { mode:'gesture', skipModePrompt:true });", ctx);
g.controlMode = "mouse";
skipTutorial();
assert.deepEqual(actions.slice(-2), ["mouse", "battle"]);
vm.runInContext("startStage(1, { mode:'mouse', skipModePrompt:true });", ctx);
g.controlMode = "gesture";
skipTutorial();
assert.deepEqual(actions.slice(-2), ["gesture", "battle"]);

class AudioMock {
  constructor(src) { this.src = src; this.paused = true; }
  async play() { this.paused = false; }
  pause() { this.paused = true; }
}
const music = vm.createContext({
  Audio: AudioMock,
  localStorage: { getItem: () => null, setItem() {} },
  game: { stage: 2, wave: 2, isFinalBossFight: false, director: { hpMult: 1, speedMult: 1, dmgMult: 1 } },
  THREE: { MathUtils: { clamp: (x, lo, hi) => Math.min(hi, Math.max(lo, x)) } },
  cancelAgentOrders() {}, showDuelBanner() {}, appendAgentLog() {},
  performance: { now: () => 0 },
  requestAnimationFrame() { return 1; }, cancelAnimationFrame() {},
});
vm.runInContext(section("const BGM_PLAYLISTS", "const bgm = new BgmManager();") + "globalThis.bgm = new BgmManager();", music);
vm.runInContext(section("const STAGE_CONFIG", "function loadClearedStages"), music);
vm.runInContext(section("function applyWavePlan(", "function proceedAfterForgeOrContinue"), music);
const bgm = music.bgm;
music.game.state = "title";
bgm.play("menu");
const night = bgm.audio;
assert.equal(night.src, "./assets/music/bgm_night.mp3");
assert(night.loop);
night.currentTime = 37;
music.game.state = "stage_select";
bgm.play("menu");
assert.equal(bgm.audio, night);
assert.equal(bgm.audio.currentTime, 37);
for (const state of ["stage_select", "title"]) {
  music.game.state = state;
  bgm.setEnabled(false);
  bgm.play("menu");
  assert.equal(bgm.audio, null);
  bgm.setEnabled(true);
  assert.equal(bgm.audio.src, "./assets/music/bgm_night.mp3");
}
const lastMenuAudio = bgm.audio;
music.game.state = "playing";
bgm.play("normal");
assert(lastMenuAudio.paused);
const old = bgm.audio;
assert.equal(old.src, "./assets/music/bgm_normal.mp3");
music.applyWavePlan({ next_wave: 3, has_boss: true });
assert.equal(bgm.audio, old, "Stage 2 boss must not restart or switch tracks");
bgm.setDucked(true);
bgm.setVolume(.4);
old.onended();
assert.equal(bgm.audio.src, "./assets/music/bgm_youkai_boss.mp3");
assert(old.paused);
for (const track of ["night", "day", "normal"]) {
  bgm.audio.onended();
  assert.equal(bgm.audio.src, `./assets/music/bgm_${track}.mp3`);
}
bgm.fadeOutStop();
bgm.setEnabled(false);
bgm.setEnabled(true);
assert.equal(bgm.currentKey, "normal", "Re-enabling BGM during the mid-boss uses the normal playlist");
for (let n = 0; n < 4; n++) bgm.audio.onerror();
assert.equal(bgm.audio, null);
bgm.play("boss");
assert.equal(bgm.audio.src, "./assets/music/bgm_boss_battle.mp3");
assert(bgm.audio.loop);
console.log("PASS: pause and restart lifecycle, comic→mode→tutorial, pooled ownership, BGM advance and finite failure recovery");
