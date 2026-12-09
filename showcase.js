import { DynamicAiEye } from "./ai_eye.js?v=20261209_v11";
import { recognizeGlyph } from "./recognizer.js?v=20261209_v11";

const stages = Array.from(document.querySelectorAll(".sc-stage"));
const rail = document.getElementById("sc-rail");
const chapterPill = document.getElementById("sc-chapter-pill");
const btnPrev = document.getElementById("sc-prev");
const btnNext = document.getElementById("sc-next");
const btnFs = document.getElementById("sc-btn-fs");
const btnBgm = document.getElementById("sc-btn-bgm");

let curIdx = 0;
let wheelLock = 0;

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

function goStage(idx) {
  const next = Math.max(0, Math.min(stages.length - 1, idx));
  curIdx = next;
  stages.forEach((s, i) => s.classList.toggle("active", i === curIdx));
  railDots.forEach((d, i) => d.classList.toggle("active", i === curIdx));
  const title = stages[curIdx].dataset.title || "";
  chapterPill.textContent = `${String(curIdx + 1).padStart(2, "0")} / ${String(stages.length).padStart(2, "0")} · ${title}`;
  btnPrev.disabled = curIdx === 0;
  btnNext.disabled = curIdx === stages.length - 1;
}

goStage(0);

btnPrev.addEventListener("click", () => goStage(curIdx - 1));
btnNext.addEventListener("click", () => goStage(curIdx + 1));
document.getElementById("sc-start-tour").addEventListener("click", () => goStage(1));
document.querySelectorAll("[data-jump]").forEach((btn) => {
  btn.addEventListener("click", () => goStage(Number(btn.dataset.jump || 0)));
});

function toggleFullscreen() {
  if (!document.fullscreenElement) {
    document.documentElement.requestFullscreen().catch(() => {});
  } else {
    document.exitFullscreen().catch(() => {});
  }
}

btnFs.addEventListener("click", toggleFullscreen);
document.addEventListener("fullscreenchange", () => {
  btnFs.textContent = document.fullscreenElement ? "⛶ 退出全屏 (F)" : "⛶ 全屏演示 (F)";
});

window.addEventListener("keydown", (e) => {
  if (e.key === "ArrowRight" || e.key === "PageDown" || e.key === " ") {
    e.preventDefault();
    goStage(curIdx + 1);
  } else if (e.key === "ArrowLeft" || e.key === "PageUp") {
    e.preventDefault();
    goStage(curIdx - 1);
  } else if (e.key === "f" || e.key === "F") {
    toggleFullscreen();
  } else if (e.key >= "1" && e.key <= "7") {
    goStage(Number(e.key) - 1);
  }
});

window.addEventListener("wheel", (e) => {
  const now = performance.now();
  if (now < wheelLock || Math.abs(e.deltaY) < 28) return;
  wheelLock = now + 420;
  if (e.deltaY > 0) goStage(curIdx + 1);
  else goStage(curIdx - 1);
}, { passive: true });

// 展示用轻柔 BGM（默认 30% 音量，点击开启）
let showcaseBgm = null;
let bgmOn = false;
btnBgm.addEventListener("click", () => {
  bgmOn = !bgmOn;
  if (!showcaseBgm) {
    showcaseBgm = new Audio("./assets/music/bgm_normal.mp3");
    showcaseBgm.loop = true;
    showcaseBgm.volume = 0.30;
  }
  if (bgmOn) {
    showcaseBgm.play().catch(() => {});
    btnBgm.textContent = "🎵 BGM: 开";
    btnBgm.classList.add("active");
  } else {
    showcaseBgm.pause();
    btnBgm.textContent = "🎵 BGM: 关";
    btnBgm.classList.remove("active");
  }
});

// ==================== Stage 02 架构检视器 ====================
const ARCH_DETAILS = {
  input: {
    badge: "感知层 · HARDWARE ISOLATION",
    title: "MediaPipe 21点 + 左手镜像追踪",
    desc: "利用手腕-指节-指尖距离与垂直向量联合判断，将单指普攻、双指结印、五指护盾与捏指裂隙物理拆分为互不干扰的状态，同时内置左手模式一键镜像 HUD 与左手优先追踪。",
    specs: [
      "☝ ATTACK：仅伸直食指（无名指/小指收起），0.55s 冷却精准普攻与 QTE 核心瞄准",
      "✌ SEAL：食指+中指伸直即进结印，含 0.18s 丢帧宽限防止抖动断笔",
      "🤏 PINCH：SP 满格自动放宽捏指阈值 + 0.22s 防抖，横拉 16% 屏宽撕裂空间",
      "🖐 LEFT HAND：左手模式支持双手同框优先锁定左侧手并调优横向舒适区间",
    ],
    code: "classifyHand21(lm, { spFull, pinchActive }) -> HAND_STATE.{ATTACK|SEAL|FIVE|PINCH|OPEN}",
  },
  engine: {
    badge: "表现层 · THREE.JS + GLSL",
    title: "3D 纵深走廊 + 全屏裂隙着色器 + 黑屏转场",
    desc: "舍弃平面视角，构建低俯角 3D 赛博光柱走廊与 UnrealBloom 泛光；空间裂隙通过全屏 GLSL 后处理实现锯齿紫黑缝隙与玻璃碎裂飞溅。",
    specs: [
      "V 寒冰：飞射 3D 冰矛并绽放冰刺丛林，命中目标彻底定身 2.0s",
      "W 雷暴：高空天雷劈落 + 11.5m 大范围电弧链网同时清杂",
      "Z 火球：唯一一颗放大 1.38× 的巨型炽金火球精准轰击单体/小群",
      "YouKai 死亡：停止漂浮坠地、着色器 uDeadDim 褪色、地面冒火星接黑屏渐变",
    ],
    code: "YOUKAI_ORB_FRAG (uDeadDim 0.0 -> 1.0) + #cinematic-fade (opacity 0 -> 1)",
  },
  blue: {
    badge: "蓝方通道 A · DEEPSEEK TOOL CALLING",
    title: "Fairy 战术副官 & Boss 战人机协同 QTE",
    desc: "Fairy 每 9.5 秒或响应玩家指令动态调用 9 种战术工具；YouKai 终极战周期部署引力球与金色协同 QTE 线，并负责破译 YouKai 半血 90% 盾的 2 步密码。",
    specs: [
      "Boss 战专属 QTE：指尖指向引力核心 0.55s 或贴金线划过触发双子 X 裂隙",
      "半血破盾协同：YouKai <=50% HP 展开 90% 盾，Fairy 破译如 [V] -> [W]",
      "危急超频恢复：HP < 50% 时 MP/SP 加速恢复；Boss 战 SP 自动缓回",
    ],
    code: "POST /api/agent/decide -> tool_calls: [deploy_gravity_well, mark_priority_target]",
  },
  red: {
    badge: "红方通道 B · ENEMY DIRECTOR & DEBATE",
    title: "Overlord 导演 & YouKai 多回合 AI 舌战",
    desc: "第 1–5 波由红方导演分析玩家上一波施法统计（V/Z/W 使用频率与裂隙次数）动态派遣反制兵种；第 6 波交由 YouKai 进行逻辑辩论或迎战。",
    specs: [
      "反制举例：高频 W 雷暴 -> 派遣绝缘甲虫；高频裂隙 -> 派遣 SP 干扰塔",
      "4 种 Boss 技能：黑入封锁技能、算力虹吸黑洞（可打断）、召唤小怪、猩红射线",
      "3 回合舌战结局：击穿全部 3 个深层逻辑死穴可不战屈人之兵",
    ],
    code: "POST /api/agent/enemy_director & POST /api/youkai/debate",
  },
  audio: {
    badge: "听觉层 · DUAL BGM + SEED-TTS + WEBAUDIO",
    title: "双 BGM 互斥循环 + 豆包克隆语音",
    desc: "普通关卡与 YouKai Boss 战使用独立 BGM 轨道并确保严格单轨互斥、绝不混播；默认 30% 柔和音量，对话自动压低音量不掩盖人声。",
    specs: [
      "BgmManager：切入 Boss 战立即淡出硬停旧曲并清零进度再循环 Boss 曲",
      "系统设置弹窗：按 Esc 或右上角设置一键调整音量、左手模式、实拍、语音等",
      "豆包 Seed-TTS 2.0：27 句战斗/剧情固定配音 + 实时舌战动态语音合成",
    ],
    code: "bgm.play('boss', { ducked: false, fadeMs: 650 }) // zero overlap guarantee",
  },
};

document.querySelectorAll(".arch-node").forEach((btn) => {
  btn.addEventListener("click", () => {
    document.querySelectorAll(".arch-node").forEach((b) => b.classList.remove("active"));
    btn.classList.add("active");
    const info = ARCH_DETAILS[btn.dataset.node];
    if (!info) return;
    document.getElementById("ins-badge").textContent = info.badge;
    document.getElementById("ins-title").textContent = info.title;
    document.getElementById("ins-desc").textContent = info.desc;
    document.getElementById("ins-code").textContent = info.code;
    const ul = document.getElementById("ins-specs");
    ul.innerHTML = info.specs.map((s) => `<li>${s}</li>`).join("");
  });
});
document.querySelector(".arch-node.active")?.click();

// ==================== Stage 03 实时可运行画符沙盒 ====================
const labCanvas = document.getElementById("rune-lab-canvas");
const labCtx = labCanvas.getContext("2d");
const labResult = document.getElementById("rune-result");
let labStroke = [];
let labDrawing = false;

function drawLab(highlightColor = "#38bdf8") {
  const w = labCanvas.width;
  const h = labCanvas.height;
  labCtx.clearRect(0, 0, w, h);

  if (labStroke.length < 2) return;
  labCtx.save();
  labCtx.lineCap = "round";
  labCtx.lineJoin = "round";
  labCtx.shadowColor = highlightColor;
  labCtx.shadowBlur = 18;
  labCtx.strokeStyle = highlightColor;
  labCtx.lineWidth = 6.5;
  labCtx.beginPath();
  labCtx.moveTo(labStroke[0].x, labStroke[0].y);
  for (let i = 1; i < labStroke.length; i++) labCtx.lineTo(labStroke[i].x, labStroke[i].y);
  labCtx.stroke();

  labCtx.shadowBlur = 0;
  labCtx.strokeStyle = "#ffffff";
  labCtx.lineWidth = 2.2;
  labCtx.stroke();
  labCtx.restore();
}

const GLYPH_COLORS = { V: "#38bdf8", W: "#facc15", Z: "#fb923c" };
const GLYPH_NAMES = {
  V: "V · 寒冰穿刺 (15 MP · 小范围僵直 2s)",
  W: "W · 连锁雷暴 (32 MP · 大范围群伤)",
  Z: "Z · 赤金烈焰火球 (50 MP · 高伤单发核爆)",
};

function evaluateLabStroke() {
  const res = recognizeGlyph(labStroke, false);
  if (res.glyph && GLYPH_NAMES[res.glyph]) {
    const col = GLYPH_COLORS[res.glyph];
    drawLab(col);
    labResult.innerHTML = `<b style="color:${col}">识别成功：${GLYPH_NAMES[res.glyph]}</b>（匹配度 ${(res.score * 100).toFixed(0)}%）`;
  } else {
    drawLab("#94a3b8");
    labResult.textContent = "未匹配到 V / Z / W，请划大一点再试一次";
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
  labResult.innerHTML = "按住鼠标左键（或触摸）在此绘制 <b>V</b>、<b>Z</b> 或 <b>W</b> 实时验证识别器";
});

const PRESET_PATHS = {
  V: [[130, 60], [260, 265], [390, 60]],
  Z: [[120, 70], [400, 70], [120, 260], [400, 260]],
  W: [[95, 70], [175, 260], [260, 125], [345, 260], [425, 70]],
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

// ==================== Stage 04 怪群图鉴切换 ====================
const MOB_DATA = {
  tank: {
    name: "熔岩重甲巨蟹 · TANK",
    img: "./assets/img/enemy_tank.png",
    desc: "高血量重装甲前排单位，推荐以 V 寒冰先手僵直定身 2s 再用 Z 巨型火球核爆或裂隙处决。",
    tag: "Nano Banana 原画生成 · 波次 1 登场",
  },
  insulator: {
    name: "绝缘晶甲圣甲虫 · INSULATOR",
    img: "./assets/img/enemy_insulator.png",
    desc: "自带高压绝缘壳，抗 W 雷暴 -40%；被 V 寒冰命中或 Fairy 脉冲破甲后承受 1.5× 易伤！",
    tag: "Nano Banana 原画生成 · 波次 1 登场",
  },
  splitter: {
    name: "裂变双核魔偶 · SPLITTER",
    img: "./assets/img/enemy_splitter.png",
    desc: "普通手段击杀会分裂出 2 只高速迷你子体，使用 W 大范围雷暴或空间裂隙可直接蒸发清理。",
    tag: "Nano Banana 原画生成 · 波次 1 登场",
  },
  midboss: {
    name: "OVERLORD 机械领主 · 第 3 轮首领",
    img: "./assets/img/enemy_boss.png",
    desc: "第 3 轮镇守中场的经典机械领主，展开双步加密护盾考验玩家与 Fairy 的人机协同破盾。",
    tag: "Nano Banana 原画生成 · 波次 3 Boss",
  },
};

document.querySelectorAll(".mob-card").forEach((btn) => {
  btn.addEventListener("click", () => {
    document.querySelectorAll(".mob-card").forEach((b) => b.classList.remove("active"));
    btn.classList.add("active");
    const m = MOB_DATA[btn.dataset.mob];
    if (!m) return;
    document.getElementById("mob-detail-img").src = m.img;
    document.getElementById("mob-detail-name").textContent = m.name;
    document.getElementById("mob-detail-desc").textContent = m.desc;
    document.getElementById("mob-detail-tag").textContent = m.tag;
  });
});

// ==================== Stage 01 & 06 动态双瞳 + 语音试听 ====================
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

// ==================== 3D 纵深赛博走廊背景渲染（纯 Canvas 2D 高帧率透视） ====================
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
}
window.addEventListener("resize", resizeBg);
resizeBg();

const stars = Array.from({ length: 120 }, () => ({
  x: Math.random(),
  y: Math.random() * 0.65,
  r: 0.6 + Math.random() * 1.6,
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
  const dt = Math.min(0.05, (ts - prevT) / 1000);
  prevT = ts;
  const now = ts * 0.001;

  // 驱动 Hero 与 Stage 06 的动态双瞳
  eyeFairyHero.setState({ speaking: false, mood: "smug", lookX: pointerNX * 0.7, lookY: pointerNY * 0.5 });
  eyeYoukaiHero.setState({ speaking: false, mood: "smirk", lookX: pointerNX * 0.7, lookY: pointerNY * 0.5 });
  eyeFairyHero.render(now, dt);
  eyeYoukaiHero.render(now, dt);

  eyeFairyStage.setState({ speaking: false, mood: stageMood === "dying" ? "shaken" : "smug", lookX: pointerNX * 0.6, lookY: pointerNY * 0.4 });
  eyeYoukaiStage.setState({ speaking: stageMood !== "dying", mood: stageMood, lookX: pointerNX * 0.6, lookY: pointerNY * 0.4 });
  eyeFairyStage.render(now, dt);
  eyeYoukaiStage.render(now, dt);

  // 背景透视赛博走廊
  const accentKey = stages[curIdx]?.dataset.accent || "dual";
  const tgt = ACCENT_RGB[accentKey] || ACCENT_RGB.dual;
  for (let i = 0; i < 3; i++) curRgb[i] += (tgt[i] - curRgb[i]) * 0.06;
  const [r, g, b] = curRgb.map((v) => Math.round(v));

  const w = bgCanvas.width;
  const h = bgCanvas.height;
  bgCtx.fillStyle = "#030611";
  bgCtx.fillRect(0, 0, w, h);

  const horizonY = h * 0.46 + pointerNY * 16;
  const vanishX = w * 0.5 + pointerNX * 36;

  // 极光地平线辉光
  const grad = bgCtx.createRadialGradient(vanishX, horizonY, 10, vanishX, horizonY, w * 0.48);
  grad.addColorStop(0, `rgba(${r}, ${g}, ${b}, 0.28)`);
  grad.addColorStop(0.55, `rgba(${r}, ${g}, ${b}, 0.06)`);
  grad.addColorStop(1, "rgba(3, 6, 17, 0)");
  bgCtx.fillStyle = grad;
  bgCtx.fillRect(0, 0, w, h);

  // 星尘
  for (const st of stars) {
    const a = 0.25 + 0.5 * Math.sin(now * st.s * 2.5 + st.x * 12);
    bgCtx.fillStyle = `rgba(186, 230, 253, ${Math.max(0.08, a)})`;
    bgCtx.beginPath();
    bgCtx.arc(st.x * w + pointerNX * 12 * st.s, st.y * h + pointerNY * 8 * st.s, st.r, 0, Math.PI * 2);
    bgCtx.fill();
  }

  // 透视地面放射线 & 滚动横线
  bgCtx.strokeStyle = `rgba(${r}, ${g}, ${b}, 0.22)`;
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
    bgCtx.strokeStyle = `rgba(${r}, ${g}, ${b}, ${0.06 + p * 0.26})`;
    bgCtx.beginPath();
    bgCtx.moveTo(0, y);
    bgCtx.lineTo(w, y);
    bgCtx.stroke();
  }
}

requestAnimationFrame(renderLoop);
