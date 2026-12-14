// HUD 静态几何回归；不代替真实浏览器、字体、缩放、设备和截图验收。
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const css = readFileSync("style.css", "utf8").replace(/\/\*[\s\S]*?\*\//g,"");
const html = readFileSync("index.html", "utf8");
function props(selector) {
  const at = css.indexOf("\n" + selector + " {");
  assert.ok(at >= 0, selector);
  const text = css.slice(css.indexOf("{", at)+1, css.indexOf("}", at));
  return Object.fromEntries(text.split(";").filter(v=>v.includes(":")).map(s=>s.split(":").map(x=>x.trim())));
}
const number = (sel,k) => parseFloat(props(sel)[k]);
const vars = props(":root");
const air = "#air-canvas-deck", ai = "#agent-panel";
assert.equal(vars["--hud-rail"], "clamp(256px, 24vw, 308px)");
assert.equal(vars["--air-height"], "clamp(148px, min(23vh, 17vw), 196px)");
assert.equal(props(".tut-hud").width,"min(560px, 84vw, max(340px, calc(100vw - 2 * var(--hud-rail) - 56px)))");
assert.equal(props(ai)["max-height"], "max(140px, calc(100vh - var(--air-height) - 226px))");
assert.equal(props(".air-stage").height,"var(--air-height)");
assert.equal(props(".air-stage video")["object-fit"], "fill");
assert.equal(props(".bar-fill")["transform-origin"],"left center");
assert.equal(props(".bar-fill").width,"100%");
assert.equal(props(".shield-fill").height,"4px");
assert.equal([...html.matchAll(/class="bar-fill [^"]+"/g)].length,4);
assert.match(html,/id="shield-fill"[^>]+scaleX\(0\)/);
assert.match(html,/id="sp-fill"[^>]+scaleX\(0\)/);
for (const sel of [air, ai, ".panel-stats"]) assert.equal(props(sel).width,"var(--hud-rail)");
for (const sel of [air, ai]) {
  assert.equal(number("body.left-hand "+sel,"left"),number(sel,"right"));
  assert.equal(props("body.left-hand "+sel).right,"auto");
}
const screens = [[1024,680,1],[1024,640,1],[1366,820,1]];
for (const dpr of [1,1.25,1.5]) {
  for (const [w,h] of [[1920,1080],[2560,1440]]) screens.push([Math.floor(w/dpr),Math.floor(h/dpr),dpr]);
}
for (const [w,h,dpr] of screens) {
  const rail = Math.min(308, Math.max(256,w*.24));
  const map = Math.min(196, Math.max(148,Math.min(.23*h,.17*w)));
  const tut = Math.min(560,.84*w, Math.max(340,w-2*rail-56));
  const sideGap = (w-tut)/2 - rail - number(air,"right");
  // 取较大的默认内边距作保守估算。顶部单行，画板标题一行、脚注两行。
  const hpTop = number("#hud-top","top");
  const statsBottom = hpTop + number(".stats-top","line-height") + number(".stats-top","margin-bottom")
    + 2*(number(".hud-panel","padding")+number(".hud-panel","border"))
    + number(".mini-btn","line-height")+2*(number(".mini-btn","padding")+number(".mini-btn","border"));
  const airBottom = number(air,"top") + map + number(".air-head","min-height") + number(".air-foot","min-height")
    + 2*(number(air,"padding")+number(air,"gap")+number(air,"border"));
  const expandedTop = h-number(ai,"bottom")-Math.max(140,h-map-226);
  const statsGap = number(air,"top") - statsBottom;
  const drawerGap = expandedTop-airBottom;
  assert.ok(sideGap>=9.99 && statsGap>=8 && drawerGap>=20, [w,h,dpr,sideGap,statsGap,drawerGap].join(" "));
  console.log(w+"x"+h+" @"+dpr+" 侧距/顶部/抽屉预留 px:",sideGap.toFixed(1),statsGap.toFixed(1),drawerGap.toFixed(1));
}
console.log("PASS: "+screens.length+" 组 CSS 几何约束（不含浏览器实测）");
