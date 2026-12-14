/**
 * 全屏斜切三幕选关界面 60FPS 细腻动态艺术渲染器（0 PNG、纯 Canvas2D 程序化精密视觉）
 * - 第 1 关（蓝域）：Fairy 动态光瞳 + 多重精密刻度旋转校准环 + V/Z/W/O 符文星轨
 * - 第 2 关（曜金）：OVERLORD 机械领主三重逆向齿环 + 雷达扫描扇面 + 2 枚加密破盾节点
 * - 第 3 关（绯红）：YouKai 动态全视之眼 + 实时次元裂隙撕裂光痕 + 六角加密穹壳 + 3 枚破盾节点
 */
export function createStageArtRenderer({ canvases = [], DynamicAiEye, bossPortrait, pixelRatio = () => Math.min(window.devicePixelRatio || 1, 2) }) {
  const [c1, c2, c3] = canvases;

  const offFairy = document.createElement("canvas");
  offFairy.width = 560;
  offFairy.height = 560;
  const fairyEye = DynamicAiEye ? new DynamicAiEye(offFairy, "fairy") : null;

  const offYoukai = document.createElement("canvas");
  offYoukai.width = 560;
  offYoukai.height = 560;
  const youkaiEye = DynamicAiEye ? new DynamicAiEye(offYoukai, "youkai") : null;

  // 预生成固定微粒池（零每帧 GC）
  const makeMotes = (n, seedOffset) =>
    Array.from({ length: n }, (_, i) => {
      const a = Math.sin((i + seedOffset) * 12.9898) * 43758.5453;
      const b = Math.sin((i + seedOffset) * 78.233) * 29311.317;
      const c = Math.sin((i + seedOffset) * 39.425) * 19283.719;
      return {
        x: a - Math.floor(a),
        y: b - Math.floor(b),
        s: 0.7 + (c - Math.floor(c)) * 1.9,
        sp: 0.025 + ((i % 7) * 0.008),
        ph: i * 1.37,
      };
    });

  const motes1 = makeMotes(38, 11);
  const motes2 = makeMotes(38, 73);
  const motes3 = makeMotes(44, 159);
  const focus = [0, 0, 0];
  // 悬停只改变瞬时速度，不能用已经过的总时间乘上新速度，否则久开后移入会跳角。
  const hoverTime = [0, 0, 0];
  const glyphs = ["V", "Z", "W", "O"];
  const gCols = ["#38bdf8", "#fb923c", "#facc15", "#34d399"];
  const colorRamp = (from, to) => Array.from({ length: 65 }, (_, i) =>
    `rgb(${from.map((v, j) => Math.round(v + (to[j] - v) * i / 64)).join(",")})`
  );
  const blueCore = colorRamp([22, 70, 190], [30, 91, 242]);
  const goldCore = colorRamp([75, 24, 8], [107, 36, 11]);
  const redCore = colorRamp([136, 19, 67], [176, 28, 88]);
  const ticks = new Map();
  for (const count of [24, 36, 42, 48]) {
    ticks.set(count, Array.from({ length: count }, (_, i) => {
      const a = i / count * Math.PI * 2;
      return { x: Math.cos(a), y: Math.sin(a), major: i % 4 === 0 ? 1.7 : 1 };
    }));
  }

  const activeCanvases = [c1, c2, c3].filter(Boolean);
  let sizeDirty = true;
  let lastDpr = 0;
  let lastViewportW = 0;
  let lastViewportH = 0;
  if (typeof ResizeObserver === "function") {
    const observer = new ResizeObserver(() => { sizeDirty = true; });
    for (const c of activeCanvases) observer.observe(c);
  }

  function resize() {
    const dpr = pixelRatio();
    if (!sizeDirty && dpr === lastDpr && window.innerWidth === lastViewportW && window.innerHeight === lastViewportH) return;
    sizeDirty = false;
    lastDpr = dpr;
    lastViewportW = window.innerWidth;
    lastViewportH = window.innerHeight;
    for (const c of activeCanvases) {
      // CSS hover scale is presentation only, not a backing-store resize.
      const targetW = Math.max(320, Math.round((c.clientWidth || window.innerWidth * 0.34) * dpr));
      const targetH = Math.max(420, Math.round((c.clientHeight || window.innerHeight * 0.85) * dpr));
      if (c.width !== targetW || c.height !== targetH) {
        c.width = targetW;
        c.height = targetH;
      }
    }
  }

  function drawTicks(ctx, r, count, len, alpha, lw = 1) {
    ctx.lineWidth = lw;
    ctx.beginPath();
    for (const { x, y, major } of ticks.get(count)) {
      const inner = r - len * major;
      ctx.moveTo(x * inner, y * inner);
      ctx.lineTo(x * r, y * r);
    }
    ctx.globalAlpha = alpha;
    ctx.stroke();
    ctx.globalAlpha = 1;
  }

  function drawMotes(ctx, w, h, motes, now, col, driftTime) {
    ctx.save();
    ctx.fillStyle = col;
    for (const m of motes) {
      const py = ((m.y - driftTime * m.sp) % 1 + 1) % 1;
      const px = (m.x + Math.sin(now * 0.7 + m.ph) * 0.015 + 1) % 1;
      ctx.globalAlpha = 0.16 + 0.36 * (0.5 + 0.5 * Math.sin(now * 2.4 + m.ph));
      ctx.beginPath();
      ctx.arc(px * w, py * h, m.s, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  function drawGlyphBadge(ctx, x, y, r, glyph, col) {
    ctx.save();
    ctx.translate(x, y);
    ctx.fillStyle = "rgba(5, 14, 34, 0.86)";
    ctx.strokeStyle = col;
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.strokeStyle = col;
    ctx.lineWidth = 2.2;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.beginPath();
    const s = r * 0.48;
    if (glyph === "V") {
      ctx.moveTo(-s, -s * 0.7);
      ctx.lineTo(0, s * 0.85);
      ctx.lineTo(s, -s * 0.7);
    } else if (glyph === "Z") {
      ctx.moveTo(-s * 0.8, -s * 0.75);
      ctx.lineTo(s * 0.8, -s * 0.75);
      ctx.lineTo(-s * 0.8, s * 0.75);
      ctx.lineTo(s * 0.8, s * 0.75);
    } else if (glyph === "W") {
      ctx.moveTo(-s, -s * 0.65);
      ctx.lineTo(-s * 0.45, s * 0.75);
      ctx.lineTo(0, -s * 0.15);
      ctx.lineTo(s * 0.45, s * 0.75);
      ctx.lineTo(s, -s * 0.65);
    } else {
      ctx.arc(0, 0, s * 0.72, 0, Math.PI * 2);
    }
    ctx.stroke();
    ctx.restore();
  }

  function drawShieldNode(ctx, x, y, r, col, activePulse) {
    ctx.save();
    ctx.translate(x, y);
    ctx.fillStyle = "rgba(28, 12, 18, 0.88)";
    ctx.strokeStyle = col;
    ctx.lineWidth = 1.8;
    ctx.shadowColor = col;
    ctx.shadowBlur = 10 + activePulse * 10;
    ctx.beginPath();
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2 - Math.PI / 2;
      const px = Math.cos(a) * r;
      const py = Math.sin(a) * r;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = "#fef08a";
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.28, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  // ---------- Stage 1: Fairy 校准蓝瞳法阵 ----------
  function renderStage1(now, dt, f, ptr) {
    if (!c1) return;
    const ctx = c1.getContext("2d");
    const w = c1.width;
    const h = c1.height;
    const cx = w * 0.48;
    const cy = h * 0.40;
    const baseR = Math.min(w * 0.39, h * 0.255);

    const bg = ctx.createRadialGradient(cx, cy, baseR * 0.1, cx, cy, Math.max(w, h) * 0.85);
    bg.addColorStop(0, blueCore[Math.round(f * 64)]);
    bg.addColorStop(0.46, "#08246e");
    bg.addColorStop(1, "#030b22");
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, w, h);

    // 透视细辅助线
    ctx.save();
    ctx.strokeStyle = "rgba(103, 232, 249, 0.08)";
    ctx.lineWidth = 1;
    for (let i = 1; i <= 5; i++) {
      ctx.beginPath();
      ctx.arc(cx, cy, baseR * (0.9 + i * 0.34), 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.restore();

    drawMotes(ctx, w, h, motes1, now, "#7dd3fc", now + hoverTime[0] * 0.7);

    // 精密刻度校准环
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(now * 0.22 + hoverTime[0] * 0.28);
    ctx.strokeStyle = "#67e8f9";
    drawTicks(ctx, baseR * 1.38, 48, 7, 0.38 + f * 0.32, 1.3);
    ctx.setLineDash([12, 8]);
    ctx.lineWidth = 1.6;
    ctx.globalAlpha = 0.55 + f * 0.3;
    ctx.beginPath();
    ctx.arc(0, 0, baseR * 1.24, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.restore();

    // 逆向旋转六芒法阵环 + 4 个符文轨点
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(-(now * 0.32 + hoverTime[0] * 0.35));
    ctx.strokeStyle = "#38bdf8";
    ctx.lineWidth = 1.5;
    ctx.globalAlpha = 0.45 + f * 0.35;
    ctx.beginPath();
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2;
      const px = Math.cos(a) * baseR * 1.12;
      const py = Math.sin(a) * baseR * 1.12;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
    ctx.stroke();
    ctx.restore();

    for (let i = 0; i < 4; i++) {
      const a = now * 0.36 + hoverTime[0] * 0.3 + (i * Math.PI) / 2;
      const gx = cx + Math.cos(a) * baseR * 1.26;
      const gy = cy + Math.sin(a) * baseR * 1.26;
      drawGlyphBadge(ctx, gx, gy, Math.max(12, baseR * 0.145), glyphs[i], gCols[i]);
    }

    // Fairy 动态光瞳嵌入主焦点
    if (fairyEye) {
      const breath = 0.16 + f * 0.24 + 0.08 * Math.sin(now * 2.6);
      fairyEye.setState({
        speaking: f > 0.5,
        mood: f > 0.25 ? "intrigued" : "smug",
        idlePulse: breath,
        gazeX: ptr.x * (0.4 + f * 0.6),
        gazeY: ptr.y * (0.4 + f * 0.6),
      });
      fairyEye.render(now, dt);
      const eyeSize = baseR * (1.92 + f * 0.08);
      ctx.save();
      ctx.shadowColor = "#38bdf8";
      ctx.shadowBlur = 14 + f * 14;
      ctx.drawImage(offFairy, cx - eyeSize / 2, cy - eyeSize / 2, eyeSize, eyeSize);
      ctx.restore();
    }
  }

  // ---------- Stage 2: OVERLORD 机械领主多环反应堆 ----------
  let bossStamp;
  function renderStage2(now, dt, f) {
    if (!c2) return;
    const ctx = c2.getContext("2d");
    const w = c2.width;
    const h = c2.height;
    const cx = w * 0.5;
    const cy = h * 0.38;
    const baseR = Math.min(w * 0.36, h * 0.24);

    const bg = ctx.createRadialGradient(cx, cy, baseR * 0.08, cx, cy, Math.max(w, h) * 0.85);
    bg.addColorStop(0, goldCore[Math.round(f * 64)]);
    bg.addColorStop(0.46, "#1f090f");
    bg.addColorStop(1, "#06060d");
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, w, h);

    drawMotes(ctx, w, h, motes2, now, "#fde047", now * 1.1 + hoverTime[1] * 0.9);

    // 雷达扫光扇面
    ctx.save();
    ctx.translate(cx, cy);
    const sweepA = now * 0.95 + hoverTime[1] * 0.85;
    const sweepGrad = ctx.createRadialGradient(0, 0, baseR * 0.2, 0, 0, baseR * 1.45);
    sweepGrad.addColorStop(0, "rgba(250, 204, 21, 0)");
    sweepGrad.addColorStop(0.7, `rgba(245, 158, 11, ${0.14 + f * 0.14})`);
    sweepGrad.addColorStop(1, "rgba(244, 63, 94, 0)");
    ctx.fillStyle = sweepGrad;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.arc(0, 0, baseR * 1.42, sweepA, sweepA + 0.72);
    ctx.closePath();
    ctx.fill();
    ctx.restore();

    // 外重齿环
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(now * 0.28 + hoverTime[1] * 0.36);
    ctx.strokeStyle = "#f59e0b";
    drawTicks(ctx, baseR * 1.36, 36, 9, 0.55 + f * 0.35, 2.2);
    ctx.lineWidth = 2.4;
    ctx.globalAlpha = 0.72;
    ctx.setLineDash([28, 12]);
    ctx.beginPath();
    ctx.arc(0, 0, baseR * 1.18, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.restore();

    // 内逆向红金反应环
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(-(now * 0.52 + hoverTime[1] * 0.48));
    ctx.strokeStyle = "#f43f5e";
    ctx.lineWidth = 2.5;
    ctx.globalAlpha = 0.82;
    ctx.setLineDash([18, 8]);
    ctx.beginPath();
    ctx.arc(0, 0, baseR * 0.88, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);
    drawTicks(ctx, baseR * 0.82, 24, 6, 0.75, 1.6);
    ctx.restore();

    // 领主八角装甲反应核心
    const pulse = 1 + Math.sin(now * 4.2 + hoverTime[1] * 3) * 0.045;
    ctx.save();
    ctx.translate(cx, cy);
    ctx.scale(pulse, pulse);
    const coreG = ctx.createRadialGradient(0, 0, 4, 0, 0, baseR * 0.64);
    coreG.addColorStop(0, "#fffbeb");
    coreG.addColorStop(0.32, "#fde047");
    coreG.addColorStop(0.68, "#ea580c");
    coreG.addColorStop(1, "rgba(225, 29, 72, 0)");
    ctx.fillStyle = coreG;
    ctx.beginPath();
    ctx.arc(0, 0, baseR * 0.64, 0, Math.PI * 2);
    ctx.fill();

    // Reuse the battle asset. Rasterize the detailed SVG once at its native size.
    const portrait = bossPortrait?.();
    if (!bossStamp && portrait?.naturalWidth) {
      bossStamp = document.createElement("canvas");
      bossStamp.width = portrait.naturalWidth;
      bossStamp.height = portrait.naturalHeight;
      bossStamp.getContext("2d").drawImage(portrait, 0, 0);
    }
    if (bossStamp) {
      const half = baseR * 0.83;
      ctx.drawImage(bossStamp, -half, -half, half * 2, half * 2);
    } else {
      // 中央机械瞳眸裂隙
      ctx.fillStyle = "#1c070b";
      ctx.strokeStyle = "#fde047";
      ctx.lineWidth = 2.4;
      ctx.beginPath();
      for (let i = 0; i < 6; i++) {
        const a = (i / 6) * Math.PI * 2;
        const px = Math.cos(a) * baseR * 0.44;
        const py = Math.sin(a) * baseR * 0.44;
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = "#fb7185";
      ctx.shadowColor = "#f43f5e";
      ctx.shadowBlur = 18;
      ctx.beginPath();
      ctx.ellipse(0, 0, baseR * 0.24, baseR * 0.11, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "#ffffff";
      ctx.beginPath();
      ctx.arc(0, 0, baseR * 0.055, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();

    // 2 枚加密破盾锁点（对应第 2 关 2 步破盾）
    for (let i = 0; i < 2; i++) {
      const a = now * 0.48 + hoverTime[1] * 0.42 + i * Math.PI;
      const nx = cx + Math.cos(a) * baseR * 1.24;
      const ny = cy + Math.sin(a) * baseR * 1.24;
      drawShieldNode(ctx, nx, ny, Math.max(11, baseR * 0.135), "#fde047", f);
    }
  }

  // ---------- Stage 3: YouKai 终局裂隙 + 全视之眼 ----------
  function renderStage3(now, dt, f, ptr) {
    if (!c3) return;
    const ctx = c3.getContext("2d");
    const w = c3.width;
    const h = c3.height;
    const cx = w * 0.52;
    const cy = h * 0.40;
    const baseR = Math.min(w * 0.39, h * 0.255);

    const bg = ctx.createRadialGradient(cx, cy, baseR * 0.1, cx, cy, Math.max(w, h) * 0.85);
    bg.addColorStop(0, redCore[Math.round(f * 64)]);
    bg.addColorStop(0.46, "#3a0823");
    bg.addColorStop(1, "#0b020c");
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, w, h);

    drawMotes(ctx, w, h, motes3, now, "#fda4af", now * 1.2 + hoverTime[2] * 0.9);

    // 背后微动次元空间裂隙斩痕
    ctx.save();
    const riftAlpha = 0.52 + f * 0.38 + 0.12 * Math.sin(now * 5.2);
    const rg = ctx.createLinearGradient(0, h * 0.62, w, h * 0.14);
    rg.addColorStop(0, "rgba(56, 189, 248, 0.9)");
    rg.addColorStop(0.48, "rgba(232, 121, 249, 0.95)");
    rg.addColorStop(1, "rgba(255, 42, 109, 0.95)");
    ctx.strokeStyle = rg;
    ctx.shadowColor = "#e879f9";
    ctx.shadowBlur = 18 + f * 18;
    ctx.globalAlpha = Math.min(1, riftAlpha);
    ctx.lineWidth = 4.5 + f * 3;
    ctx.lineCap = "round";
    ctx.beginPath();
    for (let i = 0; i <= 10; i++) {
      const t = i / 10;
      const jx = i === 0 || i === 10 ? 0 : Math.sin(now * 7 + i * 2.9) * 9;
      const jy = i === 0 || i === 10 ? 0 : Math.cos(now * 6 + i * 3.4) * 10;
      const px = w * (-0.05 + t * 1.1) + jx;
      const py = h * (0.62 - t * 0.48) + jy;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.stroke();
    ctx.strokeStyle = "#ffffff";
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.restore();

    // 旋转金色六角加密穹壳丝网
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(now * 0.24 + hoverTime[2] * 0.35);
    ctx.strokeStyle = "#fde047";
    ctx.lineWidth = 1.4;
    ctx.globalAlpha = 0.38 + f * 0.34;
    ctx.beginPath();
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2;
      const px = Math.cos(a) * baseR * 1.32;
      const py = Math.sin(a) * baseR * 1.32;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
    ctx.stroke();
    drawTicks(ctx, baseR * 1.42, 42, 7, 0.35 + f * 0.35, 1.2);
    ctx.restore();

    // 3 枚金色加密破盾节点（对应 YouKai 3 步手势破盾）
    for (let i = 0; i < 3; i++) {
      const a = -(now * 0.45 + hoverTime[2] * 0.45) + (i * Math.PI * 2) / 3;
      const nx = cx + Math.cos(a) * baseR * 1.24;
      const ny = cy + Math.sin(a) * baseR * 1.24;
      drawShieldNode(ctx, nx, ny, Math.max(10.5, baseR * 0.13), "#fde047", f);
    }

    // YouKai 实时动态光瞳
    if (youkaiEye) {
      const breath = 0.20 + f * 0.28 + 0.10 * Math.sin(now * 3.1 + 1.2);
      youkaiEye.setState({
        speaking: f > 0.45,
        mood: "smirk",
        idlePulse: breath,
        gazeX: ptr.x * (0.4 + f * 0.6),
        gazeY: ptr.y * (0.4 + f * 0.6),
      });
      youkaiEye.render(now, dt);
      const eyeSize = baseR * (1.94 + f * 0.08);
      ctx.save();
      ctx.shadowColor = "#ff2a6d";
      ctx.shadowBlur = 16 + f * 14;
      ctx.drawImage(offYoukai, cx - eyeSize / 2, cy - eyeSize / 2, eyeSize, eyeSize);
      ctx.restore();
    }
  }

  function render(now, dt, hoveredStage = 0, ptr = { x: 0, y: 0 }) {
    resize();
    // 精确积分一阶跟随曲线，30 / 60 / 120 Hz 的加速感一致。
    const blend = -Math.expm1(-8 * dt);
    for (let i = 0; i < 3; i++) {
      const target = hoveredStage === i + 1 ? 1 : 0;
      const delta = (target - focus[i]) * blend;
      hoverTime[i] += target * dt - delta / 8;
      focus[i] += delta;
    }
    renderStage1(now, dt, focus[0], ptr);
    renderStage2(now, dt, focus[1]);
    renderStage3(now, dt, focus[2], ptr);
  }

  return { render, resize };
}
