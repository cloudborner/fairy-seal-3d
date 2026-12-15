import { DynamicAiEye } from "./ai_eye.js";
import { applySupport, applied, resolveActions, BASE_SKILLS } from "./agent_runtime.mjs";

const el = id => document.getElementById(id);
function node(tag, text, cls) {
  const n = document.createElement(tag);
  n.textContent = text;
  if (cls) n.className = cls;
  return n;
}
const enemyNames = {glitch:"故障蜂", tank:"重甲蟹", disruptor:"干扰塔", phase:"相位幽灵", insulator:"绝缘甲虫", splitter:"裂变晶核"};
const names = {supply_mp:"MP 补给", overclock_sp:"SP 超频", deploy_aegis_shield:"紧急护盾", deploy_gravity_well:"引力聚怪",
  mark_priority_target:"目标锁定", deploy_drone_strike:"浮游炮", tactical_freeze:"战术冻结", cast_spell:"代放符文", trigger_spatial_rift:"空间裂隙"};
const initial = {hp:40, shield:0, mp:62, sp:75, kinds:["tank","disruptor"], strategy:"balanced", text:""};
const inputs = {}, enemies = {};
let busy = false;
const history = [];
const eye = new DynamicAiEye(el("eye"), "fairy");
const reduced = matchMedia("(prefers-reduced-motion: reduce)");
let time = 0, eyeVisible = false;
function animate(ts) {
  if (!eyeVisible || el("simulator").hidden || document.hidden) return;
  if (ts - time >= (busy ? 33 : 65) || !time) {
    eye.setState({speaking:busy, mood:"smug"});
    eye.render(ts / 1000, Math.min(.08, (ts - time) / 1000));
    time = ts;
  }
  if (!reduced.matches) frame = requestAnimationFrame(animate);
}
let frame;
function resume() {
  cancelAnimationFrame(frame);
  time = 0;
  frame = requestAnimationFrame(animate);
}
document.addEventListener("visibilitychange", resume);
reduced.addEventListener("change", resume);
// A closed presentation dialog hides its iframe without firing visibilitychange.
new IntersectionObserver(([entry]) => {
  eyeVisible = entry.isIntersecting;
  resume();
}).observe(el("eye"));

for (const [key, caption, tone, max] of [["hp","HP","#ff8699",100],["shield","护盾","#70ebe9",80],["mp","MP","#72afff",100],["sp","SP","#c3a0ff",100]]) {
  const row = node("label","","meter");
  row.style.setProperty("--tone",tone);
  const input = inputs[key] = document.createElement("input");
  input.type = "range";
  input.max = max;
  input.setAttribute("aria-label",caption);
  const value = node("output","");
  input.oninput = () => {
    value.value = input.value;
    input.style.setProperty("--val",100 * input.valueAsNumber / max + "%");
    preview();
  };
  row.append(node("span",caption),input,value);
  el("meters").append(row);
}
for (const [id, caption] of Object.entries(enemyNames)) {
  const b = enemies[id] = document.createElement("button");
  const img = new Image();
  img.src = "./assets/svg/enemy_" + id + ".svg";
  img.alt = "";
  b.append(img,node("span",caption));
  b.onclick = () => { b.ariaPressed = b.ariaPressed !== "true"; preview(); };
  el("enemies").append(b);
}
function read() {
  const s = {kinds:Object.keys(enemies).filter(id => enemies[id].ariaPressed === "true"),
    strategy:el("strategy").value, text:el("command").value.trim()};
  for (const [k,input] of Object.entries(inputs)) s[k] = input.valueAsNumber;
  return s;
}
function load(s) {
  el("strategy").value = s.strategy;
  el("command").value = s.text;
  for (const [id,b] of Object.entries(enemies)) b.ariaPressed = s.kinds.includes(id);
  for (const [k,input] of Object.entries(inputs)) { input.value = s[k]; input.oninput(); }
  preview();
}
function describe(s) {
  return "HP " + s.hp + " · 护盾 " + s.shield + " · MP " + s.mp + " · SP " + s.sp + "\n" +
    (s.kinds.map(id => enemyNames[id]).join("、") || "无敌军");
}
function trace(s, decision, actions, result) {
  const steps = ["感知","战术意图","工具","验证"];
  el("trace").replaceChildren(...[describe(s),decision,actions,result].map((v,i) => {
    const item = node("li","");
    item.append(node("h3",steps[i]),node("p",v));
    return item;
  }));
}
function preview() {
  el("elapsed").textContent = "待运行";
  trace(read(),"调整战况，观察 Fairy 如何选择支援。","9 种可用工具","等待执行");
}
el("strategy").onchange = el("command").oninput = preview;
el("reset").onclick = () => load(initial);
// Preserve input entered while the module and its imports were loading.
load({...initial, text:el("command").value, strategy:el("strategy").value});

async function simulate(s) {
  const state = {...s, enemy_count:s.kinds.length, enemy_kinds:s.kinds, wave:1, boss_alive:false,
    maxHp:100, maxMp:100, maxSp:100, costs:Object.fromEntries(Object.entries(BASE_SKILLS).map(([k,v]) => [k,v.mp]))};
  const start = performance.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(),4500);
  let d;
  try {
    const res = await fetch("/api/agent/decide",{method:"POST", headers:{"Content-Type":"application/json"},
      body:JSON.stringify({local_only:true, trigger:s.text ? "command" : "auto", state, text:s.text, strategy:s.strategy}),
      signal:controller.signal});
    d = await res.json();
    if (!res.ok || !d.ok || d.source !== "local" || !Array.isArray(d.tool_calls) || (!d.no_action && !d.tool_calls.length)) throw Error("decision");
    if (d.no_action) return {s, results:[], state, thought:d.thought, ms:Math.round(performance.now()-start),
      actions:"未调用工具", feedback:"战局未变化"};
  } finally { clearTimeout(timer); }
  const results = resolveActions(d.tool_calls, () => state, call => {
    const support = applySupport(call,state);
    if (support) return support;
    if (call.name === "cast_spell") {
      state.mp -= state.costs[call.args.glyph];
      state.on_cooldown = true;
      return applied("符文 " + call.args.glyph + " 可施放，剩余 " + state.mp + " MP");
    }
    if (call.name === "trigger_spatial_rift") {
      state.sp = 0;
      return applied("裂隙可释放，SP 归零");
    }
    return applied("目标有效 · 通过施放检查");
  }, () => true);
  return {s,results, state, thought:d.thought, ms:Math.round(performance.now()-start),
    actions:results.map(r => (r.recovery ? "补救 · " : "") + (names[r.name] || "拒绝调用")).join(" → "),
    feedback:results.map(r => (r.success ? "" : "拒绝 · ") + r.message).join("；")};
}
function lock(on) {
  busy = on;
  for (const id of ["controls","run","command","reset","batch","clear","sim","suite"]) el(id).disabled = on;
  el("clear").disabled = on || !history.length;
  el("history").inert = el("cases").inert = on;
  if (on) el("status").textContent = "";
}
function restore(r) {
  load(r.s);
  el("elapsed").textContent = r.ms + " ms";
  trace(r.s,r.thought,r.actions,r.feedback);
}
function updateLog() {
  el("num").textContent = String(history.length).padStart(2,"0");
  el("clear").disabled = !history.length;
  el("history").replaceChildren(...history.map(r => {
    const row = node("div","","record"), b = node("button","回看");
    b.onclick = () => { restore(r); window.scrollTo(0,0); };
    row.append(node("span",r.s.text || describe(r.s)),node("strong",r.actions),node("span",r.feedback),b);
    return row;
  }));
  if (!history.length) el("history").append(node("p","运行后可回看最近 10 次决策","empty"));

}
el("clear").onclick = () => { history.length = 0; updateLog(); };
updateLog();
el("order").onsubmit = async e => {
  e.preventDefault();
  if (busy) return;
  const s = read();
  lock(true);
  el("elapsed").textContent = "决策中…";
  try {
    const r = await simulate(s);
    restore(r);
    history.unshift(r);
    history.length = Math.min(history.length,10);
    updateLog();
  } catch {
    el("elapsed").textContent = "未完成";
    trace(s,"本地服务不可用，请检查展演服务后重试。","未调用","未写入记录");
  } finally { lock(false); }
};

el("run").disabled = false;

function showSuite(on) {
  el("matrix").hidden = !on;
  el("simulator").hidden = on;
  el("sim").ariaPressed = !on;
  el("suite").ariaPressed = on;
  resume();
}
el("sim").onclick = () => showSuite(false);
el("suite").onclick = () => showSuite(true);

const cases = [
  ["低血量优先保核",{},["deploy_aegis_shield"],"HP 52 · 护盾 34"],
  ["生命充足时处理干扰塔",{hp:90},["deploy_drone_strike"]],
  ["相位幽灵现身",{hp:90,kinds:["phase"]},["mark_priority_target"]],
  ["绝缘甲虫靠近",{hp:90,kinds:["insulator"]},["tactical_freeze"]],
  ["低蓝量补给",{hp:90,kinds:["tank"],mp:15},["supply_mp"],"MP 39"],
  ["资源溢出保护",{mp:98,sp:99,text:"补蓝"},["supply_mp","overclock_sp"],"MP 100 · SP 100"],
  ["缺蓝时请求雷暴",{mp:0,text:"释放雷暴"},["cast_spell","supply_mp"],"MP 24","LOW_MP"],
  ["满能量请求裂隙",{sp:100,text:"释放裂隙"},["trigger_spatial_rift"],"SP 0"],
  ["无目标时锁定",{kinds:[],text:"锁定"},["mark_priority_target","deploy_drone_strike"],"","TARGET_GONE"],
  ["攒大做球方针",{strategy:"overdrive"},["deploy_gravity_well","overclock_sp"],"SP 85"],
].map(([label,overrides,tools,expected="",reason]) => {
  const s = {...initial,...overrides};
  const row = node("div","","test"), status = node("b","待测"), b = node("button","载入场景");
  b.onclick = () => { showSuite(false); load(s); window.scrollTo(0,0); };
  const description = node("span",tools.map(t => names[t]).join(" → ") + (reason ? " · 检查拒绝" : "") + (expected ? " · " + expected : ""));
  row.append(node("strong",label),description,status,b);
  el("cases").append(row);
  return async () => {
    status.textContent = "测试中";
    let ok = false;
    try {
      const r = await simulate(s);
      ok = r.results.length === tools.length && r.results.every((v,i) => v.name === tools[i] &&
        (reason && (!i || reason === "TARGET_GONE") ? v.reason === reason : v.success)) &&
        (!expected || expected.split(" · ").every(pair => {
          const [key,value] = pair.split(" ");
          return r.state[key === "护盾" ? "shield" : key.toLowerCase()] === Number(value);
        }));
      description.textContent = r.actions + " · " + r.feedback;
      status.textContent = ok ? "通过" : "不符";
    } catch { status.textContent = "请求失败"; }
    status.className = ok ? "ok" : "bad";
    return ok;
  };
});
el("batch").onclick = async () => {
  lock(true);
  let passed = 0;
  try {
    for (const [i,test] of cases.entries()) {
      el("summary").textContent = "正在验证 " + (i+1) + " / 10";
      if (await test()) passed++;
    }
    el("summary").textContent = "通过 " + passed + " / 10 组 · 本地决策和工具校验，不含在线模型或战斗伤害。";
  } finally { lock(false); }
};
