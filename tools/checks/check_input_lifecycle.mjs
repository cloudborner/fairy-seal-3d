// From the project root: node tools/checks/check_input_lifecycle.mjs
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const source = readFileSync("game3d.js", "utf8");
function section(from, to) {
  const start = source.indexOf(from);
  const end = source.indexOf(to, start);
  assert.ok(start >= 0 && end > start, `Missing source marker: ${from}`);
  return source.slice(start, end);
}

const noOp = () => {};
const listeners = new Map();
const calls = [];
const labels = [];
let pendingPermission;
let requestCount = 0;
let closeCount = 0;
let inferences = [];
let webcamFrame;
let cancelCount = 0;
let handFactory;
const stubElement = () => ({ textContent: "", classList: { add: noOp, remove: noOp, contains: () => true } });
const webcam = {
  srcObject: null, play: async () => {}, readyState: 2,
  requestVideoFrameCallback(fn) { webcamFrame = fn; return 1; },
  cancelVideoFrameCallback() { webcamFrame = null; cancelCount++; },
};
const deferred = () => {
  let resolve, reject;
  const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
  return { resolve, reject, promise };
};
function stream() {
  const track = {
    ended: false, stop() { this.ended = true; },
    addEventListener(name, cb) { this[name + "Handler"] = cb; },
    removeEventListener(name, cb) { if (this[name + "Handler"] === cb) this[name + "Handler"] = null; },
  };
  return { track, getTracks: () => [track] };
}
const game = { state: "playing", controlMode: "mouse", mouseLeftDown: false, mouseRightDown: false, camActive: false, cursor: { x: 0, y: 0 }, sp: 0, maxSp: 100 };
const context = {
  game, setTimeout, clearTimeout,
  quality: { eco: true },
  ui: { webcam, handCanvas: { getContext: () => ({}) }, btnMode: stubElement(), camLabel: stubElement(), deviceNote: stubElement(), settingsScreen: stubElement() },
  window: {
    addEventListener: (key, fn) => listeners.set(key, fn), innerWidth: 1000, innerHeight: 600,
    Hands: function () { return handFactory(); },
  },
  document: { hidden: false, activeElement: null, addEventListener: (key, fn) => listeners.set(key, fn) },
  navigator: { mediaDevices: { getUserMedia() { requestCount++; return (pendingPermission = deferred()).promise; } } },
  localStorage: { setItem: noOp }, performance: { now: () => 1000 },
  riftUniforms: { uCharge: { value: 0 } }, HAND_STATE: { NONE: "none", SWORD: "sword", PINCH: "pinch", OPEN: "open", ATTACK: "attack" },
  classifyHand21: () => ({ x: 0.5, y: 0.5, state: "attack" }), handleGestureUpdate: (...args) => calls.push(args),
  perfMark: noOp, isValidHand21: (p) => Array.isArray(p) && p.length >= 21, appendAgentLog: (msg) => labels.push(msg), showBanner: noOp, refreshSkillCostUI: noOp, setText(el, text) { el.textContent = text; },
  castGlyphSpell: (g) => calls.push(["cast", g]), startStage: () => calls.push(["restart"]),
  DEBUG_MODE: false, prologue: { isActive: () => false }, phase2Cutscene: { isActive: () => false },
};
vm.createContext(context);
vm.runInContext(section("let webcamSession = null;", "const HAND_EDGES") +
  section("function isBattleSurface", "// ==================== 独立开始界面"), context);
const setMode = (mode) => vm.runInContext(`setControlMode("${mode}", false)`, context);
const settle = () => new Promise((resolve) => setImmediate(resolve));
const fire = (type, data = {}) => listeners.get(type)({ clientX: 100, clientY: 90, button: 0, preventDefault: noOp, ...data });

fire("mousedown");
assert.equal(game.mouseLeftDown, true);
fire("mousedown", { button: 2 });
assert.equal(game.mouseRightDown, false);
fire("blur");
fire("mouseup");
assert.equal(game.isDrawing, false);
assert.equal(game.drawStroke.length, 0);
assert.equal(calls.length, 1); // Cancel never emits an OPEN/cast gesture.
fire("mousedown");
fire("mousemove", { buttons: 0 });
assert.equal(game.mouseLeftDown, false);
assert.equal(calls.length, 2);
fire("keydown", { key: "4", repeat: true });
fire("keydown", { key: "r", ctrlKey: true });
fire("keydown", { key: "1", isComposing: true });
assert.equal(calls.length, 2);
fire("keydown", { key: "4" });
assert.deepEqual(calls.at(-1), ["cast", "O"]);

setMode("gesture");
setMode("gesture");
assert.equal(requestCount, 1);
const stale = stream();
setMode("mouse");
pendingPermission.resolve(stale);
await settle();
assert.equal(stale.track.ended, true);
assert.equal(webcam.srcObject, null);
assert.equal(game.camActive, false);

setMode("gesture");
const duringPlay = stream();
const play = deferred();
webcam.play = () => play.promise;
pendingPermission.resolve(duringPlay);
await settle();
assert.equal(webcam.srcObject, duringPlay);
setMode("mouse");
play.resolve();
await settle();
assert.equal(duringPlay.track.ended, true);
assert.equal(webcam.srcObject, null);

webcam.play = async () => {};
setMode("gesture");
pendingPermission.reject(new Error("permission denied"));
await settle();
assert.equal(game.controlMode, "mouse");
assert.equal(labels.length, 1);

let onResults, options;
handFactory = () => ({
  setOptions(value) { options = value; },
  onResults(fn) { onResults = fn; },
  send() { const next = deferred(); inferences.push(next); return next.promise; },
  close() { closeCount++; },
});
setMode("gesture");
const sending = stream();
pendingPermission.resolve(sending);
await settle();
assert.equal(game.camActive, true);
assert.equal(inferences.length, 1);
assert.equal(options.modelComplexity, 1);
setMode("mouse");
assert.equal(sending.track.ended, true);
assert.equal(webcam.srcObject, null);
assert.equal(closeCount, 0);
onResults({ multiHandLandmarks: [Array.from({length:21}, () => ({x:0.5,y:0.5}))] });
inferences[0].resolve();
await settle();
assert.equal(closeCount, 1);
assert.equal(calls.length, 3);
assert.equal(webcamFrame, undefined);

game.liteHands = true;
setMode("gesture");
pendingPermission.resolve(stream());
await settle();
assert.equal(options.modelComplexity, 0);
assert.equal(options.minDetectionConfidence, 0.65);
assert.equal(options.minTrackingConfidence, 0.55);
inferences[1].resolve();
await settle();
assert.equal(typeof webcamFrame, "function");
// A 30 Hz stream drops to alternate frames only while no hand is present.
webcamFrame(1000, {mediaTime: 1});
assert.equal(inferences.length, 3);
onResults({});
inferences[2].resolve();
await settle();
context.performance.now = () => 2200;
webcamFrame(2200, {mediaTime: 1 + 1/30});
assert.equal(inferences.length, 3);
webcamFrame(2233, {mediaTime: 1 + 2/30});
assert.equal(inferences.length, 4);
const hand = {multiHandLandmarks: [Array.from({length:21}, () => ({x:0.5,y:0.5}))]};
onResults(hand);
inferences[3].resolve();
await settle();
webcamFrame(2266, {mediaTime: 1 + 3/30});
assert.equal(inferences.length, 5, "first valid hand restores full-rate inference");
const accepted = calls.length;
game.state = "paused";
onResults(hand);
assert.equal(calls.length, accepted, "ignore in-flight results after pause");
inferences[4].resolve();
await settle();
webcamFrame(2300, {mediaTime: 1 + 4/30});
assert.equal(inferences.length, 5);
game.state = "playing";
setMode("mouse");
await settle();
assert.equal(cancelCount, 1);
assert.equal(closeCount, 2);
console.log("PASS: mouse cancellation, shortcut guards, camera permission races, denial, callback/track/inference cleanup (simulated)");

// Exercise the same manual/visibility/device-loss paths that drive the live game.
let ms = 10000, modalOpen = false, runPaused = false;
const viewEvents = new Map();
Object.assign(context, {
  audio: {}, bgm: { setDucked: noOp }, currentVoiceAudio: null, currentBattleVoiceAudio: null,
  battleRun: {pause() { runPaused = true; }, resume() { runPaused = false; }},
  syncAudioAndSettingsUI: noOp, syncByokInputs: noOp, monitorPacing: noOp,
  tutorial: {}, profile: null, $: stubElement, resizeAll: noOp,
  renderer: { domElement: { addEventListener(name, cb) { viewEvents.set(name, cb); } } },
});
context.document.body = stubElement();
context.performance.now = () => ms;
context.ui.settingsScreen.classList = {
  contains: () => !modalOpen, remove() { modalOpen = true; }, add() { modalOpen = false; },
};
Object.assign(game, { enemies: [], trail: [], nextSpawnAt: 12, bossResonanceWindow: { startAt: 9, graceUntil: 11, until: 21 } });
vm.runInContext(section("function shiftBattleTimers(", "setLeftHandMode(game.leftHandMode, false);") +
  section("let lastTs = performance.now();", "function animate(ts)"), context);
const visibility = hidden => { context.document.hidden = hidden; fire("visibilitychange"); };
const lose = () => viewEvents.get("webglcontextlost")({preventDefault: noOp});
const restore = () => viewEvents.get("webglcontextrestored")();
setMode("gesture");
const camera = stream();
pendingPermission.resolve(camera);
await settle();
const staleEnd = camera.track.endedHandler;
visibility(true);
assert(runPaused && camera.track.ended && game.state === "paused");
assert.equal(webcam.srcObject, null);
inferences.at(-1).resolve();
await settle();
ms += 3000;
lose();
visibility(false);
assert(runPaused && !game.camActive);
ms += 7000;
restore();
assert(runPaused && game.state === "paused");
const resumed = stream();
pendingPermission.resolve(resumed);
await settle();
const beforeColdStart = calls.length;
ms += 3000;
onResults(hand);
assert.equal(calls.length, beforeColdStart);
assert(runPaused && !game.lastHandLms);
inferences.at(-1).resolve();
await settle();
webcamFrame(ms, {mediaTime: 3});
onResults({});
assert(!runPaused && game.state === "playing");
assert.equal(game.nextSpawnAt, 25);
assert.equal(game.bossResonanceWindow.until, 34);
staleEnd();
assert.equal(game.camActive, true);
resumed.track.endedHandler();
assert.equal(game.controlMode, "mouse");
assert(resumed.track.ended && !game.camActive && !webcam.srcObject);
inferences.at(-1).resolve();
await settle();
context.openSettingsModal();
ms += 1000;
visibility(true);
ms += 5000;
visibility(false);
assert(modalOpen && runPaused && game.state === "paused");
assert.equal(game.nextSpawnAt, 25);
ms += 1000;
context.closeSettingsModal();
assert.equal(game.nextSpawnAt, 32);
assert.equal(game.state, "playing");
assert(!runPaused);
console.log("PASS: camera disconnection, stale callback, overlapping visibility, settings and WebGL pauses");

// A stalled permission request on return must not keep the battle frozen.
setMode("gesture");
const transient = stream();
pendingPermission.resolve(transient);
await settle();
fire("pagehide");
assert(runPaused && transient.track.ended);
inferences.at(-1).resolve();
await settle();
let expire;
context.setTimeout = (fn, delay) => { assert.equal(delay, 15000); expire = fn; };
fire("pageshow");
context.setTimeout = setTimeout;
assert.equal(game.state, "paused");
expire();
assert.equal(game.controlMode, "mouse");
assert.equal(game.state, "playing");
const lateStream = stream();
pendingPermission.resolve(lateStream);
await settle();
assert(lateStream.track.ended && !game.camActive && !runPaused);
console.log("PASS: cold-start gesture discarded, recovery timeout and late permission release");

// A new wave must wait for a recent sample, including a valid empty detection.
const spawnDeadline = game.nextSpawnAt;
setMode("gesture");
context.holdForHands();
assert(runPaused && game.state === "paused");
ms += 2000;
pendingPermission.resolve(stream());
await settle();
ms += 1000;
onResults(hand);
assert(runPaused && game.state === "paused", "discard the stale startup frame");
inferences.at(-1).resolve();
await settle();
webcamFrame(ms, {mediaTime: 1});
onResults({ multiHandLandmarks: [] });
assert.equal(game.state, "playing");
assert.equal(game.nextSpawnAt, spawnDeadline + 3);
assert.equal(game.controlMode, "gesture");
inferences.at(-1).resolve();
await settle();
setMode("mouse");

// Expire before permission, during model loading, or explicitly cancel.
for (const scenario of ["permission", "inference", "cancel"]) {
  let timeout;
  context.setTimeout = (fn, delay) => { assert.equal(delay, 15000); timeout = fn; };
  setMode("gesture");
  context.setTimeout = setTimeout;
  context.holdForHands();
  const late = stream();
  const before = calls.length;
  if (scenario === "inference") {
    pendingPermission.resolve(late);
    await settle();
  }
  assert.equal(game.state, "paused");
  if (scenario === "cancel") setMode("mouse");
  else timeout();
  if (scenario === "inference") {
    onResults(hand);
    inferences.at(-1).resolve();
  } else {
    pendingPermission.resolve(late);
  }
  await settle();
  assert.equal(game.state, "playing");
  assert.equal(game.controlMode, "mouse");
  assert(late.track.ended && !game.camActive && !runPaused);
  assert.equal(calls.length, before);
}
console.log("PASS: first-wave input hold, empty detection, initial timeout, late results and manual override");

// Settings suppresses inference, so its time must not spend the startup budget.
const startupTimers = new Map();
context.setTimeout = (fn, delay) => { startupTimers.set(fn, delay); return fn; };
context.clearTimeout = id => startupTimers.delete(id);
setMode("gesture");
context.holdForHands();
const waiting = stream();
pendingPermission.resolve(waiting);
await settle();
const requestsBeforeSettings = requestCount;
const beforeSettings = game.nextSpawnAt;
ms += 2000;
context.openSettingsModal();
assert.equal(startupTimers.size, 0, "startup timeout still running in settings");
ms += 16000;
onResults(hand);
inferences.at(-1).resolve();
await settle();
assert(runPaused && !waiting.track.ended && game.controlMode === "gesture");
context.closeSettingsModal();
assert.deepEqual([...startupTimers.values()], [13000]);
assert.equal(requestCount, requestsBeforeSettings);
assert(runPaused, "wait for a fresh result before resuming");
webcamFrame(ms, {mediaTime: 18});
onResults({});
inferences.at(-1).resolve();
await settle();
assert(!runPaused && game.state === "playing" && game.controlMode === "gesture");
assert.equal(game.nextSpawnAt, beforeSettings + 18);
context.openSettingsModal();
context.closeSettingsModal();
assert.equal(startupTimers.size, 0, "a ready camera must stay ready");
setMode("mouse");

// Repeated pauses during the permission prompt must not reset or defeat timeout.
setMode("gesture");
context.holdForHands();
for (const remaining of [9000, 3000]) {
  ms += 6000;
  context.openSettingsModal();
  ms += 20000;
  assert.equal(startupTimers.size, 0);
  context.closeSettingsModal();
  assert.deepEqual([...startupTimers.values()], [remaining]);
}
ms += 3000;
startupTimers.keys().next().value();
assert(!runPaused && game.controlMode === "mouse" && game.state === "playing");
const timedOut = stream();
pendingPermission.resolve(timedOut);
await settle();
assert(timedOut.track.ended && !game.camActive && !startupTimers.size);
context.setTimeout = setTimeout;
context.clearTimeout = clearTimeout;
console.log("PASS: settings pauses gesture startup, preserves remaining timeout and waits for fresh input");

// Worker transfer has a single slot. Release a pending request immediately on exit.
let worker;
context.OffscreenCanvas = function () {};
context.Worker = class {
  constructor() { worker = this; this.messages = []; }
  postMessage(data) { this.messages.push(data); }
  terminate() { this.terminated = true; }
};
context.createImageBitmap = async () => ({close: noOp});
setMode("gesture");
const threaded = stream();
pendingPermission.resolve(threaded);
await settle();
assert.equal(worker.messages[0].options.modelComplexity, 0);
assert.equal(worker.messages[0].options.useCpuInference, true, "Hands worker must not use the empty GPU path");
worker.onmessage({data:{ready:true}});
await settle();
assert(worker.messages[1].frame);
assert.equal(worker.messages.length, 2);
const before = calls.length;
worker.onmessage({data:{landmarks:hand.multiHandLandmarks[0]}});
await settle();
assert.equal(calls.length, before+1);
webcamFrame(10000, {mediaTime: 23});
await settle();
assert.equal(worker.messages.length, 3);
setMode("mouse");
assert(threaded.track.ended && worker.terminated);
worker.onmessage({data:{landmarks:hand.multiHandLandmarks[0]}});
await settle();
assert.equal(calls.length, before+1);
setMode("gesture");
pendingPermission.resolve(stream());
await settle();
const beforeFallback = inferences.length;
worker.onerror();
await settle();
assert.equal(inferences.length, beforeFallback + 1);
assert(worker.terminated && game.camActive);
inferences.at(-1).resolve();
await settle();
setMode("mouse");
console.log("PASS: worker request/response, termination and automatic local fallback");

// A selected microphone must be passed to every recognition restart.
// An obsolete permission response must never take over a newer session.
let lastConstraints;
context.navigator.mediaDevices.getUserMedia = constraints => {
  lastConstraints = constraints;
  return (pendingPermission = deferred()).promise;
};
vm.runInContext('cameraInput.id = "rear"; microphoneInput.id = "headset"', context);
setMode("gesture");
assert.equal(lastConstraints.video.deviceId.exact, "rear");
assert.equal(lastConstraints.audio, false);
setMode("mouse");
const oldCamera = stream();
pendingPermission.resolve(oldCamera);
await settle();
assert(oldCamera.track.ended);

// Replugging a USB camera can invalidate its origin-specific device ID.
const remembered = new Map();
context.localStorage.setItem = (key,value) => remembered.set(key,value);
context.localStorage.removeItem = key => remembered.delete(key);
remembered.set("fairy3d_camera","rear");
setMode("gesture");
pendingPermission.reject(Object.assign(new Error(), {name:"OverconstrainedError"}));
await settle();
assert.equal(lastConstraints.video.deviceId, undefined);
const replacement = stream();
pendingPermission.resolve(replacement);
await settle();
assert(game.camActive && !remembered.has("fairy3d_camera"));
setMode("mouse");
assert(replacement.track.ended);
vm.runInContext('cameraInput.id = "rear"', context);
setMode("gesture");
const denied = pendingPermission;
denied.reject(Object.assign(new Error(), {name:"NotAllowedError"}));
await settle();
assert.equal(denied, pendingPermission, "never retry permission denial");
assert.equal(game.controlMode, "mouse");
assert.equal(remembered.get("fairy3d_control_mode"), "gesture");
console.log("PASS: stale camera fallback and temporary mouse mode on permission denial");

const listened = [];
context.ui.chkSetVoice = stubElement();
context.window.SpeechRecognition = class {
  start(track) { listened.push(track); this.onstart(); }
  abort() { this.onend(); }
};
vm.runInContext(section("let voiceStream = null;", "// 暴露测试与演示钩子"), context);
const oldStart = context.toggleVoiceControl(true);
const oldRequest = pendingPermission;
assert.equal(lastConstraints.audio.deviceId.exact, "headset");
assert.equal(lastConstraints.video, false);
vm.runInContext('microphoneInput.id = "desk"', context);
const newStart = context.toggleVoiceControl(true);
assert.equal(lastConstraints.audio.deviceId.exact, "desk");
const mic = stream();
mic.track.readyState = "live";
mic.getAudioTracks = mic.getTracks;
pendingPermission.resolve(mic);
await newStart;
const lateMic = stream();
oldRequest.resolve(lateMic);
await oldStart;
assert(lateMic.track.ended && !mic.track.ended);
game.voiceRec.onend();
assert.deepEqual(listened, [mic.track, mic.track]);
mic.track.endedHandler();
assert(!game.voiceEnabled && mic.track.ended && !game.voiceRec);
assert.equal(listened.length, 2);
console.log("PASS: device selection, stale microphone permissions, speech restart and unplug cleanup");

// Only campaign records are cleared. Launching from the showcase must also
// return to the title instead of restoring the #stages deep link.
const removed = [];
let reloaded = false;
context.localStorage.removeItem = name => removed.push(name);
context.$ = id => ({addEventListener(type, cb) { listeners.set(id, cb); }});
context.location = {hash:"#stages", pathname:"/", search:"", reload() { reloaded = true; }};
context.window.history = {replaceState(_data, _title, url) { assert.equal(url, "/"); context.location.hash = ""; }};
context.cancelAgentOrders = noOp;
context.battleRun.reset = noOp;
vm.runInContext([
  ...[["CLEARED_STAGES_KEY", source], ["PLAYER_PROFILE_KEY", source],
      ["PROLOGUE_DONE_KEY", readFileSync("prologue.js", "utf8")],
      ["TUTORIAL_DONE_KEY", readFileSync("tutorial.js", "utf8")]]
    .map(([name, text]) => text.match(new RegExp("const " + name + " = [^;]+;"))[0]),
  section('$("btn-clear-progress").addEventListener', "if (ui.btnSetPrologue)"),
].join("\n"), context);
listeners.get("btn-clear-progress")();
assert(reloaded && !context.location.hash);
assert.deepEqual(removed.sort(), ["fairy3d_cleared_stages", "fairy3d_loss_streak", "fairy3d_player_profile",
  "fairy3d_prologue_done", "fairy3d_tutorial_done"]);
console.log("PASS: clear only campaign progress and reset showcase entry");
