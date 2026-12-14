/**
 * 同源动态 AI 之眼渲染器（1:1 还原《绝区零》YouKai & Fairy 标志性动态机械光瞳）
 * - 支持 60FPS 旋转锯齿星芒光环 + 说话声波尖刺脉动 + 瞳孔微动 + 平滑动态眼睑（常规 / 眯眼嘲讽 / 震颤 / 怒火 / 熄灭）
 * - 可直接驱动三者对话界面 2D Canvas，也可作为 Three.js CanvasTexture 驱动 3D 终极 Boss YouKai！
 */

const PALETTES = {
  youkai: {
    bgCenter: "#9e1b4d",
    bgMid: "#5b0d2c",
    bgEdge: "#1e030e",
    haloOuter: "#ff3b8d",
    haloInner: "#f43f5e",
    spikeDark: "#4c0519",
    spikeGlow: "#fda4af",
    irisWhite: "#fff5f8",
    midRing: "#e879a9",
    pupilRing: "#be185d",
    pupilCore: "#6b0f35",
    lidCol: "#3b071e",
    ringBorder: "rgba(255, 200, 220, 0.85)",
  },
  fairy: {
    bgCenter: "#2265f5",
    bgMid: "#0c3299",
    bgEdge: "#04113d",
    haloOuter: "#38bdf8",
    haloInner: "#60a5fa",
    spikeDark: "#081c54",
    spikeGlow: "#bae6fd",
    irisWhite: "#f0f9ff",
    midRing: "#7dd3fc",
    pupilRing: "#1d4ed8",
    pupilCore: "#0c2461",
    lidCol: "#071a4d",
    ringBorder: "rgba(186, 230, 253, 0.88)",
  },
};

export class DynamicAiEye {
  constructor(canvas, role = "youkai") {
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d");
    this.role = role === "fairy" ? "fairy" : "youkai";
    this.pal = PALETTES[this.role];

    // 动态平滑状态
    this.speaking = false;
    this.mood = "smug"; // smug | smirk | shaken | furious | intrigued | dying
    this.speakEnergy = 0;
    this.lidClose = 0;       // 0 = 全睁, 0.56 = 标志性眯眼月牙, 1.0 = 完全闭合
    this.pupilScale = 1.0;
    this.gazeX = 0;
    this.gazeY = 0;
    this.nextBlinkAt = 2.5 + Math.random() * 3.0;
    this.blinkProg = 0;      // >0 表示正在自然眨眼
    this.hitFlash = 0;
    this.frozen = false;
    this.dyingT = 0;
    this.syncPhase = 0;      // 双瞳同频余波（秒）
    this.gazeOverride = null; // 可选 { x, y } (-1..1)，让开始/选关双瞳平滑注视光标
    this.idlePulse = 0;      // 待机呼吸频谱能量 (0..1)
  }

  setState({ speaking, mood, hitFlash, frozen, syncPhase, gazeX, gazeY, idlePulse } = {}) {
    if (typeof speaking === "boolean") this.speaking = speaking;
    if (typeof mood === "string") {
      if (mood === "dying" && this.mood !== "dying") this.dyingT = 0;
      this.mood = mood;
    }
    if (typeof hitFlash === "number") this.hitFlash = hitFlash;
    if (typeof frozen === "boolean") this.frozen = frozen;
    if (typeof syncPhase === "boolean") this.syncPhase = syncPhase ? Math.max(this.syncPhase, 0.6) : 0;
    else if (typeof syncPhase === "number") this.syncPhase = Math.max(this.syncPhase, syncPhase);
    if (typeof gazeX === "number" && typeof gazeY === "number") {
      this.gazeOverride = {
        x: Math.max(-1, Math.min(1, gazeX)),
        y: Math.max(-1, Math.min(1, gazeY)),
      };
    } else if (gazeX === null || gazeY === null) {
      this.gazeOverride = null;
    }
    if (typeof idlePulse === "number") this.idlePulse = Math.max(0, Math.min(1, idlePulse));
  }

  render(now, dt = 0.016) {
    const ctx = this.ctx;
    const w = this.canvas.width;
    const h = this.canvas.height;
    const cx = w * 0.5;
    const cy = h * 0.5;
    const R = Math.min(w, h) * 0.455;
    const p = this.pal;
    const synced = this.syncPhase > 0;
    this.syncPhase = Math.max(0, this.syncPhase - dt);

    // 1. 平滑过渡说话声波能量（支持待机呼吸）、眼睑开合与瞳孔缩放
    const baseIdle = Math.max(0.08, this.idlePulse || 0);
    const targetEnergy = this.speaking
      ? (0.55 + 0.45 * Math.abs(Math.sin((synced ? now * 0.92 : now) * 16.0) * Math.cos((synced ? now * 0.92 : now) * 9.3)))
      : baseIdle;
    this.speakEnergy += (targetEnergy - this.speakEnergy) * Math.min(1, dt * 14);

    let targetLid = 0.0;
    let targetPupil = 1.0;
    if (this.mood === "smirk") {
      targetLid = 0.54; // 视频 02:10 YouKai 标志性月牙眯眼！
      targetPupil = 0.94;
    } else if (this.mood === "intrigued") {
      targetLid = 0.24;
      targetPupil = 1.08;
    } else if (this.mood === "shaken") {
      targetLid = 0.0;
      targetPupil = 0.68; // 逻辑被击穿时瞳孔骤缩
    } else if (this.mood === "furious") {
      targetLid = 0.34;
      targetPupil = 0.78;
    } else if (this.mood === "dying") {
      this.dyingT += dt;
      // 复刻 03:49“闪烁两下后熄灭”
      targetLid = this.dyingT > 1.2 ? 1.0 : (Math.sin(this.dyingT * 18) > 0 ? 0.15 : 0.85);
      targetPupil = 0.55;
    }

    // 自然偶发眨眼（非熄灭/非受惊时）
    let blinkAdd = 0;
    if (this.mood !== "dying" && this.mood !== "shaken") {
      if (now >= this.nextBlinkAt && this.blinkProg <= 0) {
        this.blinkProg = 0.001;
        this.nextBlinkAt = now + 3.2 + Math.random() * 3.8;
      }
      if (this.blinkProg > 0) {
        this.blinkProg += dt * 5.8;
        if (this.blinkProg >= 1.0) this.blinkProg = 0;
        else blinkAdd = Math.sin(this.blinkProg * Math.PI) * 0.88;
      }
    }

    this.lidClose += (targetLid - this.lidClose) * Math.min(1, dt * 8.5);
    this.pupilScale += (targetPupil - this.pupilScale) * Math.min(1, dt * 9.0);
    const effectiveLid = Math.min(1.0, Math.max(this.lidClose, blinkAdd));

    // 柔和视线游移 + 可选光标追踪 + 受惊高频微抖
    const shakeX = this.mood === "shaken" || this.mood === "furious" ? Math.sin(now * 62) * R * 0.035 : 0;
    const shakeY = this.mood === "shaken" ? Math.cos(now * 57) * R * 0.025 : 0;
    const targetGazeX = (this.gazeOverride ? this.gazeOverride.x * R * 0.14 : 0) +
      Math.sin(now * 1.1 + (synced ? 0 : (this.role === "fairy" ? 2.1 : 0))) * R * 0.032 + shakeX;
    const targetGazeY = (this.gazeOverride ? this.gazeOverride.y * R * 0.11 : 0) +
      Math.cos(now * 0.85) * R * 0.022 + shakeY;
    const gazeLerp = Math.min(1, dt * 10);
    this.gazeX += (targetGazeX - this.gazeX) * gazeLerp;
    this.gazeY += (targetGazeY - this.gazeY) * gazeLerp;

    ctx.clearRect(0, 0, w, h);
    ctx.save();

    // 圆形主裁剪区域（干净无黑边）
    ctx.beginPath();
    ctx.arc(cx, cy, R * 1.04, 0, Math.PI * 2);
    ctx.clip();

    // 2. 深邃径向背景底光
    const bgGrad = ctx.createRadialGradient(cx, cy, R * 0.08, cx, cy, R * 1.06);
    bgGrad.addColorStop(0, p.bgCenter);
    bgGrad.addColorStop(0.62, p.bgMid);
    bgGrad.addColorStop(1, p.bgEdge);
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, w, h);

    // 3. 外圈声波脉动光晕环（说话时剧烈扩张）
    const waveR = R * (0.91 + this.speakEnergy * 0.06);
    ctx.save();
    ctx.strokeStyle = p.haloOuter;
    ctx.shadowColor = p.haloOuter;
    ctx.shadowBlur = 18 + this.speakEnergy * 24;
    ctx.lineWidth = 2.5 + this.speakEnergy * 2.5;
    ctx.beginPath();
    ctx.arc(cx, cy, waveR, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();

    // 4. 标志性旋转锯齿星芒光环（视频 01:05 ~ 03:45 同源双子星芒齿）
    const spikeCount = this.role === "youkai" ? 10 : 8;
    const rotSpeed = this.role === "youkai" ? 0.42 : -0.38;
    const baseRot = synced ? now * 0.46 : now * rotSpeed;
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(baseRot);
    ctx.beginPath();
    const pts = spikeCount * 2;
    for (let i = 0; i <= pts; i++) {
      const a = (i / pts) * Math.PI * 2;
      const isTip = i % 2 === 0;
      const voiceKick = isTip
        ? Math.sin(now * 20 + i * 1.7) * R * 0.055 * this.speakEnergy
        : 0;
      const rad = isTip
        ? R * (0.87 + this.speakEnergy * 0.06) + voiceKick
        : R * 0.67;
      const px = Math.cos(a) * rad;
      const py = Math.sin(a) * rad;
      if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
    }
    ctx.closePath();
    ctx.fillStyle = p.spikeDark;
    ctx.shadowColor = p.haloInner;
    ctx.shadowBlur = 16 + this.speakEnergy * 18;
    ctx.fill();
    ctx.strokeStyle = p.spikeGlow;
    ctx.lineWidth = 1.6;
    ctx.stroke();
    ctx.restore();

    // 5. 说话时外溢高频频谱射线（像视频 01:27 & 02:06 说话时的波形抖动感！）
    if (this.speakEnergy > 0.16) {
      ctx.save();
      ctx.translate(cx, cy);
      ctx.strokeStyle = p.irisWhite;
      ctx.globalAlpha = 0.25 + this.speakEnergy * 0.55;
      const bars = 36;
      ctx.lineWidth = 2.0;
      ctx.beginPath();
      for (let i = 0; i < bars; i++) {
        const a = (i / bars) * Math.PI * 2 + now * 0.7;
        const amp = (0.3 + 0.7 * Math.abs(Math.sin(now * 24 + i * 2.3))) * this.speakEnergy;
        const r0 = R * 0.70;
        const r1 = r0 + R * 0.22 * amp;
        const dx = Math.cos(a), dy = Math.sin(a);
        ctx.moveTo(dx * r0, dy * r0);
        ctx.lineTo(dx * r1, dy * r1);
      }
      ctx.stroke();
      ctx.restore();
    }

    // 6. 眼眸本体（亮白外环 + 渐变中环 + 深色核心瞳 + 标志性右下高光缺口圆）
    const ex = cx + this.gazeX;
    const ey = cy + this.gazeY;
    const eyeR = R * 0.61 * (1.0 + this.speakEnergy * 0.035);

    // 亮白虹膜外环
    ctx.save();
    ctx.shadowColor = p.haloOuter;
    ctx.shadowBlur = 22;
    ctx.fillStyle = p.irisWhite;
    ctx.beginPath();
    ctx.arc(ex, ey, eyeR, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    // 中间柔光环
    ctx.fillStyle = p.midRing;
    ctx.beginPath();
    ctx.arc(ex, ey, eyeR * 0.62 * this.pupilScale, 0, Math.PI * 2);
    ctx.fill();

    // 内层深色瞳环
    ctx.fillStyle = p.pupilRing;
    ctx.beginPath();
    ctx.arc(ex, ey, eyeR * 0.46 * this.pupilScale, 0, Math.PI * 2);
    ctx.fill();

    // 瞳孔核心
    ctx.fillStyle = p.pupilCore;
    ctx.beginPath();
    ctx.arc(ex, ey, eyeR * 0.34 * this.pupilScale, 0, Math.PI * 2);
    ctx.fill();

    // 标志性右下亮白圆点高光（视频里 YouKai 与 Fairy 最经典的设计语言！）
    const hiAng = Math.PI * 0.24 + Math.sin(now * 1.4) * 0.05;
    const hiDist = eyeR * 0.48;
    ctx.save();
    ctx.fillStyle = "#ffffff";
    ctx.shadowColor = "#ffffff";
    ctx.shadowBlur = 12;
    ctx.beginPath();
    ctx.arc(ex + Math.cos(hiAng) * hiDist, ey + Math.sin(hiAng) * hiDist, eyeR * 0.22, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    // 7. 动态平滑上眼睑（实现 02:10 的标志性月牙眯眼嘲讽 & 眨眼 & 熄灭！）
    if (effectiveLid > 0.02) {
      ctx.save();
      ctx.fillStyle = p.lidCol;
      ctx.shadowColor = p.haloInner;
      ctx.shadowBlur = 12;
      const lidBottomY = cy - eyeR * 1.15 + effectiveLid * eyeR * 2.25;
      const curveSag = eyeR * 0.28 * (1 - effectiveLid * 0.4);
      ctx.beginPath();
      ctx.moveTo(cx - R * 1.2, cy - R * 1.2);
      ctx.lineTo(cx + R * 1.2, cy - R * 1.2);
      ctx.lineTo(cx + R * 1.2, lidBottomY - curveSag);
      ctx.quadraticCurveTo(cx, lidBottomY + curveSag, cx - R * 1.2, lidBottomY - curveSag);
      ctx.closePath();
      ctx.fill();

      // 眼睑边缘微亮光边
      ctx.strokeStyle = p.spikeGlow;
      ctx.lineWidth = 2.0;
      ctx.beginPath();
      ctx.moveTo(cx - eyeR * 1.05, lidBottomY - curveSag * 0.75);
      ctx.quadraticCurveTo(cx, lidBottomY + curveSag, cx + eyeR * 1.05, lidBottomY - curveSag * 0.75);
      ctx.stroke();
      ctx.restore();
    }

    // 8. 冰冻蓝霜 / 受击闪白反馈（供 3D Boss 实战使用）
    if (this.frozen) {
      ctx.fillStyle = "rgba(56, 189, 248, 0.34)";
      ctx.fillRect(0, 0, w, h);
    }
    if (this.hitFlash > 0.02) {
      ctx.fillStyle = `rgba(255, 248, 235, ${Math.min(0.82, this.hitFlash * 0.78)})`;
      ctx.fillRect(0, 0, w, h);
    }

    // 9. 细密 CRT 扫描线纹理（还原过场动画的电视屏质感）
    ctx.fillStyle = "rgba(0, 0, 0, 0.14)";
    for (let y = 0; y < h; y += 5) {
      ctx.fillRect(0, y, w, 2);
    }

    // 10. 清晰发光外框环
    ctx.strokeStyle = p.ringBorder;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(cx, cy, R * 1.01, 0, Math.PI * 2);
    ctx.stroke();

    ctx.restore();
  }
}
