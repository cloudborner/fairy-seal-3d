// 从项目根目录运行: node tools/checks/check_input.mjs。只需 Node，不联网、不启用真实摄像头。
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const moduleFrom = text => import("data:text/javascript;base64," + Buffer.from(text).toString("base64"));
const source = path => readFileSync(path, "utf8");
const { recognizeGlyph, classifyHand21, HAND_STATE } = await moduleFrom(source("recognizer.js"));
const THREE = await moduleFrom(source("vendor/three/build/three.module.js"));
globalThis.__tutorialThree = THREE;
const { createTutorial } = await moduleFrom(source("tutorial.js").replace('import * as THREE from "three";', "const THREE = globalThis.__tutorialThree;"));
delete globalThis.__tutorialThree;

function stroke(vertices, samplesPerEdge = 9) {
  const pts = [];
  for (let i = 1; i < vertices.length; i++) {
    const [ax, ay] = vertices[i - 1], [bx, by] = vertices[i];
    for (let j = 0; j < samplesPerEdge; j++) {
      const u = j / samplesPerEdge;
      pts.push({ x: ax + (bx - ax) * u, y: ay + (by - ay) * u });
    }
  }
  const [x, y] = vertices.at(-1);
  pts.push({ x, y });
  return pts;
}
for (const [name, points] of Object.entries({
  V: [[0, 0], [100, 200], [200, 0]],
  W: [[0, 0], [50, 200], [100, 70], [150, 200], [200, 0]],
  Z: [[0, 0], [200, 0], [0, 200], [200, 200]],
})) {
  const p = stroke(points);
  const repeated = Object.freeze(p.flatMap(pt => [Object.freeze(pt), pt]));
  for (const allowCircle of [true, false]) {
    assert.equal(recognizeGlyph(repeated, allowCircle).glyph, name);
    assert.equal(recognizeGlyph([...p].reverse(), allowCircle).glyph, name);
  }
}
const circle = Array.from({length: 49}, (_, i) => ({x: 100 * Math.cos(i * Math.PI / 24), y: 100 * Math.sin(i * Math.PI / 24)}));
assert.equal(recognizeGlyph(circle, true).glyph, "O");
assert.notEqual(recognizeGlyph(circle, false).glyph, "O");
for (const points of [[], stroke([[0,0],[30,25],[60,0]]), stroke([[0,0],[300,120]]), circle.slice(0,7), [...circle, {x:NaN,y:1}]]) {
  assert.deepEqual(recognizeGlyph(points), {glyph:null,score:0});
}
const pose = (extended, pinch = false) => {
  const p = Array.from({length:21}, () => ({x:.5,y:.8}));
  p[4] = {x:.25,y:.56};
  for (let i = 0; i < 4; i++) {
    const x = .44 + .06*i;
    p[i*4+5] = {x,y:.6}; p[i*4+6] = {x,y:.5}; p[i*4+8] = {x,y:i < extended ? .34 : .68};
  }
  if (pinch) p[4] = {...p[8]};
  return p;
};
for (const [input, state] of [[null, "NONE"], [pose(0), "OPEN"], [pose(1), "ATTACK"], [pose(2), "SEAL"], [pose(4), "FIVE"], [pose(1,true), "PINCH"]]) {
  assert.equal(classifyHand21(input).state, HAND_STATE[state]);
}
console.log("PASS: V/W/Z/O、双向重复点、无效轨迹、六种合成手部状态");

const nodes = new Map();
function element(id) {
  if (!nodes.has(id)) {
    const classes = new Set();
    nodes.set(id, {
      classList: {
        remove: c => classes.delete(c), add: c => classes.add(c), contains: c => classes.has(c),
        toggle: (c, on) => on ? classes.add(c) : classes.delete(c),
      },
      style: {}, textContent: "", addEventListener(type, callback) {this[type] = callback;},
    });
  }
  return nodes.get(id);
}
globalThis.document = { getElementById: element };
const game = {controlMode:"gesture", handState:HAND_STATE.NONE, state:"playing", camActive:false, hp:100, maxSp:100, maxMp:100, enemies:[], gravityWell:{}, cursor:{x:200,y:200}, shake:0};
const noop = () => {};
const voices = [];
const tutorial = createTutorial({
  game, HAND_STATE, CORE_POS:new THREE.Vector3(0,1,0), camera:new THREE.Camera(), scene:new THREE.Scene(), enemiesGroup:new THREE.Group(),
  playScriptVoice(role,text,clip) { voices.push(clip); return {done:false}; },
  setControlMode(mode) {game.controlMode = mode;}, resetGame:noop, showBanner:noop, stopAllDialogueAudio:noop, stopBattleVoice:noop,
  audio:{playKill:noop}, worldToScreen:()=>({x:0,y:0}), addFloatText:noop, executeAgentTool() {game.gravityWell.active=true;},
  spawnEnemy(kind, p) {game.enemies.push({kind,mesh:{position:p}});},
  fx:{spawnShockRing3D:noop,spawnParticles3D:noop,spawnLightning3D:noop},
});
let now = 0;
const tick = dt => tutorial.update(now += dt, dt);
const click = id => element(id).click({stopPropagation:noop});
const fallback = () => element("btn-tut-to-mouse").classList.contains("hidden");
const hint = () => element("tut-hint").textContent;
const progress = () => element("tut-progress-bar").style.width;
const highlighted = () => element("air-canvas-deck").classList.contains("tut-highlight");
tutorial.start();
click("btn-tut-next");
assert.equal(tutorial.debugStep(), 1);
assert.ok(highlighted());
tick(2.95); assert.ok(fallback());
tick(.1); assert.ok(!fallback());
game.camActive = true; game.handState = HAND_STATE.OPEN; tick(.1); assert.ok(fallback());
game.handState = HAND_STATE.NONE; tick(4.9); assert.ok(fallback());
tick(.2); assert.ok(!fallback());
click("btn-tut-to-mouse"); assert.ok(fallback()); assert.ok(!highlighted());
assert.equal(tutorial.debugStep(), 1); assert.equal(game.enemies.length, 2);
assert.equal(voices.at(-1), "tutorial_fairy_01b");
game.enemies = []; tick(.1); const completed = progress();
game.controlMode = "gesture"; tick(.1); assert.equal(progress(), completed);
tick(1.1); assert.equal(tutorial.debugStep(), 2);
tutorial.onEvent("glyph_fail"); tutorial.onEvent("glyph_fail");
function guide(w, h) {
  const paths = [];
  const canvas = {
    save:noop, restore:noop, setLineDash:noop, stroke:noop, beginPath(){paths.push([]);},
    moveTo(x,y){paths.at(-1).push([x,y]);}, lineTo(x,y){paths.at(-1).push([x,y]);}
  };
  tutorial.drawOverlay(canvas,w,h,now);
  return paths.map(p => recognizeGlyph(stroke(p), false).glyph);
}
assert.deepEqual(guide(568,320), ["V"]);
assert.deepEqual(guide(1280,720), ["V"]);
game.enemies[0].frozenUntil = now+5;
tutorial.onEvent("cast","V"); tick(.1); tick(1.2);
assert.equal(tutorial.debugStep(), 3); tick(10);
assert.deepEqual(guide(568,320), ["W","Z"]);
tutorial.onEvent("cast","W"); game.controlMode = "mouse"; tick(.1);
tutorial.onEvent("cast","Z"); tick(.1); tick(1.2);
assert.equal(tutorial.debugStep(),4); tick(8.1); assert.match(hint(), /数字键 4/);
game.controlMode = "gesture"; tick(.1); assert.match(hint(), /五指/);
game.shield=20; for (let i=0;i<60 && tutorial.debugStep()===4;i++) tick(.05);
assert.equal(tutorial.debugStep(),5); tick(9.1); assert.match(hint(), /捏紧/);
click("btn-tut-to-mouse"); assert.match(hint(), /右键/);
assert.equal(tutorial.debugStep(),5); tutorial.onEvent("rift"); tick(.1); tick(1.2);
assert.equal(tutorial.debugStep(), 6);
// 暂停 30 秒，已安排的重新投放顺延；没有安排的时间戳、相对计时、战场公用计时不动。
assert.equal(game.tutorial.wellRedeployAt, 0);
tutorial.shiftTimers(18);
assert.equal(game.tutorial.wellRedeployAt, 0);
game.gravityWell.active = false;
tick(.01);
const deadline = game.tutorial.wellRedeployAt;
assert.ok(deadline > now);
for (const bad of [NaN, Infinity, undefined, -5, 0, "30"]) tutorial.shiftTimers(bad);
assert.equal(game.tutorial.wellRedeployAt, deadline);
const beforePause = [game.tutorial.noneFor, game.tutorial.stepT, game.tutorial.phaseT, game.gravityWell.until];
game.state = "paused"; tick(30); tutorial.shiftTimers(30);
assert.equal(game.tutorial.wellRedeployAt, deadline + 30);
assert.deepEqual([game.tutorial.noneFor, game.tutorial.stepT, game.tutorial.phaseT, game.gravityWell.until], beforePause);
game.state = "playing";
tick(1); assert.equal(game.gravityWell.active, false); assert.equal(game.tutorial.hoverPx, 38);
tick(.21); assert.equal(game.gravityWell.active, true);
tick(8.4); assert.equal(game.tutorial.hoverPx, 38);
tick(.5); assert.equal(game.tutorial.hoverPx, 64);
console.log("PASS: 暂停 30 秒不提前投放或提前显示辅助提示");
assert.equal(game.tutorial.aimHold, 0);
assert.ok(!game.gravityWell.qteEnabled);
game.cursor = {x:0, y:0};
for (let i=0; i<12; i++) tick(.05);
tick(1.2);
const lastTitle = element("tut-title").textContent;
game.controlMode="gesture"; tick(.1); assert.equal(element("tut-title").textContent, lastTitle); assert.equal(progress(),"100%");
tutorial.cleanup(); assert.equal(tutorial.isActive(),false); assert.equal(game.tutorial,null);
console.log("PASS: 教程六步、3/5 秒兜底、手部恢复、模式切换、语音选择、描红与进度保持（模拟 DOM/输入）");
