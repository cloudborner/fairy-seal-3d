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
  if (curIdx === 7 && next !== 7) auditionAudio?.pause();
  curIdx = next;
  stages.forEach((s, i) => {
    s.classList.toggle("active", i === curIdx);
    s.inert = i !== curIdx;
  });
  railDots.forEach((d, i) => d.classList.toggle("active", i === curIdx));
  document.body.classList.toggle("video-stage-active", curIdx === 1);
  document.body.classList.toggle("radial-stage-active", curIdx === 2);
  applyViewportZoom();
}

goStage(location.hash === "#agent" ? 4 : 0);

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
  if (innerWidth <= 680 || e.target?.id === "rune-lab-canvas") return;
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
const radialCore = document.getElementById("rad-core-node");
if (radialSvg && radialCaption) {
  const DEFAULT_RADIAL_CAPTION = radialCaption.textContent;
  const RADIAL_CAPTIONS = {
    model: "Model 推理大脑：DeepSeek Function Calling + 双端同源离线策略，在线离线零断点",
    perception: "Perception 实时感知：持续打包 3D 战局 Telemetry 快照与玩家操作画像",
    tools: "Tools 行动执行：Schema 契约开放 9 大游戏工具，主动做球 QTE 与破盾真改战局",
    memory: "Memory 记忆状态：跨波次行为记忆、动态技能锻造与 5 轮辩论叙事状态机",
    planning: "Planning 多智博弈：蓝方协同对抗红方动态反制配兵，彻底告别写死刷怪表",
    harness: "Harness 工程护栏：战前校验、紧急抢占队列、自动纠偏与独立 Agent Lab 评测矩阵",
  };
  let lockedBranch = null;
  const radialItems = Array.from(radialSvg.querySelectorAll("[data-branch]"));
  const setBranchFocus = (branch) => {
    radialSvg.classList.toggle("has-focus", Boolean(branch));
    for (const el of radialItems) {
      el.classList.toggle("is-active", el.dataset.branch === branch);
    }
    radialCaption.textContent = (branch && RADIAL_CAPTIONS[branch]) || DEFAULT_RADIAL_CAPTION;
  };
  for (const node of radialSvg.querySelectorAll(".rad-node[data-branch]")) {
    const branch = node.dataset.branch;
    node.addEventListener("mouseenter", () => {
      if (!lockedBranch) setBranchFocus(branch);
    });
    node.addEventListener("click", (e) => {
      e.stopPropagation();
      lockedBranch = lockedBranch === branch ? null : branch;
      setBranchFocus(lockedBranch);
    });
  }
  radialSvg.addEventListener("mouseleave", () => {
    if (!lockedBranch) setBranchFocus(null);
  });
  radialCore?.addEventListener("click", () => {
    lockedBranch = null;
    setBranchFocus(null);
  });
}

// ==================== Stage 04 游戏 Agent 闭环点击切换 ====================
const FLOW_INFO = {
  sense: {
    label: "① 实时战局感知 · PERCEPTION",
    text: "周期巡检或响应指令时打包快照：玩家血蓝 SP、在场怪群类型、最近威胁距离及 Boss 护盾状态。",
  },
  think: {
    label: "② 战术决策 · MODEL / LOCAL",
    text: "模型使用 Function Calling 选择行动，离线时由本地策略接手。执行前检查资源、冷却与目标，执行后记录实际效果。",
  },
  act: {
    label: "③ 调用 9 大游戏工具 · TOOL CALLING",
    text: "可执行引力聚怪球、浮游炮点杀、战术寒冰碎甲、锁定 2× 易伤、空投蓝量、过载 SP 与代放技能等 9 项动作。",
  },
  coop: {
    label: "④ 多模态人机交互 · CO-OP LOOP",
    text: "支持纯自主后台巡检，也可通过快捷按钮、打字输入或浏览器语音识别直接指挥 Fairy 配合战斗。",
  },
};

document.querySelectorAll(".flow-step").forEach((btn) => {
  btn.addEventListener("click", () => {
    document.querySelectorAll(".flow-step").forEach((b) => b.classList.remove("active"));
    btn.classList.add("active");
    const info = FLOW_INFO[btn.dataset.flow];
    if (!info) return;
    document.getElementById("flow-sp-label").textContent = info.label;
    document.getElementById("flow-sp-text").textContent = info.text;
  });
});

// ==================== Stage 06 行为学习列表交互 ====================
document.querySelectorAll(".adapt-row").forEach((row) => {
  row.addEventListener("click", () => {
    document.querySelectorAll(".adapt-row").forEach((r) => r.classList.remove("active"));
    row.classList.add("active");
  });
});

// ==================== Stage 07 动态双瞳 + 语音试听 ====================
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

let auditionAudio = null;
document.querySelectorAll(".voice-btn").forEach((btn) => {
  btn.addEventListener("click", () => {
    if (auditionAudio) {
      auditionAudio.pause();
      auditionAudio.currentTime = 0;
    }
    auditionAudio = new Audio(btn.dataset.clip);
    auditionAudio.volume = 0.85;
    auditionAudio.play().catch(() => {});
  });
});

// ==================== Stage 08 实时可画符沙盒 ====================
const labCanvas = document.getElementById("rune-lab-canvas");
const labCtx = labCanvas.getContext("2d");
const labResult = document.getElementById("rune-result");
let labStroke = [];
let labDrawing = false;

const GLYPH_COLORS = { V: "#38bdf8", W: "#facc15", Z: "#fb923c" };
const GLYPH_NAMES = {
  V: "V · 寒冰（15 MP · 僵直 2s）",
  W: "W · 雷暴（32 MP · 大范围群伤）",
  Z: "Z · 火球（50 MP · 高伤单发）",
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
    labResult.innerHTML = `<b style="color:${col}">${GLYPH_NAMES[res.glyph]}</b>（${(res.score * 100).toFixed(0)}%）`;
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
  labResult.innerHTML = "在此手绘 <b>V / Z / W</b> 实时测试";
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
  bgCanvas.width = window.innerWidth;
  bgCanvas.height = window.innerHeight;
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
  if (document.hidden || (curIdx === 1 && !pvVideo.paused) || ts - prevT < 32) return;
  const dt = Math.min(0.05, (ts - prevT) / 1000);
  prevT = ts;
  const now = ts * 0.001;

  if (curIdx === 0) {
    eyeFairyHero.setState({ speaking: false, mood: "smug" });
    eyeYoukaiHero.setState({ speaking: false, mood: "smirk" });
    eyeFairyHero.render(now, dt);
    eyeYoukaiHero.render(now, dt);
  } else if (curIdx === 7) {
    eyeFairyStage.setState({ speaking: false, mood: stageMood === "dying" ? "shaken" : "smug" });
    eyeYoukaiStage.setState({ speaking: stageMood !== "dying", mood: stageMood });
    eyeFairyStage.render(now, dt);
    eyeYoukaiStage.render(now, dt);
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

requestAnimationFrame(renderLoop);
