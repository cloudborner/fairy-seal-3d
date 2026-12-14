import assert from "node:assert/strict";
import { initialQuality, qualityPlan, createFrameClock, createPacingCheck } from "../../render_quality.mjs";
const fast = { discrete: true, memory: 8, cores: 12 };
assert.equal(initialQuality(null, null), "auto");
assert.equal(initialQuality(null, "1"), "eco");
assert.equal(initialQuality("auto", "0"), "auto");
assert.equal(initialQuality(null, "0"), "high");
assert.equal(qualityPlan("auto", fast, 1920, 1080, 1).eco, false);
assert.equal(qualityPlan("auto", fast, 1728, 1117, 2).eco, true);
assert.equal(qualityPlan("high", {}, 1728, 1117, 2).scale, 2);
for (const hw of [{}, { ...fast, cores: 4 }, { ...fast, memory: 4 }, { discrete: false }]) {
  for (const [w, h, dpr] of [[1280,720,1],[1920,1080,1.5],[1512,982,2],[3840,2160,2]]) {
    const p = qualityPlan("auto",hw,w,h,dpr);
    assert.ok(p.eco && p.scale <= 1 && w*h*p.scale**2 <= 1166401);
  }
}
for (const hz of [30, 60, 90, 120, 144, 165]) {
  const tick = createFrameClock();
  let paints = 0;
  for (let i=0; i<hz*10; i++) if (tick(1000*i/hz,"play",60)) paints++;
  assert.ok(Math.abs(paints - 10*Math.min(hz,60)) <= 1, String(paints));
  assert.ok(tick(10000,"boss",60)>0);
  assert.ok(tick(20000,"boss",60)<0.02);
}
const constrained = {...fast, constrained:true};
const reduced = qualityPlan("auto", constrained, 1920, 1080, 1);
assert.equal(reduced.scale, 2/3);
assert.ok(reduced.bloom < qualityPlan("eco", constrained, 1920, 1080, 1).bloom);
assert.equal(qualityPlan("high", constrained, 1920, 1080, 1).scale, 1);
const occasional = createPacingCheck();
let time = 0;
for (let i=0; i<600; i++) {
  time += i % 10 === 0 ? 33 : 17;
  assert(!occasional(time, true));
}
const check = createPacingCheck();
for (let i=0; i<400; i++) assert.ok(!check(i*17, true));
for (let i=0; i<100; i++) assert.ok(!check(6800+i*33, true));
assert.ok(!check(10100,false));
assert.ok(!check(15100,true));
let slow = false;
for (let i=1; i<=160; i++) slow ||= check(15100+i*33, true);
assert.ok(slow);
assert.ok(qualityPlan("auto", {...fast, overloaded:true},1920,1080,1).eco);
console.log("PASS: automatic/manual quality, Retina pixel budget and 30–165 Hz presentation");
