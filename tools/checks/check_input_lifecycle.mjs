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
  const track = { ended: false, stop() { this.ended = true; } };
  return { track, getTracks: () => [track] };
}
const game = { state: "playing", controlMode: "mouse", mouseLeftDown: false, mouseRightDown: false, camActive: false, cursor: { x: 0, y: 0 }, sp: 0, maxSp: 100 };
const context = {
  game,
  quality: { eco: true },
  ui: { webcam, handCanvas: { getContext: () => ({}) }, btnMode: stubElement(), camLabel: stubElement(), settingsScreen: stubElement() },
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
