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
  loadAtlas("./assets/svg/fairy_eye.svg?v=1", 0.5),
  loadAtlas("./assets/svg/youkai_eye.svg?v=1", 1),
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
    this.time = this.sync = this.energy = this.hitFlash = this.idlePulse = 0;
    this.gazeX = this.gazeY = 0;
    this.speaking = this.frozen = false;
    this.lastDraw = -Infinity;
    this.interrupt = -1;
  }

  setState({ mood, speaking, frozen, hitFlash, syncPhase, idlePulse, gazeX, gazeY }) {
    if (mood && mood !== this.mood) {
      this.mood = mood;
      this.time = 0;
      this.lastDraw = -Infinity;
      this.interrupt = this.fairy ? (mood === "shaken" ? 2 : -1)
        : mood === "dying" ? 3 : mood === "shaken" ? 4 : -1;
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
    this.sync = Math.max(0, this.sync - dt);
    this.energy += (Number(this.speaking) - this.energy) * (1 - Math.exp(-dt * 12));
    if (!scheduled && now >= this.lastDraw && now - this.lastDraw < 1/30 - 0.0001) return;
    this.lastDraw = now;

    const { ctx, canvas, sheet, s, fairy: isFairy, mood, frame: v } = this;
    const poses = isFairy ? fairy : youkai;
    const pose = isFairy ? 0 : mood === "smirk" ? 1 : mood === "furious" || mood === "smug" ? 2 : 0;
    const burst = poses[this.interrupt];
    const track = burst && this.time < burst.frames.at(-1)[0] ? burst : poses[pose];
    const duration = track.frames.at(-1)[0];
    // Alternate playback direction on long poses to avoid a jump at the seam.
    const t = duration - Math.abs(this.time % (duration * 2) - duration);
    sample(track, t, v);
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
    ctx.scale(v[12], v[12]);
    ctx.translate(v[14] - 512, v[15] - 512);
    ctx.drawImage(sheet, 0, 0, 1024*s, 1024*s, 0, 0, 1024, 1024);
    ctx.save();
    ctx.translate(512, 512);
    ctx.rotate(now * Math.PI/4 + (isFairy ? Math.PI/90 : 0));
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
      ctx.globalAlpha = jit * (0.68 + 0.32 * Math.sin(t*78));
      ctx.drawImage(sheet, 1024*s, 1024*s, 1024*s, 576*s, 19*j, 224, 1024, 576);
    }
    ctx.restore();
    if (jit > 0) signal(ctx, now, jit, isFairy);
    if (this.frozen || this.hitFlash > 0 || this.sync > 0 || mood === "dying") {
      ctx.fillStyle = this.frozen ? "#72ddff" : mood === "dying" ? "#110317" : "#fff2ed";
      ctx.globalAlpha = this.frozen ? 0.24 : mood === "dying" ? Math.min(0.86, this.time*0.6)
        : Math.min(0.5, this.hitFlash*0.42 + this.sync*0.24);
      ctx.fillRect(0, 0, 1024, 1024);
    }
    ctx.restore();
  }
}
