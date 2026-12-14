import { fairy, youkai } from "./eye_tracks.mjs?v=20261214_1";

// Decode the vector art once. All menu, dialogue and combat eyes share the same
// two bitmaps. The reference HTML and its scripts never run in the game.
async function loadAtlas(path, scale) {
  const image = new Image();
  image.src = new URL(path, import.meta.url).href;
  await image.decode();
  const sheet = document.createElement("canvas");
  sheet.width = 2048 * scale;
  sheet.height = 1600 * scale;
  sheet.getContext("2d").drawImage(image, 0, 0, sheet.width, sheet.height);
  return sheet;
}
const [blue, pink] = await Promise.all([
  loadAtlas("./assets/svg/fairy_eye.svg?v=3", 1),
  loadAtlas("./assets/svg/youkai_eye.svg?v=3", 1),
]);

// Only needed for the brief signal interruptions. Never copy pixels back to CPU.
const slices = document.createElement("canvas");
slices.width = slices.height = 512;
const scratch = slices.getContext("2d");
scratch.globalCompositeOperation = "copy"; // Discard transparent corners from the previous eye.
const defaults = [0, 240, 240, 240, 780, 0, 0, 1, 1, 1, 0, 0, 1, 0, 0, 0];
const clamp = (x, a, b) => Math.max(a, Math.min(x, b));

function sample(track, time, out) {
  const { frames, step } = track;
  let lo = 0, hi = frames.length - 1;
  while (hi - lo > 1) {
    const mid = (hi + lo) >> 1;
    if (frames[mid][0] <= time) lo = mid;
    else hi = mid;
  }
  const a = frames[lo], b = frames[hi];
  const t = time >= b[0] ? 1 : step ? 0 : clamp((time - a[0]) / (b[0] - a[0]), 0, 1);
  for (let i = 1; i < defaults.length; ++i) {
    const x = a[i] ?? defaults[i];
    out[i] = x + ((b[i] ?? defaults[i]) - x) * t;
  }
}

function aperture(ctx, v) {
  const wide = 380 / 232;
  const curl = ((v[1] + v[3]) / 2 - v[2]) * wide * wide;
  const slope = (v[3] - v[1]) / 2 * wide;
  ctx.beginPath();
  ctx.moveTo(132, v[2] + curl - slope);
  ctx.quadraticCurveTo(512, v[2] - curl, 892, v[2] + curl + slope);
  ctx.lineTo(892, v[4]);
  ctx.lineTo(132, v[4]);
  ctx.closePath();
  ctx.clip();
}

function signal(ctx, now, amount, isFairy) {
  scratch.drawImage(ctx.canvas, 0, 0, 512, 512);
  const fine = amount > 0.63;
  const rows = fine ? 79 : 7, phase = Math.floor(now * 30);
  for (let i = 0; i < rows; i++) {
    const top = Math.round(i * 512 / rows), h = Math.round((i + 1) * 512 / rows) - top;
    const noise = Math.sin(i*1.789 + phase*12.7)*0.31 + Math.sin(i*0.458 + phase*22.796)*0.42
      + Math.sin(i*11.827 - phase*4.261)*0.27;
    const dx = amount * (fine ? noise * 69 - (isFairy ? 32 : 0) : noise * 50);
    ctx.drawImage(slices, 0, top, 512, h, dx, top*2, 1024, h*2);
  }
}

export class DynamicAiEye {
  constructor(canvas, role) {
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d");
    this.fairy = role === "fairy";
    this.sheet = this.fairy ? blue : pink;
    this.s = this.sheet.width / 2048;
    this.mood = "smug";
    this.frame = defaults.slice();
    this.targetFrame = defaults.slice();
    this.blendFrom = defaults.slice();
    this.blendElapsed = 1;
    this.blendDuration = 0;
    this.hasRendered = false;
    this.wasBurst = false;
    this.time = this.sync = this.energy = this.hitFlash = this.idlePulse = 0;
    this.gazeX = this.gazeY = 0;
    this.speaking = this.frozen = false;
    this.lastDraw = -Infinity;
    this.interrupt = -1;
  }

  poseIndex(mood = this.mood) {
    if (this.fairy) return 0;
    // Never use pose 2 (半睁蔑视): map smug/normal to pose 0 (圆瞳), smirk/furious to pose 1 (弯月锐笑/恶意).
    return mood === "smirk" || mood === "furious" ? 1 : 0;
  }

  setState({ mood, speaking, frozen, hitFlash, syncPhase, idlePulse, gazeX, gazeY }) {
    if (mood && mood !== this.mood) {
      const prevPose = this.poseIndex(this.mood);
      const nextPose = this.poseIndex(mood);
      this.mood = mood;
      this.time = 0;
      this.lastDraw = -Infinity;
      this.interrupt = this.fairy ? (mood === "shaken" ? 2 : -1)
        : mood === "dying" ? 3 : mood === "shaken" ? 4 : -1;
      if (this.hasRendered && this.interrupt < 0 && nextPose !== prevPose) {
        for (let i = 0; i < defaults.length; ++i) this.blendFrom[i] = this.frame[i];
        this.blendElapsed = 0;
        this.blendDuration = 0.34;
      } else if (this.interrupt >= 0) {
        this.blendDuration = 0;
        this.blendElapsed = 1;
      }
    }
    if (speaking != null) this.speaking = speaking;
    if (frozen != null) this.frozen = frozen;
    if (hitFlash != null) this.hitFlash = hitFlash;
    if (idlePulse != null) this.idlePulse = idlePulse;
    if (gazeX !== undefined) this.gazeX = clamp(gazeX || 0, -1, 1);
    if (gazeY !== undefined) this.gazeY = clamp(gazeY || 0, -1, 1);
    if (syncPhase !== undefined) {
      if (syncPhase && !this.sync && this.fairy) { this.interrupt = 1; this.time = 0; }
      this.sync = syncPhase === true ? 0.6 : Number(syncPhase);
    }
  }

  render(now, dt, scheduled = false) {
    this.time += dt;
    this.blendElapsed += dt;
    this.sync = Math.max(0, this.sync - dt);
    this.energy += (Number(this.speaking) - this.energy) * (1 - Math.exp(-dt * 12));
    if (!scheduled && now >= this.lastDraw && now - this.lastDraw < 1/30 - 0.0001) return;
    this.lastDraw = now;

    const { ctx, canvas, sheet, s, fairy: isFairy, mood, frame: v } = this;
    const poses = isFairy ? fairy : youkai;
    const pose = this.poseIndex();
    const burst = poses[this.interrupt];
    const burstActive = Boolean(burst && this.time < burst.frames.at(-1)[0]);
    if (this.wasBurst && !burstActive && this.hasRendered) {
      for (let i = 0; i < defaults.length; ++i) this.blendFrom[i] = this.frame[i];
      this.blendElapsed = 0;
      this.blendDuration = 0.24;
    }
    this.wasBurst = burstActive;
    const track = burstActive ? burst : poses[pose];
    const duration = track.frames.at(-1)[0];
    // Alternate playback direction on long poses to avoid a jump at the seam.
    const t = duration - Math.abs(this.time % (duration * 2) - duration);
    sample(track, t, this.targetFrame);
    if (!track.step && this.blendDuration > 0 && this.blendElapsed < this.blendDuration) {
      const u = clamp(this.blendElapsed / this.blendDuration, 0, 1);
      const ease = u * u * (3 - 2 * u);
      for (let i = 1; i < defaults.length; ++i) {
        if (i === 11 || i === 13) v[i] = this.targetFrame[i];
        else v[i] = this.blendFrom[i] + (this.targetFrame[i] - this.blendFrom[i]) * ease;
      }
    } else {
      for (let i = 1; i < defaults.length; ++i) v[i] = this.targetFrame[i];
    }
    const jit = v[11], j = jit * (Math.sin(t*67) + 0.45*Math.sin(t*113));
    const pulse = Math.sin(now * 9) * (this.energy * 0.027 + this.idlePulse * 0.012);
    ctx.save();
    ctx.setTransform(canvas.width/1024, 0, 0, canvas.height/1024, 0, 0);
    ctx.clearRect(0, 0, 1024, 1024);
    ctx.beginPath();
    ctx.arc(512, 512, 512, 0, Math.PI*2);
    ctx.clip();
    ctx.save();
    ctx.translate(512, 512);
    const zoom = 1.40 * v[12];
    ctx.scale(zoom, zoom);
    ctx.translate(v[14] - 512, v[15] - 512);
    ctx.drawImage(sheet, 0, 0, 1024*s, 1024*s, 0, 0, 1024, 1024);
    ctx.save();
    ctx.translate(512, 512);
    ctx.rotate(now * Math.PI/4 + (isFairy && this.sync <= 0 ? Math.PI/90 : 0));
    ctx.drawImage(sheet, 1024*s, 0, 1024*s, 1024*s, -512, -512, 1024, 1024);
    ctx.restore();

    ctx.save();
    aperture(ctx, v);
    ctx.globalAlpha = v[8];
    ctx.translate(512 + v[5] + j*20 + this.gazeX*42, 508 + v[6] + jit*Math.sin(t*91)*6 + this.gazeY*32);
    ctx.scale(v[7] + pulse, v[7] + pulse);
    ctx.drawImage(sheet, 0, 1024*s, 576*s, 576*s, -288, -284, 576, 576);
    if (isFairy) {
      const r = 64 * (0.991 + 0.041 * Math.sin((now + 0.1) * Math.PI*2/0.85)) / Math.sqrt(v[7]);
      ctx.drawImage(sheet, 608*s, 1056*s, 128*s, 128*s, -r, 4-r, r*2, r*2);
      ctx.drawImage(sheet, 768*s, 1120*s, 256*s, 288*s, -96, -92, 256, 288);
    }
    ctx.restore();
    if (jit > 0) {
      ctx.globalCompositeOperation = "source-atop";
      ctx.globalAlpha = jit * (0.68 + 0.32 * Math.sin(t*78));
      ctx.drawImage(sheet, 1024*s, 1024*s, 1024*s, 576*s, 19*j, 224, 1024, 576);
    }
    ctx.restore();
    if (jit > 0) signal(ctx, now, jit, isFairy);
    if (this.frozen || this.hitFlash > 0 || this.sync > 0 || mood === "dying") {
      ctx.globalCompositeOperation = "source-atop";
      ctx.fillStyle = this.frozen ? "#72ddff" : mood === "dying" ? "#110317" : "#fff2ed";
      ctx.globalAlpha = this.frozen ? 0.24 : mood === "dying" ? Math.min(0.86, this.time*0.6)
        : Math.min(0.5, this.hitFlash*0.42 + this.sync*0.24);
      ctx.fillRect(0, 0, 1024, 1024);
    }
    ctx.restore();
    this.hasRendered = true;
  }
}

const LEGACY_PALETTES = {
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

// Preserved procedural renderer for the 3D Boss orb and Phase 2 cutscene rig.
export class LegacyBossEye {
  constructor(canvas, role = "youkai") {
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d");
    this.role = role === "fairy" ? "fairy" : "youkai";
    this.pal = LEGACY_PALETTES[this.role];
    this.speaking = false;
    this.mood = "smug";
    this.speakEnergy = 0;
    this.lidClose = 0;
    this.pupilScale = 1.0;
    this.gazeX = 0;
    this.gazeY = 0;
    this.nextBlinkAt = 2.5 + Math.random() * 3.0;
    this.blinkProg = 0;
    this.hitFlash = 0;
    this.frozen = false;
    this.dyingT = 0;
    this.syncPhase = 0;
    this.gazeOverride = null;
    this.idlePulse = 0;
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

    const baseIdle = Math.max(0.08, this.idlePulse || 0);
    const targetEnergy = this.speaking
      ? (0.55 + 0.45 * Math.abs(Math.sin((synced ? now * 0.92 : now) * 16.0) * Math.cos((synced ? now * 0.92 : now) * 9.3)))
      : baseIdle;
    this.speakEnergy += (targetEnergy - this.speakEnergy) * Math.min(1, dt * 14);

    let targetLid = 0.0;
    let targetPupil = 1.0;
    if (this.mood === "smirk") {
      targetLid = 0.54;
      targetPupil = 0.94;
    } else if (this.mood === "intrigued") {
      targetLid = 0.24;
      targetPupil = 1.08;
    } else if (this.mood === "shaken") {
      targetLid = 0.0;
      targetPupil = 0.68;
    } else if (this.mood === "furious") {
      targetLid = 0.34;
      targetPupil = 0.78;
    } else if (this.mood === "dying") {
      this.dyingT += dt;
      targetLid = this.dyingT > 1.2 ? 1.0 : (Math.sin(this.dyingT * 18) > 0 ? 0.15 : 0.85);
      targetPupil = 0.55;
    }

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

    ctx.beginPath();
    ctx.arc(cx, cy, R * 1.04, 0, Math.PI * 2);
    ctx.clip();

    const bgGrad = ctx.createRadialGradient(cx, cy, R * 0.08, cx, cy, R * 1.06);
    bgGrad.addColorStop(0, p.bgCenter);
    bgGrad.addColorStop(0.62, p.bgMid);
    bgGrad.addColorStop(1, p.bgEdge);
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, w, h);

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

    const ex = cx + this.gazeX;
    const ey = cy + this.gazeY;
    const eyeR = R * 0.61 * (1.0 + this.speakEnergy * 0.035);

    ctx.save();
    ctx.shadowColor = p.haloOuter;
    ctx.shadowBlur = 22;
    ctx.fillStyle = p.irisWhite;
    ctx.beginPath();
    ctx.arc(ex, ey, eyeR, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    ctx.fillStyle = p.midRing;
    ctx.beginPath();
    ctx.arc(ex, ey, eyeR * 0.62 * this.pupilScale, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = p.pupilRing;
    ctx.beginPath();
    ctx.arc(ex, ey, eyeR * 0.46 * this.pupilScale, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = p.pupilCore;
    ctx.beginPath();
    ctx.arc(ex, ey, eyeR * 0.34 * this.pupilScale, 0, Math.PI * 2);
    ctx.fill();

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

      ctx.strokeStyle = p.spikeGlow;
      ctx.lineWidth = 2.0;
      ctx.beginPath();
      ctx.moveTo(cx - eyeR * 1.05, lidBottomY - curveSag * 0.75);
      ctx.quadraticCurveTo(cx, lidBottomY + curveSag, cx + eyeR * 1.05, lidBottomY - curveSag * 0.75);
      ctx.stroke();
      ctx.restore();
    }

    if (this.frozen) {
      ctx.fillStyle = "rgba(56, 189, 248, 0.34)";
      ctx.fillRect(0, 0, w, h);
    }
    if (this.hitFlash > 0.02) {
      ctx.fillStyle = `rgba(255, 248, 235, ${Math.min(0.82, this.hitFlash * 0.78)})`;
      ctx.fillRect(0, 0, w, h);
    }

    ctx.fillStyle = "rgba(0, 0, 0, 0.14)";
    for (let y = 0; y < h; y += 5) {
      ctx.fillRect(0, y, w, 2);
    }

    ctx.strokeStyle = p.ringBorder;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(cx, cy, R * 1.01, 0, Math.PI * 2);
    ctx.stroke();

    ctx.restore();
  }
}
