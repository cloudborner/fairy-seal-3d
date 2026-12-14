// 在工程根目录运行 node tools/checks/check_hands.mjs。
// 可选参数为可信原版 recognizer.js 的路径，传入时另做逐值对照；不联网、不启用摄像头。
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const fromFile = name => import("data:text/javascript;base64," + readFileSync(name,"base64"));
const { classifyHand21, isValidHand21, recognizeGlyph } = await fromFile("recognizer.js");
const original = process.argv[2] ? await fromFile(process.argv[2]) : null;

let seed = 0x07fc;
const random = () => (seed = (Math.imul(seed,1664525)+1013904223) >>> 0) / 4294967296;
const modes = [{}, { spFull:true }, { pinchActive:true }];
const counts = {};
// 覆盖边缘外坐标和靠近捏合的样本；仅检验回归，不能推断真人识别率。
for (let i = 0; i < 10000; i++) {
  const lm = Array.from({ length:21 }, () => ({ x:random()*1.2-.1, y:random()*1.2-.1 }));
  if (i % 2 === 0) lm[4] = { x:lm[8].x+random()*.08, y:lm[8].y+random()*.08 };
  assert.ok(isValidHand21(lm));
  for (const opts of modes) {
    const result = classifyHand21(lm, opts);
    if (original) assert.deepEqual(result, original.classifyHand21(lm, opts));
    assert.ok(Number.isFinite(result.x) && Number.isFinite(result.y) && result.palmScale >= .055);
    counts[result.state] = (counts[result.state] || 0) + 1;
  }
}
assert.deepEqual(counts, { PINCH:7621, OPEN:18970, ATTACK:2256, SEAL:1042, FIVE:111 });
console.log("PASS: 30,000 组合成输入的分类分布和坐标有效性" + (original ? "，与指定原版逐值一致" : ""));

const sample = Array.from({length:21}, (_,i) => ({ x:i, y:0.5 }));
const malformed = [[], null, undefined, {}, Array(21), sample.slice(0,20)];
for (const bad of [null, undefined, { x:NaN,y:.4 }, { x:.3,y:Infinity }, { x:"2",y:1 }]) {
  const copy = sample.slice();
  copy[8] = bad;
  malformed.push(copy);
  assert.deepEqual(recognizeGlyph(copy), {glyph:null,score:0});
}
for (const lm of malformed) {
  assert.equal(isValidHand21(lm), false);
  assert.deepEqual(classifyHand21(lm), { x:.5, y:.5, state:"NONE" });
}
console.log("PASS: 11 组残帧或非法坐标，均不进入有效手势");
