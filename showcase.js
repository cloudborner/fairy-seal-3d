import { applySupport, resolveActions } from "./agent_runtime.mjs";
import { DynamicAiEye } from "./ai_eye.js?v=20261214_eye5";
import { recognizeGlyph } from "./recognizer.js?v=20261209_v12";

const stages = Array.from(document.querySelectorAll(".sc-stage"));
const rail = document.getElementById("sc-rail");
const btnFs = document.getElementById("sc-btn-fs");
const btnBgm = document.getElementById("sc-btn-bgm");
const pvVideo = document.getElementById("pv-video");
const scDrawer = document.getElementById("sc-drawer");
const scDrawerToggle = document.getElementById("sc-drawer-toggle");
const scViewport = document.getElementById("sc-viewport");

if (scDrawer && scDrawerToggle) {
  scDrawerToggle.addEventListener("click", () => {
    const collapsed = scDrawer.classList.toggle("collapsed");
    scDrawerToggle.textContent = collapsed ? "◀" : "▶";
    scDrawerToggle.setAttribute("aria-expanded", collapsed ? "false" : "true");
  });
}

const lab = document.getElementById("lab-dialog");
const frame = document.getElementById("lab-frame");
const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
const pvNext = document.getElementById("pv-next");
let curIdx = 0;
let wheelLock = 0;
let showcaseBgm = null;
let bgmOn = false;

// 构建右侧圆点导航
stages.forEach((st, idx) => {
  const dot = document.createElement("button");
  dot.type = "button";
  dot.className = "rail-dot" + (idx === 0 ? " active" : "");
  dot.dataset.label = `${String(idx + 1).padStart(2, "0")} · ${st.dataset.title || ""}`;
  dot.setAttribute("aria-label", dot.dataset.label);
  dot.addEventListener("click", () => goStage(idx));
  rail.appendChild(dot);
});

const railDots = Array.from(rail.querySelectorAll(".rail-dot"));

function pauseVideoIfPlaying() {
  if (pvVideo && !pvVideo.paused) {
    pvVideo.pause();
  }
}

function applyViewportZoom() {
  if (!scViewport) return;
  if (curIdx === 1 || curIdx === 2 || innerWidth <= 680) {
    scViewport.style.zoom = "";
    return;
  }
  const scale = Math.min(1, innerWidth / 1280, innerHeight / 780);
  scViewport.style.zoom = String(scale);
}

function goStage(idx) {
  const next = Math.max(0, Math.min(stages.length - 1, idx));
  if (next !== 1) pauseVideoIfPlaying();
  if (curIdx === 7 && next !== 7) stopAudition();
  if (curIdx === 2 && next !== 2) resetBranches();
  curIdx = next;
  stages.forEach((s, i) => {
    s.classList.toggle("active", i === curIdx);
    s.inert = i !== curIdx;
  });
  railDots.forEach((d, i) => d.classList.toggle("active", i === curIdx));
  document.body.classList.toggle("video-stage-active", curIdx === 1);
  document.body.classList.toggle("radial-stage-active", curIdx === 2);
  applyViewportZoom();
  if (next === 4) showDecision();
}

for (const link of document.querySelectorAll('a[href="./agent_lab.html"]')) {
  link.addEventListener("click", e => {
    if (e.ctrlKey || e.metaKey || !lab.showModal) return;
    e.preventDefault();
    pauseVideoIfPlaying();
    stopAudition();
    resetBranches();
    if (!scDrawer.classList.contains("collapsed")) scDrawerToggle.click();
    if (!frame.hasAttribute("src")) frame.src = link.href;
    document.body.classList.add("lab-open");
    lab.showModal();
  });
}
// Keep the presentation document fullscreen and reuse the same lab session.
frame.addEventListener("load", () => {
  const doc = frame.contentDocument;
  for (const a of doc.querySelectorAll('a[href="./showcase.html#agent"]')) {
    a.addEventListener("click", e => { e.preventDefault(); lab.close(); });
  }
});
lab.addEventListener("close", () => document.body.classList.remove("lab-open"));
pvVideo.addEventListener("ended", () => { pvNext.hidden = false; });
pvVideo.addEventListener("play", () => { pvNext.hidden = true; });
pvVideo.addEventListener("error", () => { pvNext.hidden = false; });

const startTourBtn = document.getElementById("sc-start-tour");
if (startTourBtn) {
  startTourBtn.addEventListener("click", () => {
    goStage(1);
    if (pvVideo) pvVideo.play().catch(() => {});
  });
}
document.querySelectorAll("[data-jump]").forEach((btn) => {
  btn.addEventListener("click", () => goStage(Number(btn.dataset.jump || 0)));
});

// Stage 02 官方宣传片（播放影片时自动静音展演背景音乐）
if (pvVideo) {
  pvVideo.addEventListener("play", () => {
    if (showcaseBgm && !showcaseBgm.paused) {
      showcaseBgm.pause();
      bgmOn = false;
      btnBgm.textContent = "🎵 BGM: 关";
      btnBgm.classList.remove("active");
    }
  });
}

function toggleFullscreen() {
  if (!document.fullscreenElement) {
    document.documentElement.requestFullscreen().catch(() => {});
  } else {
    document.exitFullscreen().catch(() => {});
  }
}

btnFs.addEventListener("click", toggleFullscreen);
document.addEventListener("fullscreenchange", () => {
  btnFs.textContent = document.fullscreenElement ? "⛶ 退出全屏 (F)" : "⛶ 全屏展示 (F)";
});

window.addEventListener("keydown", (e) => {
  if (lab.open) return;
  if (e.key === "ArrowRight" || e.key === "PageDown") {
    e.preventDefault();
    goStage(curIdx + 1);
  } else if (e.key === "ArrowLeft" || e.key === "PageUp") {
    e.preventDefault();
    goStage(curIdx - 1);
  } else if (e.key === " ") {
    if (curIdx === 1 && pvVideo) {
      if (document.activeElement !== pvVideo) {
        e.preventDefault();
        if (pvVideo.paused) pvVideo.play().catch(() => {});
        else pvVideo.pause();
      }
      return;
    }
    e.preventDefault();
    goStage(curIdx + 1);
  } else if (e.key === "f" || e.key === "F") {
    toggleFullscreen();
  } else if (e.key >= "1" && e.key <= "9") {
    goStage(Number(e.key) - 1);
  } else if (e.key === "0") {
    goStage(9);
  } else if (e.key === "-") {
    goStage(10);
  }
});

window.addEventListener("wheel", (e) => {
  if (lab.open || innerWidth <= 680 || e.target?.id === "rune-lab-canvas") return;
  const now = performance.now();
  if (now < wheelLock || Math.abs(e.deltaY) < 28) return;
  wheelLock = now + 420;
  if (e.deltaY > 0) goStage(curIdx + 1);
  else goStage(curIdx - 1);
}, { passive: true });

btnBgm.addEventListener("click", () => {
  bgmOn = !bgmOn;
  if (!showcaseBgm) {
    showcaseBgm = new Audio("./assets/music/bgm_normal.mp3");
    showcaseBgm.loop = true;
    showcaseBgm.volume = 0.30;
  }
  if (bgmOn) {
    pauseVideoIfPlaying();
    showcaseBgm.play().catch(() => {});
    btnBgm.textContent = "🎵 BGM: 开";
    btnBgm.classList.add("active");
  } else {
    showcaseBgm.pause();
    btnBgm.textContent = "🎵 BGM: 关";
    btnBgm.classList.remove("active");
  }
});

// ==================== Stage 03 核心 Agent 放射图交互 ====================
const radialSvg = document.getElementById("agent-radial-svg");
const radialCaption = document.getElementById("radial-caption");
const defaultCaption = radialCaption.textContent;
const compactChart = matchMedia("(max-width: 680px)");
const fullViewBox = radialSvg.getAttribute("viewBox");
function fitChart() {
  radialSvg.setAttribute("viewBox", compactChart.matches ? "210 0 820 660" : fullViewBox);
}
compactChart.addEventListener("change", fitChart);
fitChart();
const playCycle = document.getElementById("play-cycle");
const core = new DynamicAiEye(document.getElementById("core-eye"), "fairy");
const descriptions = {
  model: "DeepSeek 可选择工具，离线时由本地策略接手。",
  perception: "读取生命、护盾、能量和敌军类型，生成战局快照。",
  tools: "九种工具负责聚怪、补给和防护，执行后核对实际变化。",
  memory: "局内保留最近的工具战果，跨局保存玩家偏好摘要。",
  planning: "Fairy 选择支援方式，Overlord 根据上波打法调整配兵。",
  harness: "紧急指令优先，执行前检查目标和资源，失败时尝试一次补救。",
};
const branches = [...radialSvg.querySelectorAll("[data-branch]")];
let selected = null, cycle = null, gaze = null;
function focusBranch(key, caption) {
  radialSvg.classList.toggle("has-focus", !!key);
  for (const el of branches) el.classList.toggle("is-active", el.dataset.branch === key);
  const node = key && radialSvg.querySelector('.l1[data-branch="' + key + '"]');
  if (node) {
    const {e, f} = node.transform.baseVal.getItem(0).matrix;
    gaze = [(e-620)/300,(f-330)/220];
    radialSvg.style.setProperty("--focus",node.querySelector("circle").getAttribute("stroke"));
  } else gaze = null;
  radialCaption.textContent = caption || descriptions[key] || defaultCaption;
}
function resetBranches() {
  cycle?.abort();
  cycle = selected = null;
  playCycle.textContent = "演示一次决策 ▶";
  focusBranch(null);
}
for (const node of radialSvg.querySelectorAll(".rad-node")) {
  const key = node.dataset.branch;
  node.addEventListener("mouseenter", () => { if (!selected && !cycle) focusBranch(key); });
  node.addEventListener("click", () => {
    const previous = selected;
    resetBranches();
    selected = previous === key ? null : key;
    focusBranch(selected);
  });
}
radialSvg.addEventListener("mouseleave", () => { if (!selected && !cycle) focusBranch(null); });
document.getElementById("rad-core-node").addEventListener("click", resetBranches);

// Both slides run the same offline example, with the production tool validator.
async function sampleDecision() {
  const state = {hp:40, maxHp:100, shield:0, mp:62, maxMp:100, sp:75, maxSp:100,
    enemy_count:2, enemy_kinds:["tank","disruptor"], wave:1};
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(),4500);
  try {
    const response = await fetch("/api/agent/decide", {
      method:"POST", headers:{"Content-Type":"application/json"},
      body:JSON.stringify({local_only:true, strategy:"balanced", trigger:"auto", state}),
      signal:controller.signal,
    });
    const data = await response.json();
    if (!response.ok || !data.ok || data.source !== "local" ||
        data.tool_calls?.length !== 1 || data.tool_calls[0].name !== "deploy_aegis_shield") return null;
    const [outcome] = resolveActions(data.tool_calls, () => state, call => applySupport(call,state), () => true);
    if (!outcome?.success) return null;
    return {reason:data.thought, tool: data.tool_calls[0].name, feedback:outcome.message,
      after:"HP 40 → " + state.hp + "　·　护盾 0 → " + state.shield};
  } catch { return null; }
  finally { clearTimeout(timer); }
}

playCycle.onclick = async () => {
  if (cycle) return resetBranches();
  selected = null;
  cycle = new AbortController();
  const {signal} = cycle;
  playCycle.textContent = "结束演示";
  focusBranch("perception","本地示例　·　核心 HP 40，护盾为 0，场上有重甲蟹和干扰塔。");
  const sample = await sampleDecision();
  if (signal.aborted) return;
  if (!sample) {
    resetBranches();
    radialCaption.textContent = "本地示例暂不可用，请检查展演服务后重试。";
    return;
  }
  const sequence = [
    ["model","使用本地策略，比较核心受损和敌军干扰两种威胁。"],
    ["planning",sample.reason],
    ["harness","检查工具参数和资源上限，确认本轮可以部署护盾。"],
    ["tools",sample.tool + "　·　" + sample.feedback],
    ["memory","战果示例　·　" + sample.after + "。实战会记录这次支援。"],
  ];
  for (const [key, text] of sequence) {
    await new Promise(resolve => setTimeout(resolve,2200));
    if (signal.aborted) return;
    focusBranch(key,text);
  }
  playCycle.textContent = "回到总览";
};

const steps = [...document.querySelectorAll(".flow-step")];
const stepLabel = document.getElementById("flow-sp-label");
const stepText = document.getElementById("flow-sp-text");
let snapshot = null, requestId = 0;
function selectStep(index) {
  steps.forEach((step,i) => step.classList.toggle("active",i === index));
  stepLabel.textContent = index === 3 && snapshot ? "Fairy 优先部署紧急护盾" : steps[index].querySelector("h3").textContent;
  stepText.textContent = [
    "重甲蟹与干扰塔同时在场。核心生命只剩 40，当前没有护盾。",
    snapshot?.reason, snapshot?.tool + "　·　部署紧急护盾", snapshot?.after,
  ][index] || "正在请求本地决策…";
}
async function showDecision() {
  const id = ++requestId;
  snapshot = null;
  selectStep(0);
  const sample = await sampleDecision();
  if (curIdx !== 4 || id !== requestId) return;
  snapshot = sample;
  if (!snapshot) {
    stepLabel.textContent = "未取得本地决策";
    stepText.textContent = "请检查本地展演服务，点击任一步骤重试。";
    return;
  }
  selectStep(3);
}
steps.forEach((step,i) => step.onclick = () => snapshot ? selectStep(i) : showDecision());

// Illustrative input counts and matching rosters from the offline director.
const scenarios = {
  w: [[5,1,1,0],"insulator","绝缘甲虫抵抗 40% 雷暴伤害，先用寒冰击碎护甲。"],
  v: [[1,5,1,0],"phase","相位幽灵会闪现突进，Fairy 的目标锁定能限制闪现。"],
  ult: [[1,1,1,3],"disruptor","干扰塔令 SP 充能减半，优先清除它可以恢复充能。"],
};
const bars = document.getElementById("spell-bars");
for (const [label,color] of [["W 雷暴","#fdd469"],["V 寒冰","#76e0ff"],["Z 火球","#ff996f"],["裂隙","#caa0ff"]]) {
  const row = document.createElement("div");
  row.className = "spell-bar";
  row.style.setProperty("--hue",color);
  row.append(label,document.createElement("i"),document.createElement("span"));
  bars.append(row);
}
const enemyNames = {tank:"重甲蟹",glitch:"故障蜂",splitter:"裂变晶核",insulator:"绝缘甲虫",phase:"相位幽灵",disruptor:"干扰塔"};
const rows = [...document.querySelectorAll(".adapt-row")];
for (const row of rows) row.onclick = () => {
  rows.forEach(r => r.classList.toggle("active",r === row));
  const [counts,enemy,tip] = scenarios[row.dataset.adapt];
  counts.forEach((v,i) => {
    bars.children[i].style.setProperty("--amount", (v * 20) + "%");
    bars.children[i].lastChild.textContent = v;
  });
  const roster = enemy === "disruptor" ? [enemy,"glitch","splitter",enemy,"tank","glitch"] :
    [enemy,"glitch",enemy,"tank","glitch","splitter"];
  document.getElementById("roster").replaceChildren(...roster.map(kind => {
    const img = new Image();
    img.src = "./assets/svg/enemy_" + kind + ".svg";
    img.alt = img.title = enemyNames[kind];
    if (kind === enemy) img.className = "featured";
    return img;
  }));
  document.getElementById("counter-tip").textContent = tip;
};
rows[0].click();

// ==================== Stage 08 动态双瞳 + 语音试听 ====================
const eyeFairyHero = new DynamicAiEye(document.getElementById("eye-fairy-hero"), "fairy");
const eyeYoukaiHero = new DynamicAiEye(document.getElementById("eye-youkai-hero"), "youkai");
const eyeFairyStage = new DynamicAiEye(document.getElementById("eye-fairy-stage"), "fairy");
const eyeYoukaiStage = new DynamicAiEye(document.getElementById("eye-youkai-stage"), "youkai");

let stageMood = "smirk";
document.querySelectorAll(".mood-btn").forEach((btn) => {
  btn.addEventListener("click", () => {
    document.querySelectorAll(".mood-btn").forEach((b) => b.classList.remove("active"));
    btn.classList.add("active");
    stageMood = btn.dataset.mood || "smirk";
  });
});

let auditionAudio = null, speaker = null;
const ally = new DynamicAiEye(document.getElementById("ally-portrait"), "fairy");
const rival = new DynamicAiEye(document.getElementById("rival-portrait"), "youkai");
function stopAudition() {
  auditionAudio?.pause();
  auditionAudio = speaker = null;
  document.querySelectorAll(".voice-btn").forEach(btn => btn.classList.remove("active"));
  document.querySelectorAll(".mock-split .talking").forEach(el => el.classList.remove("talking"));
  if (showcaseBgm) showcaseBgm.volume = .30;
}
document.querySelectorAll(".voice-btn").forEach(btn => {
  btn.onclick = async () => {
    const wasPlaying = btn.classList.contains("active");
    stopAudition();
    if (wasPlaying) return;
    const sound = auditionAudio = new Audio(btn.dataset.clip);
    sound.volume = .85;
    sound.onended = () => { if (sound === auditionAudio) stopAudition(); };
    try {
      await sound.play();
      if (sound !== auditionAudio) return;
      speaker = btn.dataset.clip.includes("/fairy_") ? "fairy" : "youkai";
      btn.classList.add("active");
      document.querySelector(".mock-" + speaker).classList.add("talking");
      if (showcaseBgm) showcaseBgm.volume = .08;
    } catch { if (sound === auditionAudio) stopAudition(); }
  };
});

// Wrist and five four-point finger chains, in MediaPipe landmark order.
const palm = [[44,93],[24,77],[15,65],[8,57],[4,48],[27,53],[26,34],[24,20],[23,9],
  [44,49],[44,29],[44,15],[44,3],[60,51],[62,32],[64,18],[65,9],[75,56],[80,41],[83,32],[86,23]];
document.querySelectorAll(".gb-item").forEach((item,i) => {
  const points = palm.map(p => p.slice());
  const fold = id => {
    const [x,y] = points[id];
    points.splice(id+1,3,[x+1,y-10],[x-5,y+3],[x-7,y+13]);
  };
  if (i < 2) {
    if (!i) fold(9);
    fold(13); fold(17);
    points.splice(2,3,[22,67],[32,63],[41,61]);
  }
  if (i === 3) points.splice(1,8,[24,77],[10,60],[7,43],[13,32],[29,53],[34,30],[24,21],[13,32]);
  const icon = document.createElementNS("http://www.w3.org/2000/svg","svg");
  icon.setAttribute("viewBox","-3 -3 96 104");
  icon.setAttribute("class","gesture-bones");
  icon.setAttribute("aria-hidden","true");
  const lines = [[0,1,2,3,4],[0,5,6,7,8],[5,9,10,11,12],[9,13,14,15,16],[13,17,18,19,20],[0,17]];
  icon.innerHTML = lines.map(ids => '<polyline fill="none" stroke="currentColor" stroke-width="2.5" points="' +
    ids.map(id => points[id].join(",")).join(" ") + '"/>').join("") +
    points.map(([x,y]) => '<circle cx="'+x+'" cy="'+y+'" r="3.45" fill="white"/>').join("");
  item.prepend(icon);
});

const notes = [
  "重甲蟹移动缓慢、耐久高，先用寒冰控场，再集中火力。",
  "绝缘甲虫抵抗雷暴，先用寒冰破甲，后续伤害提升至 1.5 倍。",
  "裂变晶核被击破后分裂成两个子体，预留一次群攻。",
  "第二关的机械领主拥有两步加密盾，按提示依次结印。",
];
const cards = [...document.querySelectorAll(".mg-card")];
cards.forEach((card,i) => card.onclick = () => {
  cards.forEach(c => c.classList.toggle("active",c === card));
  document.getElementById("mob-tip").textContent = notes[i];
});
cards[0].click();

// ==================== Stage 09 实时可画符沙盒 ====================
const labCanvas = document.getElementById("rune-lab-canvas");
const labCtx = labCanvas.getContext("2d");
const labResult = document.getElementById("rune-result");
let labStroke = [];
let labDrawing = false;

const GLYPH_COLORS = { V: "#38bdf8", W: "#facc15", Z: "#fb923c" };
const GLYPH_NAMES = {
  V: "V · 寒冰",
  W: "W · 雷暴",
  Z: "Z · 火球",
};

function drawLab(highlightColor = "#38bdf8") {
  labCtx.clearRect(0, 0, labCanvas.width, labCanvas.height);
  if (labStroke.length < 2) return;
  labCtx.save();
  labCtx.lineCap = "round";
  labCtx.lineJoin = "round";
  labCtx.shadowColor = highlightColor;
  labCtx.shadowBlur = 18;
  labCtx.strokeStyle = highlightColor;
  labCtx.lineWidth = 7.5;
  labCtx.beginPath();
  labCtx.moveTo(labStroke[0].x, labStroke[0].y);
  for (let i = 1; i < labStroke.length; i++) labCtx.lineTo(labStroke[i].x, labStroke[i].y);
  labCtx.stroke();

  labCtx.shadowBlur = 0;
  labCtx.strokeStyle = "#ffffff";
  labCtx.lineWidth = 2.6;
  labCtx.stroke();
  labCtx.restore();
}

function evaluateLabStroke() {
  const res = recognizeGlyph(labStroke, false);
  if (res.glyph && GLYPH_NAMES[res.glyph]) {
    const col = GLYPH_COLORS[res.glyph];
    drawLab(col);
    labResult.innerHTML = `<b style="color:${col}">${GLYPH_NAMES[res.glyph]}</b>　轨迹匹配度 ${(res.score * 100).toFixed(0)}%`;
  } else {
    drawLab("#94a3b8");
    labResult.textContent = "请划大一点（V / Z / W）再试一次";
  }
}

function getLabPos(ev) {
  const rect = labCanvas.getBoundingClientRect();
  return {
    x: ((ev.clientX - rect.left) / rect.width) * labCanvas.width,
    y: ((ev.clientY - rect.top) / rect.height) * labCanvas.height,
  };
}

labCanvas.addEventListener("pointerdown", (e) => {
  labDrawing = true;
  labCanvas.setPointerCapture(e.pointerId);
  labStroke = [getLabPos(e)];
  drawLab("#fde047");
});

labCanvas.addEventListener("pointermove", (e) => {
  if (!labDrawing) return;
  const pt = getLabPos(e);
  const last = labStroke[labStroke.length - 1];
  if (!last || Math.hypot(pt.x - last.x, pt.y - last.y) >= 4) {
    labStroke.push(pt);
    const live = recognizeGlyph(labStroke, false);
    drawLab(live.glyph ? GLYPH_COLORS[live.glyph] : "#fde047");
  }
});

labCanvas.addEventListener("pointerup", () => {
  if (!labDrawing) return;
  labDrawing = false;
  evaluateLabStroke();
});

document.getElementById("rune-clear").addEventListener("click", () => {
  labStroke = [];
  drawLab();
  labResult.innerHTML = "在画板上画符，或点选示例";
});

const PRESET_PATHS = {
  V: [[130, 55], [260, 265], [390, 55]],
  Z: [[120, 65], [400, 65], [120, 255], [400, 255]],
  W: [[95, 65], [175, 255], [260, 120], [345, 255], [425, 65]],
};

document.querySelectorAll(".preset-btn").forEach((btn) => {
  btn.addEventListener("click", () => {
    const verts = PRESET_PATHS[btn.dataset.preset];
    if (!verts) return;
    labStroke = [];
    for (let s = 0; s < verts.length - 1; s++) {
      const [x0, y0] = verts[s];
      const [x1, y1] = verts[s + 1];
      for (let i = 0; i < 8; i++) {
        const u = i / 8;
        labStroke.push({ x: x0 + (x1 - x0) * u, y: y0 + (y1 - y0) * u });
      }
    }
    const last = verts[verts.length - 1];
    labStroke.push({ x: last[0], y: last[1] });
    evaluateLabStroke();
  });
});

// ==================== 3D 纵深赛博走廊背景渲染 ====================
const bgCanvas = document.getElementById("showcase-canvas");
const bgCtx = bgCanvas.getContext("2d");
let pointerNX = 0;
let pointerNY = 0;

window.addEventListener("mousemove", (e) => {
  pointerNX = (e.clientX / Math.max(1, window.innerWidth) - 0.5) * 2;
  pointerNY = (e.clientY / Math.max(1, window.innerHeight) - 0.5) * 2;
});

function resizeBg() {
  const scale = Math.min(1, Math.sqrt(1920 * 1080 / Math.max(1, innerWidth * innerHeight)));
  bgCanvas.width = Math.round(innerWidth * scale);
  bgCanvas.height = Math.round(innerHeight * scale);
  applyViewportZoom();
}
window.addEventListener("resize", resizeBg);
resizeBg();

const stars = Array.from({ length: 100 }, () => ({
  x: Math.random(),
  y: Math.random() * 0.65,
  r: 0.7 + Math.random() * 1.5,
  s: 0.3 + Math.random() * 0.9,
}));

const ACCENT_RGB = {
  dual: [56, 189, 248],
  cyan: [34, 211, 238],
  amber: [250, 204, 21],
  crimson: [244, 63, 94],
};
let curRgb = [56, 189, 248];
let prevT = performance.now();

function renderLoop(ts) {
  requestAnimationFrame(renderLoop);
  if (document.hidden || lab.open || curIdx === 1 || ts - prevT < (reducedMotion.matches ? 150 : 32)) return;
  const dt = reducedMotion.matches ? 0 : Math.min(0.05, (ts - prevT) / 1000);
  prevT = ts;
  const now = reducedMotion.matches ? 0 : ts * 0.001;

  if (curIdx === 0) {
    eyeFairyHero.setState({ speaking: false, mood: "smug" });
    eyeYoukaiHero.setState({ speaking: false, mood: "smirk" });
    eyeFairyHero.render(now, dt, true);
    eyeYoukaiHero.render(now, dt, true);
  } else if (curIdx === 2) {
    const [x,y] = gaze || [pointerNX,pointerNY];
    core.setState({mood:"smug", speaking:!!cycle, gazeX:x, gazeY:y});
    core.render(now,dt,true);
  } else if (curIdx === 3) {
    ally.render(now,dt,true);
    rival.setState({mood:"smirk"});
    rival.render(now,dt,true);
  } else if (curIdx === 7) {
    eyeFairyStage.setState({ speaking: speaker === "fairy", mood: stageMood === "dying" ? "shaken" : "smug" });
    eyeYoukaiStage.setState({ speaking: speaker === "youkai", mood: stageMood });
    eyeFairyStage.render(now, dt, true);
    eyeYoukaiStage.render(now, dt, true);
  }

  const accentKey = stages[curIdx]?.dataset.accent || "dual";
  const tgt = ACCENT_RGB[accentKey] || ACCENT_RGB.dual;
  for (let i = 0; i < 3; i++) curRgb[i] += (tgt[i] - curRgb[i]) * 0.06;
  const [r, g, b] = curRgb.map((v) => Math.round(v));

  const w = bgCanvas.width;
  const h = bgCanvas.height;
  bgCtx.fillStyle = "#030610";
  bgCtx.fillRect(0, 0, w, h);

  const horizonY = h * 0.46 + pointerNY * 14;
  const vanishX = w * 0.5 + pointerNX * 32;

  const grad = bgCtx.createRadialGradient(vanishX, horizonY, 10, vanishX, horizonY, w * 0.48);
  grad.addColorStop(0, `rgba(${r}, ${g}, ${b}, 0.26)`);
  grad.addColorStop(0.55, `rgba(${r}, ${g}, ${b}, 0.06)`);
  grad.addColorStop(1, "rgba(3, 6, 16, 0)");
  bgCtx.fillStyle = grad;
  bgCtx.fillRect(0, 0, w, h);

  for (const st of stars) {
    const a = 0.25 + 0.5 * Math.sin(now * st.s * 2.5 + st.x * 12);
    bgCtx.fillStyle = `rgba(186, 230, 253, ${Math.max(0.08, a)})`;
    bgCtx.beginPath();
    bgCtx.arc(st.x * w + pointerNX * 10 * st.s, st.y * h + pointerNY * 8 * st.s, st.r, 0, Math.PI * 2);
    bgCtx.fill();
  }

  bgCtx.strokeStyle = `rgba(${r}, ${g}, ${b}, 0.20)`;
  bgCtx.lineWidth = 1.2;
  for (let i = -8; i <= 8; i++) {
    bgCtx.beginPath();
    bgCtx.moveTo(vanishX + i * 24, horizonY);
    bgCtx.lineTo(vanishX + i * w * 0.14, h + 10);
    bgCtx.stroke();
  }
  for (let row = 0; row < 12; row++) {
    const t = ((row / 12) + now * 0.14) % 1;
    const p = t * t;
    const y = horizonY + p * (h - horizonY + 20);
    bgCtx.strokeStyle = `rgba(${r}, ${g}, ${b}, ${0.06 + p * 0.24})`;
    bgCtx.beginPath();
    bgCtx.moveTo(0, y);
    bgCtx.lineTo(w, y);
    bgCtx.stroke();
  }
}

goStage(location.hash === "#agent" ? 4 : 0);
requestAnimationFrame(renderLoop);
