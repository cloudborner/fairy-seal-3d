/**
 * 零依赖 Web Audio API 赛博奥术音效合成器（剑指划切、冰冻、雷暴、Z字陨星、护盾、次元裂隙碎裂）。
 */
export class ArcaneAudio {
  constructor() {
    this.enabled = true;
    this.ctx = null;
  }

  _ensure() {
    if (!this.enabled) return null;
    if (!this.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      this.ctx = new AC();
    }
    if (this.ctx.state === "suspended") {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  playSlash() {
    const ctx = this._ensure();
    if (!ctx) return;
    const t = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "triangle";
    osc.frequency.setValueAtTime(680, t);
    osc.frequency.exponentialRampToValueAtTime(190, t + 0.09);
    gain.gain.setValueAtTime(0.08, t);
    gain.gain.exponentialRampToValueAtTime(0.001, t + 0.10);
    osc.connect(gain).connect(ctx.destination);
    osc.start(t);
    osc.stop(t + 0.11);
  }

  playKill() {
    const ctx = this._ensure();
    if (!ctx) return;
    const t = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "sine";
    osc.frequency.setValueAtTime(520, t);
    osc.frequency.exponentialRampToValueAtTime(1040, t + 0.08);
    gain.gain.setValueAtTime(0.07, t);
    gain.gain.exponentialRampToValueAtTime(0.001, t + 0.12);
    osc.connect(gain).connect(ctx.destination);
    osc.start(t);
    osc.stop(t + 0.13);
  }

  playSpell(glyph) {
    const ctx = this._ensure();
    if (!ctx) return;
    const t = ctx.currentTime;
    if (glyph === "V") {
      // 清脆冰晶和弦
      [880, 1318, 1760].forEach((f, idx) => {
        const osc = ctx.createOscillator();
        const g = ctx.createGain();
        osc.type = "sine";
        osc.frequency.setValueAtTime(f, t + idx * 0.03);
        osc.frequency.exponentialRampToValueAtTime(f * 1.15, t + 0.35);
        g.gain.setValueAtTime(0.09, t + idx * 0.03);
        g.gain.exponentialRampToValueAtTime(0.001, t + 0.42);
        osc.connect(g).connect(ctx.destination);
        osc.start(t + idx * 0.03);
        osc.stop(t + 0.45);
      });
    } else if (glyph === "W") {
      // 高压雷暴锯齿噼啪
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = "sawtooth";
      osc.frequency.setValueAtTime(220, t);
      osc.frequency.linearRampToValueAtTime(840, t + 0.08);
      osc.frequency.exponentialRampToValueAtTime(90, t + 0.36);
      g.gain.setValueAtTime(0.14, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.38);
      osc.connect(g).connect(ctx.destination);
      osc.start(t);
      osc.stop(t + 0.40);
    } else if (glyph === "Z") {
      // 重低音赤金陨星轰击
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = "sawtooth";
      osc.frequency.setValueAtTime(160, t);
      osc.frequency.exponentialRampToValueAtTime(38, t + 0.5);
      g.gain.setValueAtTime(0.22, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.55);
      osc.connect(g).connect(ctx.destination);
      osc.start(t);
      osc.stop(t + 0.56);
    } else if (glyph === "O") {
      // 温暖护盾共鸣
      [440, 554.37, 659.25].forEach((f) => {
        const osc = ctx.createOscillator();
        const g = ctx.createGain();
        osc.type = "triangle";
        osc.frequency.setValueAtTime(f, t);
        g.gain.setValueAtTime(0.08, t);
        g.gain.exponentialRampToValueAtTime(0.001, t + 0.5);
        osc.connect(g).connect(ctx.destination);
        osc.start(t);
        osc.stop(t + 0.52);
      });
    }
  }

  playSpatialRift() {
    const ctx = this._ensure();
    if (!ctx) return;
    const t = ctx.currentTime;
    // 1. 次元撕裂低频重压 + 上冲尖啸
    const sub = ctx.createOscillator();
    const subG = ctx.createGain();
    sub.type = "sine";
    sub.frequency.setValueAtTime(110, t);
    sub.frequency.exponentialRampToValueAtTime(28, t + 0.95);
    subG.gain.setValueAtTime(0.32, t);
    subG.gain.exponentialRampToValueAtTime(0.001, t + 1.0);
    sub.connect(subG).connect(ctx.destination);
    sub.start(t);
    sub.stop(t + 1.05);

    // 2. 玻璃碎裂高频白噪冲击
    const bufSize = Math.floor(ctx.sampleRate * 0.45);
    const buf = ctx.createBuffer(1, bufSize, ctx.sampleRate);
    const ch = buf.getChannelData(0);
    for (let i = 0; i < bufSize; i++) {
      ch[i] = (Math.random() * 2 - 1) * Math.exp(-i / (ctx.sampleRate * 0.14));
    }
    const noise = ctx.createBufferSource();
    noise.buffer = buf;
    const filter = ctx.createBiquadFilter();
    filter.type = "bandpass";
    filter.frequency.setValueAtTime(2600, t);
    filter.frequency.exponentialRampToValueAtTime(600, t + 0.4);
    const ng = ctx.createGain();
    ng.gain.setValueAtTime(0.24, t + 0.08);
    ng.gain.exponentialRampToValueAtTime(0.001, t + 0.52);
    noise.connect(filter).connect(ng).connect(ctx.destination);
    noise.start(t + 0.08);

    // 3. 斩杀和弦收尾
    [523.25, 783.99, 1046.5, 1567.98].forEach((f, i) => {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.type = "triangle";
      o.frequency.setValueAtTime(f, t + 0.16 + i * 0.02);
      g.gain.setValueAtTime(0.07, t + 0.16);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.85);
      o.connect(g).connect(ctx.destination);
      o.start(t + 0.16 + i * 0.02);
      o.stop(t + 0.88);
    });
  }

  playSealStart() {
    const ctx = this._ensure();
    if (!ctx) return;
    const t = ctx.currentTime;
    [660, 990].forEach((f, i) => {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.type = "sine";
      o.frequency.setValueAtTime(f, t + i * 0.035);
      g.gain.setValueAtTime(0.06, t + i * 0.035);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.16 + i * 0.035);
      o.connect(g).connect(ctx.destination);
      o.start(t + i * 0.035);
      o.stop(t + 0.18 + i * 0.035);
    });
  }

  playIntrusionGlitch() {
    const ctx = this._ensure();
    if (!ctx) return;
    const t = ctx.currentTime;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = "sawtooth";
    osc.frequency.setValueAtTime(340, t);
    osc.frequency.exponentialRampToValueAtTime(72, t + 0.65);
    g.gain.setValueAtTime(0.11, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.70);
    osc.connect(g).connect(ctx.destination);
    osc.start(t);
    osc.stop(t + 0.72);

    const bufSize = Math.floor(ctx.sampleRate * 0.35);
    const buf = ctx.createBuffer(1, bufSize, ctx.sampleRate);
    const ch = buf.getChannelData(0);
    for (let i = 0; i < bufSize; i++) {
      ch[i] = (Math.random() * 2 - 1) * Math.exp(-i / (ctx.sampleRate * 0.12));
    }
    const noise = ctx.createBufferSource();
    noise.buffer = buf;
    const bp = ctx.createBiquadFilter();
    bp.type = "bandpass";
    bp.frequency.setValueAtTime(1600, t);
    const ng = ctx.createGain();
    ng.gain.setValueAtTime(0.09, t);
    ng.gain.exponentialRampToValueAtTime(0.001, t + 0.35);
    noise.connect(bp).connect(ng).connect(ctx.destination);
    noise.start(t);
  }

  playBossPowerDown() {
    const ctx = this._ensure();
    if (!ctx) return;
    const t = ctx.currentTime;
    const sub = ctx.createOscillator();
    const sg = ctx.createGain();
    sub.type = "triangle";
    sub.frequency.setValueAtTime(190, t);
    sub.frequency.exponentialRampToValueAtTime(34, t + 1.65);
    sg.gain.setValueAtTime(0.22, t);
    sg.gain.exponentialRampToValueAtTime(0.001, t + 1.72);
    sub.connect(sg).connect(ctx.destination);
    sub.start(t);
    sub.stop(t + 1.75);

    const bufSize = Math.floor(ctx.sampleRate * 0.6);
    const buf = ctx.createBuffer(1, bufSize, ctx.sampleRate);
    const ch = buf.getChannelData(0);
    for (let i = 0; i < bufSize; i++) {
      ch[i] = (Math.random() * 2 - 1) * Math.exp(-i / (ctx.sampleRate * 0.22));
    }
    const noise = ctx.createBufferSource();
    noise.buffer = buf;
    const bp = ctx.createBiquadFilter();
    bp.type = "bandpass";
    bp.frequency.setValueAtTime(980, t);
    bp.frequency.exponentialRampToValueAtTime(220, t + 0.55);
    const ng = ctx.createGain();
    ng.gain.setValueAtTime(0.11, t);
    ng.gain.exponentialRampToValueAtTime(0.001, t + 0.6);
    noise.connect(bp).connect(ng).connect(ctx.destination);
    noise.start(t);
  }

  // YouKai 二阶段暴走超频：低频轰鸣上扫 + 失真锯齿嘶吼 + 宽频噪声爆裂（零音频文件，纯合成）
  playOverloadRoar() {
    const ctx = this._ensure();
    if (!ctx) return;
    const t = ctx.currentTime;
    const sub = ctx.createOscillator();
    const sg = ctx.createGain();
    sub.type = "sine";
    sub.frequency.setValueAtTime(38, t);
    sub.frequency.exponentialRampToValueAtTime(92, t + 0.55);
    sub.frequency.exponentialRampToValueAtTime(30, t + 1.6);
    sg.gain.setValueAtTime(0.0001, t);
    sg.gain.exponentialRampToValueAtTime(0.34, t + 0.08);
    sg.gain.exponentialRampToValueAtTime(0.001, t + 1.7);
    sub.connect(sg).connect(ctx.destination);
    sub.start(t);
    sub.stop(t + 1.75);

    const saw = ctx.createOscillator();
    const shaper = ctx.createWaveShaper();
    const curve = new Float32Array(256);
    for (let i = 0; i < 256; i++) {
      const x = (i / 255) * 2 - 1;
      curve[i] = Math.tanh(x * 4.0);
    }
    shaper.curve = curve;
    const lp = ctx.createBiquadFilter();
    lp.type = "lowpass";
    lp.frequency.setValueAtTime(420, t);
    lp.frequency.exponentialRampToValueAtTime(2400, t + 0.35);
    lp.frequency.exponentialRampToValueAtTime(300, t + 1.3);
    const wg = ctx.createGain();
    saw.type = "sawtooth";
    saw.frequency.setValueAtTime(110, t);
    saw.frequency.exponentialRampToValueAtTime(220, t + 0.4);
    saw.frequency.exponentialRampToValueAtTime(64, t + 1.3);
    wg.gain.setValueAtTime(0.0001, t);
    wg.gain.exponentialRampToValueAtTime(0.11, t + 0.06);
    wg.gain.exponentialRampToValueAtTime(0.001, t + 1.35);
    saw.connect(shaper).connect(lp).connect(wg).connect(ctx.destination);
    saw.start(t);
    saw.stop(t + 1.4);

    const bufSize = Math.floor(ctx.sampleRate * 0.9);
    const buf = ctx.createBuffer(1, bufSize, ctx.sampleRate);
    const ch = buf.getChannelData(0);
    for (let i = 0; i < bufSize; i++) {
      ch[i] = (Math.random() * 2 - 1) * Math.exp(-i / (ctx.sampleRate * 0.28));
    }
    const noise = ctx.createBufferSource();
    noise.buffer = buf;
    const bp = ctx.createBiquadFilter();
    bp.type = "bandpass";
    bp.frequency.setValueAtTime(900, t);
    bp.frequency.exponentialRampToValueAtTime(3200, t + 0.25);
    bp.frequency.exponentialRampToValueAtTime(500, t + 0.85);
    const ng = ctx.createGain();
    ng.gain.setValueAtTime(0.16, t);
    ng.gain.exponentialRampToValueAtTime(0.001, t + 0.9);
    noise.connect(bp).connect(ng).connect(ctx.destination);
    noise.start(t);
  }

  playGroundSpark() {
    const ctx = this._ensure();
    if (!ctx) return;
    const t = ctx.currentTime;
    const bufSize = Math.floor(ctx.sampleRate * 0.055);
    const buf = ctx.createBuffer(1, bufSize, ctx.sampleRate);
    const ch = buf.getChannelData(0);
    for (let i = 0; i < bufSize; i++) {
      ch[i] = (Math.random() * 2 - 1) * Math.exp(-i / (ctx.sampleRate * 0.018));
    }
    const src = ctx.createBufferSource();
    src.buffer = buf;
    const hp = ctx.createBiquadFilter();
    hp.type = "highpass";
    hp.frequency.setValueAtTime(2200, t);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.04, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.055);
    src.connect(hp).connect(g).connect(ctx.destination);
    src.start(t);
  }

  // YouKai 终末格式化大招蓄力警报：高频上扫 + 脉冲低频（零音频文件，纯合成）
  playUltCharge() {
    const ctx = this._ensure();
    if (!ctx) return;
    const t = ctx.currentTime;
    const sweep = ctx.createOscillator();
    const sg = ctx.createGain();
    sweep.type = "sawtooth";
    sweep.frequency.setValueAtTime(110, t);
    sweep.frequency.exponentialRampToValueAtTime(640, t + 1.1);
    const lp = ctx.createBiquadFilter();
    lp.type = "lowpass";
    lp.frequency.setValueAtTime(480, t);
    lp.frequency.exponentialRampToValueAtTime(2800, t + 1.05);
    sg.gain.setValueAtTime(0.0001, t);
    sg.gain.exponentialRampToValueAtTime(0.14, t + 0.12);
    sg.gain.exponentialRampToValueAtTime(0.001, t + 1.15);
    sweep.connect(lp).connect(sg).connect(ctx.destination);
    sweep.start(t);
    sweep.stop(t + 1.18);

    const pulse = ctx.createOscillator();
    const pg = ctx.createGain();
    pulse.type = "sine";
    pulse.frequency.setValueAtTime(55, t);
    pulse.frequency.exponentialRampToValueAtTime(135, t + 1.05);
    pg.gain.setValueAtTime(0.0001, t);
    pg.gain.exponentialRampToValueAtTime(0.24, t + 0.14);
    pg.gain.exponentialRampToValueAtTime(0.001, t + 1.12);
    pulse.connect(pg).connect(ctx.destination);
    pulse.start(t);
    pulse.stop(t + 1.15);
  }

  // YouKai 终末格式化光瀑贯通冲击：深低频下潜 + 过载锯齿 + 宽频爆发噪声
  playUltBeamBlast() {
    const ctx = this._ensure();
    if (!ctx) return;
    const t = ctx.currentTime;
    const sub = ctx.createOscillator();
    const sg = ctx.createGain();
    sub.type = "triangle";
    sub.frequency.setValueAtTime(160, t);
    sub.frequency.exponentialRampToValueAtTime(28, t + 1.25);
    sg.gain.setValueAtTime(0.32, t);
    sg.gain.exponentialRampToValueAtTime(0.001, t + 1.3);
    sub.connect(sg).connect(ctx.destination);
    sub.start(t);
    sub.stop(t + 1.32);

    const saw = ctx.createOscillator();
    const shaper = ctx.createWaveShaper();
    const curve = new Float32Array(256);
    for (let i = 0; i < 256; i++) {
      const x = (i / 255) * 2 - 1;
      curve[i] = Math.tanh(x * 4.5);
    }
    shaper.curve = curve;
    const wg = ctx.createGain();
    saw.type = "sawtooth";
    saw.frequency.setValueAtTime(210, t);
    saw.frequency.exponentialRampToValueAtTime(48, t + 1.1);
    wg.gain.setValueAtTime(0.14, t);
    wg.gain.exponentialRampToValueAtTime(0.001, t + 1.15);
    saw.connect(shaper).connect(wg).connect(ctx.destination);
    saw.start(t);
    saw.stop(t + 1.18);

    const bufSize = Math.floor(ctx.sampleRate * 0.95);
    const buf = ctx.createBuffer(1, bufSize, ctx.sampleRate);
    const ch = buf.getChannelData(0);
    for (let i = 0; i < bufSize; i++) {
      ch[i] = (Math.random() * 2 - 1) * Math.exp(-i / (ctx.sampleRate * 0.3));
    }
    const noise = ctx.createBufferSource();
    noise.buffer = buf;
    const bp = ctx.createBiquadFilter();
    bp.type = "bandpass";
    bp.frequency.setValueAtTime(1400, t);
    bp.frequency.exponentialRampToValueAtTime(320, t + 0.9);
    const ng = ctx.createGain();
    ng.gain.setValueAtTime(0.22, t);
    ng.gain.exponentialRampToValueAtTime(0.001, t + 0.95);
    noise.connect(bp).connect(ng).connect(ctx.destination);
    noise.start(t);
  }
}
