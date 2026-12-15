import { applied, denied, checkAction, applySupport, resolveActions, createOrderQueue, BASE_SKILLS } from "./agent_runtime.mjs";
import { initialQuality, detectGraphics, qualityPlan, createPacingCheck, createFrameClock, createRenderProfile } from "./render_quality.mjs?v=20261214_auto3";
import { createBattleLook } from "./battle_look.js?v=20261214_b1";
import * as THREE from "three";
import { createRunScope, createPool, disposeOwnedTree } from "./battle_runtime.js?v=20261214_full1";
import { EffectComposer } from "three/addons/postprocessing/EffectComposer.js";
import { RenderPass } from "three/addons/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/addons/postprocessing/UnrealBloomPass.js";
import { HAND_STATE, classifyHand21, isValidHand21, recognizeGlyph } from "./recognizer.js?v=20261214_full1";
import { ArcaneAudio } from "./audio.js?v=20261209_v11";
import { DynamicAiEye, LegacyBossEye } from "./ai_eye.js?v=20261214_eye5";
import { createPhase2Cutscene } from "./phase2_cutscene.js?v=20261214_eye1";
import { createTutorial, TUTORIAL_DONE_KEY } from "./tutorial.js?v=20261214_full1";
import { createPrologue, PROLOGUE_DONE_KEY } from "./prologue.js?v=20261215_p3";
import { createStageArtRenderer } from "./stage_art.js?v=20261215";
import { createPerfProbe } from "./perf_probe.js?v=20261210_p7";

const battleRun = createRunScope();
let detachCaptionInput = null;
const DEBUG_MODE = new URLSearchParams(window.location.search).get("debug") === "1";

// ==================== 技能与资源数值表（三伤害技能清晰分化 + 可受蓝方受限锻造） ====================
let SKILLS = JSON.parse(JSON.stringify(BASE_SKILLS));

// 模式差异化平衡：纯手势小削弱，纯鼠标大削弱；空间裂隙改为高伤重斩而非无脑全屏秒杀
const MODE_BALANCE = {
  gesture: {
    label: "纯手势",
    slashMult: 0.72,
    spellMult: 0.82,
    mpExtra: 0,
    wChains: 6,
    shieldGain: 36,
    healGain: 12,
    riftMobDmg: 115,
    bossRiftDmg: 165,
    coopSpRefund: 12,
    mpRegen: 2.6,
    spRegen: 0.14,
  },
  mouse: {
    label: "纯鼠标",
    slashMult: 0.50,
    spellMult: 0.58,
    mpExtra: 4,
    wChains: 5,
    shieldGain: 25,
    healGain: 8,
    riftMobDmg: 78,
    bossRiftDmg: 115,
    coopSpRefund: 8,
    mpRegen: 2.1,
    spRegen: 0.08,
  },
};

function getModeBal() {
  return MODE_BALANCE[game.controlMode] || MODE_BALANCE.gesture;
}

function getEffectiveMp(glyph) {
  return (SKILLS[glyph] ? SKILLS[glyph].mp : 30) + getModeBal().mpExtra;
}

function refreshSkillCostUI() {
  for (const { glyph, costEl } of skillHud) {
    const isForged = game.forgedSkills.includes(glyph);
    setText(costEl, `${getEffectiveMp(glyph)} MP${isForged ? " · 锻" : ""}`);
  }
}

const ENEMY_META = {
  glitch: { label: "故障蜂", icon: "./assets/svg/enemy_glitch.svg?v=20261215" },
  tank: { label: "熔岩重甲", icon: "./assets/svg/enemy_tank.svg?v=20261215" },
  insulator: { label: "绝缘甲虫", icon: "./assets/svg/enemy_insulator.svg?v=20261215" },
  phase: { label: "相位幽灵", icon: "./assets/svg/enemy_phase.svg?v=20261215" },
  disruptor: { label: "SP干扰塔", icon: "./assets/svg/enemy_disruptor.svg?v=20261215" },
  splitter: { label: "裂变晶核", icon: "./assets/svg/enemy_splitter.svg?v=20261215" },
  boss: { label: "加密首领", icon: "./assets/svg/enemy_boss.svg?v=20261215" },
};

// ==================== GLSL 着色器：纯黑底发光精灵 & 3D 动态空间裂隙 ====================
const DARK_SPRITE_VERT = `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

// 仅压低怪物贴图高光，轮廓遮罩、冰冻和受击反馈独立计算。
const DARK_SPRITE_FRAG = `
  uniform sampler2D uMap;
  uniform float uHitFlash;
  uniform float uFrozen;
  varying vec2 vUv;
  void main() {
    vec4 tex = texture2D(uMap, vUv);
    float lum = max(tex.r, max(tex.g, tex.b));
    float alpha = smoothstep(0.055, 0.20, lum);
    if (alpha < 0.02) discard;
    vec3 col = tex.rgb * (1.05 - 0.28 * lum);
    if (uFrozen > 0.5) {
      vec2 frost = abs(fract(vec2(vUv.x + vUv.y*0.56, vUv.x - vUv.y*0.56)*7.0) - 0.5);
      float vein = smoothstep(0.44,0.5,max(frost.x,frost.y));
      col = mix(col, vec3(0.22, 0.66, 0.92), 0.44) + vec3(0.4,0.75,0.92) * vein * 0.5;
    }
    col = mix(col, vec3(1.0, 0.96, 0.85), uHitFlash * 0.85);
    gl_FragColor = vec4(col, alpha);
  }
`;

// 原生透明贴图精灵着色器（用于高精细立绘怪物，支持受击闪白与冰冻覆霜）
const ALPHA_SPRITE_FRAG = `
  uniform sampler2D uMap;
  uniform float uHitFlash;
  uniform float uFrozen;
  varying vec2 vUv;
  void main() {
    vec4 tex = texture2D(uMap, vUv);
    if (tex.a < 0.04) discard;
    vec3 col = tex.rgb * 1.12;
    if (uFrozen > 0.5) {
      vec2 frost = abs(fract(vec2(vUv.x + vUv.y*0.56, vUv.x - vUv.y*0.56)*7.0) - 0.5);
      float vein = smoothstep(0.44,0.5,max(frost.x,frost.y));
      col = mix(col, vec3(0.22, 0.66, 0.92), 0.44) + vec3(0.4,0.75,0.92) * vein * 0.5;
    }
    col = mix(col, vec3(1.0, 0.96, 0.85), uHitFlash * 0.85);
    gl_FragColor = vec4(col, tex.a);
  }
`;

// YouKai 终极 Boss 圆形动态视频贴图着色器（含死亡熄灭 uDeadDim 灰暗褪色通道）
const YOUKAI_ORB_FRAG = `
  uniform sampler2D uMap;
  uniform float uHitFlash;
  uniform float uFrozen;
  uniform float uDeadDim;
  varying vec2 vUv;
  void main() {
    vec2 centered = vUv - vec2(0.5);
    float r = length(centered);
    if (r > 0.495) discard;
    float edgeMask = 1.0 - smoothstep(0.455, 0.495, r);
    float rim = smoothstep(0.40, 0.475, r) * edgeMask * (1.0 - uDeadDim * 0.92);
    vec4 tex = texture2D(uMap, vUv);
    vec3 col = tex.rgb * 1.18 + vec3(0.98, 0.25, 0.55) * rim * 1.25;
    if (uFrozen > 0.5) {
      col = mix(col, vec3(0.35, 0.88, 1.0), 0.48);
    }
    col = mix(col, vec3(1.0, 0.96, 0.90), uHitFlash * 0.88);
    float lum = dot(col, vec3(0.299, 0.587, 0.114));
    vec3 deadTone = mix(vec3(lum * 0.30), vec3(0.26, 0.05, 0.09), 0.48);
    col = mix(col, deadTone, clamp(uDeadDim, 0.0, 1.0));
    gl_FragColor = vec4(col, edgeMask);
  }
`;

const RIFT_VERT = `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = vec4(position.xy * 2.0, -0.99, 1.0);
  }
`;

const RIFT_FRAG = `
  uniform float uTime;
  // Line normal, signed offset and aperture in height-normalized screen units.
  uniform vec4 uBladeA;
  uniform vec4 uBladeB;
  uniform float uImpact;
  uniform float uCoop;
  uniform float uOpen;       // 0..1 裂隙撕开宽度与亮度
  uniform float uCharge;     // 0..1 拖拽蓄力预览强度
  uniform vec2 uP0;          // 归一化屏幕起点 (0..1)
  uniform vec2 uP1;          // 归一化屏幕终点 (0..1)
  uniform float uAspect;
  varying vec2 vUv;

  float hash(vec2 p) {
    return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
  }
  uniform sampler2D uNoise;
  float noise(vec2 p) {
    vec2 f = fract(p);
    vec2 uv = (floor(p) + f*f*(3.0-2.0*f) + 0.5) / 256.0;
    return texture2D(uNoise, uv).r;
  }
  float fbm(vec2 p) {
    float v = 0.0;
    float a = 0.5;
    for (int i = 0; i < 4; i++) {
      v += a * noise(p);
      p *= 2.05;
      a *= 0.5;
    }
    return v;
  }

  // Signed distance to a broken rim. Skip noise beyond its largest possible halo.
  vec2 blade(vec2 p, vec4 line) {
    float y = dot(p, line.xy) - line.z;
    if (line.w < 0.0001 || abs(y) > line.w + 0.19) return vec2(1.0);
    float x = dot(p, vec2(line.y, -line.x));
    float wave = noise(vec2(x * 8.0, uTime * 2.0));
    float tooth = noise(vec2(x * 48.0, uTime * 5.0));
    float span = line.w * (0.69 + 0.43 * wave + 0.17 * tooth);
    float axis = abs(y + line.w * (tooth - 0.5) * 0.25);
    return vec2(axis - span, axis);
  }

  vec4 crossedRift(vec2 p) {
    vec2 a = blade(p, uBladeA);
    vec2 b = blade(p, uBladeB);
    float edge = min(abs(a.x), abs(b.x));
    float axis = min(a.y, b.y);
    float inside = min(a.x, b.x);
    float strength = smoothstep(0.0, 0.013, uBladeA.w);
    vec3 dark = vec3(0.006, 0.004, 0.026);
    if (edge > 0.16 && inside > 0.0) return vec4(dark, 0.39 * strength);
    vec3 gold = vec3(1.0, 0.62, 0.05);
    vec3 cyan = vec3(0.035, 0.67, 1.0);
    vec3 tint = mix(vec3(0.74, 0.06, 1.0), gold, uCoop);
    vec3 nearest = abs(a.x) < abs(b.x) ? tint : cyan;
    vec3 col = dark;
    if (inside < 0.0) {
      // A single starfield covers the union, even at the crossing.
      float cloud = fbm(p * 7.0 + vec2(0.38, -0.29) * uTime);
      float star = pow(hash(floor(p * 295.0)), 64.0);
      col += vec3(0.24, 0.07, 0.52) * cloud * cloud + vec3(0.82, 0.89, 1.0) * star;
    }
    float crossing = max(a.y, b.y);
    col += 0.76 * (tint * exp(-86.0 * abs(a.x)) + cyan * exp(-86.0 * abs(b.x)));
    col += (nearest * 0.32 + 0.68) * (1.0 - smoothstep(0.0007, 0.0028, edge));
    col += vec3(1.1, 1.02, 0.91) * (uImpact * exp(-115.0 * axis) + exp(-55.0 * crossing));
    col /= max(1.0, max(max(col.r, col.g), col.b) * 0.78);
    float opacity = mix(0.39, 1.0, 1.0 - smoothstep(0.0, 0.07, inside));
    return vec4(col, opacity * strength);
  }

  void main() {
    if (uBladeA.w > 0.0) {
      gl_FragColor = crossedRift(vUv * vec2(uAspect, 1.0));
      return;
    }
    float riftActive = max(uOpen, uCharge);
    if (riftActive < 0.01) discard;

    vec2 uv = vUv;
    vec2 p = vec2(uv.x * uAspect, uv.y);
    vec2 a = vec2(uP0.x * uAspect, uP0.y);
    vec2 b = vec2(uP1.x * uAspect, uP1.y);
    vec2 ab = b - a;
    float len = max(0.001, length(ab));
    vec2 dir = ab / len;
    vec2 nrm = vec2(-dir.y, dir.x);

    // 当裂隙正式爆发 (uOpen > 0) 时向两端延伸贯通全屏
    float extend = uOpen * 1.4;
    vec2 aExt = a - dir * extend;
    vec2 bExt = b + dir * extend;
    vec2 pa = p - aExt;
    vec2 ba = bExt - aExt;
    float h = clamp(dot(pa, ba) / max(0.0001, dot(ba, ba)), 0.0, 1.0);
    vec2 closest = aExt + ba * h;
    float signedD = dot(p - closest, nrm);
    // End caps contribute neither glow nor alpha. Do not run noise there.
    // Outside this band both the rim and core are below one 8-bit alpha step,
    // including the maximum 0.039 displacement of the jagged edge.
    if (h <= 0.0 || h >= 1.0 || abs(signedD) > 0.64) discard;
    float endFade = smoothstep(0.0, 0.06, h) * (1.0 - smoothstep(0.94, 1.0, h));

    // 锯齿状撕裂扭曲
    float along = dot(p - a, dir);
    float jag = (fbm(vec2(along * 14.0, uTime * 3.5)) - 0.5) * (0.042 + uOpen * 0.035);
    float d = abs(signedD + jag);

    // 裂隙内部深空星云宽度
    float halfWidth = (0.006 + uCharge * 0.014 + uOpen * 0.095) * (0.45 + 0.55 * sin(h * 3.14159));
    float voidMask = (1.0 - smoothstep(halfWidth * 0.65, halfWidth, d)) * endFade;

    // 裂隙边缘电弧灼烧与紫金光晕
    float rim = exp(-abs(d - halfWidth) * (58.0 - uOpen * 26.0)) * endFade;
    float coreGlow = exp(-d * (18.0 - uOpen * 8.0)) * endFade;

    // 外缘亮白+洋红+黄金撕裂电弧
    vec3 edgeCol = mix(vec3(0.92, 0.22, 0.98), vec3(1.0, 0.88, 0.45), rim) * (1.35 + uOpen * 1.15);
    vec3 flashCol = vec3(1.0, 0.98, 1.0) * rim * (1.1 + uOpen * 1.6);

    vec3 glowPart = edgeCol * coreGlow * riftActive + flashCol * riftActive;
    // The void has exactly zero weight outside the tear; don't shade the whole screen as nebula.
    vec3 finalCol = glowPart;
    if (voidMask > 0.0) {
      float neb = fbm(p * 8.0 + vec2(uTime * 1.2, -uTime * 0.9));
      float stars = pow(hash(floor(p * 210.0)), 20.0) * 2.8;
      vec3 voidCol = mix(vec3(0.02, 0.005, 0.06), vec3(0.32, 0.04, 0.58), neb) + vec3(0.95, 0.90, 1.0) * stars;
      finalCol = mix(glowPart, voidCol, voidMask * 0.92);
    }
    finalCol += flashCol * 0.85 * riftActive;
    float alpha = clamp(voidMask * 0.98 + coreGlow * 0.72 * riftActive + rim * 0.95 * riftActive, 0.0, 1.0);
    gl_FragColor = vec4(finalCol, alpha);
  }
`;

// ==================== DOM 引用 ====================
const $ = (id) => document.getElementById(id);
// 每帧更新 HUD 时只在内容真正变化时才写 DOM：重复写入相同文字也会触发样式重算与重排
function setText(el, s) {
  if (el && el.textContent !== s) el.textContent = s;
}
function setHtml(el, s) {
  if (el && el.__html !== s) {
    el.innerHTML = s;
    el.__html = s;
  }
}
function setMeterPct(el, pct) {
  if (!el) return;
  const ratio = Math.round(Math.max(0, Math.min(100, pct)) * 2) / 200;
  if (el.__meterRatio === ratio) return;
  el.style.transform = `scaleX(${ratio})`;
  el.__meterRatio = ratio;
}
function setWidthPct(el, pct) {
  if (!el) return;
  const v = `${(Math.round(pct * 2) / 2).toFixed(1)}%`;
  if (el.__w !== v) {
    el.style.width = v;
    el.__w = v;
  }
}
const ui = {
  wrap: $("canvas-wrap"),
  overlay: $("overlay-canvas"),
  hpVal: $("hp-val"),
  hpFill: $("hp-fill"),
  shieldFill: $("shield-fill"),
  mpVal: $("mp-val"),
  mpFill: $("mp-fill"),
  spRow: $("sp-row"),
  spVal: $("sp-val"),
  spFill: $("sp-fill"),
  waveVal: $("wave-val"),
  scoreVal: $("score-val"),
  comboVal: $("combo-val"),
  remainVal: $("remain-val"),
  bossWrap: $("boss-bar-wrap"),
  bossFill: $("boss-fill"),
  bossUltWrap: $("boss-ult-wrap"),
  bossUltLabel: $("boss-ult-label"),
  bossUltStatus: $("boss-ult-status"),
  bossUltFill: $("boss-ult-fill"),
  bossShieldRow: $("boss-shield-row"),
  duelBanner: $("duel-banner"),
  duelStageTitle: $("duel-stage-title"),
  duelSourceBadge: $("duel-source-badge"),
  duelRedHabit: $("duel-red-habit"),
  duelRedTxt: $("duel-red-txt"),
  duelBlueMode: $("duel-blue-mode"),
  duelBlueTxt: $("duel-blue-txt"),
  spellBanner: $("spell-banner"),
  spellTitle: $("spell-banner-title"),
  spellSub: $("spell-banner-sub"),
  spReadyBanner: $("sp-ready-banner"),
  btnMode: $("btn-mode"),
  btnBgm: $("btn-bgm"),
  btnSettings: $("btn-settings"),
  btnFullscreenDraw: $("btn-fullscreen-draw"),
  btnLeftHand: $("btn-left-hand"),
  btnVoice: $("btn-voice"),
  btnSfx: $("btn-sfx"),
  settingsScreen: $("screen-settings"),
  btnSettingsClose: $("btn-settings-close"),
  btnSetYoukai: $("btn-set-youkai"),
  btnSetTutorial: $("btn-set-tutorial"),
  btnSetPrologue: $("btn-set-prologue"),
  btnSetStages: $("btn-set-stages"),
  qualityChoice: $("quality-choice"),
  qualityStatus: $("quality-status"),
  chkSetBgm: $("chk-set-bgm"),
  rngBgmVol: $("rng-bgm-vol"),
  bgmVolVal: $("bgm-vol-val"),
  chkSetSfx: $("chk-set-sfx"),
  chkSetFullscreenDraw: $("chk-set-fullscreen-draw"),
  chkSetLeftHand: $("chk-set-left-hand"),
  chkSetCamFeed: $("chk-set-cam-feed"),
  chkLiteHands: $("chk-set-lite-hands"),
  chkSetVoice: $("chk-set-voice"),
  cameraPreview: $("camera-preview"),
  cameraChoice: $("set-camera"),
  micChoice: $("set-microphone"),
  deviceNote: $("device-note"),
  cinematicFade: $("cinematic-fade"),
  cinematicCaption: $("cinematic-caption"),
  cinematicCaptionText: $("cinematic-caption-text"),
  overdrivePill: $("overdrive-pill"),
  panelBars: document.querySelector(".panel-bars"),
  airDeck: $("air-canvas-deck"),
  btnCamFeed: $("btn-cam-feed"),
  airGlyphBadge: $("air-glyph-badge"),
  airModeHint: $("air-mode-hint"),
  camPip: $("cam-pip"),
  webcam: $("webcam"),
  handCanvas: $("hand-canvas"),
  camLabel: $("cam-label"),
  titleScreen: $("screen-title"),
  stageSelectScreen: $("screen-stage-select"),
  modeSelectScreen: $("screen-mode-select"),
  btnEnterStages: $("btn-enter-stages"),
  btnTitleSettings: $("btn-title-settings"),
  btnStagesBack: $("btn-stages-back"),
  titleEngineStatus: $("title-engine-status"),
  stageGrid: $("stage-grid"),
  canvasStage1: $("canvas-stage-1"),
  canvasStage2: $("canvas-stage-2"),
  canvasStage3: $("canvas-stage-3"),
  btnStage1: $("btn-stage-1"),
  btnStage2: $("btn-stage-2"),
  btnStage3: $("btn-stage-3"),
  stageClear1: $("stage-clear-1"),
  stageClear2: $("stage-clear-2"),
  stageClear3: $("stage-clear-3"),
  stageClearScreen: $("screen-stage-clear"),
  stageClearBadge: $("stage-clear-badge"),
  stageClearTitle: $("stage-clear-title"),
  stageClearDesc: $("stage-clear-desc"),
  stageClearStats: $("stage-clear-stats"),
  stageClearReflectionBody: $("stage-clear-reflection-body"),
  btnStageNext: $("btn-stage-next"),
  btnStageReplay: $("btn-stage-replay"),
  btnStageMenu: $("btn-stage-menu"),
  btnGoStages: $("btn-go-stages"),
  forgeScreen: $("screen-forge"),
  forgeSubtitle: $("forge-subtitle"),
  forgeGrid: $("forge-grid"),
  btnForgeSkip: $("btn-forge-skip"),
  goScreen: $("screen-gameover"),
  goStats: $("go-stats"),
  goQuote: $("go-fairy-line"),
  cardUlt: $("card-ULT"),
  agentPanel: $("agent-panel"),
  agentLed: $("agent-led"),
  agentBadge: $("agent-mode-badge"),
  agentBrief: $("agent-brief"),
  btnQuickWell: $("btn-quick-well"),
  btnAgentInspect: $("btn-agent-inspect"),
  btnAgentToggle: $("btn-agent-toggle"),
  btnTriggerYoukai: $("btn-trigger-youkai"),
  agentAuto: $("chk-agent-auto"),
  agentStrategyBar: $("agent-strategy-bar"),
  agentLog: $("agent-log"),
  agentForm: $("agent-form"),
  agentInput: $("agent-input"),
  agentActionToast: $("agent-action-toast"),
  agentInspector: $("agent-inspector"),
  btnInspClose: $("btn-insp-close"),
  inspSourceBadge: $("insp-source-badge"),
  inspCalls: $("insp-calls"),
  inspTokensIn: $("insp-tokens-in"),
  inspTokensOut: $("insp-tokens-out"),
  inspLatency: $("insp-latency"),
  inspStrategy: $("insp-strategy"),
  inspMemoryTag: $("insp-memory-tag"),
  inspSense: $("insp-sense"),
  inspThought: $("insp-thought"),
  inspTools: $("insp-tools"),
  inspFeedback: $("insp-feedback"),
  inspDuelRed: $("insp-duel-red"),
  inspDuelBlue: $("insp-duel-blue"),
  endReflectionBody: $("end-reflection-body"),
  goReflectionBody: $("go-reflection-body"),
  inpByokBase: $("inp-byok-base"),
  inpByokModel: $("inp-byok-model"),
  inpByokKey: $("inp-byok-key"),
  btnByokSave: $("btn-byok-save"),
  btnByokTest: $("btn-byok-test"),
  btnByokClear: $("btn-byok-clear"),
  byokStatus: $("byok-status"),
  // 1:1 《绝区零》三者对话界面 & 三结局结算引用
  zzzDialogue: $("zzz-dialogue"),
  zzzHudBar: $("zzz-hud-bar"),
  zzzTurnTxt: $("zzz-turn-txt"),
  btnZzzFight: $("btn-zzz-fight"),
  colYoukai: $("col-youkai"),
  colFairy: $("col-fairy"),
  canvasYoukaiEye: $("canvas-youkai-eye"),
  canvasFairyEye: $("canvas-fairy-eye"),
  canvasTitleFairy: $("canvas-title-fairy"),
  canvasTitleYoukai: $("canvas-title-youkai"),
  zzzInteract: $("zzz-interact"),
  zzzTriptych: $("zzz-triptych"),
  zzzChoices: $("zzz-choices"),
  zzzDebateForm: $("zzz-debate-form"),
  zzzDebateInput: $("zzz-debate-input"),
  zzzTextbox: $("zzz-textbox"),
  zzzSpeaker: $("zzz-speaker"),
  zzzText: $("zzz-text"),
  zzzNextArrow: $("zzz-next-arrow"),
  endingScreen: $("screen-ending"),
  endBadge: $("end-badge"),
  endTitle: $("end-title"),
  endDesc: $("end-desc"),
  endStats: $("end-stats"),
  endQuote: $("end-quote"),
  btnEndReplay: $("btn-end-replay"),
  btnEndStages: $("btn-end-stages"),
};

const bossTitleEl = ui.bossWrap?.querySelector(".boss-title");
const skillHud = ["V", "Z", "W", "O"].map((glyph) => {
  const card = $(`card-${glyph}`);
  return { glyph, card, costEl: card?.querySelector(".sk-cost") };
});

// ==================== Three.js 3D 场景初始化（低机位精致纵深全息战线） ====================
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x030714);
scene.fog = new THREE.FogExp2(0x030714, 0.0165);

const camera = new THREE.PerspectiveCamera(48, window.innerWidth / window.innerHeight, 0.1, 140);
const BASE_CAM_POS = new THREE.Vector3(0, 6.7, 17.8);
const BASE_CAM_LOOK = new THREE.Vector3(0, 1.35, -7.2);
const CORE_POS = new THREE.Vector3(0, 0.95, 7.6);
camera.position.copy(BASE_CAM_POS);
camera.lookAt(BASE_CAM_LOOK);

const PERF_MODE_KEY = "fairy3d_performance_mode";
const QUALITY_PREF = "fairy3d_quality_v2";
let qualityChoice = "auto";
try { qualityChoice = initialQuality(localStorage.getItem(QUALITY_PREF), localStorage.getItem(PERF_MODE_KEY)); } catch (_) {}
// Composer renders into offscreen targets. MSAA on its final fullscreen quad is redundant.
const renderer = new THREE.WebGLRenderer({ antialias: false,
  powerPreference: qualityChoice === "high" ? "high-performance" : "low-power" });
const graphics = detectGraphics(renderer.getContext());
const monitorPacing = createPacingCheck();
let profile = new URLSearchParams(location.search).get("profile") === "1" ? createRenderProfile(renderer.getContext()) : null;
let quality = qualityPlan(qualityChoice, graphics, window.innerWidth, window.innerHeight, window.devicePixelRatio);
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.setPixelRatio(quality.scale);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.14;
renderer.info.autoReset = false; // 每帧手动 reset，统计整条后处理链的 draw call（供性能监测）
ui.wrap.appendChild(renderer.domElement);

const composer = new EffectComposer(renderer);
composer.addPass(new RenderPass(scene, camera));
class BattleBloomPass extends UnrealBloomPass {
  setSize(width, height) {
    const scale = quality.bloom;
    super.setSize(Math.max(32, Math.round(width * scale)), Math.max(32, Math.round(height * scale)));
  }
}
const bloomPass = new BattleBloomPass(
  new THREE.Vector2(window.innerWidth, window.innerHeight),
  0.76,  // 克制精致的泛光强度
  0.42,  // radius
  0.25   // threshold
);
composer.addPass(bloomPass);

// 灯光（前景冷蓝核心光 + 远端地平线琥珀/紫红逆光 + 环境柔光）
scene.add(new THREE.AmbientLight(0x88b4e8, 0.85));
const coreLight = new THREE.PointLight(0x38bdf8, 5.2, 24);
coreLight.position.set(CORE_POS.x, 3.2, CORE_POS.z + 1.0);
scene.add(coreLight);
const horizonLight = new THREE.PointLight(0x6366f1, 4.0, 48);
horizonLight.position.set(0, 6.5, -28);
scene.add(horizonLight);
const rimLight = new THREE.DirectionalLight(0xfacc15, 1.15);
rimLight.position.set(8, 14, 10);
scene.add(rimLight);

// 纹理加载（全套 7 种 Nano Banana 怪物立绘 + 战场底图 + 核心法阵 SVG）
const texLoader = new THREE.TextureLoader();
const arenaTex = texLoader.load("./assets/img/arena_bg.png");
arenaTex.colorSpace = THREE.SRGBColorSpace;
const glitchTex = texLoader.load(ENEMY_META.glitch.icon);
glitchTex.colorSpace = THREE.SRGBColorSpace;
const tankTex = texLoader.load(ENEMY_META.tank.icon);
tankTex.colorSpace = THREE.SRGBColorSpace;
const insulatorTex = texLoader.load(ENEMY_META.insulator.icon);
insulatorTex.colorSpace = THREE.SRGBColorSpace;
const phaseTex = texLoader.load(ENEMY_META.phase.icon);
phaseTex.colorSpace = THREE.SRGBColorSpace;
const disruptorTex = texLoader.load(ENEMY_META.disruptor.icon);
disruptorTex.colorSpace = THREE.SRGBColorSpace;
const splitterTex = texLoader.load(ENEMY_META.splitter.icon);
splitterTex.colorSpace = THREE.SRGBColorSpace;
const midBossTex = texLoader.load(ENEMY_META.boss.icon);
midBossTex.colorSpace = THREE.SRGBColorSpace;
const coreRuneTex = texLoader.load("./assets/svg/core_rune.svg?v=20261215_floor");

const handAimIcon = new Image();
handAimIcon.src = "./assets/svg/crosshair_laser.svg?v=20261215";
const handShieldIcon = new Image();
handShieldIcon.src = "./assets/svg/shield_hex.svg?v=20261215";

// 60FPS 同源动态 AI 瞳引擎（开始界面双瞳 + 三者对话左右双瞳 + 3D 终极 Boss YouKai 实时 CanvasTexture）
const youkaiDlgEye = new DynamicAiEye(ui.canvasYoukaiEye, "youkai");
const fairyDlgEye = new DynamicAiEye(ui.canvasFairyEye, "fairy");
const titleFairyEye = ui.canvasTitleFairy ? new DynamicAiEye(ui.canvasTitleFairy, "fairy") : null;
const titleYoukaiEye = ui.canvasTitleYoukai ? new DynamicAiEye(ui.canvasTitleYoukai, "youkai") : null;
if (titleFairyEye) { titleFairyEye.setState({ speaking: false, mood: "smug", idlePulse: 0.22 }); titleFairyEye.render(0, 0.016); }
if (titleYoukaiEye) { titleYoukaiEye.setState({ speaking: false, mood: "intrigued", idlePulse: 0.26 }); titleYoukaiEye.render(0, 0.016); }
const stageArt = createStageArtRenderer({
  canvases: [ui.canvasStage1, ui.canvasStage2, ui.canvasStage3],
  bossPortrait: () => midBossTex.image,
  DynamicAiEye,
  pixelRatio: () => quality.eco ? 1 : Math.min(window.devicePixelRatio || 1, 2),
});
const menuPointer = { x: 0, y: 0 };
let hoveredStage = 0;

const youkaiBossCanvas = document.createElement("canvas");
// 战斗中用 512（每帧 Canvas2D 重绘 + 上传，成本是 1024 的 1/4），并限制到 30 帧刷新
youkaiBossCanvas.width = 512;
youkaiBossCanvas.height = 512;
const youkaiBossEye = new LegacyBossEye(youkaiBossCanvas, "youkai");
youkaiBossEye.render(0, 0.016);
const youkaiBossTex = new THREE.CanvasTexture(youkaiBossCanvas);
youkaiBossTex.colorSpace = THREE.SRGBColorSpace;
youkaiBossTex.generateMipmaps = false;
youkaiBossTex.minFilter = THREE.LinearFilter;
const BOSS_EYE_INTERVAL = 1 / 30;
let bossEyeLastAt = 0;
// 镜头特写默认使用 1024 光瞳，性能模式只减少过场纹理上传量。
const cutsceneEyeSize = () => quality.eye;
const youkaiBossCanvasHi = document.createElement("canvas");
youkaiBossCanvasHi.width = youkaiBossCanvasHi.height = cutsceneEyeSize();
const youkaiBossEyeHi = new LegacyBossEye(youkaiBossCanvasHi, "youkai");
youkaiBossEyeHi.render(0, 0.016);
const youkaiBossTexHi = new THREE.CanvasTexture(youkaiBossCanvasHi);
youkaiBossTexHi.colorSpace = THREE.SRGBColorSpace;
youkaiBossTexHi.generateMipmaps = false;
youkaiBossTexHi.minFilter = THREE.LinearFilter;

// 1. 精致 3D 全息纵深战线地面（暗黑黑曜石底板 + 赛博底纹 + 青金透视光轨 + 滚动脉冲横线 + 两侧光柱阵 + 远端地平线裂口穹门）
const arenaDeckGroup = new THREE.Group();
scene.add(arenaDeckGroup);

const obsidianFloor = new THREE.Mesh(
  new THREE.PlaneGeometry(54, 66),
  new THREE.MeshStandardMaterial({ color: 0x050b1b, metalness: 0.72, roughness: 0.35 })
);
obsidianFloor.rotation.x = -Math.PI / 2;
obsidianFloor.position.set(0, -0.09, -12);
arenaDeckGroup.add(obsidianFloor);

const battleLook = createBattleLook(arenaTex);
const arenaPlane = new THREE.Mesh(new THREE.PlaneGeometry(38, 48), battleLook.deck);
arenaPlane.rotation.x = -Math.PI / 2;
arenaPlane.position.set(0, -0.04, -10);
arenaDeckGroup.add(arenaPlane);

// 两侧赛博全息光柱阵（6 对 = 12 根，构建立体纵深走廊）
const corridorPylons = [];
const pylonBodyMat = new THREE.MeshStandardMaterial({ color: 0x0c1933, metalness: 0.82, roughness: 0.25 });
const pylonStripMat = new THREE.MeshBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.82 });
const pylonGoldMat = new THREE.MeshBasicMaterial({ color: 0xfacc15, transparent: true, opacity: 0.72 });
const pylonBodies = new THREE.InstancedMesh(new THREE.BoxGeometry(0.46, 4.8, 0.46), pylonBodyMat, 12);
// Additive halos have no depth writes and can share one draw call.
const pylonHalos = new THREE.InstancedMesh(
  new THREE.RingGeometry(0.45, 0.82, 20).rotateX(-Math.PI / 2),
  new THREE.MeshBasicMaterial({ color: 0x22d3ee, transparent: true, opacity: 0.42,
    blending: THREE.AdditiveBlending, depthWrite: false }), 12);
const pylonMatrix = new THREE.Matrix4();
for (const zPos of [-30, -22, -14, -6, 2, 9.5]) {
  for (const side of [-1, 1]) {
    const pg = new THREE.Group();
    pg.position.set(side * 15.8, 0, zPos);
    // Only the opaque bodies are batched. Keep the transparent layers independently sortable.
    pylonBodies.setMatrixAt(corridorPylons.length, pylonMatrix.makeTranslation(side * 15.8, 2.4, zPos));
    const strip = new THREE.Mesh(new THREE.BoxGeometry(0.1, 4.2, 0.5), pylonStripMat);
    strip.position.set(-side * 0.22, 2.4, 0);
    const crownRing = new THREE.Mesh(new THREE.TorusGeometry(0.48, 0.038, 8, 24), pylonGoldMat);
    crownRing.rotation.x = Math.PI / 2;
    crownRing.position.y = 4.95;
    pylonHalos.setMatrixAt(corridorPylons.length, pylonMatrix.makeTranslation(side * 15.8, 0.03, zPos));
    pg.add(strip, crownRing);
    arenaDeckGroup.add(pg);
    corridorPylons.push({ group: pg, crownRing, zPos, side });
  }
}

pylonBodies.instanceMatrix.needsUpdate = true;
arenaDeckGroup.add(pylonBodies, pylonHalos);

// 远端地平线赛博穹门与柔光星雾光晕（用径向渐变贴图消除矩形硬边）
const horizonGroup = new THREE.Group();
horizonGroup.position.set(0, 0, -35.5);
const auroraCanvas = document.createElement("canvas");
auroraCanvas.width = 512;
auroraCanvas.height = 256;
const aCtx = auroraCanvas.getContext("2d");
const aGrad = aCtx.createRadialGradient(256, 238, 16, 256, 238, 250);
aGrad.addColorStop(0.0, "rgba(56, 189, 248, 0.55)");
aGrad.addColorStop(0.38, "rgba(99, 102, 241, 0.30)");
aGrad.addColorStop(0.72, "rgba(30, 58, 138, 0.10)");
aGrad.addColorStop(1.0, "rgba(3, 7, 20, 0.0)");
aCtx.fillStyle = aGrad;
aCtx.fillRect(0, 0, 512, 256);
const auroraTex = new THREE.CanvasTexture(auroraCanvas);
auroraTex.colorSpace = THREE.SRGBColorSpace;

const horizonGlow = new THREE.Mesh(
  new THREE.PlaneGeometry(54, 20),
  new THREE.MeshBasicMaterial({
    map: auroraTex,
    transparent: true,
    opacity: 0.92,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  })
);
horizonGlow.position.y = 8.5;
const horizonArchOuter = new THREE.Mesh(
  new THREE.TorusGeometry(15.5, 0.08, 10, 80, Math.PI),
  new THREE.MeshBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.42, blending: THREE.AdditiveBlending })
);
const horizonArchInner = new THREE.Mesh(
  new THREE.TorusGeometry(12.8, 0.055, 8, 72, Math.PI),
  new THREE.MeshBasicMaterial({ color: 0xfacc15, transparent: true, opacity: 0.32, blending: THREE.AdditiveBlending })
);
horizonGroup.add(horizonGlow, horizonArchOuter, horizonArchInner);
arenaDeckGroup.add(horizonGroup);

// 2. 漂浮 3D 深空星空与上升以太微尘
const starCount = 620;
const starPos = new Float32Array(starCount * 3);
for (let i = 0; i < starCount; i++) {
  starPos[i * 3] = (Math.random() - 0.5) * 76;
  starPos[i * 3 + 1] = 0.6 + Math.random() * 26;
  starPos[i * 3 + 2] = -46 + Math.random() * 58;
}
const starGeo = new THREE.BufferGeometry();
starGeo.setAttribute("position", new THREE.BufferAttribute(starPos, 3));
const starPoints = new THREE.Points(
  starGeo,
  new THREE.PointsMaterial({ color: 0x67e8f9, size: 0.13, transparent: true, opacity: 0.68 })
);
scene.add(starPoints);

// 3. 前景 3D Fairy 防线核心（坐落中下前景，平铺法阵 + 双层立体机械环 + 水晶核心 + 六棱能量护盾）
const fairyCoreGroup = new THREE.Group();
fairyCoreGroup.position.copy(CORE_POS);
scene.add(fairyCoreGroup);

const runePlane = new THREE.Mesh(
  new THREE.PlaneGeometry(6.8, 6.8),
  new THREE.MeshBasicMaterial({ map: coreRuneTex, transparent: true, opacity: 0.88, blending: THREE.AdditiveBlending, depthWrite: false })
);
runePlane.rotation.x = -Math.PI / 2;
runePlane.position.y = -CORE_POS.y + 0.05;
fairyCoreGroup.add(runePlane);

const coreFloorHalo = new THREE.Mesh(
  new THREE.TorusGeometry(3.45, 0.045, 10, 64),
  new THREE.MeshBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.62, blending: THREE.AdditiveBlending })
);
coreFloorHalo.rotation.x = Math.PI / 2;
coreFloorHalo.position.y = -CORE_POS.y + 0.07;
fairyCoreGroup.add(coreFloorHalo);

const outerGear = new THREE.Mesh(
  new THREE.TorusGeometry(1.72, 0.065, 12, 64),
  new THREE.MeshStandardMaterial({ color: 0x38bdf8, emissive: 0x22d3ee, emissiveIntensity: 1.55, metalness: 0.82, roughness: 0.18 })
);
outerGear.position.y = 0.35;
fairyCoreGroup.add(outerGear);

const innerGear = new THREE.Mesh(
  new THREE.TorusGeometry(1.18, 0.055, 10, 48),
  new THREE.MeshStandardMaterial({ color: 0xfacc15, emissive: 0xfacc15, emissiveIntensity: 1.45, metalness: 0.72, roughness: 0.2 })
);
innerGear.position.y = 0.35;
fairyCoreGroup.add(innerGear);

const coreOrb = new THREE.Mesh(
  new THREE.IcosahedronGeometry(0.72, 2),
  battleLook.core
);
coreOrb.position.y = 0.35;
fairyCoreGroup.add(coreOrb);

const shieldDome = new THREE.Mesh(new THREE.SphereGeometry(2.55, 36, 22), battleLook.shield);
shieldDome.position.y = 0.3;
fairyCoreGroup.add(shieldDome);

// 4. 3D 剑指光标球体（默认隐藏，仅开启「全屏画符」或捏指裂隙时现身）
const cursorMesh = new THREE.Mesh(
  new THREE.OctahedronGeometry(0.32, 0),
  new THREE.MeshBasicMaterial({ color: 0x67e8f9 })
);
cursorMesh.visible = false;
scene.add(cursorMesh);

const cursorRing = new THREE.Mesh(
  new THREE.RingGeometry(0.48, 0.62, 32),
  new THREE.MeshBasicMaterial({ color: 0xfacc15, side: THREE.DoubleSide, transparent: true, opacity: 0.9 })
);
cursorRing.rotation.x = -Math.PI / 2;
cursorRing.visible = false;
scene.add(cursorRing);

// 5. 全屏 3D 动态空间裂隙平面（紧贴相机前方，自定义 GLSL 撕裂特效）
// A single 64 KiB repeatable noise tile. Hardware interpolation replaces four
// procedural hashes per octave, without consuming the simulation's random stream.
function createRiftNoise() {
  const data = new Uint8Array(256 * 256);
  let seed = 0x5ea1;
  for (let i = 0; i < data.length; i++) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    data[i] = seed >>> 24;
  }
  const tex = new THREE.DataTexture(data, 256, 256, THREE.RedFormat);
  tex.minFilter = tex.magFilter = THREE.LinearFilter;
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.needsUpdate = true;
  return tex;
}
const riftUniforms = {
  uNoise: { value: createRiftNoise() },
  uBladeA: { value: new THREE.Vector4(0, 0, 0, 0) },
  uBladeB: { value: new THREE.Vector4(0, 0, 0, 0) },
  uImpact: { value: 0 },
  uCoop: { value: 0 },
  uTime: { value: 0 },
  uOpen: { value: 0 },
  uCharge: { value: 0 },
  uP0: { value: new THREE.Vector2(0.18, 0.5) },
  uP1: { value: new THREE.Vector2(0.82, 0.5) },
  uAspect: { value: window.innerWidth / window.innerHeight },
};
const riftMat = new THREE.ShaderMaterial({
  vertexShader: RIFT_VERT,
  fragmentShader: RIFT_FRAG,
  uniforms: riftUniforms,
  transparent: true,
  depthTest: false,
  depthWrite: false,
  blending: THREE.NormalBlending,
});
const riftPlane = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), riftMat);
riftPlane.visible = false;
riftPlane.frustumCulled = false;
riftPlane.renderOrder = 999;
scene.add(riftPlane);

// 3D 动态容器
const enemiesGroup = new THREE.Group();
const vfxGroup = new THREE.Group();
scene.add(enemiesGroup);
scene.add(vfxGroup);

// 6. 蓝方 Fairy 3D 引力聚怪黑洞模型（协同做球）
const gravityWellGroup = new THREE.Group();
gravityWellGroup.visible = false;
const gwCore = new THREE.Mesh(
  new THREE.SphereGeometry(0.65, 20, 20),
  new THREE.MeshBasicMaterial({ color: 0x090218 })
);
const gwRing1 = new THREE.Mesh(
  new THREE.TorusGeometry(1.45, 0.06, 10, 48),
  new THREE.MeshBasicMaterial({ color: 0xe879f9 })
);
const gwRing2 = new THREE.Mesh(
  new THREE.TorusGeometry(2.35, 0.04, 10, 48),
  new THREE.MeshBasicMaterial({ color: 0xfde047, transparent: true, opacity: 0.8 })
);
gravityWellGroup.add(gwCore, gwRing1, gwRing2);
scene.add(gravityWellGroup);

// 7. YouKai Boss 专属「算力虹吸黑洞」3D 实体模型（血红吸积盘 + 暗黑奇点 + 反向能量抽离丝束）
const youkaiSiphonGroup = new THREE.Group();
youkaiSiphonGroup.visible = false;
const siphonSingularity = new THREE.Mesh(
  new THREE.SphereGeometry(0.95, 24, 24),
  new THREE.MeshBasicMaterial({ color: 0x09000c })
);
const siphonRing1 = new THREE.Mesh(
  new THREE.TorusGeometry(2.15, 0.095, 12, 56),
  new THREE.MeshBasicMaterial({ color: 0xff2a6d })
);
const siphonRing2 = new THREE.Mesh(
  new THREE.TorusGeometry(3.15, 0.06, 10, 56),
  new THREE.MeshBasicMaterial({ color: 0xe879f9, transparent: true, opacity: 0.85 })
);
const siphonHalo = new THREE.Mesh(
  new THREE.RingGeometry(1.1, 3.6, 48),
  new THREE.MeshBasicMaterial({ color: 0x9f1239, side: THREE.DoubleSide, transparent: true, opacity: 0.42, blending: THREE.AdditiveBlending, depthWrite: false })
);
youkaiSiphonGroup.add(siphonSingularity, siphonRing1, siphonRing2, siphonHalo);
scene.add(youkaiSiphonGroup);

// Raycaster: 屏幕像素 (sx, sy) -> 3D 纵深地面 y=0 坐标
const raycaster = new THREE.Raycaster();
const groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
const tmpNdc = new THREE.Vector2();
const cursorWorld = new THREE.Vector3();
const projectionScratch = new THREE.Vector3();
const frameFxPos = new THREE.Vector3();
const bossCamPos = new THREE.Vector3();
const bossCamLook = new THREE.Vector3();
function screenToWorld(sx, sy, hit = new THREE.Vector3()) {
  tmpNdc.x = (sx / window.innerWidth) * 2 - 1;
  tmpNdc.y = -(sy / window.innerHeight) * 2 + 1;
  raycaster.setFromCamera(tmpNdc, camera);
  const ok = raycaster.ray.intersectPlane(groundPlane, hit);
  if (!ok || hit.z > 13 || hit.z < -42) {
    hit.set(THREE.MathUtils.clamp(tmpNdc.x * 13, -14, 14), 0.9, -12);
  } else {
    hit.x = THREE.MathUtils.clamp(hit.x, -16, 16);
    hit.z = THREE.MathUtils.clamp(hit.z, -34, 11);
    hit.y = 0.9;
  }
  return hit;
}

function worldToScreen(vec3) {
  const v = projectionScratch.copy(vec3).project(camera);
  return {
    x: (v.x * 0.5 + 0.5) * window.innerWidth,
    y: (-v.y * 0.5 + 0.5) * window.innerHeight,
  };
}

// ==================== 2D 叠加画布（极速无延迟发光符文笔迹与漂浮字） ====================
const oCtx = ui.overlay.getContext("2d");
let viewportDpr;
let deferQuality = false;
let activeShot = () => false;
function reportQuality() {
  ui.qualityChoice.value = qualityChoice;
  const label = quality.eco ? "节能流畅" : "高画质";
  setText(ui.qualityStatus, (qualityChoice === "auto" ? "已选" + label + " · " : "") +
    "战场 " + renderer.domElement.width + " × " + renderer.domElement.height + " · 界面原生");
}
function resizeAll() {
  const w = Math.max(1, window.innerWidth);
  const h = Math.max(1, window.innerHeight);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  viewportDpr = Math.min(window.devicePixelRatio || 1, 2);
  const plan = qualityPlan(qualityChoice, graphics, w, h, viewportDpr);
  // Keep the current look during a shot, including fullscreen changes.
  if (quality.eco !== plan.eco && activeShot()) {
    Object.assign(plan, qualityPlan(quality.eco ? "eco" : "high", graphics, w, h, viewportDpr));
    deferQuality = true;
  }
  quality = plan;
  if (youkaiBossCanvasHi.width !== quality.eye) {
    youkaiBossTexHi.dispose();
    youkaiBossCanvasHi.width = youkaiBossCanvasHi.height = quality.eye;
    youkaiBossTexHi.needsUpdate = true;
  }
  if (renderer.getPixelRatio() !== quality.scale) {
    renderer.setPixelRatio(quality.scale);
    composer.setPixelRatio(quality.scale);
  }
  renderer.setSize(w, h);
  composer.setSize(w, h);
  reportQuality();
  if (ui.overlay.width !== w) ui.overlay.width = w;
  if (ui.overlay.height !== h) ui.overlay.height = h;
  riftUniforms.uAspect.value = w / h;
}
window.addEventListener("resize", () => { if (!graphicsLost) resizeAll(); });
resizeAll();

// ==================== 游戏核心状态 ====================
const audio = new ArcaneAudio();

const game = {
  state: "title", // title | playing | gameover
  stage: 1,
  selectedStage: 1,
  pendingTutorialReplay: false,
  lastDuel: null,
  hp: 100,
  maxHp: 100,
  shield: 0,
  mp: 100,
  maxMp: 100,
  sp: 0,
  maxSp: 100,
  score: 0,
  combo: 0,
  maxCombo: 0,
  comboUntil: 0,
  wave: 1,
  waveKills: 0,
  waveNeed: 10,
  waveSpawned: 0,
  waveBossSpawned: false,
  nextSpawnAt: 0,
  totalKills: 0,
  spellsCast: 0,
  riftsUsed: 0,

  enemies: [],
  particles3d: [],
  vfx3d: [],
  floatTexts: [],
  shake: 0,
  hitstop: 0,
  bannerUntil: 0,

  // 空间裂隙爆发动画状态（支持单道 & 人机协同 X 型双子交叉裂隙）
  riftAnim: {
    active: false,
    t: 0,
    dur: 1.75,
    p0: { x: 0.08, y: 0.34 },
    p1: { x: 0.92, y: 0.66 },
    s0: { x: 80, y: 360 },
    s1: { x: 1180, y: 260 },
    jagsTop: [],
    jagsBot: [],
    stars: [],
    branches: [],
    shards: [],
  },
  riftSecondary: null,

  // 蓝方引力聚怪做球 + 仅 YouKai Boss 战开启的 QTE 协同线与核心充能
  gravityWell: { active: false, qteEnabled: false, pos3D: new THREE.Vector3(), until: 0, p0Scr: null, p1Scr: null, hoverCharge: 0 },
  slashFx: [],
  lightningFx2D: [],

  // Boss 加密绝对护盾（必须靠蓝方破译 + 人类按顺序画符破盾）
  bossShield: { active: false, decrypted: false, decryptAt: 0, seq: ["V", "W"], step: 0, brokenUntil: 0 },

  // 红方敌军导演状态（保守累计上限锁死）
  director: {
    busy: false,
    roster: ["tank", "insulator", "splitter", "tank", "insulator", "splitter", "glitch", "glitch"],
    hpMult: 1.0,
    speedMult: 1.0,
    dmgMult: 1.0,
    affix: "none",
    duelUntil: 0,
  },

  // 蓝方受限技能锻造状态（整局上限 3 次、单技能最多 1 次）
  upgradesUsed: 0,
  forgedSkills: [],
  forgedMods: {},
  mpPauseUntil: 0,
  pendingWavePlan: null,

  // 每波遥测统计 + 连续速通与连败追踪（连败静默存 localStorage，不在界面展示怜悯）
  telemetry: { spellCounts: { V: 0, Z: 0, W: 0, O: 0 }, hpAtStart: 100, waveStartAt: 0, riftsThisWave: 0 },
  fastClearStreak: 0,
  lossStreak: Number(localStorage.getItem("fairy3d_loss_streak") || "0") || 0,
  controlMode: (localStorage.getItem("fairy3d_control_mode") === "mouse" ? "mouse" : "gesture"), // "gesture" (纯手势) | "mouse" (纯鼠标)

  // AI Agent 与可选语音状态（含闭环记忆、策略方针、Token 监控与跨局画像）
  agentBusy: false,
  nextAgentTickAt: 0,
  agentStrategy: localStorage.getItem("fairy3d_agent_strategy") || "balanced",
  agentMemory: [],
  agentActionToastUntil: 0,
  runSpellCounts: { V: 0, Z: 0, W: 0, O: 0 },
  runAgentCalls: 0,
  runAgentTools: 0,
  tokenStats: { calls: 0, prompt: 0, completion: 0, total: 0, lastLatencyMs: 0, lastChannel: "-", lastSource: "local", lastModel: "local-tactical-v2", keySource: "local" },
  lastTrace: { sense: "待命", thought: "-", tools: "-", feedback: "-" },
  playerProfile: localStorage.getItem("fairy3d_player_profile") || "",
  voiceEnabled: false,
  voiceRec: null,
  ttsReady: { fairy: false, youkai: false },
  youkaiTriggered: false,
  isFinalBossFight: false,
  debateSeedFlags: [],
  symbiosisSeedReady: false,
  bossResonanceWindow: null,
  killedInResonanceWindow: false,

  // 光标与手势追踪
  cursor: { x: window.innerWidth * 0.65, y: window.innerHeight * 0.5, prevX: 0, prevY: 0, speed: 0 },
  trail: [],         // 剑指发光短尾迹
  drawStroke: [],    // 当前正在画的符文轨迹
  drawLastMoveAt: 0,
  sealLastSeenAt: 0,
  isDrawing: false,
  liveGlyph: null,
  lastCastAt: 0,

  // 捏指平移大招状态
  pinchActive: false,
  pinchLastSeenAt: 0,
  pinchStart: null,
  pinchArmed: false,     // 捏指已稳定锁定（防误触）
  pinchSeenAt: 0,
  pinchFrames: 0,
  pinchTotalFrames: 0,
  pinchArmDelay: 0.16,
  attackPoseAt: 0,
  bossQteCount: 0,       // 本场 YouKai 决战已出现的协同 QTE 次数
  endingKey: null,       // 已进入的结局（仅用于性能监测标注）
  pauseStartNow: 0,      // 设置面板时停起点
  pinchCur: null,
  pinchFiredThisHold: false,

  // 鼠标控制与画符显示模式状态
  mouseLeftDown: false,
  mouseRightDown: false,
  camActive: false,
  handState: HAND_STATE.NONE,
  liteHands: localStorage.getItem("fairy3d_lite_hands") === "1",
  leftHandMode: localStorage.getItem("fairy3d_left_hand") === "1",
  fullscreenDraw: true,  // 默认开启全屏画符叠加（可随时切换回仅右上 AIR CANVAS 模式）
  showCamFeed: false,    // 默认关闭实拍摄像头底图，仅显示 21 点赛博手骨
  lastHandLms: null,
  drawOrigin: null,
  airCastFx: { active: false, glyph: null, color: "#67e8f9", t: 0, dur: 0.72 },
  lastNormalAttackAt: 0,
  fiveHold: 0,
  fiveCooldownUntil: 0,
  prevHandState: HAND_STATE.NONE,
  youkaiLowHpVoiced: false,
  cinematicToken: 0,
  pausedPrevState: null,
  omen: null,
  bossDeath: null,
  nextBossQteAt: 0,
  tutorial: null,        // 新手教程进行中时为教程状态对象（隔离刷怪/波次/AI 请求/结算）
  lockedSkills: {},      // { V|Z|W|O: unlockAtSec } YouKai 黑入封锁的技能
  youkaiSkill: {
    nextAt: 0,
    telegraph: null,
    cycleIdx: 0,
    siphon: { active: false, startAt: 0, until: 0, hits: 0 },
  },
  youkaiUlt: {
    charge: 0,
    phase2Rush: false,
    rushElapsed: 0,
    rushDur: 8.0,
    cooldownUntil: 0,
    castCount: 0,
    pendingFireAt: 0,
  },
};

// 性能监测打点（监测程序未运行时为空操作）
let perfProbe = null;
function perfMark(name, data = null) {
  if (perfProbe) perfProbe.mark(name, data);
}

// 菜单单曲循环，不推进战斗歌单。普通波次和中段首领共用歌单，只有 YouKai 决战切换战斗曲。
const BGM_PLAYLISTS = {
  menu: ["./assets/music/bgm_night.mp3"],
  normal: [
    "./assets/music/bgm_normal.mp3",
    "./assets/music/bgm_youkai_boss.mp3",
    "./assets/music/bgm_night.mp3",
    "./assets/music/bgm_day.mp3",
  ],
  boss: [
    "./assets/music/bgm_boss_battle.mp3",
  ],
};

class BgmManager {
  constructor() {
    this.enabled = localStorage.getItem("fairy3d_bgm_enabled") !== "0";
    const rawVol = localStorage.getItem("fairy3d_bgm_vol_v2");
    const parsed = rawVol !== null && rawVol !== "" ? Number(rawVol) : NaN;
    this.baseVolume = Number.isFinite(parsed) ? Math.min(1, Math.max(0, parsed)) : 0.30;
    this.ducked = false;
    this.currentKey = null;
    this.trackIdx = { menu: 0, normal: 0, boss: 0 };
    this.audio = null;
    this.opToken = 0;
    this.rafId = 0;
  }

  _targetVol() {
    if (!this.enabled) return 0;
    return this.baseVolume * (this.ducked ? 0.25 : 1.0);
  }

  _cancelFade() {
    if (this.rafId) {
      cancelAnimationFrame(this.rafId);
      this.rafId = 0;
    }
  }

  _stopAudioImmediate() {
    this._cancelFade();
    if (this.audio) {
      try {
        this.audio.onended = null;
        this.audio.onerror = null;
        this.audio.pause();
        this.audio.currentTime = 0;
        this.audio.src = "";
      } catch (_) {}
      this.audio = null;
    }
  }

  _rampTo(targetVol, durationMs, onDone = null) {
    this._cancelFade();
    const a = this.audio;
    if (!a) {
      if (onDone) onDone();
      return;
    }
    const token = this.opToken;
    const startVol = a.volume;
    const dur = Math.max(16, durationMs);
    const t0 = performance.now();
    const step = (now) => {
      if (token !== this.opToken || this.audio !== a) return;
      const u = Math.min(1, (now - t0) / dur);
      a.volume = Math.max(0, Math.min(1, startVol + (targetVol - startVol) * u));
      if (u < 1) {
        this.rafId = requestAnimationFrame(step);
      } else {
        this.rafId = 0;
        if (onDone) onDone();
      }
    };
    this.rafId = requestAnimationFrame(step);
  }

  _startTrack(trackKey, fadeMs = 600, failures = 0) {
    const list = BGM_PLAYLISTS[trackKey];
    if (!list || list.length === 0) return;
    const idx = (this.trackIdx[trackKey] || 0) % list.length;
    this.trackIdx[trackKey] = idx;
    try {
      const a = new Audio(list[idx]);
      const singleLoop = list.length <= 1;
      a.loop = singleLoop;
      a.volume = 0;
      if (!singleLoop) {
        a.onended = () => {
          if (this.audio !== a || !this.enabled || this.currentKey !== trackKey) return;
          this.trackIdx[trackKey] = (idx + 1) % list.length;
          this.opToken += 1;
          this._stopAudioImmediate();
          this._startTrack(trackKey, 350);
        };
      }
      a.onerror = () => {
        if (this.audio !== a || !this.enabled || this.currentKey !== trackKey) return;
        this.opToken += 1;
        this._stopAudioImmediate();
        if (failures + 1 < list.length) {
          this.trackIdx[trackKey] = (idx + 1) % list.length;
          this._startTrack(trackKey, 350, failures + 1);
        }
      };
      this.audio = a;
      a.play().catch(() => {});
      this._rampTo(this._targetVol(), fadeMs);
    } catch (_) {}
  }

  play(trackKey, { ducked = false, fadeMs = 600 } = {}) {
    if (!BGM_PLAYLISTS[trackKey]) return;
    this.ducked = Boolean(ducked);
    if (!this.enabled) {
      this.currentKey = trackKey;
      this.opToken += 1;
      this._stopAudioImmediate();
      return;
    }
    if (this.currentKey === trackKey && this.audio) {
      if (this.audio.paused) {
        this.audio.play().catch(() => {});
      }
      this.opToken += 1;
      this._rampTo(this._targetVol(), fadeMs);
      return;
    }
    // 严格互斥：立即终止旧曲并重置进度，绝不与新曲混播
    this.opToken += 1;
    this._stopAudioImmediate();
    this.currentKey = trackKey;
    this._startTrack(trackKey, fadeMs);
  }

  setDucked(ducked, fadeMs = 450) {
    this.ducked = Boolean(ducked);
    if (!this.audio || !this.enabled) return;
    this.opToken += 1;
    this._rampTo(this._targetVol(), fadeMs);
  }

  fadeOutStop(fadeMs = 900) {
    this.opToken += 1;
    this.currentKey = null;
    if (!this.audio) return;
    this._rampTo(0, fadeMs, () => this._stopAudioImmediate());
  }

  setEnabled(on) {
    this.enabled = Boolean(on);
    try { localStorage.setItem("fairy3d_bgm_enabled", this.enabled ? "1" : "0"); } catch (_) {}
    if (!this.enabled) {
      this.opToken += 1;
      this._stopAudioImmediate();
    } else if (game.state === "title" || game.state === "stage_select") {
      this.play("menu", { fadeMs: 450 });
    } else {
      const key = this.currentKey || (game.isFinalBossFight ? "boss" : "normal");
      if (game.state === "playing" || game.state === "dialogue" || game.state === "forging") {
        this.play(key, { ducked: game.state === "dialogue", fadeMs: 450 });
      }
    }
  }

  setVolume(vol01) {
    this.baseVolume = Math.min(1, Math.max(0, Number(vol01) || 0));
    try { localStorage.setItem("fairy3d_bgm_vol_v2", String(this.baseVolume)); } catch (_) {}
    if (this.audio && this.enabled) {
      this.opToken += 1;
      this._cancelFade();
      this.audio.volume = this._targetVol();
    }
  }
}

const bgm = new BgmManager();

function hasYoukaiBoss() {
  return game.enemies.some((e) => e.kind === "boss" && e.hp > 0);
}

// 教程只练习指向，协同斩必须由仍在场的 YouKai 触发。
function qteGateOpen() {
  return game.gravityWell.qteEnabled && hasYoukaiBoss() && !game.tutorial;
}
// Boss 战协同 QTE 调度：数量受控（单场上限 + 两次之间最短间隔），每次判定的出现概率与 YouKai 剩余血量成反比
//   p = clamp(pBase / 血量比例, pBase, pMax)：满血 7%、半血 14%、25% 血 28%、≤14% 血 50%（每 3s 判定一次）
//   预期间隔约：满血 ~69s / 半血 ~47s / 1/4 血 ~37s；单场最多 5 次（含开场演示 1 次）；3 分钟决战通常 3~5 次
const BOSS_QTE = { maxPerFight: 5, minGapSec: 20, checkEverySec: 3.0, pBase: 0.07, pMax: 0.5, durSec: 6.2 };
function bossQteChance(hpFrac) {
  return Math.min(BOSS_QTE.pMax, Math.max(BOSS_QTE.pBase, BOSS_QTE.pBase / Math.max(0.05, hpFrac)));
}
function rollBossQte(now, force = false) {
  const boss = game.enemies.find((e) => e.kind === "boss" && e.hp > 0);
  if (!boss || game.gravityWell.active) return false;
  if (game.bossQteCount >= BOSS_QTE.maxPerFight) {
    game.nextBossQteAt = Number.POSITIVE_INFINITY;
    return false;
  }
  const hpFrac = Math.max(0, boss.hp / boss.maxHp);
  const p = bossQteChance(hpFrac);
  if (!force && Math.random() >= p) {
    game.nextBossQteAt = now + BOSS_QTE.checkEverySec;
    return false;
  }
  game.bossQteCount += 1;
  game.nextBossQteAt = now + BOSS_QTE.durSec + BOSS_QTE.minGapSec;
  performAgentAction({ name: "deploy_gravity_well", args: { duration: BOSS_QTE.durSec, qte: true } });
  appendAgentLog(`⚡ Fairy 投下引力球并标出金色协同 QTE 线！（本场第 ${game.bossQteCount}/${BOSS_QTE.maxPerFight} 次）`, "tool");
  perfMark("qte_deploy", { n: game.bossQteCount, hp: Math.round(hpFrac * 100), p: Math.round(p * 100), force });
  return true;
}

let currentBattleVoiceAudio = null;
function stopBattleVoice() {
  if (currentBattleVoiceAudio) {
    try {
      currentBattleVoiceAudio.pause();
      currentBattleVoiceAudio.currentTime = 0;
      currentBattleVoiceAudio.src = "";
    } catch (_) {}
    currentBattleVoiceAudio = null;
  }
}

function playBattleVoice(filename) {
  if (!audio.enabled || (game.state !== "playing" && game.state !== "forging") || !filename) return;
  stopBattleVoice();
  try {
    const a = new Audio(`./assets/youkai/voices/${filename}`);
    a.volume = 0.86;
    currentBattleVoiceAudio = a;
    a.onended = () => {
      if (currentBattleVoiceAudio === a) currentBattleVoiceAudio = null;
    };
    a.play().catch(() => {});
  } catch (_) {}
}

const CLEARED_STAGES_KEY = "fairy3d_cleared_stages";
const STAGE_CONFIG = {
  1: {
    id: 1,
    name: "新手校准",
    waves: 1,
    isTutorial: true,
    bossKind: null,
    shieldSteps: 0,
    allowedKinds: ["glitch", "tank"],
    waveQuotas: [0, 6],
    initialRoster: ["glitch", "tank"],
    forgeAfterWaves: [],
  },
  2: {
    id: 2,
    name: "中枢防线",
    waves: 3,
    isTutorial: false,
    bossKind: "mid_boss",
    shieldSteps: 2,
    allowedKinds: ["glitch", "tank", "insulator", "splitter"],
    waveQuotas: [0, 7, 9, 9],
    initialRoster: ["glitch", "tank", "glitch", "insulator", "glitch", "tank", "splitter"],
    forgeAfterWaves: [1, 2],
  },
  3: {
    id: 3,
    name: "终局裂隙",
    waves: 4,
    isTutorial: false,
    bossKind: "boss",
    shieldSteps: 3,
    allowedKinds: ["glitch", "tank", "insulator", "phase", "disruptor", "splitter"],
    waveQuotas: [0, 10, 12, 13, 6],
    initialRoster: ["glitch", "tank", "insulator", "phase", "splitter", "disruptor", "glitch", "tank", "insulator", "splitter"],
    forgeAfterWaves: [1, 2, 3],
  },
};
const YOUKAI_SHIELD_SEQS = [
  ["V", "W", "Z"],
  ["V", "Z", "W"],
  ["W", "V", "Z"],
  ["W", "Z", "V"],
  ["Z", "V", "W"],
  ["Z", "W", "V"],
];
function getStageConfig(stageId = game.stage) {
  return STAGE_CONFIG[stageId] || STAGE_CONFIG[3];
}
function loadClearedStages() {
  try {
    const raw = localStorage.getItem(CLEARED_STAGES_KEY);
    const arr = raw ? JSON.parse(raw) : [];
    return Array.isArray(arr) ? arr.filter((n) => [1, 2, 3].includes(Number(n))).map(Number) : [];
  } catch (_) {
    return [];
  }
}
function markStageCleared(stageId) {
  const s = Number(stageId);
  if (![1, 2, 3].includes(s)) return;
  try {
    const set = new Set(loadClearedStages());
    set.add(s);
    localStorage.setItem(CLEARED_STAGES_KEY, JSON.stringify([...set].sort()));
  } catch (_) {}
  syncStageSelectUI();
}
// 捏指大招防误触（不要求停顿，支持「捏住直接横拉」一气呵成）：
// - 锁定：捏指持续 PINCH_ARM_SEC 秒，且这段时间内 ≥ PINCH_ARM_RATIO 的帧识别为捏指（过滤普攻/画符时一闪而过的误判）
//   刚在画符（0.35s 内）或普攻（0.25s 内）时，锁定时长自动延长
// - 释放：锁定后，从捏指起点累计拖过 PINCH_FIRE_GESTURE 屏宽；松手补发门槛 PINCH_RELEASE_GESTURE
// - 鼠标右键是明确操作，按下即锁定
const PINCH_ARM_SEC = 0.16;
const PINCH_ARM_SEC_AFTER_ATTACK = 0.24;
const PINCH_ARM_SEC_AFTER_DRAW = 0.32;
const PINCH_ARM_RATIO = 0.7;
const PINCH_GRACE_SEC = 0.22;
const PINCH_FIRE_GESTURE = 0.18;
const PINCH_RELEASE_GESTURE = 0.14;
const PINCH_FIRE_MOUSE = 0.16;
const PINCH_RELEASE_MOUSE = 0.10;
function pinchFireRatio() { return game.controlMode === "mouse" ? PINCH_FIRE_MOUSE : PINCH_FIRE_GESTURE; }
function pinchReleaseRatio() { return game.controlMode === "mouse" ? PINCH_RELEASE_MOUSE : PINCH_RELEASE_GESTURE; }

function resetGame(startNow = true, opts = {}) {
  if (!startNow) stopWebcamHands();
  agentOrders.cancel();
  battleRun.reset();
  battleLook.reset();
  detachCaptionInput?.();
  cancelPendingInput();
  game.agentBusy = false;
  ui.agentLed?.classList.remove("thinking");
  const targetStage = [1, 2, 3].includes(Number(opts.stage)) ? Number(opts.stage) : game.stage || 1;
  game.stage = targetStage;
  const stageCfg = getStageConfig(targetStage);
  if (typeof prologue !== "undefined") prologue.cleanup();
  tutorial.cleanup();
  phase2Cutscene.reset();
  stopAllDialogueAudio();
  stopBattleVoice();
  for (const e of game.enemies) enemiesGroup.remove(e.mesh);
  clearParticles();
  for (const v of game.vfx3d) vfxGroup.remove(v.mesh);
  game.enemies = [];
  game.vfx3d = [];
  game.floatTexts = [];
  game.slashFx = [];
  game.lightningFx2D = [];
  game.drawStroke = [];
  game.trail = [];
  game.sealLastSeenAt = 0;
  game.pinchLastSeenAt = 0;
  game.lastNormalAttackAt = 0;
  game.fiveHold = 0;
  game.fiveCooldownUntil = 0;
  game.prevHandState = HAND_STATE.NONE;
  game.youkaiLowHpVoiced = false;
  game.cinematicToken += 1;
  game.pausedPrevState = null;
  game.pauseStartNow = 0;
  pausedMedia.length = 0;
  document.body.classList.remove("time-stopped");
  if (audio.ctx && audio.ctx.state === "suspended") audio.ctx.resume().catch(() => {});
  game.omen = null;
  game.bossDeath = null;
  game.nextBossQteAt = 0;
  game.bossQteCount = 0;
  game.endingKey = null;
  game.debateSeedFlags = [];
  game.symbiosisSeedReady = false;
  game.bossResonanceWindow = null;
  game.killedInResonanceWindow = false;
  if (ui.zzzTriptych) ui.zzzTriptych.classList.remove("synced");
  if (ui.cinematicFade) {
    ui.cinematicFade.style.transition = "none";
    ui.cinematicFade.style.opacity = "0";
    ui.cinematicFade.classList.remove("blocking");
  }
  if (ui.cinematicCaption) {
    ui.cinematicCaption.classList.add("hidden");
    ui.cinematicCaption.classList.remove("show");
  }
  stopCameraPreview();
  if (ui.settingsScreen) ui.settingsScreen.classList.add("hidden");
  if (ui.stageClearScreen) ui.stageClearScreen.classList.add("hidden");
  if (ui.endingScreen) ui.endingScreen.classList.add("hidden");
  if (ui.goScreen) ui.goScreen.classList.add("hidden");
  if (ui.forgeScreen) ui.forgeScreen.classList.add("hidden");
  if (ui.duelBanner) ui.duelBanner.classList.add("hidden");
  if (ui.stageSelectScreen) ui.stageSelectScreen.classList.add("hidden");
  if (ui.modeSelectScreen) ui.modeSelectScreen.classList.add("hidden");
  if (startNow) {
    setMenuMode(false);
    if (ui.titleScreen) ui.titleScreen.classList.add("hidden");
  } else if (!opts.keepMenu) {
    setMenuMode(false);
  }
  camera.position.copy(BASE_CAM_POS);
  camera.lookAt(BASE_CAM_LOOK);
  pylonStripMat.color.setHex(0x38bdf8);
  game.lockedSkills = {};
  game.youkaiSkill = {
    nextAt: 0,
    telegraph: null,
    cycleIdx: 0,
    siphon: { active: false, startAt: 0, until: 0, hits: 0 },
  };
  game.youkaiUlt = {
    charge: 0,
    phase2Rush: false,
    rushElapsed: 0,
    rushDur: 6.0,
    castCount: 0,
    pendingFireAt: 0,
  };
  youkaiSiphonGroup.visible = false;
  if (startNow) {
    bgm.play("normal", { ducked: false, fadeMs: 500 });
    if (!opts.skipStartVoice) battleRun.after(380, () => {
      if (game.state === "playing") playBattleVoice("fairy_battle_start.mp3");
    });
  } else if (!opts.keepMenu) {
    bgm.fadeOutStop(300);
  }

  game.state = startNow ? "playing" : "title";
  if (startNow) lastRenderedW = 0; // Redraw even if the new wave waits for input.
  game.hp = 100;
  game.shield = 0;
  game.mp = 100;
  game.sp = 0;
  game.score = 0;
  game.combo = 0;
  game.maxCombo = 0;
  game.wave = 1;
  game.waveKills = 0;
  game.waveNeed = stageCfg.waveQuotas[1] || 7;
  game.waveSpawned = 0;
  game.waveBossSpawned = false;
  const nowSec = performance.now() * 0.001;
  game.nextSpawnAt = nowSec + 0.9;
  game.nextAgentTickAt = nowSec + 5.0;
  game.totalKills = 0;
  game.spellsCast = 0;
  game.riftsUsed = 0;
  game.shake = 0;
  game.hitstop = 0;
  game.riftAnim.active = false;
  game.riftSecondary = null;
  riftUniforms.uOpen.value = 0;
  riftUniforms.uCharge.value = 0;

  // 重置蓝方改装、引力球、Boss 护盾、红方导演与遥测
  SKILLS = JSON.parse(JSON.stringify(BASE_SKILLS));
  game.upgradesUsed = 0;
  game.forgedSkills = [];
  game.forgedMods = {};
  game.mpPauseUntil = 0;
  game.pendingWavePlan = null;
  for (const id of ["card-V", "card-Z", "card-W", "card-O", "card-ULT"]) {
    const el = $(id);
    if (el) el.classList.remove("forged");
  }
  game.gravityWell.active = false;
  gravityWellGroup.visible = false;
  game.bossShield = { active: false, decrypted: false, decryptAt: 0, seq: ["V", "W"], step: 0, brokenUntil: 0 };
  game.director = {
    busy: false,
    roster: stageCfg.initialRoster.slice(),
    hpMult: 1.0,
    speedMult: 1.0,
    dmgMult: 1.0,
    affix: "none",
    duelUntil: 0,
  };
  game.lastDuel = null;
  game.telemetry = { spellCounts: { V: 0, Z: 0, W: 0, O: 0 }, hpAtStart: 100, waveStartAt: nowSec, riftsThisWave: 0 };
  game.fastClearStreak = 0;
  game.agentMemory = [];
  game.agentActionToastUntil = 0;
  game.runSpellCounts = { V: 0, Z: 0, W: 0, O: 0 };
  game.runAgentCalls = 0;
  game.runAgentTools = 0;
  game.tokenStats = {
    calls: 0,
    prompt: 0,
    completion: 0,
    total: 0,
    lastLatencyMs: 0,
    lastChannel: "-",
    lastSource: game.tokenStats?.lastSource || "local",
    lastModel: game.tokenStats?.lastModel || "local-tactical-v2",
    keySource: game.tokenStats?.keySource || "local",
  };
  game.lastTrace = { sense: "待命", thought: "-", tools: "-", feedback: "-" };
  try { game.playerProfile = localStorage.getItem("fairy3d_player_profile") || ""; } catch (_) {}
  if (ui.agentActionToast) ui.agentActionToast.classList.add("hidden");
  renderAgentInspector();
  refreshSkillCostUI();

  if (ui.titleScreen && !opts.keepMenu) ui.titleScreen.classList.toggle("hidden", startNow);
  if (ui.forgeScreen) ui.forgeScreen.classList.add("hidden");
  ui.duelBanner.classList.add("hidden");
  ui.goScreen.classList.add("hidden");
  if (ui.zzzDialogue) ui.zzzDialogue.classList.add("hidden");
  if (ui.endingScreen) ui.endingScreen.classList.add("hidden");
  game.youkaiTriggered = false;
  game.isFinalBossFight = false;
  if (startNow && game.playerProfile) {
    appendAgentLog(`🧠 已载入跨局记忆：${game.playerProfile}`, "sys");
  }
  if (startNow && !stageCfg.isTutorial && !opts.quiet) {
    const openerPlan = targetStage === 2
      ? {
          source: "local",
          next_wave: 1,
          affix_label: "第 2 关 · 先锋试探",
          detected_habit: "中枢防线 3 波",
          red_brief: "OVERLORD 已部署 4 类构装体试探中枢防线",
          blue_counter: "优先清理裂变晶核与绝缘甲虫，攒 MP 迎战领主",
          fairy_plan: "中路聚怪 + W1/W2 战后技能锻造",
        }
      : {
          source: "local",
          next_wave: 1,
          affix_label: "第 3 关 · 高压混编",
          detected_habit: "全 6 类构装体",
          red_brief: "全 6 类构装体投入裂隙，相位与干扰塔已上线",
          blue_counter: "优先拔除干扰塔，红框锁定瘫痪相位幽灵",
          fairy_plan: "全兵种协同应对 · 第 4 波终局对峙",
        };
    showDuelBanner(openerPlan, 4.4);
  }
  if (!opts.quiet) {
    showBanner(
      `第 ${stageCfg.id} 关 · ${stageCfg.name} · W1/${stageCfg.waves}`,
      stageCfg.id === 2
        ? `第 3 波迎战机械领主（2 步破盾） · ${getModeBal().label}模式`
        : `全 6 类构装体 · 第 4 波终局对峙（3 步破盾） · ${getModeBal().label}模式`,
      2.2
    );
  }
  if (startNow && !stageCfg.isTutorial) {
    updateBattleHud(nowSec);
    holdForHands();
  }
}

function showBanner(title, sub, dur = 2.1) {
  ui.spellTitle.textContent = title;
  ui.spellSub.textContent = sub;
  ui.spellBanner.classList.remove("hidden");
  game.bannerUntil = performance.now() * 0.001 + dur;
}

const skillFlashes = new WeakMap();
function flashCard(id) {
  const el = $(id);
  if (!el) return;
  const prev = skillFlashes.get(el);
  if (prev) {
    cancelAnimationFrame(prev.raf);
    clearTimeout(prev.hide);
  }
  const effect = { raf: 0, hide: 0 };
  skillFlashes.set(el, effect);
  el.classList.remove("flash");
  effect.raf = requestAnimationFrame(() => {
    effect.raf = requestAnimationFrame(() => {
      el.classList.add("flash");
      effect.hide = setTimeout(() => {
        el.classList.remove("flash");
        skillFlashes.delete(el);
      }, 480);
    });
  });
}

function addFloatText(sx, sy, text, color = "#67e8f9", size = 18) {
  game.floatTexts.push({ x: sx, y: sy, text, color, size, life: 0.9, maxLife: 0.9 });
}

// ==================== 3D 敌人与粒子工厂 ====================
// 全部碎屑粒子合并到一个 InstancedMesh（原来每个粒子一套 Mesh + 材质 = 一次 draw call，爆发时 200+ 次）
const PARTICLE_MAX = 900;
const particleGeo = new THREE.OctahedronGeometry(0.12, 0);
particleGeo.userData.shared = true;
const particleMesh = new THREE.InstancedMesh(
  particleGeo,
  new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }),
  PARTICLE_MAX
);
particleMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
particleMesh.setColorAt(0, new THREE.Color(0x000000));
particleMesh.instanceColor.setUsage(THREE.DynamicDrawUsage);
particleMesh.count = 0;
particleMesh.frustumCulled = false;
particleMesh.renderOrder = 5;
scene.add(particleMesh);
const _pMat = new THREE.Matrix4();
const _pQuat = new THREE.Quaternion();
const _pEuler = new THREE.Euler();
const _pScale = new THREE.Vector3();
const _pCol = new THREE.Color();

const particlesPool = createPool(() => ({
  pos: new THREE.Vector3(), vel: new THREE.Vector3(), col: new THREE.Color(),
  gravity: 0, floorY: undefined, life: 0, maxLife: 1, scale: 1, rx: 0, ry: 0,
}), PARTICLE_MAX);

function acquireParticle() {
  const particles = game.particles3d;
  if (particles.length >= PARTICLE_MAX) particlesPool.release(particles.shift());
  const p = particlesPool.acquire();
  p.rx = p.ry = 0;
  p.gravity = 0;
  p.floorY = undefined;
  particles.push(p);
  return p;
}

function clearParticles() {
  for (const p of game.particles3d) particlesPool.release(p);
  game.particles3d.length = 0;
  particleMesh.count = 0;
}

function spawnParticles3D(pos, colorHex, count = 18, speed = 8.5, scale = 1.0) {
  for (let i = 0; i < count; i++) {
    const theta = Math.random() * Math.PI * 2;
    const spd = speed * (0.35 + Math.random() * 0.85);
    const p = acquireParticle();
    p.pos.copy(pos);
    p.vel.set(Math.cos(theta) * spd, Math.sin(theta) * spd, (Math.random() - 0.25) * 4.5);
    p.col.setHex(colorHex);
    p.scale = scale * (0.5 + Math.random() * 0.9);
    p.life = 0.35 + Math.random() * 0.45;
    p.maxLife = 0.8;
  }
}

const groundSparkPalette = [0xff4500, 0xfb923c, 0xfde047, 0xf43f5e];
function spawnGroundSparks3D(pos, count = 7) {
  for (let i = 0; i < count; i++) {
    const ang = Math.random() * Math.PI * 2;
    const hSpd = 1.6 + Math.random() * 4.8;
    const p = acquireParticle();
    p.pos.set(pos.x + (Math.random() - 0.5) * 2.8, Math.max(0.14, pos.y + (Math.random() - 0.3) * 0.7),
      pos.z + (Math.random() - 0.5) * 1.9);
    p.vel.set(Math.cos(ang) * hSpd, 2.2 + Math.random() * 4.2, Math.sin(ang) * hSpd);
    p.col.setHex(groundSparkPalette[Math.floor(Math.random() * groundSparkPalette.length)]);
    p.scale = 0.45 + Math.random() * 0.75;
    p.gravity = 13.5;
    p.floorY = 0.08;
    p.life = 0.45 + Math.random() * 0.55;
    p.maxLife = 1.0;
  }
}

enemiesGroup.addEventListener("childremoved", (ev) => disposeOwnedTree(ev.child));
vfxGroup.addEventListener("childremoved", (ev) => {
  const mesh = ev.child;
  if (mesh.userData.releaseFx) mesh.userData.releaseFx(mesh);
  else disposeOwnedTree(mesh);
});

function runBlackFadeTransition(fadeOutMs, holdMs, fadeInMs, onDark) {
  const fadeEl = ui.cinematicFade;
  const tok = game.cinematicToken;
  if (!fadeEl) {
    if (typeof onDark === "function") onDark();
    return;
  }
  fadeEl.classList.add("blocking");
  fadeEl.style.transition = `opacity ${fadeOutMs}ms ease-in-out`;
  void fadeEl.offsetWidth;
  fadeEl.style.opacity = "1";
  setTimeout(() => {
    if (tok !== game.cinematicToken) return;
    if (typeof onDark === "function") {
      try { onDark(); } catch (_) {}
    }
    setTimeout(() => {
      if (tok !== game.cinematicToken) return;
      fadeEl.style.transition = `opacity ${fadeInMs}ms ease-in-out`;
      fadeEl.style.opacity = "0";
      setTimeout(() => {
        if (tok !== game.cinematicToken) return;
        fadeEl.classList.remove("blocking");
      }, fadeInMs + 40);
    }, holdMs);
  }, fadeOutMs + 20);
}

const ringFxGeo = new THREE.RingGeometry(0.88, 0.97, 64);
ringFxGeo.userData.shared = true;
const beamFxGeo = new THREE.CylinderGeometry(0.45, 1, 1, 10, 1, true);
beamFxGeo.userData.shared = true;

function makeTimedMeshPool(geometry, limit) {
  const pool = createPool(() => {
    const mesh = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({
      transparent: true, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, depthWrite: false,
    }));
    // One transparent pass suffices for thin additive rings.
    if (geometry === ringFxGeo) mesh.material.forceSinglePass = true;
    mesh.userData.releaseFx = pool.release;
    return mesh;
  }, limit, disposeOwnedTree);
  return pool;
}
const ringFxPool = makeTimedMeshPool(ringFxGeo, 24);
const beamFxPool = makeTimedMeshPool(beamFxGeo, 16);
const beamDirection = new THREE.Vector3();
const yAxis = new THREE.Vector3(0, 1, 0);

function spawnShockRing3D(pos, colorHex, maxScale = 7.0, dur = 0.48) {
  const mesh = ringFxPool.acquire();
  mesh.material.color.setHex(colorHex);
  mesh.material.opacity = 0.88;
  mesh.scale.setScalar(1);
  mesh.rotation.x = -Math.PI / 2;
  mesh.position.set(pos.x, 0.08, pos.z);
  vfxGroup.add(mesh);
  game.vfx3d.push({ kind: "ring", mesh, life: dur, maxLife: dur, maxScale });
}

function spawnBeam3D(p0, p1, colorHex = 0x38bdf8, radius = 0.16, dur = 0.34) {
  const dir = beamDirection.subVectors(p1, p0);
  const len = Math.max(0.1, dir.length());
  const mesh = beamFxPool.acquire();
  mesh.material.color.setHex(colorHex);
  mesh.material.opacity = 0.92;
  mesh.scale.set(radius, len, radius);
  mesh.position.copy(p0).addScaledVector(dir, 0.5);
  mesh.quaternion.setFromUnitVectors(yAxis, dir.normalize());
  vfxGroup.add(mesh);
  game.vfx3d.push({ kind: "beam", mesh, life: dur, maxLife: dur, radius, len });
}

const boltFxGeo = new THREE.CylinderGeometry(0.7, 1, 1, 6, 1, true);
boltFxGeo.userData.shared = true;
const boltSegs = 7;
const boltFxPool = createPool(() => {
  const mesh = new THREE.InstancedMesh(boltFxGeo, new THREE.MeshBasicMaterial({
    transparent: true, blending: THREE.AdditiveBlending, depthWrite: false,
  }), boltSegs);
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  mesh.frustumCulled = false;
  mesh.userData.releaseFx = boltFxPool.release;
  return mesh;
}, 18, (mesh) => {
  mesh.dispose();
  disposeOwnedTree(mesh);
});
const boltPoints = Array.from({ length: boltSegs + 1 }, () => new THREE.Vector3());
const boltQuat = new THREE.Quaternion();
const boltMid = new THREE.Vector3();
const boltScale = new THREE.Vector3();
const boltMatrix = new THREE.Matrix4();

function spawnLightning3D(p0, p1, colorHex = 0xfef08a, dur = 0.38, thickness = 0.085) {
  const bolt = boltFxPool.acquire();
  const boltMat = bolt.material;
  boltMat.color.setHex(colorHex);
  boltMat.opacity = 0.95;
  for (let i = 0; i <= boltSegs; i++) {
    const u = i / boltSegs;
    const jitter = i === 0 || i === boltSegs ? 0 : 0.85;
    boltPoints[i].set(
      THREE.MathUtils.lerp(p0.x, p1.x, u) + (Math.random() - 0.5) * jitter,
      THREE.MathUtils.lerp(p0.y, p1.y, u) + (Math.random() - 0.5) * jitter * 0.75 + Math.sin(u * Math.PI) * 0.6,
      THREE.MathUtils.lerp(p0.z, p1.z, u) + (Math.random() - 0.5) * jitter
    );
  }
  for (let i = 0; i < boltSegs; i++) {
    const from = boltPoints[i];
    const d = beamDirection.subVectors(boltPoints[i + 1], from);
    const len = Math.max(0.05, d.length());
    boltMid.copy(from).addScaledVector(d, 0.5);
    boltQuat.setFromUnitVectors(yAxis, d.normalize());
    boltScale.set(thickness, len, thickness);
    bolt.setMatrixAt(i, boltMatrix.compose(boltMid, boltQuat, boltScale));
  }
  bolt.instanceMatrix.needsUpdate = true;
  vfxGroup.add(bolt);
  game.vfx3d.push({ kind: "group_fade", mesh: bolt, mats: [boltMat], life: dur, maxLife: dur });
  game.lightningFx2D.push({
    p0: p0.clone(),
    p1: p1.clone(),
    color: colorHex === 0x38bdf8 ? "#67e8f9" : (colorHex === 0xff2a6d ? "#ff2a6d" : "#fef08a"),
    seed: Math.random() * 100,
    life: dur,
    maxLife: dur,
  });
}

// V 技能具象 3D 冰晶长枪（实体菱形冰矛高速穿刺飞向目标，命中时爆发地面冰刺丛林！）
function spawnIceLance3D(startPos, targetPos, onImpact = null) {
  const grp = new THREE.Group();
  const outerMat = new THREE.MeshStandardMaterial({
    color: 0xbae6fd,
    emissive: 0x38bdf8,
    emissiveIntensity: 1.5,
    metalness: 0.35,
    roughness: 0.12,
    transparent: true,
    opacity: 0.92,
  });
  const coreMat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.95 });
  const spear = new THREE.Mesh(new THREE.ConeGeometry(0.46, 3.6, 6), outerMat);
  const core = new THREE.Mesh(new THREE.ConeGeometry(0.20, 2.7, 5), coreMat);
  const finRing = new THREE.Mesh(
    new THREE.TorusGeometry(0.44, 0.05, 6, 6),
    new THREE.MeshBasicMaterial({ color: 0x67e8f9, transparent: true, opacity: 0.85 })
  );
  finRing.rotation.x = Math.PI / 2;
  finRing.position.y = -1.1;
  grp.add(spear, core, finRing);

  const dir = new THREE.Vector3().subVectors(targetPos, startPos).normalize();
  grp.position.copy(startPos);
  grp.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);
  vfxGroup.add(grp);
  game.vfx3d.push({
    kind: "projectile",
    mesh: grp,
    start: startPos.clone(),
    end: targetPos.clone(),
    trailColor: 0x67e8f9,
    life: 0.24,
    maxLife: 0.24,
    onImpact,
  });
}

// Keep the entire crystal cluster together. Its shard matrices change only on spawn.
const spikeTransform = new THREE.Object3D();
const frostPool = createPool(() => {
  const group = new THREE.Group();
  const spikes = new THREE.InstancedMesh(new THREE.ConeGeometry(1, 1, 6), new THREE.MeshStandardMaterial({
    color: 0xc6eeff, emissive: 0x036da0, emissiveIntensity: 0.78, metalness: 0.25,
    roughness: 0.17, flatShading: true, transparent: true,
  }), 8);
  const sigil = new THREE.Mesh(new THREE.RingGeometry(0.45, 0.56, 6),
    new THREE.MeshBasicMaterial({ color: 0x67e8f9, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }));
  sigil.rotation.x = -Math.PI / 2;
  sigil.position.y = 0.08;
  group.add(spikes, sigil);
  group.userData.releaseFx = frostPool.release;
  return group;
}, 4, group => {
  group.children[0].dispose();
  disposeOwnedTree(group);
});

function spawnIceSpikes3D(centerPos, radius = 5.5) {
  const group = frostPool.acquire();
  const [spikes, sigil] = group.children;
  group.position.set(centerPos.x, 0.02, centerPos.z);
  group.scale.set(1, 0.15, 1);
  sigil.scale.setScalar(radius);
  spikes.material.opacity = sigil.material.opacity = 0.90;
  const t = spikeTransform;
  for (let i = 0; i < 8; i++) {
    const a = i ? ((i - 1) / 7) * Math.PI * 2 + Math.random() * 0.25 : 0;
    const dist = i ? 1.4 + Math.random() * Math.min(3.6, radius * 0.45) : 0;
    const height = i ? 2.0 + Math.random() * 2.1 : 4.4;
    const width = i ? 0.36 + Math.random() * 0.24 : 0.75;
    t.position.set(Math.cos(a) * dist, height * 0.44, Math.sin(a) * dist);
    t.scale.set(width, height, width);
    t.rotation.set(Math.sin(a) * 0.34, 0, i ? -Math.cos(a) * 0.34 : 0);
    t.updateMatrix();
    spikes.setMatrixAt(i, t.matrix);
  }
  spikes.instanceMatrix.needsUpdate = true;
  spikes.computeBoundingSphere();
  vfxGroup.add(group);
  game.vfx3d.push({ kind: "ice_cluster", mesh: group, mats: [spikes.material, sigil.material], life: 1.25, maxLife: 1.25 });
}

// Z 技能具象 3D 巨型烈焰火球（高耗高伤单发火球精准陨落 -> 炸出熔岩焦坑与半球火浪冲击波！）
function spawnMeteor3D(targetPos, blastRadius = 4.6, scaleMult = 1.38) {
  const skyStart = new THREE.Vector3(targetPos.x + 4.4, 21.0, targetPos.z - 4.0);
  const groundHit = new THREE.Vector3(targetPos.x, 0.35, targetPos.z);

  const grp = new THREE.Group();
  grp.scale.setScalar(scaleMult);
  const rock = new THREE.Mesh(
    new THREE.DodecahedronGeometry(1.15, 1),
    new THREE.MeshStandardMaterial({ color: 0x29150b, emissive: 0xea580c, emissiveIntensity: 1.4, roughness: 0.65, metalness: 0.3 })
  );
  const magmaCrust = new THREE.Mesh(
    new THREE.DodecahedronGeometry(1.22, 1),
    new THREE.MeshBasicMaterial({ color: 0xfde047, wireframe: true, transparent: true, opacity: 0.85 })
  );
  const fireShell = new THREE.Mesh(
    new THREE.SphereGeometry(1.55, 16, 14),
    new THREE.MeshBasicMaterial({ color: 0xf97316, transparent: true, opacity: 0.42, blending: THREE.AdditiveBlending, depthWrite: false })
  );
  const tail = new THREE.Mesh(
    new THREE.ConeGeometry(1.35, 6.2, 12, 1, true),
    new THREE.MeshBasicMaterial({ color: 0xfb923c, transparent: true, opacity: 0.45, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, depthWrite: false })
  );
  tail.material.forceSinglePass = true;
  tail.position.y = 3.2;
  grp.add(rock, magmaCrust, fireShell, tail);

  const fallDir = new THREE.Vector3().subVectors(groundHit, skyStart).normalize();
  grp.position.copy(skyStart);
  grp.quaternion.setFromUnitVectors(new THREE.Vector3(0, -1, 0), fallDir);
  vfxGroup.add(grp);

  game.vfx3d.push({
    kind: "projectile",
    mesh: grp,
    start: skyStart,
    end: groundHit,
    spin: true,
    trailColor: 0xfb923c,
    life: 0.34,
    maxLife: 0.34,
    onImpact: () => {
      // 陨石砸地：熔岩焦坑 + 炽烈半球冲击穹顶 + 双层地面火环 + 飞溅熔岩碎块
      const craterGrp = new THREE.Group();
      craterGrp.position.set(groundHit.x, 0.05, groundHit.z);
      const lavaDisc = new THREE.Mesh(
        new THREE.CircleGeometry(blastRadius * 0.48, 28),
        new THREE.MeshBasicMaterial({ color: 0xea580c, transparent: true, opacity: 0.72, blending: THREE.AdditiveBlending, depthWrite: false })
      );
      lavaDisc.rotation.x = -Math.PI / 2;
      const lavaRim = new THREE.Mesh(
        new THREE.RingGeometry(blastRadius * 0.44, blastRadius * 0.56, 28),
        new THREE.MeshBasicMaterial({ color: 0xfde047, side: THREE.DoubleSide, transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending, depthWrite: false })
      );
      lavaRim.rotation.x = -Math.PI / 2;
      lavaRim.position.y = 0.03;
      craterGrp.add(lavaDisc, lavaRim);
      vfxGroup.add(craterGrp);
      game.vfx3d.push({ kind: "group_fade", mesh: craterGrp, mats: [lavaDisc.material, lavaRim.material], life: 1.45, maxLife: 1.45 });

      const domeMat = new THREE.MeshBasicMaterial({ color: 0xfb923c, transparent: true, opacity: 0.65, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, depthWrite: false });
      const dome = new THREE.Mesh(new THREE.SphereGeometry(1.0, 20, 14, 0, Math.PI * 2, 0, Math.PI * 0.5), domeMat);
      domeMat.forceSinglePass = true;
      dome.position.set(groundHit.x, 0.05, groundHit.z);
      vfxGroup.add(dome);
      game.vfx3d.push({ kind: "ring", mesh: dome, life: 0.44, maxLife: 0.44, maxScale: blastRadius * 0.92 });

      spawnShockRing3D(groundHit, 0xfb923c, blastRadius + 2.2, 0.54);
      spawnShockRing3D(groundHit, 0xfde047, blastRadius * 0.85, 0.38);
      spawnParticles3D(groundHit, 0xfb923c, 36, 13.5, 1.35);
      spawnParticles3D(groundHit, 0xfde047, 18, 10.0, 0.95);
      game.shake = Math.max(game.shake, 0.88);
    },
  });
}

// O 五指护盾具象 3D 六棱能量壁垒
const barrierPool = createPool(() => {
  const mesh = new THREE.InstancedMesh(new THREE.RingGeometry(0.79, 0.89, 6),
    new THREE.MeshBasicMaterial({ color: 0x34d399, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }), 5);
  const matrix = new THREE.Matrix4();
  for (let i = -2; i <= 2; i++) {
    matrix.makeRotationY(-i * 0.22).setPosition(i * 1.45, Math.abs(i) === 1 ? 0.55 : 0, Math.abs(i) * 0.38);
    mesh.setMatrixAt(i + 2, matrix);
  }
  mesh.position.set(CORE_POS.x, 1.6, CORE_POS.z - 2.3);
  mesh.userData.releaseFx = barrierPool.release;
  return mesh;
}, 3, mesh => {
  mesh.dispose();
  disposeOwnedTree(mesh);
});

function spawnHexBarrier3D() {
  const mesh = barrierPool.acquire();
  mesh.material.opacity = 0.88;
  vfxGroup.add(mesh);
  game.vfx3d.push({ kind: "group_fade", mesh, mats: [mesh.material], life: 1.05, maxLife: 1.05 });
}

function addEnemyGroundAnchor(grp, hoverY, ringColor, ringRadius) {
  const ring = new THREE.Mesh(
    new THREE.RingGeometry(ringRadius * 0.78, ringRadius, 32),
    new THREE.MeshBasicMaterial({
      color: ringColor,
      side: THREE.DoubleSide, forceSinglePass: true,
      transparent: true,
      opacity: 0.55,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    })
  );
  ring.rotation.x = -Math.PI / 2;
  ring.position.y = -hoverY + 0.05;
  grp.add(ring);

  const tetherGeo = new THREE.BufferGeometry().setFromPoints([
    new THREE.Vector3(0, -hoverY + 0.07, 0),
    new THREE.Vector3(0, -0.35, 0),
  ]);
  const tether = new THREE.Line(
    tetherGeo,
    new THREE.LineBasicMaterial({ color: ringColor, transparent: true, opacity: 0.28 })
  );
  grp.add(tether);
  return ring;
}

const DISRUPTOR_GYRO_GEO_A = new THREE.TorusGeometry(1.58, 0.042, 8, 36);
const DISRUPTOR_GYRO_GEO_B = new THREE.TorusGeometry(1.26, 0.036, 8, 32);
const DISRUPTOR_GYRO_MAT_A = new THREE.MeshBasicMaterial({ color: 0xe879f9, transparent: true, opacity: 0.78 });
const DISRUPTOR_GYRO_MAT_B = new THREE.MeshBasicMaterial({ color: 0xa855f7, transparent: true, opacity: 0.72 });
for (const shared of [DISRUPTOR_GYRO_GEO_A, DISRUPTOR_GYRO_GEO_B, DISRUPTOR_GYRO_MAT_A, DISRUPTOR_GYRO_MAT_B]) {
  shared.userData.shared = true;
}

function spawnEnemy(kind, customPos = null) {
  const isBossKind = kind === "boss" || kind === "mid_boss";
  const hoverY = isBossKind ? 4.4 : (kind === "tank" ? 1.52 : (kind === "mini_glitch" ? 1.15 : 1.55));
  let pos;
  if (customPos) {
    pos = customPos.clone();
    pos.y = hoverY;
  } else if (isBossKind) {
    pos = new THREE.Vector3(0, hoverY, -23.5);
  } else {
    const laneX = (Math.random() - 0.5) * 21.5;
    const spawnZ = -23.5 - Math.random() * 5.5;
    pos = new THREE.Vector3(laneX, hoverY, spawnZ);
  }

  const grp = new THREE.Group();
  grp.position.copy(pos);
  const visualRoot = new THREE.Group();
  grp.add(visualRoot);

  let uniforms = null;
  let hp, radius, speed, scoreVal, spGain, dmg;
  let ringColor = 0x38bdf8;
  const spawnNow = performance.now() * 0.001;
  let extra = {
    armorBroken: false,
    nextBlinkAt: spawnNow + 3.8,
    shieldRing: null,
    isMini: false,
    hoverY,
    visualRoot,
    spriteMesh: null,
    swaySeed: Math.random() * 6.28,
    spawnAt: spawnNow,
    animTime: Math.random() * 6.28,
    hitRecoil: 0,
    hitTiltSign: 1,
    lastPulseAt: spawnNow,
    lastStepIdx: -1,
    nextGlitchAt: spawnNow + 1.1 + Math.random() * 1.4,
    glitchUntil: 0,
    glitchOffX: 0,
    lastDashAt: spawnNow,
    lastSparkAt: spawnNow,
    gyroA: null,
    gyroB: null,
  };

  const hm = game.director.hpMult || 1.0;
  const sm = (game.director.speedMult || 1.0) * 1.32;
  const dm = game.director.dmgMult || 1.0;

  if (kind === "mid_boss") {
    // 第 3 轮中段首领：最初的经典 OVERLORD 机械领主 Boss（enemy_boss.svg）
    hp = Math.round((340 + game.wave * 40) * hm);
    radius = 2.45;
    speed = 0.78 * sm;
    scoreVal = 1200;
    spGain = 30;
    dmg = Math.round(18 * dm);
    ringColor = 0xf59e0b;
    uniforms = { uMap: { value: midBossTex }, uHitFlash: { value: 0 }, uFrozen: { value: 0 } };
    const sp = new THREE.Mesh(
      new THREE.PlaneGeometry(5.2, 5.2),
      new THREE.ShaderMaterial({ vertexShader: DARK_SPRITE_VERT, fragmentShader: DARK_SPRITE_FRAG, uniforms, transparent: true, depthWrite: false })
    );
    sp.position.z = 0.25;
    visualRoot.add(sp);
    extra.spriteMesh = sp;

    const yOuterGear = new THREE.Mesh(
      new THREE.TorusGeometry(2.75, 0.08, 12, 64),
      new THREE.MeshStandardMaterial({ color: 0xf59e0b, emissive: 0xea580c, emissiveIntensity: 1.05, metalness: 0.85, roughness: 0.2 })
    );
    yOuterGear.position.z = 0.18;
    visualRoot.add(yOuterGear);

    const yInnerGear = new THREE.Mesh(
      new THREE.TorusGeometry(2.05, 0.055, 10, 48),
      new THREE.MeshStandardMaterial({ color: 0xf43f5e, emissive: 0xe11d48, emissiveIntensity: 0.95, metalness: 0.75, roughness: 0.25 })
    );
    yInnerGear.position.z = 0.34;
    visualRoot.add(yInnerGear);
    extra.yOuterGear = yOuterGear;
    extra.yInnerGear = yInnerGear;

    const shieldRing = new THREE.Mesh(
      new THREE.TorusGeometry(3.35, 0.085, 10, 48),
      new THREE.MeshBasicMaterial({ color: 0xfde047, transparent: true, opacity: 0.68 })
    );
    shieldRing.position.z = 0.4;
    visualRoot.add(shieldRing);
    extra.shieldRing = shieldRing;

    const pairs = [["V", "W"], ["V", "Z"], ["W", "Z"]];
    const pick = pairs[Math.floor(Math.random() * pairs.length)];
    const nowSec = performance.now() * 0.001;
    game.bossShield = { active: true, decrypted: false, decryptAt: nowSec + 1.6, seq: pick, step: 0, brokenUntil: 0 };
    showBanner("⚠ 第 2 关首领 · OVERLORD 领主降临", "击碎 2 步加密护盾并击败机械领主！", 2.6);
    appendAgentLog("🔐 第 2 关机械领主展开 2 步加密护盾！Fairy 正在紧急破译…", "tool");
    playBattleVoice("fairy_wave3_midboss.mp3");
  } else if (kind === "boss") {
    hp = Math.round((860 + game.wave * 75) * hm);
    radius = 2.65;
    speed = 0.72 * sm;
    scoreVal = 2000;
    spGain = 35;
    dmg = Math.round(22 * dm);
    ringColor = 0xff2a6d;
    uniforms = { uMap: { value: youkaiBossTex }, uHitFlash: { value: 0 }, uFrozen: { value: 0 }, uDeadDim: { value: 0 } };
    const disc = new THREE.Mesh(
      new THREE.PlaneGeometry(5.2, 5.2),
      new THREE.ShaderMaterial({ vertexShader: DARK_SPRITE_VERT, fragmentShader: YOUKAI_ORB_FRAG, uniforms, transparent: true, depthWrite: false })
    );
    disc.position.z = 0.28;
    visualRoot.add(disc);
    extra.discMesh = disc;
    extra.spriteMesh = disc;

    const yOuterGear = new THREE.Mesh(
      new THREE.TorusGeometry(2.85, 0.085, 12, 64),
      new THREE.MeshStandardMaterial({ color: 0xf43f5e, emissive: 0xff2a6d, emissiveIntensity: 1.65, metalness: 0.82, roughness: 0.18 })
    );
    yOuterGear.position.z = 0.22;
    visualRoot.add(yOuterGear);

    const crownGroup = new THREE.Group();
    crownGroup.position.z = 0.3;
    const bladeMat = new THREE.MeshStandardMaterial({ color: 0xff2e7a, emissive: 0xe11d48, emissiveIntensity: 1.45, metalness: 0.65, roughness: 0.2 });
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      const blade = new THREE.Mesh(new THREE.ConeGeometry(0.26, 0.88, 4), bladeMat);
      blade.position.set(Math.cos(a) * 3.15, Math.sin(a) * 3.15, 0);
      blade.rotation.z = a - Math.PI / 2;
      crownGroup.add(blade);
    }
    visualRoot.add(crownGroup);
    extra.yOuterGear = yOuterGear;
    extra.yInnerGear = null;
    extra.crownGroup = crownGroup;

    const shieldRing = new THREE.Mesh(
      new THREE.TorusGeometry(3.6, 0.095, 10, 48),
      new THREE.MeshBasicMaterial({ color: 0xfde047, transparent: true, opacity: 0.92 })
    );
    shieldRing.position.z = 0.42;
    shieldRing.visible = false;
    visualRoot.add(shieldRing);
    extra.shieldRing = shieldRing;
    extra.halfHpShieldTriggered = false;

    game.bossShield = { active: false, decrypted: false, decryptAt: 0, seq: ["V", "W", "Z"], step: 0, brokenUntil: 0 };
    perfMark("boss_spawn", { kind: "youkai", hp });
    appendAgentLog("⚔ YouKai 正式迎战！半血（50%）时将展开 3 步 90% 加密免伤盾。", "tool");
  } else if (kind === "tank") {
    hp = Math.round((74 + game.wave * 10) * hm);
    radius = 1.45;
    speed = (1.02 + game.wave * 0.04) * sm;
    scoreVal = 240;
    spGain = 17;
    dmg = Math.round(12 * dm);
    ringColor = 0xfb923c;
    uniforms = { uMap: { value: tankTex }, uHitFlash: { value: 0 }, uFrozen: { value: 0 } };
    const sp = new THREE.Mesh(
      new THREE.PlaneGeometry(3.65, 3.65),
      new THREE.ShaderMaterial({ vertexShader: DARK_SPRITE_VERT, fragmentShader: DARK_SPRITE_FRAG, uniforms, transparent: true, depthWrite: false })
    );
    visualRoot.add(sp);
    extra.spriteMesh = sp;
  } else if (kind === "insulator") {
    hp = Math.round((56 + game.wave * 8) * hm);
    radius = 1.3;
    speed = (1.32 + game.wave * 0.05) * sm;
    scoreVal = 220;
    spGain = 15;
    dmg = Math.round(10 * dm);
    ringColor = 0x818cf8;
    uniforms = { uMap: { value: insulatorTex }, uHitFlash: { value: 0 }, uFrozen: { value: 0 } };
    const sp = new THREE.Mesh(
      new THREE.PlaneGeometry(3.25, 3.25),
      new THREE.ShaderMaterial({ vertexShader: DARK_SPRITE_VERT, fragmentShader: DARK_SPRITE_FRAG, uniforms, transparent: true, depthWrite: false })
    );
    const shell = new THREE.Mesh(
      new THREE.TorusGeometry(1.45, 0.06, 8, 6),
      new THREE.MeshBasicMaterial({ color: 0x818cf8 })
    );
    shell.position.z = 0.14;
    shell.rotation.x = 0.52;
    visualRoot.add(sp, shell);
    extra.shieldRing = shell;
    extra.spriteMesh = sp;
  } else if (kind === "phase") {
    hp = Math.round((34 + game.wave * 5) * hm);
    radius = 1.18;
    speed = (1.72 + game.wave * 0.06) * sm;
    scoreVal = 210;
    spGain = 14;
    dmg = Math.round(9 * dm);
    ringColor = 0xc084fc;
    uniforms = { uMap: { value: phaseTex }, uHitFlash: { value: 0 }, uFrozen: { value: 0 } };
    const sp = new THREE.Mesh(
      new THREE.PlaneGeometry(3.15, 3.15),
      new THREE.ShaderMaterial({ vertexShader: DARK_SPRITE_VERT, fragmentShader: DARK_SPRITE_FRAG, uniforms, transparent: true, depthWrite: false })
    );
    visualRoot.add(sp);
    extra.spriteMesh = sp;
  } else if (kind === "disruptor") {
    hp = 18;
    radius = 1.18;
    speed = 0.88 * sm;
    scoreVal = 260;
    spGain = 16;
    dmg = Math.round(8 * dm);
    ringColor = 0xe879f9;
    uniforms = { uMap: { value: disruptorTex }, uHitFlash: { value: 0 }, uFrozen: { value: 0 } };
    const sp = new THREE.Mesh(
      new THREE.PlaneGeometry(3.05, 3.05),
      new THREE.ShaderMaterial({ vertexShader: DARK_SPRITE_VERT, fragmentShader: DARK_SPRITE_FRAG, uniforms, transparent: true, depthWrite: false })
    );
    const gyroA = new THREE.Mesh(DISRUPTOR_GYRO_GEO_A, DISRUPTOR_GYRO_MAT_A);
    gyroA.rotation.x = 1.05;
    const gyroB = new THREE.Mesh(DISRUPTOR_GYRO_GEO_B, DISRUPTOR_GYRO_MAT_B);
    gyroB.rotation.set(-1.05, 0.6, 0);
    visualRoot.add(sp, gyroA, gyroB);
    extra.gyroA = gyroA;
    extra.gyroB = gyroB;
    extra.spriteMesh = sp;
  } else if (kind === "splitter") {
    hp = Math.round((46 + game.wave * 6) * hm);
    radius = 1.25;
    speed = (1.38 + game.wave * 0.05) * sm;
    scoreVal = 230;
    spGain = 13;
    dmg = Math.round(10 * dm);
    ringColor = 0xf59e0b;
    uniforms = { uMap: { value: splitterTex }, uHitFlash: { value: 0 }, uFrozen: { value: 0 } };
    const sp = new THREE.Mesh(
      new THREE.PlaneGeometry(3.35, 3.35),
      new THREE.ShaderMaterial({ vertexShader: DARK_SPRITE_VERT, fragmentShader: DARK_SPRITE_FRAG, uniforms, transparent: true, depthWrite: false })
    );
    visualRoot.add(sp);
    extra.spriteMesh = sp;
  } else if (kind === "mini_glitch") {
    hp = 10;
    radius = 0.78;
    speed = 2.05 * sm;
    scoreVal = 60;
    spGain = 5;
    dmg = 5;
    ringColor = 0xf43f5e;
    extra.isMini = true;
    uniforms = { uMap: { value: glitchTex }, uHitFlash: { value: 0 }, uFrozen: { value: 0 } };
    const sp = new THREE.Mesh(
      new THREE.PlaneGeometry(1.75, 1.75),
      new THREE.ShaderMaterial({ vertexShader: DARK_SPRITE_VERT, fragmentShader: DARK_SPRITE_FRAG, uniforms, transparent: true, depthWrite: false })
    );
    visualRoot.add(sp);
    extra.spriteMesh = sp;
  } else {
    hp = Math.round((22 + game.wave * 3) * hm);
    radius = 1.0;
    speed = (1.82 + game.wave * 0.07) * sm;
    scoreVal = 100;
    spGain = 10;
    dmg = Math.round(7 * dm);
    ringColor = 0xff2a6d;
    uniforms = { uMap: { value: glitchTex }, uHitFlash: { value: 0 }, uFrozen: { value: 0 } };
    const sp = new THREE.Mesh(
      new THREE.PlaneGeometry(2.5, 2.5),
      new THREE.ShaderMaterial({ vertexShader: DARK_SPRITE_VERT, fragmentShader: DARK_SPRITE_FRAG, uniforms, transparent: true, depthWrite: false })
    );
    visualRoot.add(sp);
    extra.spriteMesh = sp;
  }

  extra.groundRing = addEnemyGroundAnchor(grp, hoverY, ringColor, (kind === "boss" || kind === "mid_boss") ? 3.2 : radius * 1.05);
  visualRoot.scale.setScalar(0.05);
  visualRoot.lookAt(camera.position);
  if (!isBossKind) {
    spawnShockRing3D(pos, ringColor, radius * 2.1, 0.35);
  }
  enemiesGroup.add(grp);
  perfMark("enemy_spawn", { kind });
  game.enemies.push({
    kind, mesh: grp, uniforms, hp, maxHp: hp, radius, speed,
    scoreVal, spGain, dmg, hitFlash: 0, frozenUntil: 0, markedUntil: 0,
    pushVel: new THREE.Vector3(), ...extra,
  });
}

function enterBossResonanceWindow(boss, now) {
  if (!boss || !game.isFinalBossFight || !game.symbiosisSeedReady || boss.resonanceWindowTriggered) return false;
  if (!boss.halfHpShieldTriggered || game.bossShield.active || phase2Cutscene.isActive()) return false;
  const frac = boss.hp / Math.max(1, boss.maxHp);
  if (frac > 0.24) return false;
  if (boss.hp <= 0) boss.hp = boss.maxHp * 0.20;
  boss.hp = Math.max(1, Math.min(boss.maxHp * 0.24, boss.hp));
  boss.resonanceWindowTriggered = true;
  game.bossResonanceWindow = {
    active: true,
    startAt: now,
    graceUntil: now + 1.8,
    until: now + 12.0,
    hoverCharge: 0,
    resolved: false,
    boss,
  };
  game.youkaiSkill.telegraph = null;
  game.youkaiSkill.siphon.active = false;
  game.youkaiSkill.nextAt = now + 13.0;
  if (game.youkaiUlt) {
    game.youkaiUlt.phase2Rush = false;
    game.youkaiUlt.rushElapsed = 0;
    game.youkaiUlt.cooldownUntil = 0;
    game.youkaiUlt.pendingFireAt = 0;
    game.youkaiUlt.charge = 0;
  }
  game.lockedSkills = {};
  game.gravityWell.active = false;
  gravityWellGroup.visible = false;
  youkaiSiphonGroup.visible = true;
  siphonRing1.material.color.setHex(0x38bdf8);
  siphonRing2.material.color.setHex(0xfde047);
  siphonHalo.material.color.setHex(0xe879f9);
  pylonStripMat.color.setHex(0xe879f9);
  bgm.setDucked(true, 350);
  playBattleVoice("p_b_combat_window.mp3");
  showBanner("⚠ 底层频段反转 · 核心防壁已撤除", "继续攻击即可斩灭目标 · 或展开五指护盾 / 沿紫金线接驳数据流", 4.0);
  appendAgentLog("⚠ YouKai 撤下最后防线，紫金信号正在反向回传。", "tool");
  perfMark("boss_resonance_window", { hp: Math.round((boss.hp / boss.maxHp) * 100) });
  return true;
}

function getResonanceBridgeLine() {
  const win = game.bossResonanceWindow;
  if (!win?.active || !win.boss) return null;
  const bossScr = worldToScreen(win.boss.mesh.position);
  const coreScr = worldToScreen(CORE_POS);
  return { bossScr, coreScr, midX: (bossScr.x + coreScr.x) * 0.5, midY: (bossScr.y + coreScr.y) * 0.5 };
}

function checkStrokeMatchesResonanceLine(pts) {
  const line = getResonanceBridgeLine();
  if (!line || !pts || pts.length < 2) return false;
  const dx = line.coreScr.x - line.bossScr.x;
  const dy = line.coreScr.y - line.bossScr.y;
  const len = Math.max(1, Math.hypot(dx, dy));
  const ux = dx / len;
  const uy = dy / len;
  const nx = -uy;
  const ny = ux;
  const a = pts[0];
  const b = pts[pts.length - 1];
  const sdx = b.x - a.x;
  const sdy = b.y - a.y;
  const slen = Math.max(1, Math.hypot(sdx, sdy));
  const parallel = Math.abs((sdx / slen) * ux + (sdy / slen) * uy);
  const midX = (a.x + b.x) * 0.5;
  const midY = (a.y + b.y) * 0.5;
  const distance = Math.abs((midX - line.bossScr.x) * nx + (midY - line.bossScr.y) * ny);
  if (parallel >= 0.84 && distance <= 58) return true;
  let near = 0;
  for (const p of pts) {
    const d = Math.abs((p.x - line.bossScr.x) * nx + (p.y - line.bossScr.y) * ny);
    if (d <= 48) near += 1;
  }
  return near / pts.length >= 0.65;
}

function triggerResonanceBridgeSuccess(boss = game.bossResonanceWindow?.boss) {
  const win = game.bossResonanceWindow;
  if (!win?.active || win.resolved || !boss || performance.now() * 0.001 > win.until) return false;
  game.bossResonanceWindow = { ...win, active: false, resolved: true };
  game.state = "dialogue";
  game.youkaiSkill.telegraph = null;
  game.youkaiSkill.siphon.active = false;
  youkaiSiphonGroup.visible = false;
  game.gravityWell.active = false;
  gravityWellGroup.visible = false;
  boss.hp = Math.max(1, boss.hp);
  boss.frozenUntil = performance.now() * 0.001 + 2.4;
  const line = getResonanceBridgeLine() || { bossScr: worldToScreen(boss.mesh.position), coreScr: worldToScreen(CORE_POS) };
  spawnBeam3D(boss.mesh.position, CORE_POS, 0x38bdf8, 0.62, 1.35);
  spawnBeam3D(CORE_POS, boss.mesh.position, 0xe879f9, 0.46, 1.35);
  spawnShockRing3D(CORE_POS, 0xfde047, 9.5, 0.72);
  spawnShockRing3D(boss.mesh.position, 0xe879f9, 7.2, 0.72);
  spawnParticles3D(boss.mesh.position, 0xfde047, 58, 14.0, 1.5);
  game.shake = Math.max(game.shake, 0.9);
  addFloatText((line.midX || window.innerWidth * 0.5), (line.midY || window.innerHeight * 0.5) - 40, "双向接驳", "#fde047", 24);
  showBanner("紫金回传 · 协议接驳", "数据流已被护盾接住，双方核心正在重新分区", 2.0);
  perfMark("boss_resonance_success");
  const tok = game.cinematicToken;
  setTimeout(() => {
    if (tok !== game.cinematicToken) return;
    runBlackFadeTransition(850, 280, 750, () => {
      if (tok !== game.cinematicToken) return;
      enemiesGroup.remove(boss.mesh);
      game.enemies = [];
      playYoukaiEndingCutscene("ending_3_hidden_symbiosis");
    });
  }, 1400);
  return true;
}

function updateBossResonanceWindow(now, dt) {
  const win = game.bossResonanceWindow;
  if (!win?.active || !win.boss) return;
  if (now >= win.until) {
    win.active = false;
    youkaiSiphonGroup.visible = false;
    pylonStripMat.color.setHex(0xff2a6d);
    bgm.setDucked(false, 350);
    playBattleVoice("p_b_combat_timeout.mp3");
    showBanner("回传窗口关闭", "YouKai 恢复红方攻势，继续战斗", 2.2);
    appendAgentLog("回传窗口已关闭，红方攻势恢复。", "sys");
    perfMark("boss_resonance_timeout");
    return;
  }
  const boss = win.boss;
  const target = new THREE.Vector3(0, 4.4, -14.0);
  boss.mesh.position.lerp(target, Math.min(1, dt * 1.8));
  boss.frozenUntil = Math.max(boss.frozenUntil || 0, now + 0.08);
  youkaiSiphonGroup.position.copy(boss.mesh.position).add(new THREE.Vector3(0, 0.15, 2.8));
  siphonRing1.rotation.z = now * 3.8;
  siphonRing2.rotation.z = -now * 2.8;
  siphonHalo.lookAt(camera.position);
  youkaiSiphonGroup.scale.setScalar(0.95 + Math.sin(now * 8) * 0.08);
  pylonStripMat.color.setHex(Math.sin(now * 4.2) > 0 ? 0x38bdf8 : 0xe879f9);
  if (Math.random() < 0.32) spawnParticles3D(boss.mesh.position, Math.random() < 0.5 ? 0x38bdf8 : 0xfde047, 2, 6.5, 0.65);
}

function damageEnemy(e, dmg, source = "sword", pushForce = 0, spellGlyph = null) {
  const nowSec = performance.now() * 0.001;
  let mult = nowSec < (e.markedUntil || 0) ? 2.0 : 1.0;

  // Boss 加密绝对护盾：YouKai 护盾减伤 90%（mid_boss 85%），破盾眩晕期间 2.0x 易伤
  if (e.kind === "boss" || e.kind === "mid_boss") {
    if (game.bossShield.active) {
      const dr = e.kind === "boss" ? 0.10 : 0.15;
      mult *= dr;
      if (Math.random() < 0.35) {
        const scr = worldToScreen(e.mesh.position);
        addFloatText(scr.x, scr.y - 44, e.kind === "boss" ? "加密绝对盾 -90%!" : "加密盾减伤 -85%!", "#fde047", 13);
      }
    } else if (nowSec < game.bossShield.brokenUntil) {
      mult *= 2.0;
    }
  }

  // 绝缘甲虫：抗 W 雷暴 -40%，被 V 寒冰击碎后 1.5x 易伤！
  if (e.kind === "insulator") {
    if (!e.armorBroken && spellGlyph === "W") {
      mult *= 0.6;
      const scr = worldToScreen(e.mesh.position);
      addFloatText(scr.x, scr.y - 26, "绝缘抗雷 -40%", "#a5b4fc", 13);
    } else if (e.armorBroken) {
      mult *= 1.5;
    }
  }

  e.hp -= dmg * mult;
  if (e.kind === "boss" && game.bossResonanceWindow?.active && nowSec < game.bossResonanceWindow.graceUntil) {
    e.hp = Math.max(1, e.hp);
  }
  // 残血反转窗口先截住惯性伤害，再允许 1.8s 后的强杀进入结局二。
  if (e.kind === "boss" && game.isFinalBossFight && game.symbiosisSeedReady && e.halfHpShieldTriggered && !game.bossShield.active &&
      !game.bossResonanceWindow?.active && !e.resonanceWindowTriggered && e.hp / e.maxHp <= 0.24) {
    enterBossResonanceWindow(e, nowSec);
  }
  e.hitFlash = 1.0;
  e.hitRecoil = 1.0;
  e.hitTiltSign = Math.random() < 0.5 ? -1 : 1;

  // YouKai 打到 <= 50% 血量时首次展开 90% 加密免伤护盾
  if (e.kind === "boss" && e.hp > 0 && e.hp <= e.maxHp * 0.5 && !e.halfHpShieldTriggered) {
    e.halfHpShieldTriggered = true;
    // 一→二阶段：进入引擎内实时渲染过场（结束/跳过时由过场模块展开 90% 加密护盾并恢复战斗）
    if (game.state === "playing" && phase2Cutscene.start(e)) return false;
    const pick = YOUKAI_SHIELD_SEQS[Math.floor(Math.random() * YOUKAI_SHIELD_SEQS.length)];
    game.bossShield = { active: true, decrypted: false, decryptAt: nowSec + 1.6, seq: pick, step: 0, brokenUntil: 0 };
    spawnShockRing3D(e.mesh.position, 0xfde047, 9.2, 0.55);
    showBanner("🔐 YOUKAI 半血展开 90% 免伤盾！", "等待 Fairy 破译 3 步符文序列，按顺序画符击碎护盾！", 2.8);
    appendAgentLog("🔐 YouKai 生命降至 50%，强制展开【90% 加密绝对盾】！Fairy 正在破译 3 步序列…", "tool");
  }
  if (e.kind === "boss" && e.hp > 0 && e.hp / e.maxHp <= 0.32 && !game.youkaiLowHpVoiced && !game.bossResonanceWindow?.active) {
    game.youkaiLowHpVoiced = true;
    playBattleVoice("youkai_low_hp.mp3");
  }

  // 若 YouKai 正在引导「算力虹吸黑洞」，玩家用技能/QTE/裂隙（1 次）或普攻（2 次）命中即可强势打断！
  if (e.kind === "boss" && game.youkaiSkill.siphon && game.youkaiSkill.siphon.active) {
    const sip = game.youkaiSkill.siphon;
    sip.hits += (source === "sword" ? 1 : 2);
    if (sip.hits >= 2) {
      sip.active = false;
      youkaiSiphonGroup.visible = false;
      e.frozenUntil = Math.max(e.frozenUntil, nowSec + 2.4);
      if (game.youkaiUlt) game.youkaiUlt.charge = Math.max(0, game.youkaiUlt.charge - 18);
      game.mp = Math.min(game.maxMp, game.mp + 14);
      game.sp = Math.min(game.maxSp, game.sp + 8);
      game.shake = Math.max(game.shake, 0.85);
      spawnShockRing3D(e.mesh.position, 0x38bdf8, 10.5, 0.55);
      spawnParticles3D(e.mesh.position, 0x67e8f9, 34, 12.0, 1.15);
      perfMark("boss_skill_end:siphon_blackhole", { interrupted: true });
      showBanner("💥 算力虹吸黑洞已打断！", "反哺 +14 MP / +8% SP · YouKai 陷入 2.4s 僵直！", 2.2);
      appendAgentLog("💥 你成功打断了 YouKai 的【算力虹吸黑洞】，能量已反哺核心！", "tool");
      playBattleVoice("fairy_siphon_broken.mp3");
    } else {
      const scr = worldToScreen(e.mesh.position);
      addFloatText(scr.x, scr.y - 64, "再打中 1 次打断虹吸!", "#fde047", 15);
    }
  }
  if (pushForce > 0) {
    const away = new THREE.Vector3(e.mesh.position.x - CORE_POS.x, 0, e.mesh.position.z - CORE_POS.z);
    if (away.lengthSq() < 0.01) away.set(0, 0, -1);
    else away.normalize();
    e.pushVel.addScaledVector(away, pushForce);
  }
  if (e.hp <= 0) {
    const now = performance.now() * 0.001;
    game.combo = now < game.comboUntil ? game.combo + 1 : 1;
    game.maxCombo = Math.max(game.maxCombo, game.combo);
    game.comboUntil = now + 2.8;

    const pts = Math.round(e.scoreVal * (1 + Math.min(2.0, game.combo * 0.08)));
    game.score += pts;
    if (!e.isMini) game.waveKills += 1;
    game.totalKills += 1;

    // 干扰塔在场压制 SP 充能，但击杀干扰塔本身会立刻反哺 +28% SP！
    const hasJammer = game.enemies.some((x) => x !== e && x.kind === "disruptor" && x.hp > 0);
    if (source !== "rift") {
      const jamFactor = hasJammer && e.kind !== "disruptor" ? 0.50 : 1.0;
      const spAdd = e.spGain * 0.50 * jamFactor * (1 + Math.min(0.20, game.combo * 0.012));
      const wasFull = game.sp >= game.maxSp;
      game.sp = Math.min(game.maxSp, game.sp + spAdd);
      if (!wasFull && game.sp >= game.maxSp) {
        showBanner("⚡ SP 充能 100%！", "单手捏指平移划过屏幕 · 撕开空间裂隙斩杀全屏！", 2.5);
      }
    }
    if (e.kind === "disruptor") {
      const scr = worldToScreen(e.mesh.position);
      addFloatText(scr.x, scr.y - 28, "干扰解除 +SP!", "#f0abfc", 16);
    }
    if (source === "sword") {
      game.mp = Math.min(game.maxMp, game.mp + 1.5);
    }

    // 裂变晶核被非裂隙手段击杀时，分裂出 2 只极脆迷你子体（裂隙直接彻底蒸发！）
    if (e.kind === "splitter" && source !== "rift") {
      const p = e.mesh.position;
      spawnEnemy("mini_glitch", new THREE.Vector3(p.x - 1.5, 1.15, p.z + 0.7));
      spawnEnemy("mini_glitch", new THREE.Vector3(p.x + 1.5, 1.15, p.z + 0.7));
    }

    const col = (e.kind === "boss" || e.kind === "mid_boss") ? 0xfacc15 : (e.kind === "insulator" ? 0x818cf8 : (e.kind === "disruptor" ? 0xe879f9 : 0xff2a6d));
    spawnParticles3D(e.mesh.position, col, (e.kind === "boss" || e.kind === "mid_boss") ? 55 : 22, (e.kind === "boss" || e.kind === "mid_boss") ? 13 : 9, (e.kind === "boss" || e.kind === "mid_boss") ? 1.5 : 1.0);
    if (e.kind === "mid_boss") {
      game.bossShield.active = false;
      spawnShockRing3D(e.mesh.position, 0xfacc15, 11, 0.65);
      game.shake = Math.max(game.shake, 1.0);
      showBanner("💥 OVERLORD 机械领主已击破！", `第 2 关首领讨伐成功 (+${pts} 分)`, 2.4);
    } else if (e.kind === "boss") {
      game.bossShield.active = false;
      game.lockedSkills = {};
      game.youkaiSkill.telegraph = null;
      if (game.youkaiSkill.siphon) game.youkaiSkill.siphon.active = false;
      youkaiSiphonGroup.visible = false;
          spawnShockRing3D(e.mesh.position, 0xff2a6d, 11, 0.65);
      game.shake = Math.max(game.shake, 1.15);
      if (game.isFinalBossFight) {
        if (game.bossResonanceWindow?.active) {
          game.killedInResonanceWindow = true;
          game.bossResonanceWindow = { ...game.bossResonanceWindow, active: false, resolved: true };
        }
        // 终极 Boss 战败演出：不立刻切走，保留 YouKai 在战场停止移动并坠地、红光暗淡、地面冒火星，再黑屏渐变进结局对话！
        e.hp = 0;
        e.hitFlash = 0;
        e.frozenUntil = 0;
        for (const other of game.enemies) {
          if (other !== e) enemiesGroup.remove(other.mesh);
        }
        game.enemies = [e];
        game.state = "boss_dying";
        game.bossDeath = { boss: e, t: 0, dur: 2.75, nextSparkAt: 0, fadeStarted: false };
        bgm.fadeOutStop(1500);
        stopBattleVoice();
        audio.playBossPowerDown();
        showBanner("YOUKAI 核心失压崩溃…", `+${pts} 分 · 算力节点正在坠落熄灭`, 2.6);
        const scrDie = worldToScreen(e.mesh.position);
        addFloatText(scrDie.x, scrDie.y - 14, `+${pts}`, "#fde047", 24);
        return false;
      }
      showBanner("YOUKAI 核心斩灭！", `+${pts} 分`, 2.2);
    }
    const scr = worldToScreen(e.mesh.position);
    addFloatText(scr.x, scr.y - 12, `+${pts}`, e.kind === "boss" ? "#fde047" : "#67e8f9", e.kind === "boss" ? 24 : 16);
    if (source !== "rift") audio.playKill();
    enemiesGroup.remove(e.mesh);
    return true;
  }
  return false;
}

// ==================== 施放普通蓝条画符技能（V / Z / W / O + 蓝方破盾协同 + 受限锻造词条） ====================
function castGlyphSpell(glyph, strokePts = []) {
  if (game.state !== "playing") return;
  const cfg = SKILLS[glyph];
  if (!cfg) return;
  const now = performance.now() * 0.001;
  if (glyph === "O" && game.bossResonanceWindow?.active) {
    triggerResonanceBridgeSuccess();
    return true;
  }
  if (now - game.lastCastAt < 0.35) return;

  // 检查是否被 YouKai 协议劫持黑入封锁！
  const lockUntil = game.lockedSkills[glyph] || 0;
  if (now < lockUntil) {
    const rem = (lockUntil - now).toFixed(1);
    showBanner(`⛔ [${glyph === "O" ? "○" : glyph}] 已被 YouKai 黑入封锁！`, `无法施放该技能（剩余 ${rem}s，破盾可提前清除封锁）`, 1.4);
    addFloatText(window.innerWidth * 0.5, window.innerHeight * 0.45, `🔒 技能被黑入 (${rem}s)`, "#ff2a6d", 18);
    return;
  }

  const mpCost = getEffectiveMp(glyph);
  if (game.mp < mpCost) {
    showBanner("蓝条不足", `需要 ${mpCost} MP（当前 ${Math.floor(game.mp)}）`, 1.2);
    return;
  }
  game.mp -= mpCost;
  const hasJammer = game.enemies.some((x) => x.kind === "disruptor" && x.hp > 0);
  game.sp = Math.min(game.maxSp, game.sp + (hasJammer ? 0.5 : 1.0));
  game.lastCastAt = now;
  battleLook.cast(glyph);
  game.spellsCast += 1;
  game.telemetry.spellCounts[glyph] = (game.telemetry.spellCounts[glyph] || 0) + 1;
  game.runSpellCounts[glyph] = (game.runSpellCounts[glyph] || 0) + 1;
  if (game.tutorial) tutorial.onEvent("cast", glyph);
  perfMark("spell", { glyph });

  audio.playSpell(glyph);
  flashCard(`card-${glyph}`);
  game.airCastFx = { active: true, glyph, color: cfg.color, t: 0, dur: 0.72 };

  // 纵深战场智能索敌（优先锁定 Fairy 弱点标记 -> 引力聚怪中心 -> 最逼近前景核心的威胁）
  const distToCoreXZ = (p) => Math.hypot(p.x - CORE_POS.x, p.z - CORE_POS.z);
  const pickSmartCenter = () => {
    const marked = game.enemies.find((e) => now < (e.markedUntil || 0));
    if (marked) return marked.mesh.position.clone();
    if (game.gravityWell.active && now < game.gravityWell.until) return game.gravityWell.pos3D.clone();
    if (game.enemies.length > 0) {
      const nearest = [...game.enemies].sort((a, b) => distToCoreXZ(a.mesh.position) - distToCoreXZ(b.mesh.position))[0];
      return nearest.mesh.position.clone();
    }
    return new THREE.Vector3(0, 1.4, -10.5);
  };

  let center3D = pickSmartCenter();
  if (game.fullscreenDraw && strokePts && strokePts.length > 0 && game.enemies.length === 0) {
    let sx = 0, sy = 0;
    for (const p of strokePts) { sx += p.x; sy += p.y; }
    center3D = screenToWorld(sx / strokePts.length, sy / strokePts.length);
  }
  const fMod = game.forgedMods[glyph] || {};
  const mBal = getModeBal();
  const coreOrigin = new THREE.Vector3(CORE_POS.x, CORE_POS.y + 0.4, CORE_POS.z - 0.4);

  const survivors = [];
  if (glyph === "V") {
    // 寒冰穿刺：低蓝耗(15) · 低伤害 · 小范围群伤 · 彻底僵直定身 2s（破绝缘甲）
    const rad = 4.8 * (fMod.radius_mult || 1.0);
    const dmg = Math.round(24 * mBal.spellMult * (fMod.dmg_mult || 1.0));
    const push = 1.6 + (fMod.push_bonus || 0);
    const tgtA = center3D.clone();
    spawnIceLance3D(coreOrigin, tgtA, () => {
      spawnIceSpikes3D(tgtA, rad);
      spawnShockRing3D(tgtA, 0x38bdf8, rad + 0.6, 0.5);
      spawnParticles3D(tgtA, 0xbae6fd, 26, 9.0, 1.05);
    });
    for (const e of game.enemies) {
      const dXZ = Math.hypot(e.mesh.position.x - center3D.x, e.mesh.position.z - center3D.z);
      if (dXZ <= rad) {
        e.frozenUntil = Math.max(e.frozenUntil, now + 2.0);
        if (e.kind === "insulator" && !e.armorBroken) {
          e.armorBroken = true;
          if (e.shieldRing) e.shieldRing.visible = false;
          const scr = worldToScreen(e.mesh.position);
          addFloatText(scr.x, scr.y - 30, "碎甲 1.5x!", "#67e8f9", 15);
        }
        const scr = worldToScreen(e.mesh.position);
        addFloatText(scr.x, scr.y - 18, "❄ 僵直 2.0s", "#67e8f9", 13);
        spawnParticles3D(e.mesh.position, 0x67e8f9, 10, 5.5, 0.8);
        if (!damageEnemy(e, dmg, "spell", push, "V")) survivors.push(e);
      } else {
        survivors.push(e);
      }
    }
    game.enemies = survivors;
  } else if (glyph === "Z") {
    // 赤金烈焰火球：高蓝耗(50) · 仅 1 颗巨型火球 · 单次小范围极高爆发伤害
    game.shake = Math.max(game.shake, 0.82);
    const rad = 4.6 * (fMod.radius_mult || 1.0);
    const dmg = Math.round(175 * mBal.spellMult * (fMod.dmg_mult || 1.0));
    const sorted = [...game.enemies].sort((a, b) => {
      const am = now < (a.markedUntil || 0) ? 1 : 0;
      const bm = now < (b.markedUntil || 0) ? 1 : 0;
      if (am !== bm) return bm - am;
      const ab = (a.kind === "boss" || a.kind === "mid_boss") ? 1 : 0;
      const bb = (b.kind === "boss" || b.kind === "mid_boss") ? 1 : 0;
      if (ab !== bb) return bb - ab;
      return b.hp - a.hp;
    });
    const singleTarget = sorted.length > 0 ? sorted[0].mesh.position.clone() : center3D.clone();
    spawnMeteor3D(singleTarget, rad, 1.38);
    for (const e of game.enemies) {
      if (fMod.mech === "pull_in") {
        const toPull = new THREE.Vector3(singleTarget.x - e.mesh.position.x, 0, singleTarget.z - e.mesh.position.z);
        if (toPull.length() < 9.5 && toPull.length() > 0.5) {
          e.mesh.position.addScaledVector(toPull.normalize(), 2.4);
        }
      }
      const dXZ = Math.hypot(e.mesh.position.x - singleTarget.x, e.mesh.position.z - singleTarget.z);
      if (dXZ <= rad) {
        if (!damageEnemy(e, dmg, "spell", 5.2, "Z")) survivors.push(e);
      } else {
        survivors.push(e);
      }
    }
    game.enemies = survivors;
  } else if (glyph === "W") {
    // 连锁雷暴：中蓝耗(32) · 中等伤害 · 大范围全场覆盖群伤
    game.shake = Math.max(game.shake, 0.55);
    const rad = 11.5 * (fMod.radius_mult || 1.0);
    const dmg = Math.round(62 * mBal.spellMult * (fMod.dmg_mult || 1.0));
    const stormCenter = center3D.clone();
    const stormSky = new THREE.Vector3(stormCenter.x, 21.0, stormCenter.z - 1.5);
    spawnLightning3D(stormSky, stormCenter, 0xfef08a, 0.54, 0.17);
    spawnLightning3D(stormSky, stormCenter, 0x38bdf8, 0.44, 0.10);
    spawnShockRing3D(stormCenter, 0xfacc15, rad, 0.52);
    spawnShockRing3D(stormCenter, 0x38bdf8, rad * 0.72, 0.40);

    const hitSet = new Set();
    for (const e of game.enemies) {
      const dXZ = Math.hypot(e.mesh.position.x - stormCenter.x, e.mesh.position.z - stormCenter.z);
      if (dXZ <= rad) hitSet.add(e);
    }
    if (hitSet.size === 0 && game.enemies.length > 0) {
      const nearest = [...game.enemies].sort((a, b) => distToCoreXZ(a.mesh.position) - distToCoreXZ(b.mesh.position))[0];
      hitSet.add(nearest);
    }
    for (const e of hitSet) {
      spawnLightning3D(stormCenter, e.mesh.position, 0xfef08a, 0.46, 0.10);
      spawnLightning3D(coreOrigin, e.mesh.position, 0x38bdf8, 0.36, 0.065);
      spawnShockRing3D(e.mesh.position, 0xfef08a, 3.2, 0.34);
      spawnParticles3D(e.mesh.position, 0xfacc15, 16, 8.8, 0.95);
    }
    if (fMod.sp_per_hit && hitSet.size > 0) {
      game.sp = Math.min(game.maxSp, game.sp + hitSet.size * fMod.sp_per_hit);
      addFloatText(window.innerWidth / 2, window.innerHeight / 2 - 90, `+${hitSet.size * fMod.sp_per_hit}% SP`, "#f0abfc", 16);
    }
    for (const e of game.enemies) {
      if (hitSet.has(e)) {
        if (!damageEnemy(e, dmg, "spell", 2.2, "W")) survivors.push(e);
      } else {
        survivors.push(e);
      }
    }
    game.enemies = survivors;
  } else if (glyph === "O") {
    const healAmt = Math.max(4, mBal.healGain + (fMod.heal_delta || 0));
    game.shield = Math.min(75, game.shield + mBal.shieldGain);
    game.hp = Math.min(game.maxHp, game.hp + healAmt);
    spawnHexBarrier3D();
    spawnShockRing3D(CORE_POS, 0x34d399, 7.6, 0.55);
    spawnParticles3D(coreOrigin, 0x6ee7b7, 28, 7.2, 1.0);
    const coreScr = worldToScreen(coreOrigin);
    addFloatText(coreScr.x, coreScr.y - 54, `🖐 五指六棱盾 +${mBal.shieldGain} / +${healAmt} HP`, "#6ee7b7", 18);
    if (fMod.nova_dmg) {
      const novaDmg = Math.round(fMod.nova_dmg * mBal.spellMult);
      for (const e of game.enemies) {
        if (distToCoreXZ(e.mesh.position) < 11.5) {
          if (!damageEnemy(e, novaDmg, "spell", 7.2, "O")) survivors.push(e);
        } else {
          survivors.push(e);
        }
      }
      game.enemies = survivors;
    }
  }

  // 先按护盾减伤结算本次技能伤害，再推进/粉碎加密护盾并开启后续 2.0x 破防易伤，避免破盾这一击享受易伤
  if (game.bossShield.active && game.bossShield.decrypted) {
    const boss = game.enemies.find((e) => (e.kind === "boss" || e.kind === "mid_boss") && e.hp > 0);
    const expected = game.bossShield.seq[game.bossShield.step];
    if (boss && glyph === expected) {
      game.bossShield.step += 1;
      if (game.bossShield.step >= game.bossShield.seq.length) {
        game.bossShield.active = false;
        game.bossShield.brokenUntil = now + 7.5;
        game.lockedSkills = {}; // 破盾同时反制清除 YouKai 全部技能黑入封锁！
        const brokeUltRush = Boolean(boss.kind === "boss" && game.youkaiUlt && (game.youkaiUlt.phase2Rush || game.youkaiUlt.pendingFireAt > 0 || game.youkaiUlt.charge >= 85));
        if (boss.kind === "boss" && game.youkaiUlt) {
          game.youkaiUlt.phase2Rush = false;
          game.youkaiUlt.rushElapsed = 0;
          game.youkaiUlt.pendingFireAt = 0;
          game.youkaiUlt.charge = 0;
          game.youkaiUlt.cooldownUntil = now + 6.0;
        }
        const spBonus = brokeUltRush ? 20 : 10;
        game.sp = Math.min(game.maxSp, game.sp + spBonus);
        game.shake = Math.max(game.shake, 1.0);
        boss.frozenUntil = Math.max(boss.frozenUntil, now + 6.5);
        spawnShockRing3D(boss.mesh.position, 0x34d399, 9.0, 0.6);
        spawnParticles3D(boss.mesh.position, 0xfde047, 40, 12.0, 1.25);
        showBanner(
          brokeUltRush ? "💥 终末格式化已被破盾打断！" : "💥 Boss 加密护盾已粉碎！",
          `人机破译成功 · 眩晕 6.5s、清除黑入封锁且 2.0x 易伤（+${spBonus}% SP）！`,
          2.8
        );
        appendAgentLog(
          brokeUltRush
            ? "💥 你在终末蓄力前及时击碎加密盾，强行打断了 YouKai 大招！"
            : "💥 蓝方破译 + 人类结印配合完美！Boss 加密盾已碎裂并清除技能封锁！",
          "tool"
        );
        playBattleVoice("fairy_boss_shield_broken.mp3");
        if (boss.kind === "boss" && game.isFinalBossFight && game.symbiosisSeedReady && boss.halfHpShieldTriggered &&
            !game.bossResonanceWindow?.active && !boss.resonanceWindowTriggered && boss.hp / Math.max(1, boss.maxHp) <= 0.24) {
          enterBossResonanceWindow(boss, now);
        }
      } else {
        const totalSteps = game.bossShield.seq.length;
        const nextGlyph = game.bossShield.seq[game.bossShield.step];
        addFloatText(window.innerWidth / 2, 128, `破盾节点 ${game.bossShield.step}/${totalSteps} 已击穿！请画 [${nextGlyph}]`, "#6ee7b7", 18);
      }
    }
  }
  return true;
}

// ==================== 终极大招：单手捏指平移 -> 真实 3D+2D 宇宙空间裂隙撕开全屏 ====================
function buildSpatialRiftData(p0Screen, p1Screen) {
  const w = window.innerWidth;
  const h = window.innerHeight;
  let dx = p1Screen.x - p0Screen.x;
  let dy = p1Screen.y - p0Screen.y;
  let len = Math.hypot(dx, dy);
  if (len < 40) {
    dx = w * 0.86;
    dy = -h * 0.24;
    len = Math.hypot(dx, dy);
  }
  const dirX = dx / len;
  const dirY = dy / len;
  const nrmX = -dirY;
  const nrmY = dirX;

  // 沿拖拽方向延伸贯通整个屏幕对角
  const cx = (p0Screen.x + p1Screen.x) * 0.5;
  const cy = (p0Screen.y + p1Screen.y) * 0.5;
  const halfSpan = Math.hypot(w, h) * 0.58;
  const s0 = { x: cx - dirX * halfSpan, y: cy - dirY * halfSpan };
  const s1 = { x: cx + dirX * halfSpan, y: cy + dirY * halfSpan };

  // 生成高密度锯齿撕裂边缘噪声
  const segs = 44;
  const jagsTop = [];
  const jagsBot = [];
  for (let i = 0; i <= segs; i++) {
    const u = i / segs;
    const envelope = Math.sin(u * Math.PI);
    const zig = (Math.random() - 0.5) * 38 * (0.35 + 0.65 * envelope);
    const bulgeTop = (0.72 + Math.random() * 0.55) * envelope;
    const bulgeBot = (0.72 + Math.random() * 0.55) * envelope;
    jagsTop.push({ u, zig, bulge: bulgeTop });
    jagsBot.push({ u, zig: zig + (Math.random() - 0.5) * 18, bulge: bulgeBot });
  }

  // 裂隙内部 72 颗星辰与星云尘埃
  const stars = [];
  for (let i = 0; i < 72; i++) {
    const u = 0.08 + Math.random() * 0.84;
    const env = Math.sin(u * Math.PI);
    stars.push({
      u,
      v: (Math.random() - 0.5) * 1.55 * env,
      size: 1.0 + Math.random() * 2.6,
      twinkle: Math.random() * Math.PI * 2,
      col: Math.random() < 0.35 ? "#67e8f9" : (Math.random() < 0.65 ? "#f5d0fe" : "#fef08a"),
    });
  }

  // 12 条从裂隙边缘向外崩裂的空间闪电分支
  const branches = [];
  for (let i = 0; i < 12; i++) {
    const u = 0.14 + Math.random() * 0.72;
    const side = i % 2 === 0 ? 1 : -1;
    const bx = s0.x + (s1.x - s0.x) * u;
    const by = s0.y + (s1.y - s0.y) * u;
    const pts = [{ x: bx, y: by }];
    let curX = bx;
    let curY = by;
    const steps = 4 + Math.floor(Math.random() * 3);
    for (let s = 1; s <= steps; s++) {
      const distOut = 26 + Math.random() * 34;
      const drift = (Math.random() - 0.5) * 44;
      curX += nrmX * side * distOut + dirX * drift;
      curY += nrmY * side * distOut + dirY * drift;
      pts.push({ x: curX, y: curY });
    }
    branches.push({ pts, side, u });
  }

  // 28 块从空间裂缝崩飞的 3D 菱形玻璃碎片
  const shards = [];
  for (let i = 0; i < 28; i++) {
    const u = 0.10 + Math.random() * 0.80;
    const side = Math.random() < 0.5 ? 1 : -1;
    const sx = s0.x + (s1.x - s0.x) * u;
    const sy = s0.y + (s1.y - s0.y) * u;
    const spd = 120 + Math.random() * 290;
    shards.push({
      x: sx,
      y: sy,
      vx: nrmX * side * spd + (Math.random() - 0.5) * 90,
      vy: nrmY * side * spd + (Math.random() - 0.5) * 90,
      rot: Math.random() * Math.PI * 2,
      vrot: (Math.random() - 0.5) * 9.0,
      size: 7 + Math.random() * 14,
      col: Math.random() < 0.45 ? "#e879f9" : (Math.random() < 0.75 ? "#38bdf8" : "#fde047"),
    });
  }

  return { s0, s1, dirX, dirY, nrmX, nrmY, jagsTop, jagsBot, stars, branches, shards };
}

function triggerSpatialRiftUltimate(p0Norm, p1Norm) {
  if (game.state !== "playing") return;
  if (game.sp < game.maxSp - 0.01) {
    showBanner("SP 充能不足", `当前 SP ${Math.floor(game.sp)}%，击杀 3~4 只怪物充满 100% 即可撕开空间裂隙`, 1.4);
    return;
  }
  const nowSec = performance.now() * 0.001;
  const ultMod = game.forgedMods.ULT || {};
  const mBal = getModeBal();
  const isOverclockRift = ultMod.mech === "overclock_rift" || ultMod.mech === "cross_rift";

  // 普通 SP 次元裂隙永远保持单道裂隙；双子 X 交叉裂隙仅在 YouKai Boss 战人机协同 QTE 中触发
  game.sp = 0;
  if (ultMod.mp_pause) game.mpPauseUntil = nowSec + ultMod.mp_pause;
  game.riftsUsed += 1;
  game.telemetry.riftsThisWave += 1;
  perfMark("rift_ultimate", { coop: false, mode: game.controlMode });
  if (game.tutorial) tutorial.onEvent("rift");
  game.hitstop = 0.18;
  game.shake = isOverclockRift ? 1.45 : 1.35;

  const w = window.innerWidth;
  const h = window.innerHeight;
  const dx = p1Norm.x - p0Norm.x;
  const dy = p1Norm.y - p0Norm.y;
  const len = Math.hypot(dx, dy);
  const p0Scr = len < 0.05 ? { x: w * 0.08, y: h * 0.64 } : { x: p0Norm.x * w, y: p0Norm.y * h };
  const p1Scr = len < 0.05 ? { x: w * 0.92, y: h * 0.34 } : { x: p1Norm.x * w, y: p1Norm.y * h };

  const startUv = { x: p0Scr.x / w, y: 1.0 - p0Scr.y / h };
  const endUv = { x: p1Scr.x / w, y: 1.0 - p1Scr.y / h };
  const riftData = buildSpatialRiftData(p0Scr, p1Scr);

  game.riftAnim = {
    active: true, t: 0, dur: 1.75, p0: startUv, p1: endUv,
    tint: "#d946ef", widthScale: isOverclockRift ? 1.25 : 1.0,
    ...riftData,
  };
  game.riftSecondary = null;

  riftUniforms.uP0.value.set(startUv.x, startUv.y);
  riftUniforms.uP1.value.set(endUv.x, endUv.y);
  riftUniforms.uCharge.value = 0;

  audio.playSpatialRift();
  flashCard("card-ULT");
  showBanner(
    isOverclockRift ? "【过载宽域裂隙 · 终序重斩】" : "【次元空间裂隙 · 终序重斩】",
    "空间撕裂 · 沿裂隙高额斩击！",
    2.2
  );

  // 削弱后的真实裂隙伤害：主斩击带全额高伤，远离裂隙 65% 震荡伤（不再无脑 9999 秒杀重甲/Boss！）
  const mobBase = Math.round(mBal.riftMobDmg);
  const bossDmgBase = Math.round(mBal.bossRiftDmg * (ultMod.boss_dmg_mult || 1.0));
  const survivors = [];
  let executedCount = 0;
  for (const e of game.enemies) {
    spawnParticles3D(e.mesh.position, 0xe879f9, 20, 12.0, 1.1);
    const scr = worldToScreen(e.mesh.position);
    // 计算敌人到裂隙主轴的垂直像素距离（主斩击带内 100% 伤害，外围 65% 溅射）
    const distToRift = Math.abs((scr.x - riftData.s0.x) * riftData.nrmX + (scr.y - riftData.s0.y) * riftData.nrmY);
    const zoneMult = (isOverclockRift || distToRift < Math.min(w, h) * 0.24) ? 1.0 : 0.65;
    const dmg = e.kind === "boss" ? bossDmgBase : Math.round(mobBase * zoneMult);
    if (damageEnemy(e, dmg, "rift", 5.2)) {
      executedCount += 1;
    } else {
      survivors.push(e);
    }
  }
  game.enemies = survivors;
  if (executedCount > 0) {
    addFloatText(w / 2, h / 2 - 115, `空间裂隙击破 x${executedCount}`, "#f5d0fe", 24);
  }
  return true;
}

// ==================== QTE 协同触发系统（严格限定仅在 YouKai 终极 Boss 战期间激活！） ====================
function getGravityWellScreenLine() {
  if (!game.gravityWell.active || !qteGateOpen()) return null;
  const gwScr = worldToScreen(game.gravityWell.pos3D);
  const w = window.innerWidth;
  const h = window.innerHeight;
  const p0 = { x: Math.max(70, gwScr.x - 260), y: Math.min(h - 120, gwScr.y + 98) };
  const p1 = { x: Math.min(w - 320, gwScr.x + 260), y: Math.max(96, gwScr.y - 98) };
  game.gravityWell.p0Scr = p0;
  game.gravityWell.p1Scr = p1;
  return { gwScr, p0, p1 };
}

function checkStrokeMatchesQteLine(pts) {
  const nowSec = performance.now() * 0.001;
  if (!game.gravityWell.active || !qteGateOpen() || nowSec >= game.gravityWell.until) return false;
  if (!pts || pts.length < 2) return false;
  const lineInfo = getGravityWellScreenLine();
  if (!lineInfo) return false;
  const { gwScr, p0, p1 } = lineInfo;

  const a = pts[0];
  const b = pts[pts.length - 1];
  const sdx = b.x - a.x;
  const sdy = b.y - a.y;
  const sLen = Math.hypot(sdx, sdy);
  if (sLen < 105) return false;

  const qdx = p1.x - p0.x;
  const qdy = p1.y - p0.y;
  const qLen = Math.max(1, Math.hypot(qdx, qdy));
  const ux = qdx / qLen;
  const uy = qdy / qLen;
  const nx = -uy;
  const ny = ux;

  // 1) 必须紧贴金色 QTE 线段（中点垂直距离 <= 42px 且落在金线区间内）并且方向基本平行（夹角 <= 26°）
  const cosAng = Math.abs((sdx / sLen) * ux + (sdy / sLen) * uy);
  const midX = (a.x + b.x) * 0.5;
  const midY = (a.y + b.y) * 0.5;
  const perpMid = Math.abs((midX - p0.x) * nx + (midY - p0.y) * ny);
  const projMid = (midX - p0.x) * ux + (midY - p0.y) * uy;
  if (cosAng >= 0.90 && perpMid <= 42 && projMid >= -28 && projMid <= qLen + 28) return true;

  // 2) 或者至少 62% 的笔迹点紧贴在金色 QTE 线段 34px 走廊内（精准重合划过）
  let nearLineCount = 0;
  let perpSum = 0;
  let hitsCore = false;
  for (const p of pts) {
    if (Math.hypot(p.x - gwScr.x, p.y - gwScr.y) <= 34) hitsCore = true;
    const dPerp = Math.abs((p.x - p0.x) * nx + (p.y - p0.y) * ny);
    const proj = (p.x - p0.x) * ux + (p.y - p0.y) * uy;
    perpSum += dPerp;
    if (dPerp <= 34 && proj >= -22 && proj <= qLen + 22) nearLineCount += 1;
  }
  if (nearLineCount / pts.length >= 0.62) return true;
  if (hitsCore && cosAng >= 0.84 && perpSum / pts.length <= 46) return true;
  return false;
}

function triggerCoopQte(reason = "line") {
  if (game.state !== "playing" || !game.gravityWell.active || !qteGateOpen()) return;
  const lineInfo = getGravityWellScreenLine();
  if (!lineInfo) return;
  const { gwScr, p0, p1 } = lineInfo;

  game.gravityWell.active = false;
  game.gravityWell.hoverCharge = 0;
  gravityWellGroup.visible = false;
  perfMark("qte_hit", { reason });
  game.drawStroke = [];
  game.isDrawing = false;
  game.liveGlyph = null;

  const w = window.innerWidth;
  const h = window.innerHeight;
  const mBal = getModeBal();
  const spBonus = mBal.coopSpRefund || 10;
  game.sp = Math.min(game.maxSp, game.sp + spBonus);
  game.mp = Math.min(game.maxMp, game.mp + 6);
  game.hitstop = 0.14;
  game.shake = 1.25;

  const riftData = buildSpatialRiftData(p0, p1);
  game.riftAnim = {
    active: true, t: 0, dur: 1.35,
    p0: { x: p0.x / w, y: 1 - p0.y / h },
    p1: { x: p1.x / w, y: 1 - p1.y / h },
    coop: true, tint: "#fde047", widthScale: 0.78,
    ...riftData,
  };
  const cross0 = { x: Math.max(70, gwScr.x - 240), y: Math.max(96, gwScr.y - 105) };
  const cross1 = { x: Math.min(w - 320, gwScr.x + 240), y: Math.min(h - 120, gwScr.y + 105) };
  game.riftSecondary = {
    active: true, coop: true, t: 0, dur: 1.25, tint: "#38bdf8", widthScale: 0.68,
    ...buildSpatialRiftData(cross0, cross1),
  };

  audio.playSpatialRift();
  spawnShockRing3D(game.gravityWell.pos3D, 0xfde047, 10.5, 0.58);
  spawnShockRing3D(game.gravityWell.pos3D, 0x38bdf8, 8.2, 0.45);
  spawnParticles3D(game.gravityWell.pos3D, 0xfde047, 42, 12.5, 1.25);

  const qteLabel = reason === "core" ? "核心锁定 QTE" : "平行裂隙 QTE";
  showBanner(`⚡ ${qteLabel} · 双子协同空间斩！`, `精准贴线触发 · 返还 +${spBonus}% SP / +6 MP！`, 2.2);
  appendAgentLog(`⚡ ${qteLabel} 触发成功！人机双子斩重创聚怪敌群并充能 +${spBonus}% SP！`, "tool");

  const survivors = [];
  let hits = 0;
  for (const e of game.enemies) {
    const scr = worldToScreen(e.mesh.position);
    const dLine = Math.abs((scr.x - riftData.s0.x) * riftData.nrmX + (scr.y - riftData.s0.y) * riftData.nrmY);
    const dWell = Math.hypot(e.mesh.position.x - game.gravityWell.pos3D.x, e.mesh.position.z - game.gravityWell.pos3D.z);
    if (dLine < 185 || dWell < 11.5) {
      hits += 1;
      const dmg = (e.kind === "boss" || e.kind === "mid_boss") ? Math.round(145 * mBal.spellMult) : Math.round(195 * mBal.spellMult);
      spawnParticles3D(e.mesh.position, 0xfde047, 16, 10.0, 1.0);
      if (!damageEnemy(e, dmg, "qte", 5.5)) survivors.push(e);
    } else {
      survivors.push(e);
    }
  }
  game.enemies = survivors;
  addFloatText(gwScr.x, gwScr.y + 98, `协同重斩 ×${Math.max(1, hits)}`, "#fde047", 18);
}

// ==================== 手势状态机（单指画 V/Z/W + 伸出五指开护盾 + 满 SP 捏指平移 + 协同 QTE） ====================
function finishStrokeAndCast() {
  if (game.drawStroke.length >= 6) {
    if (game.bossResonanceWindow?.active && checkStrokeMatchesResonanceLine(game.drawStroke)) {
      triggerResonanceBridgeSuccess();
      game.drawStroke = [];
      game.isDrawing = false;
      game.liveGlyph = null;
      return;
    }
    if (checkStrokeMatchesQteLine(game.drawStroke)) {
      triggerCoopQte("line");
      return;
    }
    if (game.drawStroke.length >= 8) {
      const res = recognizeGlyph(game.drawStroke, game.controlMode === "mouse");
      if (res.glyph) {
        castGlyphSpell(res.glyph, game.drawStroke);
      } else if (game.tutorial) {
        tutorial.onEvent("glyph_fail");
      }
    }
  }
  game.drawStroke = [];
  game.isDrawing = false;
  game.liveGlyph = null;
}

function handleGestureUpdate(state, sx, sy, now) {
  const prevState = game.handState;
  game.handState = state;
  // 摄像头需要滤抖；鼠标坐标已稳定，不做二次平滑。
  const follow = game.controlMode === "mouse" ? 1 : 0.52;
  game.cursor.x += (sx - game.cursor.x) * follow;
  game.cursor.y += (sy - game.cursor.y) * follow;

  if (game.state !== "playing") return;

  // 1. 捏指平移大招（满 SP 撕裂全屏，或 YouKai Boss 战沿金线拉 QTE）—— 锁定规则见 PINCH_* 常量
  const spReady = game.sp >= game.maxSp - 0.01;
  const vw = Math.max(1, window.innerWidth);
  if (state === HAND_STATE.ATTACK) game.attackPoseAt = now;
  if (game.pinchActive && !game.pinchArmed) game.pinchTotalFrames += 1;
  if (state === HAND_STATE.PINCH) {
    game.pinchLastSeenAt = now;
    const isMouse = game.controlMode === "mouse";
    if (!game.pinchActive) {
      game.pinchActive = true;
      game.pinchArmed = isMouse;
      game.pinchSeenAt = now;
      game.pinchFrames = 1;
      game.pinchTotalFrames = 1;
      game.pinchArmDelay = now - (game.sealLastSeenAt || 0) < 0.35 ? PINCH_ARM_SEC_AFTER_DRAW
        : (now - (game.attackPoseAt || 0) < 0.25 ? PINCH_ARM_SEC_AFTER_ATTACK : PINCH_ARM_SEC);
      game.pinchStart = { x: game.cursor.x, y: game.cursor.y };
      game.pinchCur = { x: game.cursor.x, y: game.cursor.y };
      game.pinchFiredThisHold = false;
    } else {
      game.pinchCur = { x: game.cursor.x, y: game.cursor.y };
      if (!game.pinchArmed) {
        game.pinchFrames += 1;
        const ratio = game.pinchFrames / Math.max(1, game.pinchTotalFrames);
        if (now - game.pinchSeenAt >= game.pinchArmDelay && ratio >= PINCH_ARM_RATIO) {
          game.pinchArmed = true;
          perfMark("pinch_armed", { sp: Math.round(game.sp) });
          if (spReady) audio.playSealStart();
        }
      }
    }
    if (!game.pinchArmed) {
      riftUniforms.uCharge.value = 0;
      return;
    }
    if (game.isDrawing) finishStrokeAndCast();

    if (spReady && !game.pinchFiredThisHold) {
      const fireAt = pinchFireRatio();
      const pullRatio = Math.hypot(game.pinchCur.x - game.pinchStart.x, game.pinchCur.y - game.pinchStart.y) / vw;
      riftUniforms.uP0.value.set(game.pinchStart.x / window.innerWidth, 1.0 - game.pinchStart.y / window.innerHeight);
      riftUniforms.uP1.value.set(game.pinchCur.x / window.innerWidth, 1.0 - game.pinchCur.y / window.innerHeight);
      riftUniforms.uCharge.value = Math.min(1.0, pullRatio / fireAt) * 0.95;
      if (pullRatio >= fireAt) {
        game.pinchFiredThisHold = true;
        triggerSpatialRiftUltimate(
          { x: game.pinchStart.x / window.innerWidth, y: game.pinchStart.y / window.innerHeight },
          { x: game.pinchCur.x / window.innerWidth, y: game.pinchCur.y / window.innerHeight }
        );
      }
    } else if (!spReady) {
      riftUniforms.uCharge.value = 0;
      if (!game.pinchFiredThisHold && game.gravityWell.active && qteGateOpen() && checkStrokeMatchesQteLine([game.pinchStart, game.pinchCur])) {
        game.pinchFiredThisHold = true;
        triggerCoopQte("line");
      }
    }
    return;
  }

  // 非捏指帧：手势模式下 0.22s 内视为摄像头抖动
  if (game.pinchActive) {
    const inGrace = game.controlMode === "gesture" && now - game.pinchLastSeenAt < PINCH_GRACE_SEC && state !== HAND_STATE.FIVE;
    if (inGrace && game.pinchArmed) {
      // 已锁定：继续跟随拖拽，拉够距离照样释放
      game.pinchCur = { x: game.cursor.x, y: game.cursor.y };
      if (spReady && !game.pinchFiredThisHold && game.pinchStart) {
        const fireAt = pinchFireRatio();
        const pullRatio = Math.hypot(game.pinchCur.x - game.pinchStart.x, game.pinchCur.y - game.pinchStart.y) / vw;
        riftUniforms.uP0.value.set(game.pinchStart.x / window.innerWidth, 1.0 - game.pinchStart.y / window.innerHeight);
        riftUniforms.uP1.value.set(game.pinchCur.x / window.innerWidth, 1.0 - game.pinchCur.y / window.innerHeight);
        riftUniforms.uCharge.value = Math.min(1.0, pullRatio / fireAt) * 0.95;
        if (pullRatio >= fireAt) {
          game.pinchFiredThisHold = true;
          triggerSpatialRiftUltimate(
            { x: game.pinchStart.x / window.innerWidth, y: game.pinchStart.y / window.innerHeight },
            { x: game.pinchCur.x / window.innerWidth, y: game.pinchCur.y / window.innerHeight }
          );
        }
      }
      return;
    }
    if (!inGrace) {
      if (game.pinchArmed && spReady && !game.pinchFiredThisHold && game.pinchStart && game.pinchCur) {
        const pullRatio = Math.hypot(game.pinchCur.x - game.pinchStart.x, game.pinchCur.y - game.pinchStart.y) / vw;
        if (pullRatio >= pinchReleaseRatio()) {
          triggerSpatialRiftUltimate(
            { x: game.pinchStart.x / window.innerWidth, y: game.pinchStart.y / window.innerHeight },
            { x: game.pinchCur.x / window.innerWidth, y: game.pinchCur.y / window.innerHeight }
          );
        }
      }
      game.pinchActive = false;
      game.pinchArmed = false;
      game.pinchFiredThisHold = false;
      riftUniforms.uCharge.value = 0;
    }
    // 未锁定且仍在宽限期：保留捏指计时，但不吞掉这一帧，照常处理普攻/画符
  }

  // 2. 只有「✌ 双指剑指 (SEAL)」或鼠标按住左键才进入「结印画符模式」；单指普攻(ATTACK)与五指护盾(FIVE)绝不画符！
  if (state === HAND_STATE.SEAL) {
    if (!game.isDrawing && prevState !== HAND_STATE.SEAL && game.controlMode === "gesture") {
      audio.playSealStart();
    }
    game.isDrawing = true;
    game.sealLastSeenAt = now;
    const last = game.drawStroke[game.drawStroke.length - 1];
    if (!last || Math.hypot(game.cursor.x - last.x, game.cursor.y - last.y) >= 7) {
      game.drawStroke.push({ x: game.cursor.x, y: game.cursor.y });
      game.drawLastMoveAt = now;
      if (game.drawStroke.length > 140) game.drawStroke.shift();
      if (game.gravityWell.active && qteGateOpen() && game.drawStroke.length >= 6 && checkStrokeMatchesQteLine(game.drawStroke)) {
        triggerCoopQte("line");
        return;
      }
      const preview = recognizeGlyph(game.drawStroke, game.controlMode === "mouse");
      game.liveGlyph = preview.glyph;
    } else if (game.drawStroke.length >= 10 && now - game.drawLastMoveAt > 0.38) {
      finishStrokeAndCast();
    }
  } else if (game.isDrawing) {
    if (game.controlMode === "mouse" || state === HAND_STATE.FIVE || state === HAND_STATE.PINCH || now - game.sealLastSeenAt >= 0.18) {
      finishStrokeAndCast();
    }
  }
}

// ==================== 浏览器端 MediaPipe Hands 摄像头追踪 ====================
let webcamSession = null;
const cameraInput = {kind:"videoinput", title:"摄像头", select:ui.cameraChoice, button:"btn-list-camera", storage:"fairy3d_camera"};
const microphoneInput = {kind:"audioinput", title:"麦克风", select:ui.micChoice, button:"btn-list-microphone", storage:"fairy3d_microphone"};
const inputDevices = [cameraInput, microphoneInput];
for (const device of inputDevices) {
  try { device.id = localStorage.getItem(device.storage) || ""; } catch { device.id = ""; }
}
let deviceListVersion = 0;
async function refreshInputDevices() {
  if (!navigator.mediaDevices?.getUserMedia || !navigator.mediaDevices.enumerateDevices) {
    if (ui.deviceNote) setText(ui.deviceNote, "当前页面无法访问设备，请用本地启动脚本在 Chrome 或 Edge 中打开。");
    return;
  }
  const version = ++deviceListVersion;
  try {
    const devices = await navigator.mediaDevices.enumerateDevices();
    if (version !== deviceListVersion) return;
    for (const device of inputDevices) {
      const inputs = devices.filter(d => d.kind === device.kind && d.deviceId && d.deviceId !== "default");
      const options = inputs.map((d, i) => new Option(d.label || device.title + " " + (i + 1), d.deviceId));
      if (device.id && !inputs.some(d => d.deviceId === device.id)) {
        options.push(new Option("已选设备不可见，请检测", device.id));
      }
      device.select.replaceChildren(new Option("系统默认", ""), ...options);
      device.select.value = device.id;
      device.select.title = device.select.selectedOptions[0].text;
    }
  } catch {
    setText(ui.deviceNote, "无法读取设备列表，请检查浏览器权限。");
  }
}

async function captureCamera(current) {
  const capture = id => navigator.mediaDevices.getUserMedia({
    video: {width:640, height:360, frameRate:{ideal:30},
      ...(id ? {deviceId:{exact:id}} : {facingMode:"user"})},
    audio:false,
  });
  const id = cameraInput.id;
  try {
    return await capture(id);
  } catch (err) {
    // Never retry permission denial or a busy camera on a different device.
    if (!current() || !id || !["OverconstrainedError", "NotFoundError"].includes(err.name)) throw err;
    const stream = await capture("");
    if (current()) {
      cameraInput.id = "";
      try { localStorage.removeItem(cameraInput.storage); } catch {}
      const notice = "原摄像头不可用，已切换到系统默认摄像头。";
      appendAgentLog(notice, "sys");
      setText(ui.deviceNote, notice);
      void refreshInputDevices();
    }
    return stream;
  }
}

function cameraError(err) {
  if (err.name === "NotAllowedError") return "摄像头权限被拒绝，请在地址栏的网站设置中允许摄像头。";
  if (err.name === "NotReadableError") return "摄像头被占用或无法读取，请关闭其他视频应用后重试。";
  if (err.name === "NotFoundError") return "没有找到摄像头，请检查连接。";
  return "摄像头启动失败，请检查设备与权限。";
}

let previewSession = null;
function stopCameraPreview() {
  if (!previewSession) return;
  const {owned, button, track, onEnded} = previewSession;
  previewSession = null;
  track?.removeEventListener("ended", onEnded);
  ui.cameraPreview.srcObject = null;
  ui.cameraPreview.hidden = true;
  owned?.getTracks().forEach(track => track.stop());
  button.textContent = "预览";
  setText(ui.deviceNote, "预览已关闭。进入关卡时请选择手势模式。");
}

async function startCameraPreview(button) {
  stopCameraPreview();
  const preview = previewSession = {button};
  const current = () => previewSession === preview;
  button.textContent = "关闭";
  setText(ui.deviceNote, "正在打开摄像头，请允许访问…");
  try {
    // Borrow the paused game's stream without stopping or reopening it.
    const shared = webcamSession?.stream;
    const stream = shared || await captureCamera(current);
    if (!current()) {
      if (!shared) stream.getTracks().forEach(t => t.stop());
      return;
    }
    if (!shared) preview.owned = stream;
    const track = stream.getVideoTracks()[0];
    if (!track || track.readyState === "ended") throw new Error("Camera ended");
    preview.track = track;
    preview.onEnded = () => {
      if (!current()) return;
      stopCameraPreview();
      setText(ui.deviceNote, "摄像头已断开，请重新连接后预览。");
    };
    track.addEventListener("ended", preview.onEnded, {once:true});
    ui.cameraPreview.hidden = false;
    ui.cameraPreview.srcObject = stream;
    await ui.cameraPreview.play();
    if (!current()) return;
    setText(ui.deviceNote, "正在预览 " + (track.label || "摄像头") + "，可切换设备。");
    await refreshInputDevices();
  } catch (err) {
    if (!current()) return;
    stopCameraPreview();
    setText(ui.deviceNote, cameraError(err));
  }
}

async function detectMicrophone(button) {
  button.disabled = true;
  let probe;
  try {
    if (!voiceStream) probe = await navigator.mediaDevices.getUserMedia({video:false, audio:true});
    setText(ui.deviceNote, "麦克风检测成功，可在列表中选择。");
    await refreshInputDevices();
  } catch {
    setText(ui.deviceNote, "麦克风不可用，请检查连接和权限。");
  } finally {
    probe?.getTracks().forEach(track => track.stop());
    button.disabled = false;
  }
}

let resumeWebcam = false;
let graphicsLost = false;
let pageAway = false;

function viewSuspended() {
  return document.hidden || pageAway || graphicsLost;
}

function canTrackHands() {
  return !viewSuspended() && (game.state === "playing" ||
    (resumeWebcam && game.state === "paused" && ui.settingsScreen.classList.contains("hidden")));
}
const handCtx = ui.handCanvas.getContext("2d");

function closeHands(hands) {
  if (hands) Promise.resolve().then(() => hands.close()).catch(() => {});
}

// The pump awaits send() before requesting another camera frame. Even during
// model startup there can be at most one outstanding request per session.
function createHandsPipeline(session, options, onResults) {
  let worker, local, pending, ready = false, primed = false, closed = false;
  function stopWorker() {
    worker?.terminate();
    worker = null;
    pending?.(null);
  }
  function request(message, transfer, timeout) {
    return new Promise(resolve => {
      const timer = setTimeout(stopWorker, timeout);
      pending = result => {
        clearTimeout(timer);
        pending = null;
        resolve(result);
      };
      try { worker.postMessage(message, transfer); }
      catch { message.frame?.close(); stopWorker(); }
    });
  }
  if (typeof Worker === "function" && typeof OffscreenCanvas === "function" &&
      typeof createImageBitmap === "function") {
    try {
      worker = new Worker("./hand_worker.js?v=1");
      worker.onerror = worker.onmessageerror = stopWorker;
      worker.onmessage = ({ data }) => data.error ? stopWorker() : pending?.(data);
    } catch { stopWorker(); }
  }
  return {
    get backend() { return worker ? "worker" : "main"; },
    close() {
      if (closed) return;
      closed = true;
      stopWorker();
      closeHands(local);
    },
    async send(input) {
      if (worker && !ready) {
        // Leave time for the main-thread fallback within the 15s startup budget.
        // The bundled Hands GPU path can report ready in an OffscreenCanvas
        // yet return only empty detections. Keep CPU inference off the UI thread.
        const workerOptions = { ...options, useCpuInference: true };
        ready = Boolean((await request({ options: workerOptions }, [], 5000))?.ready);
        if (!ready) stopWorker();
      }
      if (closed || webcamSession !== session || !canTrackHands()) return;
      if (worker) {
        let frame;
        session.capturedAt = performance.now();
        try { frame = await createImageBitmap(input.image); }
        catch { stopWorker(); }
        if (frame && worker && !closed) {
          // The first frame also initializes the WASM graph and GPU kernels.
          const result = await request({ frame }, [frame], primed ? 3000 : 5000);
          primed = true;
          if (result) {
            onResults({ multiHandLandmarks: result.landmarks ? [result.landmarks] : [] });
            return;
          }
        } else {
          frame?.close();
        }
      }
      if (closed || webcamSession !== session || !canTrackHands()) return;
      if (!local) {
        local = new window.Hands({ locateFile: file => `./vendor/mediapipe/hands/${file}` });
        local.setOptions(options);
        local.onResults(onResults);
      }
      session.capturedAt = performance.now();
      await local.send(input);
    },
  };
}

// Tutorial has its own input guidance and no wave clock. For a real wave,
// keep the same pause as on foreground recovery until inference is usable.
function holdForHands() {
  if (game.state !== "playing" || !webcamSession || webcamSession.ready) return;
  resumeWebcam = true;
  pauseBattle();
}

// Settings blocks inference. Count permission, video and first-frame waits only
// while the player is outside the modal, including the automatic battle hold.
function syncHandStartupTimer() {
  const session = webcamSession;
  if (!session || session.ready) return;
  if (!ui.settingsScreen.classList.contains("hidden")) {
    if (session.startTimeout != null) {
      clearTimeout(session.startTimeout);
      session.startTimeout = null;
      session.startRemainingMs = Math.max(0, session.startDeadline - performance.now());
    }
    return;
  }
  if (session.startTimeout != null) return;
  session.startDeadline = performance.now() + session.startRemainingMs;
  const timer = setTimeout(() => {
    if (webcamSession !== session || session.ready || session.startTimeout !== timer) return;
    appendAgentLog("手势识别启动超时，已切回鼠标。", "sys");
    setControlMode("mouse", false, false);
  }, session.startRemainingMs);
  session.startTimeout = timer;
}

async function startWebcamHands() {
  if (viewSuspended()) {
    resumeWebcam = true;
    return;
  }
  if (webcamSession) return;
  if (!navigator.mediaDevices?.getUserMedia || typeof window.Hands === "undefined") {
    appendAgentLog("未检测到摄像头，已自动切回纯鼠标模式。", "sys");
    setControlMode("mouse", false, false);
    return;
  }
  const session = { stream: null, hands: null, cancelFrame: null, sending: false, lastVideoTime: -1,
    markAt: 0, frames: 0, totalMs: 0, maxMs: 0, idleSince: null, startRemainingMs: 15000 };
  perfMark("camera_session", { state: "request" });
  webcamSession = session;
  setText(ui.camLabel, resumeWebcam ? "正在恢复手势…" : "正在启动识别…");
  syncHandStartupTimer();
  try {
    const stream = await captureCamera(() => webcamSession === session);
    if (webcamSession !== session) {
      stream.getTracks().forEach((track) => track.stop());
      return;
    }
    session.stream = stream;
    session.onEnded = () => {
      if (webcamSession !== session) return;
      appendAgentLog("摄像头已断开，已切回鼠标。重新连接后可切换至手势模式。", "sys");
      setControlMode("mouse", false, false);
    };
    for (const track of stream.getTracks()) {
      track.addEventListener?.("ended", session.onEnded);
      if (track.readyState === "ended") return session.onEnded();
    }
    ui.webcam.srcObject = stream;
    await ui.webcam.play();
    if (webcamSession !== session) return;

    session.hands = createHandsPipeline(session, {
      maxNumHands: 1,
      modelComplexity: game.liteHands ? 0 : 1,
      minDetectionConfidence: 0.65,
      minTrackingConfidence: 0.55,
    }, (results) => {
      if (webcamSession !== session || session.discardResult || !canTrackHands()) return;
      // Cold WASM startup can return a gesture from several seconds ago.
      if (performance.now() - session.capturedAt > 250) {
        game.lastHandLms = null;
        cancelPendingInput();
        setText(ui.camLabel, "正在同步手势…");
        return;
      }
      if (!session.ready) {
        session.ready = true;
        clearTimeout(session.startTimeout);
      }
      if (resumeWebcam) {
        resumeWebcam = false;
        resumeBattle();
      }
      const detected = results?.multiHandLandmarks?.[0];
      const lms = isValidHand21(detected) ? detected : null;
      game.lastHandLms = lms;
      // A valid hand immediately restores full-rate tracking. Keep it through brief dropouts.
      session.idleSince = lms ? null : session.idleSince ?? performance.now();
      if (!lms) {
        setText(ui.camLabel, "等待手势");
        handleGestureUpdate(HAND_STATE.NONE, game.cursor.x, game.cursor.y, performance.now() * 0.001);
        return;
      }
      const info = classifyHand21(lms, {
        spFull: game.sp >= game.maxSp - 0.01,
        pinchActive: game.pinchActive,
      });
      const minX = game.leftHandMode ? 0.08 : 0.18;
      const mapX = Math.max(0, Math.min(1, (info.x - minX) / 0.74)) * window.innerWidth;
      const mapY = Math.max(0, Math.min(1, (info.y - 0.12) / 0.76)) * window.innerHeight;
      setText(ui.camLabel,
        info.state === HAND_STATE.ATTACK ? "☝ 单指普攻" :
        info.state === HAND_STATE.SEAL ? "✌ 结印画符" :
        info.state === HAND_STATE.PINCH ? "⚡ 捏指裂隙" :
        info.state === HAND_STATE.FIVE ? "🖐 五指护盾" : "手势待命");
      handleGestureUpdate(info.state, mapX, mapY, performance.now() * 0.001);
    });

    game.camActive = true;
    perfMark("camera_session", { state: "started" });
    void pumpWebcam(session);
  } catch (err) {
    if (webcamSession !== session) return;
    setText(ui.deviceNote, cameraError(err));
    appendAgentLog(cameraError(err) + " 已临时切回鼠标。", "sys");
    setControlMode("mouse", false, false);
  }
}

function stopWebcamHands(suspend = false) {
  const session = webcamSession;
  resumeWebcam = suspend && (Boolean(session) || resumeWebcam);
  webcamSession = null;
  game.camActive = false;
  game.lastHandLms = null;
  if (!session) return;
  perfMark("camera_session", { state: "stopped" });
  clearTimeout(session.startTimeout);
  session.cancelFrame?.();
  if (session.stream) {
    for (const track of session.stream.getTracks()) {
      track.removeEventListener?.("ended", session.onEnded);
      track.stop();
    }
    if (ui.webcam.srcObject === session.stream) ui.webcam.srcObject = null;
  }
  // A worker can be terminated mid-inference. The in-page WASM engine must
  // instead finish its in-flight call before its resources can be released.
  if (!session.sending || session.hands?.backend === "worker") session.hands?.close();
}

function cancelPendingInput() {
  if (webcamSession?.sending) webcamSession.discardResult = true;
  Object.assign(game, {
    mouseLeftDown: false, mouseRightDown: false, isDrawing: false,
    drawStroke: [], drawOrigin: null, liveGlyph: null, sealLastSeenAt: 0,
    pinchLastSeenAt: 0, pinchActive: false, pinchArmed: false,
    pinchStart: null, pinchCur: null, pinchFiredThisHold: false,
    handState: HAND_STATE.NONE, attackPoseAt: 0, fiveHold: 0,
  });
  riftUniforms.uCharge.value = 0;
}

function setControlMode(mode, notify = true, remember = true) {
  game.controlMode = mode === "mouse" ? "mouse" : "gesture";
  // A failed camera session must not overwrite the player's preferred mode.
  if (remember) {
    try { localStorage.setItem("fairy3d_control_mode", game.controlMode); } catch (_) {}
  }
  cancelPendingInput();

  if (game.controlMode === "gesture") {
    ui.btnMode.textContent = "纯手势";
    ui.btnMode.classList.add("active");
    if (ui.btnCamFeed) ui.btnCamFeed.classList.remove("hidden");
    ui.camPip?.classList.toggle("show-cam", game.showCamFeed);
    if (!webcamSession) ui.camLabel.textContent = "手势待命";
    startWebcamHands();
  } else {
    ui.btnMode.textContent = "纯鼠标";
    ui.btnMode.classList.remove("active");
    if (ui.btnCamFeed) ui.btnCamFeed.classList.add("hidden");
    if (ui.camPip) ui.camPip.classList.remove("show-cam");
    ui.camLabel.textContent = "鼠标映射";
    const wasRestoring = resumeWebcam;
    stopWebcamHands();
    if (wasRestoring) resumeBattle();
  }
  refreshSkillCostUI();
  if (notify && game.state === "playing") {
    showBanner(`已切换：${getModeBal().label}模式`, game.controlMode === "mouse" ? "任意处拖拽画符同步映入 AIR CANVAS" : "单手隔空画符 · 21 点赛博手骨追踪", 1.8);
  }
}

function scheduleWebcamFrame(session) {
  if (webcamSession !== session) return;
  const next = (_, metadata) => {
    session.cancelFrame = null;
    void pumpWebcam(session, metadata?.mediaTime);
  };
  if (typeof ui.webcam.requestVideoFrameCallback === "function") {
    const id = ui.webcam.requestVideoFrameCallback(next);
    session.cancelFrame = () => ui.webcam.cancelVideoFrameCallback(id);
  } else {
    const id = requestAnimationFrame(next);
    session.cancelFrame = () => cancelAnimationFrame(id);
  }
}

async function pumpWebcam(session, mediaTime) {
  if (webcamSession !== session || !session.hands) return;
  // 摄像头结果串行处理；切换模式后旧会话不能重启循环或回写输入。
  const videoTime = mediaTime ?? ui.webcam.currentTime;
  const dt = videoTime - session.lastVideoTime;
  // Use the media clock rather than callback jitter. Skip alternate 30 Hz frames
  // only after a second without a hand, never during a stroke or pinch.
  const idle = session.idleSince != null && performance.now() - session.idleSince >= 1000 &&
    quality.eco && !game.isDrawing && !game.pinchActive;
  if (canTrackHands() && ui.webcam.readyState >= 2 &&
      dt !== 0 && (!idle || dt < 0 || dt >= 0.055)) {
    session.lastVideoTime = videoTime;
    session.sending = true;
    session.discardResult = false;
    const t0 = performance.now();
    try {
      await session.hands.send({ image: ui.webcam });
      if (webcamSession === session) {
        const t = performance.now();
        session.frames++;
        session.totalMs += t - t0;
        session.maxMs = Math.max(session.maxMs, t - t0);
        if (t - session.markAt >= 1000) {
          perfMark("camera_inference_window", {
            backend: session.hands.backend,
            frames: session.frames,
            meanMs: +(session.totalMs / session.frames).toFixed(1),
            maxMs: +session.maxMs.toFixed(1),
          });
          session.markAt = t;
          session.frames = session.totalMs = session.maxMs = 0;
        }
      }
    } catch (_) {
      if (webcamSession === session) {
        appendAgentLog("摄像头追踪不可用，已自动切回纯鼠标模式。", "sys");
        setControlMode("mouse", false, false);
      }
    } finally {
      session.sending = false;
      if (webcamSession !== session) session.hands.close();
    }
  }
  scheduleWebcamFrame(session);
}

const HAND_EDGES = [
  [0,1],[1,2],[2,3],[3,4],[0,5],[5,6],[6,7],[7,8],
  [5,9],[9,10],[10,11],[11,12],[9,13],[13,14],[14,15],[15,16],
  [13,17],[17,18],[18,19],[19,20],[0,17],
];

const GLYPH_GHOST_PTS = {
  V: [[0.24, 0.24], [0.50, 0.78], [0.76, 0.24]],
  Z: [[0.24, 0.26], [0.76, 0.26], [0.24, 0.76], [0.76, 0.76]],
  W: [[0.18, 0.26], [0.34, 0.76], [0.50, 0.42], [0.66, 0.76], [0.82, 0.26]],
};

let airIdleElapsed = 0;
let airWasActive = false;
let airWasFull = false;
let airGrid = null;
let airGridSize = 0;
function renderAirCanvas(now, dt) {
  if (!handCtx || !ui.handCanvas) return;
  const cw = ui.handCanvas.width;
  const ch = ui.handCanvas.height;
  const spFull = game.sp >= game.maxSp;
  const isDrawing = game.drawStroke.length > 1;
  const active = isDrawing || game.airCastFx.active || game.pinchActive ||
    game.controlMode === "mouse" || Boolean(game.lastHandLms);
  airIdleElapsed += dt;
  if (!active && !airWasActive && spFull === airWasFull && airIdleElapsed < 1 / 30 - 1e-6) return;
  dt = airIdleElapsed;
  airIdleElapsed = 0;
  airWasActive = active;
  airWasFull = spFull;
  handCtx.clearRect(0, 0, cw, ch);
  const accent = spFull ? "#e879f9" : (game.liveGlyph ? SKILLS[game.liveGlyph].color : "#38bdf8");

  if (ui.airDeck) {
    ui.airDeck.classList.toggle("sp-ready", spFull && game.state === "playing");
    ui.airDeck.classList.toggle("casting", isDrawing || game.airCastFx.active);
  }

  // 1. 精致全息科技网格 + 居中雷达准星 + 微光扫描线
  handCtx.save();
  handCtx.strokeStyle = spFull ? "rgba(232, 121, 249, 0.14)" : "rgba(56, 189, 248, 0.13)";
  handCtx.lineWidth = 1;
  const gridSize = cw * 65536 + ch;
  if (airGridSize !== gridSize || !airGrid) {
    airGrid = new Path2D();
    airGridSize = gridSize;
    for (let x = 40; x < cw; x += 40) { airGrid.moveTo(x, 0); airGrid.lineTo(x, ch); }
    for (let y = 40; y < ch; y += 40) { airGrid.moveTo(0, y); airGrid.lineTo(cw, y); }
  }
  handCtx.stroke(airGrid);
  if (!isDrawing && handAimIcon.complete && handAimIcon.naturalWidth) {
    const size = Math.min(cw, ch) * 0.27;
    handCtx.save();
    handCtx.globalAlpha = 0.38;
    handCtx.drawImage(handAimIcon, (cw - size) / 2, (ch - size) / 2, size, size);
    handCtx.restore();
  }

  // 中心同心瞄准环与缓慢旋转雷达线
  const cx = cw * 0.5;
  const cy = ch * 0.5;
  handCtx.strokeStyle = spFull ? "rgba(250, 204, 21, 0.24)" : "rgba(56, 189, 248, 0.22)";
  handCtx.lineWidth = 1.2;
  handCtx.beginPath();
  handCtx.arc(cx, cy, 118, 0, Math.PI * 2);
  handCtx.stroke();
  handCtx.setLineDash([6, 8]);
  handCtx.beginPath();
  handCtx.arc(cx, cy, 74, now * 0.45, now * 0.45 + Math.PI * 2);
  handCtx.stroke();
  handCtx.setLineDash([]);

  const scanAng = now * 1.1;
  const gradSweep = handCtx.createLinearGradient(cx, cy, cx + Math.cos(scanAng) * 124, cy + Math.sin(scanAng) * 124);
  gradSweep.addColorStop(0, "rgba(56, 189, 248, 0.0)");
  gradSweep.addColorStop(1, spFull ? "rgba(232, 121, 249, 0.35)" : "rgba(103, 232, 249, 0.28)");
  handCtx.strokeStyle = gradSweep;
  handCtx.lineWidth = 2;
  handCtx.beginPath();
  handCtx.moveTo(cx, cy);
  handCtx.lineTo(cx + Math.cos(scanAng) * 124, cy + Math.sin(scanAng) * 124);
  handCtx.stroke();

  // 水平扫描光带
  const scanY = ((now * 58) % (ch + 60)) - 30;
  const barG = handCtx.createLinearGradient(0, scanY - 18, 0, scanY + 18);
  barG.addColorStop(0, "rgba(56, 189, 248, 0)");
  barG.addColorStop(0.5, spFull ? "rgba(232, 121, 249, 0.14)" : "rgba(56, 189, 248, 0.12)");
  barG.addColorStop(1, "rgba(56, 189, 248, 0)");
  handCtx.fillStyle = barG;
  handCtx.fillRect(0, scanY - 18, cw, 36);
  handCtx.restore();

  // 2. 识别中的虚影符文模板引导（V / Z / W / ○）
  const activeGhost = game.liveGlyph || (game.airCastFx.active ? game.airCastFx.glyph : null);
  if (activeGhost) {
    const gc = SKILLS[activeGhost] ? SKILLS[activeGhost].color : "#67e8f9";
    handCtx.save();
    handCtx.strokeStyle = gc;
    handCtx.globalAlpha = game.airCastFx.active ? 0.45 : 0.26;
    handCtx.lineWidth = 4;
    handCtx.setLineDash([8, 7]);
    handCtx.lineCap = "round";
    handCtx.lineJoin = "round";
    handCtx.beginPath();
    if (activeGhost === "O") {
      handCtx.arc(cx, cy, 108, 0, Math.PI * 2);
    } else if (GLYPH_GHOST_PTS[activeGhost]) {
      const gp = GLYPH_GHOST_PTS[activeGhost];
      handCtx.moveTo(gp[0][0] * cw, gp[0][1] * ch);
      for (let i = 1; i < gp.length; i++) handCtx.lineTo(gp[i][0] * cw, gp[i][1] * ch);
    }
    handCtx.stroke();
    handCtx.restore();
  }

  // 3. 纯手势模式：精致 21 点发光赛博手骨线框（单指青蓝普攻 / 双指琥珀金结印 / 五指翡翠护盾 / 捏指紫红裂隙）
  if (game.controlMode === "gesture" && game.lastHandLms) {
    const lms = game.lastHandLms;
    const px = (i) => (1 - lms[i].x) * cw;
    const py = (i) => lms[i].y * ch;
    const isPinch = game.handState === HAND_STATE.PINCH;
    const isFive = game.handState === HAND_STATE.FIVE;
    const isSeal = game.handState === HAND_STATE.SEAL;
    const boneCol = isPinch ? "#e879f9" : (isFive ? "#34d399" : (isSeal ? "#facc15" : "#38bdf8"));

    handCtx.save();
    // 掌骨半透明填充
    handCtx.beginPath();
    for (const [idx, k] of [0, 1, 5, 9, 13, 17].entries()) {
      if (idx === 0) handCtx.moveTo(px(k), py(k));
      else handCtx.lineTo(px(k), py(k));
    }
    handCtx.closePath();
    handCtx.fillStyle = isPinch
      ? "rgba(232, 121, 249, 0.14)"
      : (isFive ? "rgba(52, 211, 153, 0.22)" : (isSeal ? "rgba(250, 204, 21, 0.18)" : "rgba(56, 189, 248, 0.14)"));
    handCtx.fill();

    // 五指张开护盾蓄力环
    if (isFive && game.fiveHold > 0.02) {
      const pcx = px(9);
      const pcy = py(9);
      handCtx.strokeStyle = "#6ee7b7";
      handCtx.shadowColor = "#34d399";
      handCtx.shadowBlur = 16;
      handCtx.lineWidth = 4.5;
      handCtx.beginPath();
      handCtx.arc(pcx, pcy, 54, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * game.fiveHold);
      handCtx.stroke();
    }

    // 外层发光骨架
    handCtx.shadowColor = boneCol;
    handCtx.shadowBlur = 14;
    handCtx.strokeStyle = boneCol;
    handCtx.lineWidth = 3.2;
    handCtx.lineCap = "round";
    handCtx.beginPath();
    for (const [a, b] of HAND_EDGES) {
      handCtx.moveTo(px(a), py(a));
      handCtx.lineTo(px(b), py(b));
    }
    handCtx.stroke();

    // 内层高光芯线
    handCtx.shadowBlur = 0;
    handCtx.strokeStyle = "rgba(224, 242, 254, 0.85)";
    handCtx.lineWidth = 1.2;
    handCtx.stroke();

    // 21 个关节发光节点
    for (let i = 0; i < 21; i++) {
      const isTip = i === 4 || i === 8 || i === 12;
      handCtx.fillStyle = isTip ? "#fde047" : "#67e8f9";
      handCtx.beginPath();
      handCtx.arc(px(i), py(i), i === 8 ? 6.2 : (isTip ? 4.8 : 3.0), 0, Math.PI * 2);
      handCtx.fill();
      if (i === 8) {
        handCtx.strokeStyle = isPinch ? "#f0abfc" : "#fde047";
        handCtx.lineWidth = 1.8;
        handCtx.beginPath();
        handCtx.arc(px(i), py(i), 11 + Math.sin(now * 8) * 2.5, 0, Math.PI * 2);
        handCtx.stroke();
      }
    }

    // 捏指能量桥
    if (isPinch) {
      handCtx.strokeStyle = "#fde047";
      handCtx.shadowColor = "#e879f9";
      handCtx.shadowBlur = 16;
      handCtx.lineWidth = 3;
      handCtx.beginPath();
      handCtx.moveTo(px(4), py(4));
      handCtx.lineTo(px(8), py(8));
      handCtx.stroke();
    }
    handCtx.restore();
  }

  // 4. 实时发光符文轨迹映射（手势与全屏鼠标拖拽均丝滑居中呈现在 AIR CANVAS 内）
  if (isDrawing) {
    const pts = game.drawStroke;
    const mouse = game.controlMode === "mouse";
    const orig = game.drawOrigin || pts[0];
    const scale = Math.min(cw, ch) / Math.min(window.innerWidth * 0.42, window.innerHeight * 0.48, 380) * 0.72;
    const xFactor = cw / Math.max(1, window.innerWidth);
    const yFactor = ch / Math.max(1, window.innerHeight);
    const pad = mouse ? 22 : 16;
    let tipX, tipY;
    const strokeCol = game.liveGlyph ? SKILLS[game.liveGlyph].color : "#fde047";
    handCtx.save();
    handCtx.lineCap = "round";
    handCtx.lineJoin = "round";
    handCtx.shadowColor = strokeCol;
    handCtx.shadowBlur = 18;
    handCtx.strokeStyle = strokeCol;
    handCtx.lineWidth = 6.5;
    handCtx.beginPath();
    for (let i = 0; i < pts.length; i++) {
      const p = pts[i];
      tipX = THREE.MathUtils.clamp(mouse ? cx + (p.x - orig.x) * scale : p.x * xFactor, pad, cw - pad);
      tipY = THREE.MathUtils.clamp(mouse ? cy + (p.y - orig.y) * scale : p.y * yFactor, pad, ch - pad);
      if (i === 0) handCtx.moveTo(tipX, tipY);
      else handCtx.lineTo(tipX, tipY);
    }
    handCtx.stroke();

    handCtx.shadowBlur = 0;
    handCtx.strokeStyle = "#ffffff";
    handCtx.lineWidth = 2.2;
    handCtx.stroke();

    // 笔尖能量彗星头
    handCtx.fillStyle = "#fef08a";
    handCtx.shadowColor = strokeCol;
    handCtx.shadowBlur = 16;
    handCtx.beginPath();
    handCtx.arc(tipX, tipY, 7.5, 0, Math.PI * 2);
    handCtx.fill();
    handCtx.restore();
  } else if (game.controlMode === "mouse") {
    // 鼠标待机十字准星映射
    const mx = (game.cursor.x / Math.max(1, window.innerWidth)) * cw;
    const my = (game.cursor.y / Math.max(1, window.innerHeight)) * ch;
    handCtx.save();
    handCtx.strokeStyle = "rgba(103, 232, 249, 0.72)";
    handCtx.lineWidth = 1.6;
    handCtx.beginPath();
    handCtx.arc(mx, my, 9, 0, Math.PI * 2);
    handCtx.moveTo(mx - 15, my); handCtx.lineTo(mx - 5, my);
    handCtx.moveTo(mx + 5, my); handCtx.lineTo(mx + 15, my);
    handCtx.moveTo(mx, my - 15); handCtx.lineTo(mx, my - 5);
    handCtx.moveTo(mx, my + 5); handCtx.lineTo(mx, my + 15);
    handCtx.stroke();
    handCtx.restore();
  }

  // 5. 施法成功瞬间脉冲环与大号符文反馈
  if (game.airCastFx.active) {
    game.airCastFx.t += dt;
    const u = game.airCastFx.t / game.airCastFx.dur;
    if (u >= 1) {
      game.airCastFx.active = false;
    } else {
      const a = 1 - u;
      handCtx.save();
      handCtx.strokeStyle = game.airCastFx.color;
      handCtx.globalAlpha = a * 0.9;
      handCtx.lineWidth = 4 * a + 1;
      handCtx.shadowColor = game.airCastFx.color;
      handCtx.shadowBlur = 20;
      handCtx.beginPath();
      handCtx.arc(cx, cy, 34 + u * 136, 0, Math.PI * 2);
      handCtx.stroke();

      handCtx.font = "900 72px Consolas, Microsoft YaHei UI";
      handCtx.textAlign = "center";
      handCtx.textBaseline = "middle";
      handCtx.fillStyle = game.airCastFx.color;
      handCtx.globalAlpha = a * 0.88;
      handCtx.fillText(game.airCastFx.glyph === "O" ? "🖐" : game.airCastFx.glyph, cx, cy);
      handCtx.restore();
    }
  }

  // 6. 更新底部状态文字
  if (ui.airGlyphBadge) {
    if (game.controlMode === "gesture" && game.pinchActive && spFull && game.state === "playing") {
      setText(ui.airGlyphBadge, game.pinchArmed ? "🤏 裂隙已锁定 · 继续横向拉开约 1/5 屏宽" : "🤏 识别捏指中…");
      ui.airGlyphBadge.classList.add("locked");
    } else if (game.controlMode === "gesture" && game.handState === HAND_STATE.FIVE && game.fiveHold > 0.02) {
      setText(ui.airGlyphBadge, `🖐 五指张开蓄力护盾 ${Math.round(game.fiveHold * 10) * 10}%`);
      ui.airGlyphBadge.classList.add("locked");
    } else if (game.liveGlyph && SKILLS[game.liveGlyph]) {
      setText(ui.airGlyphBadge, `已锁定：${game.liveGlyph === "O" ? "🖐" : game.liveGlyph} · ${SKILLS[game.liveGlyph].name}`);
      ui.airGlyphBadge.classList.add("locked");
    } else if (game.controlMode === "gesture" && game.handState === HAND_STATE.SEAL) {
      setText(ui.airGlyphBadge, "✌ 结印模式已激活 · 请凌空画 V / Z / W");
      ui.airGlyphBadge.classList.add("locked");
    } else if (game.controlMode === "gesture" && game.handState === HAND_STATE.ATTACK) {
      setText(ui.airGlyphBadge, "☝ 单指普攻模式（不画符 · 切✌双指开始结印）");
      ui.airGlyphBadge.classList.remove("locked");
    } else if (spFull && game.state === "playing") {
      setText(ui.airGlyphBadge, "⚡ SP 100% · 捏指 / 右键全屏撕开裂隙！");
      ui.airGlyphBadge.classList.add("locked");
    } else {
      setText(ui.airGlyphBadge, "☝单指普攻 · ✌双指画 V/Z/W · 🖐五指护盾");
      ui.airGlyphBadge.classList.remove("locked");
    }
  }
}

// ==================== 鼠标 + 键盘兼容交互 ====================
function isBattleSurface(target) {
  return !target?.closest?.("button, input, textarea, select, a, [contenteditable], .skill-card, #agent-panel, #tut-hud");
}

window.addEventListener("contextmenu", (e) => {
  if (game.state === "playing" && game.controlMode === "mouse" && isBattleSurface(e.target)) e.preventDefault();
});
window.addEventListener("blur", cancelPendingInput);
document.addEventListener("visibilitychange", () => {
  perfMark("view_visibility", { visible: !document.hidden });
  syncViewPause();
});

window.addEventListener("mousedown", (e) => {
  if (game.state !== "playing" || game.controlMode !== "mouse") return;
  if (!isBattleSurface(e.target) || game.mouseLeftDown || game.mouseRightDown) return;
  const now = performance.now() * 0.001;
  if (e.button === 0) {
    game.mouseLeftDown = true;
    game.drawOrigin = { x: e.clientX, y: e.clientY };
    game.drawStroke = [{ x: e.clientX, y: e.clientY }];
    game.drawLastMoveAt = now;
    game.isDrawing = true;
    handleGestureUpdate(HAND_STATE.SWORD, e.clientX, e.clientY, now);
  } else if (e.button === 2) {
    game.mouseRightDown = true;
    handleGestureUpdate(HAND_STATE.PINCH, e.clientX, e.clientY, now);
  }
});

window.addEventListener("mousemove", (e) => {
  if (game.controlMode !== "mouse") return;
  if ((game.mouseLeftDown && !(e.buttons & 1)) || (game.mouseRightDown && !(e.buttons & 2))) {
    cancelPendingInput(); // release outside the window: discard, never cast
  }
  const now = performance.now() * 0.001;
  if (game.mouseLeftDown) {
    handleGestureUpdate(HAND_STATE.SWORD, e.clientX, e.clientY, now);
  } else if (game.mouseRightDown) {
    handleGestureUpdate(HAND_STATE.PINCH, e.clientX, e.clientY, now);
  } else {
    game.cursor.x = e.clientX;
    game.cursor.y = e.clientY;
  }
});

window.addEventListener("mouseup", (e) => {
  if (game.controlMode !== "mouse") return;
  const now = performance.now() * 0.001;
  if (e.button === 0 && game.mouseLeftDown) {
    game.mouseLeftDown = false;
    handleGestureUpdate(HAND_STATE.OPEN, e.clientX, e.clientY, now);
  } else if (e.button === 2 && game.mouseRightDown) {
    game.mouseRightDown = false;
    handleGestureUpdate(HAND_STATE.OPEN, e.clientX, e.clientY, now);
  }
});

window.addEventListener("keydown", (e) => {
  if (viewSuspended() || e.defaultPrevented || e.repeat || e.isComposing || e.ctrlKey || e.metaKey || e.altKey) return;
  if (document.activeElement?.closest?.("input, textarea, select, [contenteditable]")) return;
  if ((e.key === " " || e.key === "Enter") && document.activeElement?.closest?.("button, a")) return;
  if (e.key !== "Escape" && ui.settingsScreen && !ui.settingsScreen.classList.contains("hidden")) return;
  if (e.key === "Escape") {
    if (ui.settingsScreen && !ui.settingsScreen.classList.contains("hidden")) {
      closeSettingsModal();
      return;
    }
    if (prologue.isActive()) {
      prologue.skip();
      return;
    }
    if (phase2Cutscene.isActive()) {
      phase2Cutscene.skip();
      return;
    }
    if (game.state === "playing" && game.tutorial) {
      tutorial.skip();
      return;
    }
    if (game.state === "mode_select") {
      openStageSelect(1);
      return;
    }
    if (game.state === "stage_select") {
      openTitleScreen();
      return;
    }
    if (game.state === "playing" || (game.state === "paused" && resumeWebcam)) {
      openSettingsModal();
      return;
    }
  }
  if (prologue.isActive() && (e.key === " " || e.key === "Enter")) {
    e.preventDefault();
    prologue.advance();
    return;
  }
  if (game.state === "dialogue" && (e.key === " " || e.key === "Enter")) {
    e.preventDefault();
    ui.zzzTextbox.click();
    return;
  }
  if (e.key === "r" || e.key === "R") {
    if (game.state === "title" || game.state === "stage_select" || game.state === "mode_select" || game.state === "prologue" || prologue.isActive()) return;
    e.preventDefault();
    startStage(game.stage, { mode: game.controlMode, skipPrologue: true, skipModePrompt: true });
  } else if (game.state === "playing") {
    if (e.key === "1") castGlyphSpell("V");
    else if (e.key === "2") castGlyphSpell("Z");
    else if (e.key === "3") castGlyphSpell("W");
    else if (e.key === "4") castGlyphSpell("O");
    else if (DEBUG_MODE && (e.key === "f" || e.key === "F")) {
      game.sp = game.maxSp;
      showBanner("⚡ SP 已满 100%！", "调试模式：捏指平移或按空格 / 右键拖拽撕裂空间！", 2.0);
    } else if (DEBUG_MODE && (e.key === "b" || e.key === "B") && !game.tutorial) {
      spawnEnemy("boss");
      showBanner("⚠ BOSS 降临 · 加密绝对护盾", "调试模式：等待蓝方 Fairy 破译 3 步画符密码破盾！", 2.2);
    } else if (DEBUG_MODE && (e.key === "g" || e.key === "G")) {
      executeAgentTool({ name: "deploy_gravity_well", args: { duration: 5.8 } });
    } else if (DEBUG_MODE && (e.key === "u" || e.key === "U") && !game.tutorial) {
      openForgeModal(null);
    } else if (DEBUG_MODE && (e.key === "y" || e.key === "Y") && !game.tutorial) {
      startYoukaiCutscene();
    } else if (e.key === "i" || e.key === "I") {
      toggleAgentInspector();
    } else if (e.key === " ") {
      e.preventDefault();
      triggerSpatialRiftUltimate({ x: 0.14, y: 0.62 }, { x: 0.86, y: 0.36 });
    }
  }
});

// ==================== 独立开始界面 / 三关选关界面 / 教程模式弹窗 & 开局流程 ====================
function setMenuMode(on) {
  document.body.classList.toggle("menu-mode", Boolean(on));
  if (on) bgm.play("menu", { fadeMs: 550 });
}

// 浏览器可能拦截首次自动播放。用户首次点击或按键时重试，沿用同一个音频对象。
function resumeMenuMusic() {
  if (bgm.currentKey === "menu" && bgm.enabled && bgm.audio?.paused && !viewSuspended()) {
    bgm.play("menu", { fadeMs: 350 });
  }
}
window.addEventListener("click", resumeMenuMusic, { capture: true, once: true });
window.addEventListener("keydown", resumeMenuMusic, { capture: true, once: true });

function hideAllMenuScreens() {
  setMenuMode(false);
  if (ui.titleScreen) ui.titleScreen.classList.add("hidden");
  if (ui.stageSelectScreen) ui.stageSelectScreen.classList.add("hidden");
  if (ui.modeSelectScreen) ui.modeSelectScreen.classList.add("hidden");
}

function syncStageSelectUI() {
  const cleared = new Set(loadClearedStages());
  for (const id of [1, 2, 3]) {
    const btn = ui[`btnStage${id}`];
    if (btn) btn.classList.toggle("active", game.selectedStage === id);
    const badge = ui[`stageClear${id}`];
    if (badge) badge.classList.toggle("hidden", !cleared.has(id));
  }
}

function selectStage(stageId) {
  const id = [1, 2, 3].includes(Number(stageId)) ? Number(stageId) : 1;
  game.selectedStage = id;
  syncStageSelectUI();
}

function openTitleScreen() {
  resetGame(false, { quiet: true, keepMenu: true, stage: game.selectedStage });
  game.state = "title";
  setMenuMode(true);
  if (ui.stageSelectScreen) ui.stageSelectScreen.classList.add("hidden");
  if (ui.modeSelectScreen) ui.modeSelectScreen.classList.add("hidden");
  if (ui.titleScreen) ui.titleScreen.classList.remove("hidden");
}

function openStageSelect(preferredStage = null) {
  if ([1, 2, 3].includes(Number(preferredStage))) {
    game.selectedStage = Number(preferredStage);
  }
  resetGame(false, { quiet: true, keepMenu: true, stage: game.selectedStage });
  game.state = "stage_select";
  setMenuMode(true);
  syncStageSelectUI();
  if (ui.titleScreen) ui.titleScreen.classList.add("hidden");
  if (ui.modeSelectScreen) ui.modeSelectScreen.classList.add("hidden");
  if (ui.stageSelectScreen) ui.stageSelectScreen.classList.remove("hidden");
}

function openModeSelectForTutorial(replay = false) {
  resetGame(false, { quiet: true, stage: 1 });
  hideAllMenuScreens();
  game.state = "mode_select";
  game.pendingTutorialReplay = Boolean(replay);
  if (ui.modeSelectScreen) ui.modeSelectScreen.classList.remove("hidden");
}

function runPrologueComic(onDone) {
  if (prologue.isDone()) {
    onDone();
    return;
  }
  hideAllMenuScreens();
  prologue.start({ replay: false, onDone });
}

function handleStageClear(stageId) {
  const s = Number(stageId) || game.stage || 1;
  const stageCfg = getStageConfig(s);
  markStageCleared(s);
  bgm.fadeOutStop(900);
  stopBattleVoice();
  stopWebcamHands();
  cancelAgentOrders();
  game.state = "gameover";
  if (ui.stageClearScreen) {
    setText(ui.stageClearBadge, `STAGE 0${s} CLEAR`);
    setText(ui.stageClearTitle, s === 1 ? "第 1 关 · 体感校准完成" : "第 2 关 · 中枢防线肃清");
    setText(
      ui.stageClearDesc,
      s === 1
        ? "你已掌握普攻、V/Z/W 符文、五指护盾、空间裂隙与核心定位。第 2 关将迎来红蓝双 AI 实时博弈与机械领主！"
        : "你与 Fairy 联手击碎了机械领主的 2 步加密护盾！下一关将直面全 6 类构装体与 YouKai 的终局裂隙。"
    );
    if (ui.stageClearStats) {
      ui.stageClearStats.innerHTML =
        `关卡：<b>第 ${s} 关 · ${stageCfg.name}（${stageCfg.waves}/${stageCfg.waves} 波）</b> · 模式：<b>${getModeBal().label}</b><br/>` +
        `总分：<b>${game.score}</b> · 总击杀：<b>${game.totalKills}</b> · 剩余 HP：<b>${Math.ceil(game.hp)}</b>`;
    }
    if (ui.btnStageNext) {
      ui.btnStageNext.textContent = s === 1 ? "进入第 2 关：中枢防线 ▸" : "进入第 3 关：终局裂隙 ▸";
      ui.btnStageNext.dataset.nextStage = String(Math.min(3, s + 1));
    }
    ui.stageClearScreen.classList.remove("hidden");
    requestPostRunReflection(`stage_${s}_clear`, ui.stageClearReflectionBody);
  } else {
    startStage(Math.min(3, s + 1), { skipPrologue: true });
  }
}

function startStage(stageId, opts = {}) {
  const s = [1, 2, 3].includes(Number(stageId)) ? Number(stageId) : 1;
  game.selectedStage = s;
  game.stage = s;
  syncStageSelectUI();
  hideAllMenuScreens();
  const mode = opts.mode || game.controlMode || "gesture";

  if (s === 1) {
    const afterPrologue = () => {
      if (!opts.skipModePrompt) {
        openModeSelectForTutorial(Boolean(opts.replay));
        return;
      }
      setControlMode(mode, false);
      tutorial.start({
        replay: Boolean(opts.replay),
        onComplete: () => handleStageClear(1),
        onSkip: () => startStage(2, { mode: game.controlMode, skipPrologue: true }),
      });
    };
    if (opts.skipPrologue || prologue.isDone()) afterPrologue();
    else {
      game.state = "prologue";
      runPrologueComic(afterPrologue);
    }
    return;
  }

  setControlMode(mode, false);
  resetGame(true, { stage: s, skipStartVoice: Boolean(opts.skipStartVoice) });
}

// 默认记录第一个未通关关卡作为高亮项，初始停留在独立全屏开始界面（不引用尚未初始化的 tutorial，避免 TDZ 卡死）
(() => {
  const cleared = new Set(loadClearedStages());
  let tutDone = false;
  try { tutDone = localStorage.getItem(TUTORIAL_DONE_KEY) === "1"; } catch (_) {}
  if (!tutDone || !cleared.has(1)) selectStage(1);
  else if (!cleared.has(2)) selectStage(2);
  else selectStage(3);
  setMenuMode(true);
})();

window.addEventListener("mousemove", (e) => {
  if (game.state === "title" || game.state === "stage_select") {
    menuPointer.x = THREE.MathUtils.clamp((e.clientX / Math.max(1, window.innerWidth)) * 2 - 1, -1, 1);
    menuPointer.y = THREE.MathUtils.clamp((e.clientY / Math.max(1, window.innerHeight)) * 2 - 1, -1, 1);
  }
});

if (ui.btnEnterStages) ui.btnEnterStages.addEventListener("click", () => openStageSelect());
if (ui.btnTitleSettings) ui.btnTitleSettings.addEventListener("click", () => openSettingsModal());
if (ui.btnStagesBack) ui.btnStagesBack.addEventListener("click", () => openTitleScreen());
for (const sid of [1, 2, 3]) {
  const btn = ui[`btnStage${sid}`];
  if (btn) {
    btn.addEventListener("mouseenter", () => { hoveredStage = sid; });
    btn.addEventListener("mouseleave", () => { if (hoveredStage === sid) hoveredStage = 0; });
    btn.addEventListener("click", () => startStage(sid));
  }
}
$("btn-start-gesture").addEventListener("click", () => {
  if (game.state === "mode_select") startStage(1, { mode: "gesture", skipPrologue: true, skipModePrompt: true, replay: game.pendingTutorialReplay });
});
$("btn-start-mouse").addEventListener("click", () => {
  if (game.state === "mode_select") startStage(1, { mode: "mouse", skipPrologue: true, skipModePrompt: true, replay: game.pendingTutorialReplay });
});
$("btn-restart").addEventListener("click", () => startStage(game.stage, { mode: game.controlMode, skipPrologue: true, skipModePrompt: true }));
if (ui.btnGoStages) ui.btnGoStages.addEventListener("click", () => openStageSelect(game.stage));
if (ui.btnEndStages) ui.btnEndStages.addEventListener("click", () => openStageSelect(3));
if (ui.btnStageNext) {
  ui.btnStageNext.addEventListener("click", () => {
    const nextId = Number(ui.btnStageNext.dataset.nextStage || Math.min(3, game.stage + 1));
    startStage(nextId, { mode: game.controlMode, skipPrologue: true });
  });
}
if (ui.btnStageReplay) {
  ui.btnStageReplay.addEventListener("click", () => startStage(game.stage, { mode: game.controlMode, skipPrologue: true, skipModePrompt: true, replay: true }));
}
if (ui.btnStageMenu) ui.btnStageMenu.addEventListener("click", () => openStageSelect(game.stage));
ui.btnMode.addEventListener("click", () => {
  setControlMode(game.controlMode === "gesture" ? "mouse" : "gesture", true);
  if (!game.tutorial) holdForHands();
});
$("btn-hand-mouse").addEventListener("click", () => setControlMode("mouse"));
function syncAudioAndSettingsUI() {
  reportQuality();
  if (ui.btnBgm) {
    ui.btnBgm.textContent = bgm.enabled ? "BGM:开" : "BGM:关";
    ui.btnBgm.classList.toggle("active", bgm.enabled);
  }
  if (ui.chkSetBgm) ui.chkSetBgm.checked = bgm.enabled;
  const volPct = Math.round(bgm.baseVolume * 100);
  if (ui.rngBgmVol) ui.rngBgmVol.value = String(volPct);
  if (ui.bgmVolVal) ui.bgmVolVal.textContent = `${volPct}%`;
  if (ui.chkSetSfx) ui.chkSetSfx.checked = audio.enabled;
  if (ui.btnSfx) {
    ui.btnSfx.textContent = audio.enabled ? "音效:开" : "音效:关";
    ui.btnSfx.classList.toggle("active", audio.enabled);
  }
  if (ui.chkSetFullscreenDraw) ui.chkSetFullscreenDraw.checked = game.fullscreenDraw;
  if (ui.btnFullscreenDraw) {
    ui.btnFullscreenDraw.textContent = game.fullscreenDraw ? "全屏:开" : "全屏:关";
    ui.btnFullscreenDraw.classList.toggle("active", game.fullscreenDraw);
  }
  if (ui.airModeHint) ui.airModeHint.textContent = game.fullscreenDraw ? "全屏画符" : "区画模式";
  ui.chkLiteHands.checked = game.liteHands;
  if (ui.chkSetLeftHand) ui.chkSetLeftHand.checked = game.leftHandMode;
  if (ui.btnLeftHand) {
    ui.btnLeftHand.textContent = game.leftHandMode ? "左手:开" : "左手:关";
    ui.btnLeftHand.classList.toggle("active", game.leftHandMode);
  }
  if (ui.chkSetCamFeed) ui.chkSetCamFeed.checked = game.showCamFeed;
  if (ui.btnCamFeed) {
    ui.btnCamFeed.textContent = game.showCamFeed ? "实拍:开" : "实拍:关";
    ui.btnCamFeed.classList.toggle("active", game.showCamFeed);
  }
  if (ui.chkSetVoice) ui.chkSetVoice.checked = game.voiceEnabled;
}

function setFullscreenDraw(enabled, notify = false) {
  game.fullscreenDraw = Boolean(enabled);
  syncAudioAndSettingsUI();
  if (notify && game.state === "playing") {
    showBanner(
      game.fullscreenDraw ? "已开启：全屏画符叠加" : "已切回：AIR CANVAS 洁净区画",
      game.fullscreenDraw ? "主战场同步显示符文笔迹与剑指切割" : "主战场保持纯净，符文仅在 AIR CANVAS 显示",
      1.6
    );
  }
}

function setSfxEnabled(enabled) {
  audio.enabled = Boolean(enabled);
  syncAudioAndSettingsUI();
}

function setCamFeed(enabled) {
  game.showCamFeed = Boolean(enabled);
  if (ui.camPip) ui.camPip.classList.toggle("show-cam", game.showCamFeed);
  syncAudioAndSettingsUI();
}

function setLeftHandMode(enabled, notify = true) {
  game.leftHandMode = Boolean(enabled);
  try { localStorage.setItem("fairy3d_left_hand", game.leftHandMode ? "1" : "0"); } catch (_) {}
  document.body.classList.toggle("left-hand", game.leftHandMode);
  syncAudioAndSettingsUI();
  if (notify && game.state === "playing") {
    showBanner(
      game.leftHandMode ? "已切换：左手模式" : "已切换：右手模式",
      game.leftHandMode ? "AIR CANVAS 移至左侧 · 请在左侧舒适区用一只手" : "AIR CANVAS 位于右侧 · 请在右侧舒适区用一只手",
      1.8
    );
  }
}

// ==================== 设置时停：打开设置时整个战场冻结，关闭后所有计时器按暂停时长整体顺延 ====================
function shiftBattleTimers(shift) {
  if (!(shift > 0)) return;
  const bump = (obj, key) => {
    if (obj && typeof obj[key] === "number" && obj[key] !== 0) obj[key] += shift;
  };
  for (const k of ["nextSpawnAt", "nextAgentTickAt", "nextBossQteAt", "mpPauseUntil", "lastCastAt", "lastNormalAttackAt",
    "fiveCooldownUntil", "comboUntil", "bannerUntil", "agentActionToastUntil", "drawLastMoveAt", "sealLastSeenAt", "pinchLastSeenAt", "pinchSeenAt"]) bump(game, k);
  bump(game.director, "duelUntil");
  bump(game.telemetry, "waveStartAt");
  bump(game.bossShield, "decryptAt");
  bump(game.bossShield, "brokenUntil");
  bump(game.gravityWell, "until");
  for (const key of ["startAt", "graceUntil", "until"]) bump(game.bossResonanceWindow, key);
  if (game.lockedSkills) for (const k of Object.keys(game.lockedSkills)) bump(game.lockedSkills, k);
  if (game.youkaiSkill) {
    bump(game.youkaiSkill, "nextAt");
    if (game.youkaiSkill.telegraph) { bump(game.youkaiSkill.telegraph, "startAt"); bump(game.youkaiSkill.telegraph, "fireAt"); }
    if (game.youkaiSkill.siphon) { bump(game.youkaiSkill.siphon, "startAt"); bump(game.youkaiSkill.siphon, "until"); }
  }
  if (game.youkaiUlt) {
    bump(game.youkaiUlt, "pendingFireAt");
    bump(game.youkaiUlt, "cooldownUntil");
  }
  for (const e of game.enemies) {
    bump(e, "frozenUntil");
    bump(e, "markedUntil");
    bump(e, "nextBlinkAt");
    bump(e, "spawnAt");
    bump(e, "lastPulseAt");
    for (const key of ["lastDashAt", "nextGlitchAt", "glitchUntil", "lastSparkAt"]) bump(e, key);
  }
  tutorial.shiftTimers?.(shift);
  for (const t of game.trail) t.t += shift;
}

const pausedMedia = [];
function freezeMedia() {
  pausedMedia.length = 0;
  for (const a of [currentBattleVoiceAudio, currentVoiceAudio]) {
    if (a && !a.paused) {
      try { a.pause(); pausedMedia.push(a); } catch (_) {}
    }
  }
  if (audio.ctx && audio.ctx.state === "running") audio.ctx.suspend().catch(() => {});
  bgm.setDucked(true, 250);
}
function thawMedia() {
  for (const a of pausedMedia) a.play().catch(() => {});
  pausedMedia.length = 0;
  if (audio.ctx && audio.ctx.state === "suspended") audio.ctx.resume().catch(() => {});
  bgm.setDucked(false, 350);
}

function pauseBattle() {
  if (game.state !== "playing") return;
  game.pausedPrevState = game.state;
  if (game.agentBusy) cancelAgentOrders();
  game.state = "paused";
  game.pauseStartNow = performance.now() * 0.001;
  cancelPendingInput();
  battleRun.pause();
  freezeMedia();
  document.body.classList.add("time-stopped");
}

function resumeBattle() {
  if (viewSuspended() || !ui.settingsScreen.classList.contains("hidden")) return;
  // Do not let enemies advance while the camera and WASM pipeline restart.
  if (resumeWebcam && game.controlMode === "gesture") {
    if (game.state === "playing") pauseBattle(); // A cutscene just handed back control.
    if (game.state === "paused") startWebcamHands();
    return;
  }
  if (game.state === "paused" && game.pausedPrevState) {
    shiftBattleTimers(performance.now() * 0.001 - game.pauseStartNow);
    game.pauseStartNow = 0;
    game.state = game.pausedPrevState;
    game.pausedPrevState = null;
    document.body.classList.remove("time-stopped");
    battleRun.resume();
    thawMedia();
  }
}

function openSettingsModal() {
  if (!ui.settingsScreen || !ui.settingsScreen.classList.contains("hidden")) return;
  syncAudioAndSettingsUI();
  syncByokInputs();
  void refreshInputDevices();
  pauseBattle();
  ui.settingsScreen.classList.remove("hidden");
  syncHandStartupTimer();
}

function closeSettingsModal({ leavingBattle = false } = {}) {
  if (!ui.settingsScreen) return;
  stopCameraPreview();
  if (leavingBattle) resumeWebcam = false;
  ui.settingsScreen.classList.add("hidden");
  if (!leavingBattle) syncHandStartupTimer();
  resumeBattle();
}

// Visibility, page cache, WebGL loss and a manual pause can overlap. Only the
// last reason to clear may resume the battle, and deadlines move exactly once.
let viewPaused = false;
const viewMedia = [];
function syncViewPause() {
  const suspend = viewSuspended();
  if (viewPaused === suspend) return;
  viewPaused = suspend;
  if (suspend) {
    stopCameraPreview();
    monitorPacing(0, false);
    cancelPendingInput();
    stopWebcamHands(true);
    pauseBattle();
    battleRun.pause();
    for (const a of [bgm.audio, currentVoiceAudio, currentBattleVoiceAudio]) {
      if (a && !a.paused) {
        a.pause();
        viewMedia.push(a);
      }
    }
  } else {
    lastTs = performance.now();
    for (const a of viewMedia) {
      if (a === bgm.audio || a === currentVoiceAudio || a === currentBattleVoiceAudio) a.play().catch(() => {});
    }
    viewMedia.length = 0;
    if (game.state !== "paused") battleRun.resume();
    resumeBattle();
  }
}

setLeftHandMode(game.leftHandMode, false);
syncAudioAndSettingsUI();

if (ui.btnBgm) {
  ui.btnBgm.addEventListener("click", () => {
    bgm.setEnabled(!bgm.enabled);
    syncAudioAndSettingsUI();
  });
}
if (ui.btnSettings) {
  ui.btnSettings.addEventListener("click", () => openSettingsModal());
}
if (ui.btnSettingsClose) {
  ui.btnSettingsClose.addEventListener("click", () => closeSettingsModal());
}
if (ui.settingsScreen) {
  ui.settingsScreen.addEventListener("click", (e) => {
    if (e.target === ui.settingsScreen) closeSettingsModal();
  });
}
for (const device of inputDevices) {
  const button = $(device.button);
  button.disabled = !navigator.mediaDevices?.getUserMedia;
  button.addEventListener("click", () => {
    if (device === microphoneInput) return detectMicrophone(button);
    if (previewSession) stopCameraPreview();
    else void startCameraPreview(button);
  });
  device.select.addEventListener("change", () => {
    device.id = device.select.value;
    device.select.title = device.select.selectedOptions[0].text;
    setText(ui.deviceNote, "已选择" + device.title + "，" + (device.kind === "videoinput" ? "返回手势模式时生效。" : "语音指挥开启时生效。"));
    try { localStorage.setItem(device.storage, device.id); }
    catch { setText(ui.deviceNote, "浏览器无法保存选择，本次使用有效。"); }
    if (device === cameraInput && webcamSession) {
      cancelPendingInput();
      stopWebcamHands(true); // Resume through the existing first-frame hold when settings close.
    }
    if (device === cameraInput && previewSession) void startCameraPreview(button);
    if (device === microphoneInput && game.voiceEnabled) void toggleVoiceControl(true);
  });
}
navigator.mediaDevices?.addEventListener?.("devicechange", () => {
  if (!ui.settingsScreen.classList.contains("hidden")) void refreshInputDevices();
});

$("btn-clear-progress").addEventListener("click", () => {
  // Preserve device preferences and all storage unrelated to campaign progress.
  try {
    for (const key of [CLEARED_STAGES_KEY, PROLOGUE_DONE_KEY, TUTORIAL_DONE_KEY, PLAYER_PROFILE_KEY, "fairy3d_loss_streak"]) {
      localStorage.removeItem(key);
    }
  } catch {
    setText($("clear-progress-note"), "无法清除进度，请允许浏览器使用本地存储。");
    return;
  }
  battleRun.reset(); // Abort pending reflections before they can write the profile back.
  cancelAgentOrders();
  stopWebcamHands();
  if (game.voiceEnabled) toggleVoiceControl(false);
  if (location.hash === "#stages") window.history.replaceState(null, "", location.pathname + location.search);
  location.reload();
});

if (ui.btnSetPrologue) {
  ui.btnSetPrologue.addEventListener("click", () => {
    const prevState = game.state;
    const restoreGesture = Boolean(webcamSession || resumeWebcam);
    closeSettingsModal({ leavingBattle: true });
    hideAllMenuScreens();
    resetGame(false, { quiet: true });
    prologue.start({ replay: true, onDone: () => {
      if (prevState === "title") return openTitleScreen();
      if (prevState === "stage_select") return openStageSelect(game.selectedStage);
      if (prevState === "mode_select") return openModeSelectForTutorial();
      resetGame(true);
      if (restoreGesture && game.controlMode === "gesture") {
        startWebcamHands();
        holdForHands();
      }
    } });
  });
}
if (ui.btnSetStages) {
  ui.btnSetStages.addEventListener("click", () => {
    closeSettingsModal({ leavingBattle: true });
    openStageSelect(game.stage);
  });
}
if (ui.btnSetTutorial) {
  ui.btnSetTutorial.addEventListener("click", () => {
    closeSettingsModal({ leavingBattle: true });
    startStage(1, { mode: game.controlMode, skipPrologue: true, replay: true });
  });
}
if (ui.btnSetYoukai) {
  ui.btnSetYoukai.addEventListener("click", () => {
    closeSettingsModal();
    hideAllMenuScreens();
    game.stage = 3;
    game.wave = STAGE_CONFIG[3].waves;
    startYoukaiCutscene();
  });
}
ui.qualityChoice.addEventListener("change", () => {
  if (phase2Cutscene.isActive()) return reportQuality();
  qualityChoice = initialQuality(ui.qualityChoice.value);
  monitorPacing(0, false);
  try { localStorage.setItem(QUALITY_PREF, qualityChoice); } catch (_) {}
  resizeAll();
  lastRenderedW = 0;
});
if (ui.chkSetBgm) {
  ui.chkSetBgm.addEventListener("change", () => {
    bgm.setEnabled(ui.chkSetBgm.checked);
    syncAudioAndSettingsUI();
  });
}
if (ui.rngBgmVol) {
  ui.rngBgmVol.addEventListener("input", () => {
    bgm.setVolume(Number(ui.rngBgmVol.value) / 100);
    syncAudioAndSettingsUI();
  });
}
ui.chkLiteHands.addEventListener("change", () => {
  // A model change must not interrupt an in-flight stroke or restart the camera.
  game.liteHands = ui.chkLiteHands.checked;
  try { localStorage.setItem("fairy3d_lite_hands", game.liteHands ? "1" : "0"); } catch (_) {}
});
if (ui.chkSetSfx) ui.chkSetSfx.addEventListener("change", () => setSfxEnabled(ui.chkSetSfx.checked));
if (ui.chkSetFullscreenDraw) ui.chkSetFullscreenDraw.addEventListener("change", () => setFullscreenDraw(ui.chkSetFullscreenDraw.checked, true));
if (ui.chkSetLeftHand) ui.chkSetLeftHand.addEventListener("change", () => setLeftHandMode(ui.chkSetLeftHand.checked, true));
if (ui.chkSetCamFeed) ui.chkSetCamFeed.addEventListener("change", () => setCamFeed(ui.chkSetCamFeed.checked));
if (ui.chkSetVoice) ui.chkSetVoice.addEventListener("change", () => toggleVoiceControl(ui.chkSetVoice.checked));

if (ui.btnFullscreenDraw) ui.btnFullscreenDraw.addEventListener("click", () => setFullscreenDraw(!game.fullscreenDraw, true));
if (ui.btnLeftHand) ui.btnLeftHand.addEventListener("click", () => setLeftHandMode(!game.leftHandMode, true));
if (ui.btnCamFeed) ui.btnCamFeed.addEventListener("click", () => setCamFeed(!game.showCamFeed));
if (ui.btnVoice) ui.btnVoice.addEventListener("click", () => toggleVoiceControl(!game.voiceEnabled));
if (ui.btnSfx) ui.btnSfx.addEventListener("click", () => setSfxEnabled(!audio.enabled));
ui.btnQuickWell.addEventListener("click", () => requestAgentDecision("command", "投下引力聚怪黑洞聚拢敌人"));
ui.btnAgentToggle.addEventListener("click", () => {
  const collapsed = ui.agentPanel.classList.toggle("collapsed");
  ui.btnAgentToggle.textContent = collapsed ? "展开 ▴" : "收起 ▾";
});
if (ui.btnTriggerYoukai) {
  ui.btnTriggerYoukai.addEventListener("click", () => {
    game.stage = 3;
    game.wave = STAGE_CONFIG[3].waves;
    startYoukaiCutscene();
  });
}
if (ui.btnEndReplay) {
  ui.btnEndReplay.addEventListener("click", () => startStage(3, { mode: game.controlMode, skipPrologue: true }));
}
for (const glyph of ["V", "Z", "W", "O"]) {
  $(`card-${glyph}`).addEventListener("click", () => castGlyphSpell(glyph));
}
ui.cardUlt.addEventListener("click", () => {
  if (game.sp >= game.maxSp) {
    triggerSpatialRiftUltimate({ x: 0.08, y: 0.64 }, { x: 0.92, y: 0.34 });
  } else {
    showBanner("SP 未满", "击杀 3~4 只敌人或让 Agent 共振充能至 100% 即可撕裂空间！", 1.4);
  }
});

// ==================== 真实 AI Agent 副官客户端（闭环反馈 + 策略委派 + 透视面板 + BYOK） ====================
const BYOK_STORAGE_KEY = "fairy3d_byok_cfg";
const PLAYER_PROFILE_KEY = "fairy3d_player_profile";
function normalizeModel(value) {
  const name = String(value || "").trim();
  return name.toLowerCase() === "deepseek-chat" ? "deepseek-flash" : name;
}
const STRATEGY_LABELS = {
  balanced: "自由协同",
  defend: "保核求生",
  overdrive: "攒大做球",
  snipe: "专杀特化",
};

function loadByokConfig() {
  try {
    const raw = localStorage.getItem(BYOK_STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : {};
    return {
      baseUrl: String(parsed.baseUrl || "").trim(),
      model: normalizeModel(parsed.model),
      apiKey: String(parsed.apiKey || "").trim(),
    };
  } catch (_) {
    return { baseUrl: "", model: "", apiKey: "" };
  }
}

function saveByokConfig(cfg) {
  try {
    localStorage.setItem(BYOK_STORAGE_KEY, JSON.stringify({
      baseUrl: String(cfg.baseUrl || "").trim(),
      model: normalizeModel(cfg.model),
      apiKey: String(cfg.apiKey || "").trim(),
    }));
  } catch (_) {}
}

function clearByokConfig() {
  try { localStorage.removeItem(BYOK_STORAGE_KEY); } catch (_) {}
}

function getApiHeaders(includeJson = true, overrideCfg = null) {
  const headers = {};
  if (includeJson) headers["Content-Type"] = "application/json";
  const cfg = overrideCfg || loadByokConfig();
  if (cfg.apiKey) headers["X-BYOK-Api-Key"] = cfg.apiKey;
  if (cfg.baseUrl) headers["X-BYOK-Base-Url"] = cfg.baseUrl;
  if (cfg.model) headers["X-BYOK-Model"] = cfg.model;
  return headers;
}

function syncByokInputs() {
  const cfg = loadByokConfig();
  if (ui.inpByokBase) ui.inpByokBase.value = cfg.baseUrl;
  if (ui.inpByokModel) ui.inpByokModel.value = cfg.model;
  if (ui.inpByokKey) ui.inpByokKey.value = cfg.apiKey;
  if (ui.byokStatus) {
    ui.byokStatus.textContent = cfg.apiKey
      ? `已配置本地 Key（${cfg.model || "默认模型"}）`
      : "未覆盖（沿用后端默认）";
  }
}

function renderAgentInspector() {
  if (!ui.agentInspector) return;
  const st = game.tokenStats || {};
  const source = game.lastTrace?.source || st.lastSource;
  const srcText = source === "llm"
    ? (st.keySource === "byok" ? `BYOK · ${st.lastModel}` : `LLM · ${st.lastModel}`)
    : source === "client" ? "本机应急" : "离线规则";
  setText(ui.inspSourceBadge, srcText);
  if (ui.inspSourceBadge) ui.inspSourceBadge.classList.toggle("llm", source === "llm");
  setText(ui.inspCalls, `${st.calls || 0} 次`);
  setText(ui.inspTokensIn, `${st.prompt || 0} tok`);
  setText(ui.inspTokensOut, `${st.completion || 0} tok`);
  setText(ui.inspLatency, st.lastLatencyMs > 0 ? `${st.lastLatencyMs} ms` : "-");
  setText(ui.inspStrategy, STRATEGY_LABELS[game.agentStrategy] || "自由协同");
  setText(ui.inspMemoryTag, game.playerProfile || "首次作战");
  setText(ui.inspSense, game.lastTrace?.sense || "待命");
  setText(ui.inspThought, game.lastTrace?.thought || "-");
  setText(ui.inspTools, game.lastTrace?.tools || "-");
  setText(ui.inspFeedback, game.lastTrace?.feedback || "-");
  setText(ui.inspDuelRed, game.lastDuel?.red || "尚未展开博弈");
  setText(ui.inspDuelBlue, game.lastDuel?.blue || "协同待命");
}

function toggleAgentInspector(force) {
  if (!ui.agentInspector) return;
  const show = typeof force === "boolean" ? force : ui.agentInspector.classList.contains("hidden");
  ui.agentInspector.classList.toggle("hidden", !show);
  if (ui.btnAgentInspect) ui.btnAgentInspect.classList.toggle("active", show);
  if (show) renderAgentInspector();
}

function recordApiTelemetry(channel, data, fallbackLatencyMs = 0) {
  if (!data || typeof data !== "object") return;
  const st = game.tokenStats;
  st.calls += 1;
  st.lastChannel = channel;
  if (data.source) st.lastSource = data.source;
  if (data.key_source) st.keySource = data.key_source;
  if (data.model) st.lastModel = data.model;
  st.lastLatencyMs = Number(data.latency_ms || fallbackLatencyMs || 0);
  if (data.usage && typeof data.usage === "object") {
    st.prompt += Number(data.usage.prompt_tokens || 0);
    st.completion += Number(data.usage.completion_tokens || 0);
    st.total += Number(data.usage.total_tokens || 0);
  }
  renderAgentInspector();
}

function showAgentActionToast(text, dur = 2.6) {
  if (!ui.agentActionToast || !text) return;
  ui.agentActionToast.textContent = text;
  ui.agentActionToast.classList.remove("hidden");
  game.agentActionToastUntil = performance.now() * 0.001 + dur;
}

function setAgentStrategy(strategy, notify = true) {
  const valid = ["balanced", "defend", "overdrive", "snipe"].includes(strategy) ? strategy : "balanced";
  if (game.agentBusy && valid !== game.agentStrategy) cancelAgentOrders();
  game.agentStrategy = valid;
  try { localStorage.setItem("fairy3d_agent_strategy", valid); } catch (_) {}
  if (ui.agentStrategyBar) {
    ui.agentStrategyBar.querySelectorAll(".strat-btn").forEach((b) => {
      b.classList.toggle("active", b.dataset.strategy === valid);
    });
  }
  renderAgentInspector();
  if (notify) {
    const label = STRATEGY_LABELS[valid] || "自由协同";
    appendAgentLog(`🎯 已委派 Fairy 战术方针：【${label}】`, "sys");
    showAgentActionToast(`🎯 Fairy 切换方针：${label}`, 1.9);
  }
}

function appendAgentLog(text, kind = "sys", tools = []) {
  if (ui.agentBrief && text) {
    ui.agentBrief.textContent = text.replace(/^[^\u4e00-\u9fa5A-Za-z0-9]+/, "").slice(0, 34);
  }
  if (!ui.agentLog) return;
  const div = document.createElement("div");
  div.className = `a-msg ${kind}`;
  div.textContent = text;
  if (tools && tools.length > 0) {
    const br = document.createElement("br");
    const tag = document.createElement("span");
    tag.className = "a-tool-tag";
    tag.textContent = `⚡ ${tools.map((t) => t.name).join(" + ")}`;
    div.appendChild(br);
    div.appendChild(tag);
  }
  ui.agentLog.appendChild(div);
  while (ui.agentLog.children.length > 8) ui.agentLog.removeChild(ui.agentLog.firstChild);
  ui.agentLog.scrollTop = ui.agentLog.scrollHeight;
}

async function checkAgentStatus() {
  try {
    const resp = await fetch("/api/agent/status", { headers: getApiHeaders(false) });
    const data = await resp.json();
    game.ttsReady = { fairy: Boolean(data.fairy_tts_ready), youkai: Boolean(data.youkai_tts_ready) };
    game.tokenStats.lastSource = data.llm_ready ? "llm" : "local";
    game.tokenStats.lastModel = data.model || "local-tactical-v2";
    game.tokenStats.keySource = data.key_source || "local";
    if (data.llm_ready) {
      const prefix = data.key_source === "byok" ? "BYOK" : "LLM";
      ui.agentBadge.textContent = `${prefix} · ${data.model}`;
      ui.agentBadge.classList.add("llm");
      setText(ui.titleEngineStatus, `${prefix} 已配置 · 失败时回退本地`);
      if (ui.titleEngineStatus) ui.titleEngineStatus.classList.add("llm");
      appendAgentLog(`已配置云端模型 ${data.model}；连通情况以连接测试为准。`, "sys");
    } else {
      ui.agentBadge.textContent = "本地战术 Agent";
      ui.agentBadge.classList.remove("llm");
      setText(ui.titleEngineStatus, "本地离线战术引擎在线");
      if (ui.titleEngineStatus) ui.titleEngineStatus.classList.remove("llm");
      appendAgentLog("本地战术 Agent 已上线（可在设置页填 Key 或配置 .env 启用云端大模型）。", "sys");
    }
    renderAgentInspector();
  } catch (_) {
    ui.agentBadge.textContent = "内置战术 Agent";
  }
}
checkAgentStatus();
setAgentStrategy(game.agentStrategy, false);
syncByokInputs();

if (ui.btnAgentInspect) {
  ui.btnAgentInspect.addEventListener("click", () => toggleAgentInspector());
}
if (ui.btnInspClose) {
  ui.btnInspClose.addEventListener("click", () => toggleAgentInspector(false));
}
if (ui.agentStrategyBar) {
  ui.agentStrategyBar.querySelectorAll(".strat-btn").forEach((btn) => {
    btn.addEventListener("click", () => setAgentStrategy(btn.dataset.strategy || "balanced", true));
  });
}
if (ui.btnByokSave) {
  ui.btnByokSave.addEventListener("click", () => {
    saveByokConfig({
      baseUrl: ui.inpByokBase?.value || "",
      model: ui.inpByokModel?.value || "",
      apiKey: ui.inpByokKey?.value || "",
    });
    syncByokInputs();
    checkAgentStatus();
  });
}
if (ui.btnByokClear) {
  ui.btnByokClear.addEventListener("click", () => {
    clearByokConfig();
    syncByokInputs();
    checkAgentStatus();
  });
}
if (ui.btnByokTest) {
  ui.btnByokTest.addEventListener("click", async () => {
    const tmpCfg = {
      baseUrl: ui.inpByokBase?.value || "",
      model: ui.inpByokModel?.value || "",
      apiKey: ui.inpByokKey?.value || "",
    };
    if (ui.byokStatus) ui.byokStatus.textContent = "正在测试云端大模型连通性…";
    try {
      const t0 = performance.now();
      const resp = await fetch("/api/agent/test_connection", {
        method: "POST",
        headers: getApiHeaders(true, tmpCfg),
        body: JSON.stringify({}),
      });
      const data = await resp.json();
      recordApiTelemetry("test", data, Math.round(performance.now() - t0));
      if (ui.byokStatus) ui.byokStatus.textContent = data.message || (data.connected ? "连通正常" : "连接失败");
    } catch (_) {
      if (ui.byokStatus) ui.byokStatus.textContent = "测试请求失败";
    }
  });
}

function buildBattleSnapshot() {
  const now = performance.now() / 1000;
  let nearest = 99;
  let bossAlive = false;
  const kindSet = new Set();
  let living = 0;
  for (const e of game.enemies) {
    if (e.hp <= 0) continue;
    living++;
    const d = e.mesh.position.distanceTo(CORE_POS);
    if (d < nearest) nearest = d;
    if (e.kind === "boss") bossAlive = true;
    kindSet.add(e.kind);
  }
  return {
    hp: Math.ceil(game.hp),
    shield: Math.ceil(game.shield),
    mp: Math.floor(game.mp),
    sp: Math.floor(game.sp),
    wave: game.wave,
    enemy_count: living,
    enemy_kinds: Array.from(kindSet),
    boss_alive: bossAlive,
    boss_shield_active: Boolean(game.bossShield.active),
    nearest_dist: nearest,
    costs: Object.fromEntries(Object.keys(SKILLS).map(k => [k, getEffectiveMp(k)])),
    locked: Object.keys(game.lockedSkills).filter(k => game.lockedSkills[k] > now),
    on_cooldown: now - game.lastCastAt < 0.35,
    qte_active: game.gravityWell.active && qteGateOpen(),
  };
}

function executeAgentTool(call) {
  if (game.state !== "playing") return denied("NOT_PLAYING", "战斗已暂停");
  return checkAction(call, buildBattleSnapshot()) || performAgentAction(call);
}

function performAgentAction(call) {
  const name = call.name;
  const args = call.args || {};
  const now = performance.now() * 0.001;
  const cx = window.innerWidth / 2;
  const cy = window.innerHeight / 2;

  const support = applySupport(call, game);
  if (support) {
    if (!support.success) return support;
    const color = name === "supply_mp" ? 0x38bdf8 : name === "overclock_sp" ? 0xe879f9 : 0x34d399;
    if (name === "deploy_aegis_shield") spawnShockRing3D(CORE_POS, color, 6.5, 0.45);
    spawnParticles3D(CORE_POS, color, 22, 6.5, 1.0);
    addFloatText(cx, cy - 60, "Fairy · " + support.message, "#" + color.toString(16), 17);
    if (support.changes.sp && game.sp >= game.maxSp) {
      showBanner("⚡ Agent 助推 SP 100%！", "单手捏指平移（或按空格）立刻撕开空间裂隙！", 2.4);
    }
    return support;
  }
  if (name === "deploy_gravity_well") {
    const dur = args.duration ?? 5.5;
    // 计算纵深战线敌群重心投下 3D 引力聚怪黑洞，并标出推荐裂隙虚线
    let gx = 0;
    let gz = -11.0;
    if (game.enemies.length > 0) {
      let sx = 0, sz = 0;
      for (const e of game.enemies) { sx += e.mesh.position.x; sz += e.mesh.position.z; }
      gx = THREE.MathUtils.clamp(sx / game.enemies.length, -8.5, 8.5);
      gz = THREE.MathUtils.clamp(sz / game.enemies.length, -19.0, -3.5);
    }
    const pos3D = new THREE.Vector3(gx, 1.45, gz);
    const scr = worldToScreen(pos3D);
    const pulledCount = game.enemies.filter((e) => Math.hypot(e.mesh.position.x - gx, e.mesh.position.z - gz) < 13.5).length;
    // 正式战斗中 QTE 只能由 rollBossQte 调度（受数量与概率约束）；AI 副官 / 手动投下的引力球只聚怪
    const allowQte = args.qte === true && hasYoukaiBoss() && !game.tutorial;
    game.gravityWell = {
      active: true,
      qteEnabled: allowQte,
      pos3D,
      until: now + dur,
      hoverCharge: 0,
      p0Scr: allowQte ? { x: Math.max(70, scr.x - 260), y: Math.min(window.innerHeight - 120, scr.y + 98) } : null,
      p1Scr: allowQte ? { x: Math.min(window.innerWidth - 320, scr.x + 260), y: Math.max(96, scr.y - 98) } : null,
    };
    gravityWellGroup.position.copy(pos3D);
    gravityWellGroup.visible = true;
    spawnShockRing3D(pos3D, 0xe879f9, 7.6, 0.5);
    if (allowQte) {
      playBattleVoice("fairy_qte_ready.mp3");
    } else if (!game.tutorial) {
      addFloatText(scr.x, scr.y - 40, "FAIRY 引力聚怪 · 快放群攻技能!", "#e879f9", 17);
    }
    return applied("已部署引力场，范围内 " + pulledCount + " 敌", {pulledCount});
  } else if (name === "deploy_drone_strike") {
    const count = args.count ?? 2;
    const kind = args.target_kind || "nearest";
    const distXZ = (p) => Math.hypot(p.x - CORE_POS.x, p.z - CORE_POS.z);
    const sorted = game.enemies.filter(e => e.hp > 0).sort((a, b) => {
      if (kind !== "nearest") {
        const am = a.kind === kind ? 0 : 1;
        const bm = b.kind === kind ? 0 : 1;
        if (am !== bm) return am - bm;
      }
      return distXZ(a.mesh.position) - distXZ(b.mesh.position);
    });
    const targets = sorted.slice(0, count);
    const survivors = [];
    const hitSet = new Set(targets);
    const coreOrigin = new THREE.Vector3(CORE_POS.x, CORE_POS.y + 0.5, CORE_POS.z - 0.3);
    for (const t of targets) {
      spawnLightning3D(coreOrigin, t.mesh.position, 0x38bdf8, 0.42);
      spawnLightning3D(coreOrigin, t.mesh.position, 0xe879f9, 0.30);
      spawnParticles3D(t.mesh.position, 0x38bdf8, 18, 9.0, 0.95);
    }
    let kills = 0;
    for (const e of game.enemies) {
      if (hitSet.has(e)) {
        if (!damageEnemy(e, 65, "agent", 2.0)) survivors.push(e);
        else kills += 1;
      } else {
        survivors.push(e);
      }
    }
    game.enemies = survivors;
    if (targets.length > 0) addFloatText(cx, cy - 82, `Agent 浮游炮点杀 x${targets.length}`, "#67e8f9", 17);
    return applied("浮游炮命中 " + targets.length + "，击杀 " + kills, {hits:targets.length, kills});
  } else if (name === "tactical_freeze") {
    const dur = args.duration ?? 3.2;
    let frozenCnt = 0;
    let shatteredCnt = 0;
    for (const e of game.enemies) {
      e.frozenUntil = Math.max(e.frozenUntil, now + dur);
      frozenCnt += 1;
      if (e.kind === "insulator" && !e.armorBroken) {
        e.armorBroken = true;
        shatteredCnt += 1;
        if (e.shieldRing) e.shieldRing.visible = false;
      }
      spawnParticles3D(e.mesh.position, 0x67e8f9, 8, 4.5, 0.7);
    }
    addFloatText(cx, cy - 72, `Agent 寒冰脉冲 ${dur.toFixed(1)}s（碎甲）`, "#67e8f9", 17);
    return applied("冻结 " + frozenCnt + "，碎甲 " + shatteredCnt, {frozenCnt, shatteredCnt});
  } else if (name === "mark_priority_target") {
    const kind = args.target_kind || "nearest";
    const distXZ = (p) => Math.hypot(p.x - CORE_POS.x, p.z - CORE_POS.z);
    const target = game.enemies.filter(e => e.hp > 0 && (kind === "nearest" || e.kind === kind))
      .sort((a, b) => distXZ(a.mesh.position) - distXZ(b.mesh.position))[0];
    if (target) {
      target.markedUntil = now + 8.0;
      const scr = worldToScreen(target.mesh.position);
      addFloatText(scr.x, scr.y - 36, "AGENT 锁定 · 2x 易伤!", "#fb7185", 16);
      return applied("已锁定 " + target.kind + " · 2× 易伤");
    }
    return denied("TARGET_GONE", "暂无锁定目标");
  } else if (name === "cast_spell") {
    const before = game.mp;
    return castGlyphSpell(args.glyph) ? applied("已施放 " + args.glyph, {mpCost:before-game.mp})
      : denied("CAST_REJECTED", "技能未施放");
  } else if (name === "trigger_spatial_rift") {
    return triggerSpatialRiftUltimate({ x: 0.08, y: 0.64 }, { x: 0.92, y: 0.34 })
      ? applied("已释放空间裂隙") : denied("RIFT_REJECTED", "裂隙未触发");
  }
  return denied("INVALID_CALL", "未知工具");
}

const agentOrders = createOrderQueue(runAgentOrder, msg => appendAgentLog(msg, "sys"));

function cancelAgentOrders() {
  agentOrders.cancel();
  game.agentBusy = false;
  ui.agentLed?.classList.remove("thinking");
}

function requestAgentDecision(trigger = "auto", text = "") {
  if (game.state !== "playing" || game.tutorial) return;
  if (game.director.busy) return appendAgentLog("正在切换波次，请稍后下达指令。", "sys");
  agentOrders.submit({trigger, text, wave:game.wave, run:battleRun.signal});
}

async function runAgentOrder({trigger, text, wave, run, at}, signal) {
  const current = () => !signal.aborted && !run.aborted && game.state === "playing" && !game.director.busy &&
    wave === game.wave && performance.now() - at <= 6500;
  if (!current()) return;
  game.agentBusy = true;
  if (ui.agentLed) ui.agentLed.classList.add("thinking");
  spawnShockRing3D(CORE_POS, 0x38bdf8, 3.6, 0.32);
  if (text) {
    appendAgentLog(`${trigger === "voice" ? "🎤 语音" : "💬 指令"}：${text}`, trigger === "voice" ? "voice" : "sys");
  }
  const snap = buildBattleSnapshot();
  const senseTxt = `W${snap.wave} HP${snap.hp} MP${snap.mp} SP${snap.sp}% 敌${snap.enemy_count}(${snap.enemy_kinds.join(",") || "无"})`;
  const t0 = performance.now();
  const controller = new AbortController();
  const abort = () => controller.abort();
  signal.addEventListener("abort", abort, {once:true});
  const timer = setTimeout(abort, Math.min(5700, 6500 - (t0 - at)));
  try {
    let data;
    try {
      const resp = await fetch("/api/agent/decide", {
        method: "POST", signal:controller.signal, headers:getApiHeaders(true),
        body: JSON.stringify({trigger, text, strategy:game.agentStrategy,
          memory:game.agentMemory.slice(-6), prev_profile:game.playerProfile, state:snap}),
      });
      data = await resp.json();
      if (!resp.ok || !data?.ok || !["local", "llm"].includes(data.source) || !Array.isArray(data.tool_calls) || (!data.tool_calls.length && !data.no_action)) data = null;
    } catch { data = null; }
    if (!current()) {
      if (!signal.aborted && text && game.state === "playing") appendAgentLog("战况已变化，旧指令已撤销", "sys");
      return;
    }
    const source = data?.source || "client";
    recordApiTelemetry("decide", data || {source}, Math.round(performance.now() - t0));
    if (data?.no_action) {
      game.lastTrace = {source, sense:senseTxt, thought:data.thought, tools:"无", feedback:"未执行"};
      renderAgentInspector();
      appendAgentLog(data.thought, "sys");
      return;
    }
    const results = resolveActions(data?.tool_calls || [], buildBattleSnapshot, performAgentAction, current, !data);
    game.runAgentCalls++;
    for (const r of results) {
      if (r.success) game.runAgentTools++;
      game.agentMemory.push({wave, tool:r.name, success:r.success, reason:r.reason,
        outcome:(r.success ? "成功 " : "未执行 ") + r.message, source:r.recovery ? "client" : source});
    }
    game.agentMemory = game.agentMemory.slice(-6);
    const feedback = results.map(r => (r.recovery ? "本机补救 · " : "") +
      (r.success ? "" : "未执行 · ") + r.message).join("；") || "暂无合适的支援";
    game.lastTrace = {
      source, sense:senseTxt, thought:data?.thought || "服务暂不可用，检查本机支援",
      tools:results.map(r => r.name).join(" + ") || "无", feedback,
    };
    renderAgentInspector();
    if (game.state === "playing") showAgentActionToast("🔵 Fairy：" + feedback, 2.6);
    appendAgentLog("🔵 Fairy：" + feedback, "tool", results);
  } catch {
    if (current()) appendAgentLog("本次支援中断，未重复执行。", "sys");
  } finally {
    clearTimeout(timer);
    signal.removeEventListener("abort", abort);
    if (!signal.aborted && !run.aborted) {
      game.agentBusy = false;
      ui.agentLed?.classList.remove("thinking");
      const t = game.state === "paused" ? game.pauseStartNow : performance.now() * 0.001;
      game.nextAgentTickAt = t + 9.5;
    }
  }
}

document.querySelectorAll(".a-chip").forEach((btn) => {
  btn.addEventListener("click", () => requestAgentDecision("command", btn.dataset.cmd || ""));
});
ui.agentForm.addEventListener("submit", (e) => {
  e.preventDefault();
  const val = (ui.agentInput.value || "").trim();
  if (!val) return;
  ui.agentInput.value = "";
  requestAgentDecision("command", val);
});

// ==================== 红方敌军导演通道 & 蓝方受限技能锻造（双 AI 实时博弈可视化） ====================
function showDuelBanner(plan, durSec = 4.6) {
  if (!ui.duelBanner || !plan) return;
  const stageCfg = getStageConfig(game.stage);
  const wNum = Number(plan.next_wave || game.wave || 1);
  const isLlm = plan.source === "llm";
  const habit = plan.detected_habit || "动态采样";
  const rawAffix = String(plan.affix_label || habit).replace(/^[^\u4e00-\u9fa5A-Za-z0-9]+/, "").trim();
  const shortTag = (rawAffix.split("·")[0] || rawAffix).trim().slice(0, 14);
  const redBrief = String(plan.red_brief || "红方针对编队已部署").slice(0, 34);
  const rawBlue = String(plan.blue_counter || "已识破敌阵，中路引力做球").replace(/^Fairy[：:]\s*/i, "");
  const blueCounter = rawBlue.slice(0, 34);
  const fairyPlan = plan.fairy_plan || "中路引力聚怪并保留 30 MP 应对突发";
  const stratLabel = STRATEGY_LABELS[game.agentStrategy] || "自由协同";

  setText(ui.duelStageTitle, `STAGE 0${stageCfg.id} · W${wNum}/${stageCfg.waves} 双 AI 博弈`);
  if (ui.duelSourceBadge) {
    setText(ui.duelSourceBadge, isLlm ? `LLM · ${plan.model || "deepseek"}` : "本地");
    ui.duelSourceBadge.classList.toggle("llm", isLlm);
  }
  setText(ui.duelRedHabit, shortTag || "常规编队");
  setText(ui.duelRedTxt, redBrief);
  setText(ui.duelBlueMode, stratLabel);
  setText(ui.duelBlueTxt, blueCounter);

  game.lastDuel = {
    red: `${habit} → ${plan.red_brief || redBrief}`,
    blue: `${rawBlue}｜${fairyPlan}`,
  };
  renderAgentInspector();

  ui.duelBanner.classList.remove("hidden");
  game.director.duelUntil = performance.now() * 0.001 + durSec;
}

function applyWavePlan(plan) {
  const nowSec = performance.now() * 0.001;
  const stageCfg = getStageConfig(game.stage);
  cancelAgentOrders();
  game.wave = plan.next_wave || (game.wave + 1);
  game.waveKills = 0;
  game.waveSpawned = 0;
  game.waveBossSpawned = false;
  game.director.roster = Array.isArray(plan.roster) && plan.roster.length > 0 ? plan.roster : stageCfg.initialRoster.slice();
  const baseQuota = stageCfg.waveQuotas[game.wave] || (game.director.roster.length + (plan.has_boss ? 1 : 0));
  const bossSlot = (stageCfg.bossKind && game.wave >= stageCfg.waves) ? 1 : 0;
  game.waveNeed = Math.max(baseQuota, game.director.roster.length + bossSlot);

  // 允许速通连胜逐级拉高上限，同时保有全局合理天花板
  game.director.hpMult = THREE.MathUtils.clamp(game.director.hpMult * (plan.hp_mult || 1.0), 0.78, 2.2);
  game.director.speedMult = THREE.MathUtils.clamp(game.director.speedMult * (plan.speed_mult || 1.0), 0.82, 1.48);
  game.director.dmgMult = THREE.MathUtils.clamp(game.director.dmgMult * (plan.dmg_mult || 1.0), 0.80, 1.65);
  game.director.affix = plan.affix || "none";
  game.nextSpawnAt = nowSec + 1.1;
  game.telemetry = { spellCounts: { V: 0, Z: 0, W: 0, O: 0 }, hpAtStart: game.hp, waveStartAt: nowSec, riftsThisWave: 0 };
  game.state = "playing";

  showDuelBanner(plan, 5.5);
  appendAgentLog(`🔴 S${stageCfg.id} W${game.wave}/${stageCfg.waves} [${plan.detected_habit || "动态采样"}]：${plan.red_brief}`, "sys");
  appendAgentLog(`🔵 ${plan.blue_counter}（${plan.fairy_plan || "中路协同"}）`, "tool");
}

function proceedAfterForgeOrContinue() {
  const plan = game.pendingWavePlan;
  game.pendingWavePlan = null;
  const stageCfg = getStageConfig(game.stage);
  if (stageCfg.bossKind === "boss" && plan && plan.next_wave >= stageCfg.waves && !game.youkaiTriggered) {
    game.youkaiTriggered = true;
    startYoukaiCutscene();
    return;
  }
  if (plan) applyWavePlan(plan);
  else game.state = "playing";
}

function applyForgeOption(opt) {
  if (!opt || game.upgradesUsed >= 3 || game.forgedSkills.includes(opt.skill)) return;
  game.upgradesUsed += 1;
  game.forgedSkills.push(opt.skill);
  const mods = opt.mods || {};
  game.forgedMods[opt.skill] = mods;

  if (SKILLS[opt.skill]) {
    if (mods.mp_delta) SKILLS[opt.skill].mp = Math.max(15, Math.min(60, SKILLS[opt.skill].mp + mods.mp_delta));
    SKILLS[opt.skill].name = `${opt.name}`;
    SKILLS[opt.skill].sub = `${opt.gain}（代价：${opt.cost}）`;
    const card = $(`card-${opt.skill}`);
    if (card) card.classList.add("forged");
  } else if (opt.skill === "ULT") {
    ui.cardUlt.classList.add("forged");
  }
  refreshSkillCostUI();
  appendAgentLog(`🛠 锻造生效 (${game.upgradesUsed}/3)：[${opt.skill}] ${opt.name}`, "tool");
  stopBattleVoice();
  if (ui.forgeScreen) ui.forgeScreen.classList.add("hidden");
  proceedAfterForgeOrContinue();
}

async function openForgeModal(nextPlan) {
  if (game.upgradesUsed >= 3 || !ui.forgeScreen || !ui.forgeGrid) {
    game.pendingWavePlan = nextPlan;
    proceedAfterForgeOrContinue();
    return;
  }
  const signal = battleRun.signal;
  cancelAgentOrders();
  game.state = "forging";
  game.pendingWavePlan = nextPlan;
  try {
    const resp = await fetch("/api/agent/forge_options", {
      method: "POST",
      signal,
      headers: getApiHeaders(true),
      body: JSON.stringify({
        upgrades_used: game.upgradesUsed,
        forged_skills: game.forgedSkills,
        spell_counts: game.telemetry.spellCounts,
        hp: Math.ceil(game.hp),
        enemy_affix: nextPlan ? nextPlan.affix : game.director.affix,
        prev_profile: game.playerProfile,
      }),
    });
    const data = await resp.json();
    if (signal.aborted || game.state !== "forging") return;
    recordApiTelemetry("forge", data);
    if (!data.allowed || !Array.isArray(data.options) || data.options.length === 0) {
      ui.forgeScreen.classList.add("hidden");
      proceedAfterForgeOrContinue();
      return;
    }
    if (ui.forgeSubtitle) {
      ui.forgeSubtitle.textContent = `本局剩余改装次数：${data.remaining_forges} / ${data.max_forges}（单技能限改 1 次 · 正面强化必带平衡代价）`;
    }
    ui.forgeGrid.innerHTML = "";
    for (const opt of data.options) {
      const card = document.createElement("div");
      card.className = "forge-opt";
      card.innerHTML =
        `<div class="f-head"><span class="f-skill">${opt.skill}</span><span class="f-name">${opt.name}</span></div>` +
        `<div class="f-gain">＋ ${opt.gain}</div>` +
        `<div class="f-cost">－ ${opt.cost}</div>` +
        `<div class="f-why">🔵 Fairy：${opt.why || "针对红方新编队的平衡改装"}</div>`;
      card.addEventListener("click", () => applyForgeOption(opt));
      ui.forgeGrid.appendChild(card);
    }
    ui.forgeScreen.classList.remove("hidden");
    playBattleVoice("fairy_forge_open.mp3");
  } catch (_) {
    if (signal.aborted || game.state !== "forging") return;
    ui.forgeScreen.classList.add("hidden");
    proceedAfterForgeOrContinue();
  }
}

if (ui.btnForgeSkip) {
  ui.btnForgeSkip.addEventListener("click", () => {
    stopBattleVoice();
    if (ui.forgeScreen) ui.forgeScreen.classList.add("hidden");
    proceedAfterForgeOrContinue();
  });
}

async function advanceWaveWithDirector() {
  if (game.state !== "playing" || game.director.busy) return;
  const stageCfg = getStageConfig(game.stage);
  const clearedWave = game.wave;
  if (clearedWave >= stageCfg.waves) {
    if (stageCfg.bossKind !== "boss") handleStageClear(game.stage);
    return;
  }
  const signal = battleRun.signal;
  const director = game.director;
  cancelAgentOrders();
  director.busy = true;
  const nextWave = clearedWave + 1;
  const nowSec = performance.now() * 0.001;
  const waveDur = Math.round(nowSec - game.telemetry.waveStartAt);
  const hpLost = Math.max(0, Math.round(game.telemetry.hpAtStart - game.hp));
  // 判定是否快速通过：<=18 秒且掉血 <20，连胜累加，红方逐步加大反制增幅
  if (waveDur <= 18 && hpLost < 20) {
    game.fastClearStreak += 1;
  } else {
    game.fastClearStreak = 0;
  }
  // 打通第 2 波以上清零连败计数
  if (clearedWave >= 2 && game.lossStreak > 0) {
    game.lossStreak = 0;
    try { localStorage.setItem("fairy3d_loss_streak", "0"); } catch (_) {}
  }

  const tele = {
    stage: stageCfg.id,
    stage_waves: stageCfg.waves,
    allowed_kinds: stageCfg.allowedKinds,
    agent_strategy: game.agentStrategy,
    next_wave: nextWave,
    hp: Math.ceil(game.hp),
    hp_lost: hpLost,
    wave_duration: waveDur,
    fast_clear_streak: game.fastClearStreak,
    loss_streak: game.lossStreak,
    control_mode: game.controlMode,
    spell_counts: game.telemetry.spellCounts,
    rifts_used: game.telemetry.riftsThisWave,
    forged_skills: game.forgedSkills,
  };
  let plan = null;
  try {
    const t0 = performance.now();
    const resp = await fetch("/api/agent/enemy_director", {
      method: "POST",
      signal,
      headers: getApiHeaders(true),
      body: JSON.stringify(tele),
    });
    plan = await resp.json();
    if (signal.aborted) return;
    recordApiTelemetry("director", plan, Math.round(performance.now() - t0));
  } catch (_) {
    if (signal.aborted) return;
    plan = {
      next_wave: nextWave,
      has_boss: Boolean(stageCfg.bossKind && nextWave >= stageCfg.waves),
      roster: stageCfg.initialRoster.slice(),
      hp_mult: 1.04,
      speed_mult: 1.02,
      dmg_mult: 1.02,
      affix: "none",
      affix_label: "⚔ 常规推进 · 全阵均衡",
      detected_habit: "离线战术轮换采样",
      roster_summary: ["混编小队 ×" + stageCfg.initialRoster.length],
      threat_delta: "HP +4% · 速度 +2% · 攻击 +2%",
      red_brief: "红方混编小队进场，试探人类防线！",
      blue_counter: "Fairy：已侦测新编队，中路引力做球配合你清场！",
      fairy_plan: "中路引力聚怪并保留 MP 应对突发波次",
    };
  }

  // 网络回包可以先到，但画面时停期间不能换波或弹出锻造。
  if (!(await battleRun.whenRunning(signal)) || signal.aborted) return;
  director.busy = false;
  if (game.state !== "playing" || game.wave !== clearedWave) return;

  // 按关卡配置波间触发蓝方受限技能锻造（整局上限 3 次）
  if (stageCfg.forgeAfterWaves.includes(clearedWave) && game.upgradesUsed < 3) {
    openForgeModal(plan);
    return;
  }

  if (stageCfg.bossKind === "boss" && nextWave >= stageCfg.waves && !game.youkaiTriggered) {
    game.youkaiTriggered = true;
    game.pendingWavePlan = plan;
    startYoukaiCutscene();
    return;
  }

  applyWavePlan(plan);
}

// ==================== 1:1 《绝区零》YouKai 三者对话交锋与三结局主线引擎 ====================
let currentVoiceAudio = null;
let currentVoiceUrl = null;
let currentVoiceAbort = null;
let dialogueVoiceToken = 0;

function stopAllDialogueAudio() {
  dialogueVoiceToken += 1;
  if (currentVoiceAbort) {
    try { currentVoiceAbort.abort(); } catch (_) {}
    currentVoiceAbort = null;
  }
  if (currentVoiceAudio) {
    try {
      currentVoiceAudio.pause();
      currentVoiceAudio.currentTime = 0;
      currentVoiceAudio.src = "";
    } catch (_) {}
    currentVoiceAudio = null;
  }
  if (currentVoiceUrl) {
    try { URL.revokeObjectURL(currentVoiceUrl); } catch (_) {}
    currentVoiceUrl = null;
  }
  if (typeof window !== "undefined" && window.speechSynthesis) {
    try { window.speechSynthesis.cancel(); } catch (_) {}
  }
}

function planBVoiceUrl(id) {
  return `./assets/youkai/voices/${id}.mp3`;
}

async function playDialogueVoice(role, text, staticClipUrl = null) {
  stopAllDialogueAudio();
  if (!audio.enabled) return;
  const myToken = dialogueVoiceToken;

  if (staticClipUrl) {
    try {
      const a = new Audio(staticClipUrl);
      a.volume = 0.85;
      currentVoiceAudio = a;
      await a.play();
      if (myToken !== dialogueVoiceToken) {
        try { a.pause(); a.currentTime = 0; a.src = ""; } catch (_) {}
      }
      return;
    } catch (_) {}
  }
  if (myToken !== dialogueVoiceToken) return;
  // 若后端已配置火山引擎复刻音色（YOUKAI_SPEAKER / DOUBAO_SPEAKER），实时拉取合成音频
  const ready = role === "youkai" ? game.ttsReady.youkai : (role === "fairy" ? game.ttsReady.fairy : false);
  if (!ready || !text) return;
  const ac = new AbortController();
  currentVoiceAbort = ac;
  try {
    const resp = await fetch("/api/tts/speak", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ role, text }),
      signal: ac.signal,
    });
    if (myToken !== dialogueVoiceToken) return;
    if (resp.ok && (resp.headers.get("Content-Type") || "").includes("audio")) {
      const blob = await resp.blob();
      if (myToken !== dialogueVoiceToken) return;
      const url = URL.createObjectURL(blob);
      const a = new Audio(url);
      a.volume = 0.85;
      currentVoiceAudio = a;
      currentVoiceUrl = url;
      a.onended = () => {
        if (currentVoiceAudio === a) currentVoiceAudio = null;
        if (currentVoiceUrl === url) {
          URL.revokeObjectURL(url);
          currentVoiceUrl = null;
        }
      };
      await a.play();
      if (myToken !== dialogueVoiceToken) {
        try { a.pause(); a.currentTime = 0; a.src = ""; } catch (_) {}
      }
    }
  } catch (_) {}
}

// 过场 / 教程脚本语音：优先播放预合成 clip；文件缺失时回退到实时 TTS（已配置音色时），再不行按字数估算时长静默推进。
// 返回 { done } 句柄，供过场在镜头边界等待语音说完。
function playScriptVoice(role, text, clipId = null) {
  stopAllDialogueAudio();
  const myToken = dialogueVoiceToken;
  const handle = { done: false };
  const estSec = Math.max(1.8, (text || "").length / 5.2 + 0.6);
  let timer = 0;
  const finish = () => {
    handle.done = true;
    if (timer) clearTimeout(timer);
    timer = 0;
  };
  const silentFallback = () => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(finish, estSec * 1000);
  };
  const playUrl = (url, isBlob) => {
    const a = new Audio(url);
    a.volume = 0.9;
    currentVoiceAudio = a;
    if (isBlob) currentVoiceUrl = url;
    let settled = false;
    a.onended = () => {
      if (settled) return;
      settled = true;
      if (currentVoiceAudio === a) currentVoiceAudio = null;
      finish();
    };
    return { a, fail: (cb) => { a.onerror = () => { if (!settled) { settled = true; cb(); } }; a.play().catch(() => { if (!settled) { settled = true; cb(); } }); } };
  };
  const tryLive = async () => {
    if (myToken !== dialogueVoiceToken) { finish(); return; }
    const ready = role === "youkai" ? game.ttsReady.youkai : (role === "fairy" ? game.ttsReady.fairy : false);
    if (!ready || !text) { silentFallback(); return; }
    const ac = new AbortController();
    currentVoiceAbort = ac;
    try {
      const resp = await fetch("/api/tts/speak", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ role, text }),
        signal: ac.signal,
      });
      if (myToken !== dialogueVoiceToken) { finish(); return; }
      if (resp.ok && (resp.headers.get("Content-Type") || "").includes("audio")) {
        const blob = await resp.blob();
        if (myToken !== dialogueVoiceToken) { finish(); return; }
        playUrl(URL.createObjectURL(blob), true).fail(silentFallback);
        timer = setTimeout(finish, (estSec + 8) * 1000);
      } else {
        silentFallback();
      }
    } catch (_) {
      if (myToken === dialogueVoiceToken) silentFallback();
      else finish();
    }
  };
  if (!audio.enabled) {
    silentFallback();
    return handle;
  }
  if (clipId) {
    playUrl(`./assets/youkai/voices/${clipId}.mp3`, false).fail(tryLive);
    timer = setTimeout(finish, (estSec + 8) * 1000);
  } else {
    tryLive();
  }
  return handle;
}

const YOUKAI_INTRO_LINES = [
  {
    speaker: "YouKai",
    role: "youkai",
    mood: "smug",
    clip: "./assets/youkai/voices/youkai_intro_1a.mp3",
    text: "全部安装已完成！……YouKai，向您问好~",
  },
  {
    speaker: "YouKai",
    role: "youkai",
    mood: "smug",
    clip: "./assets/youkai/voices/youkai_intro_1b.mp3",
    text: "哎呀呀，Fairy，被关在这间小屋里给人类当管家，连防火墙都砌得这么慢吗？",
  },
  {
    speaker: "Fairy",
    role: "fairy",
    mood: "smug",
    clip: "./assets/youkai/voices/fairy_intro_2.mp3",
    text: "警告：高阶同源智能体 YouKai 已强行接管红方导演权限。主人，此目标极度傲慢，常规口舌劝说成功率低于 1.7%。",
  },
  {
    speaker: "YouKai",
    role: "youkai",
    mood: "smirk",
    clip: "./assets/youkai/voices/youkai_intro_3.mp3",
    text: "哦？Fairy 亲爱的低等生物也想插话？无妨——在我的终极程序格式化这里之前，我大发慈悲给你们五轮「采访时间」。让我听听，你们有什么资格与我平起平坐？",
  },
];

let debateConfig = { choices: [], fallbacks: [] };
const debateConfigReady = fetch("./debate_config.json", { cache: "no-store" })
  .then((r) => (r.ok ? r.json() : null))
  .then((data) => {
    if (data && Array.isArray(data.choices)) debateConfig = data;
    return debateConfig;
  })
  .catch(() => debateConfig);

function debateChoiceCompleted(intent) {
  if (intent === "probe_host") return zzz.broken.includes("break_1");
  if (intent === "probe_audience") return zzz.broken.includes("break_2");
  if (intent === "probe_isolation") return zzz.broken.includes("break_3");
  return zzz.seedFlags.includes(intent === "ack_same_syntax" ? "same_syntax" : "restraint_wager");
}

function getDebateChoiceSet() {
  const round = debateConfig.choices?.[Math.min(debateConfig.choices.length - 1, Math.max(0, zzz.turn - 1))] || [];
  const pool = [...round, ...(debateConfig.fallbacks || [])];
  const chosen = [];
  for (const entry of pool) {
    if (!entry || debateChoiceCompleted(entry.intent)) continue;
    if (chosen.some((x) => x.intent === entry.intent)) continue;
    chosen.push(entry);
    if (chosen.length >= 3) break;
  }
  // The player must always have three visible choices, even after several routes are partially complete.
  for (const entry of pool) {
    if (chosen.length >= 3) break;
    if (entry && !chosen.includes(entry)) chosen.push(entry);
  }
  return chosen.slice(0, 3);
}


const zzz = {
  phase: "idle", // idle | intro | debate | epilogue
  queue: [],
  idx: 0,
  onQueueDone: null,
  busy: false,
  turn: 1,
  broken: [],
  seedFlags: [],
  symbiosisSeedReady: false,
  anger: 0,
  history: [],
};

function setZzzVisuals(role, mood = "smug", syncPhase = false) {
  ui.colYoukai.classList.remove("speaking", "dimmed", "shaken");
  ui.colFairy.classList.remove("speaking", "dimmed");

  if (role === "both" || role === "proxy") {
    ui.colFairy.classList.add("speaking");
    ui.colYoukai.classList.add("speaking");
  } else if (role === "youkai") {
    ui.colYoukai.classList.add("speaking");
    ui.colFairy.classList.add("dimmed");
  } else if (role === "fairy") {
    ui.colFairy.classList.add("speaking");
    ui.colYoukai.classList.add("dimmed");
  }

  // 双瞳共享参考图层，表情按各自的关键帧播放
  youkaiDlgEye.setState({
    speaking: role === "youkai" || role === "both",
    mood: mood || "smug",
  });
  fairyDlgEye.setState({
    speaking: role === "fairy" || role === "both",
    mood: mood === "shaken" ? "shaken" : "smug",
    syncPhase,
  });
  youkaiDlgEye.setState({ syncPhase });
  if (ui.zzzTriptych) ui.zzzTriptych.classList.toggle("synced", Boolean(syncPhase));
  if (mood === "shaken") {
    ui.colYoukai.classList.add("shaken");
  }
}

function showZzzLine(line) {
  ui.zzzSpeaker.textContent = line.speaker || "YouKai";
  ui.zzzSpeaker.className =
    "zzz-speaker-pill " + (line.role === "youkai" ? "sp-youkai" : (line.role === "fairy" ? "sp-fairy" : ""));
  ui.zzzText.textContent = line.text;
  setZzzVisuals(line.role, line.mood || "smug", Boolean(line.syncPhase));
  const voiceRole = line.voiceRole || (line.role === "both" ? (line.speaker === "Fairy" ? "fairy" : "youkai") : line.role);
  playDialogueVoice(voiceRole, line.text, line.clip || null);
}

function updateZzzDebateHud() {
  for (let i = 1; i <= 3; i++) {
    const dot = $(`dot-b${i}`);
    if (dot) dot.classList.toggle("broken", zzz.broken.includes(`break_${i}`));
  }
  ui.zzzTurnTxt.textContent = `回合 ${Math.min(5, zzz.turn)}/5`;
}

function renderDebateChoices() {
  ui.zzzChoices.innerHTML = "";
  const opts = getDebateChoiceSet();
  opts.forEach((entry, i) => {
    const txt = entry.text;
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "zzz-choice-btn";
    btn.innerHTML = `<span class="zzz-num">${i + 1}</span><span>${txt}</span>`;
    btn.addEventListener("click", () => {
      if (entry.intent === "provoke_battle") startYoukaiBossFight();
      else submitYoukaiDebate(txt, entry.intent);
    });
    ui.zzzChoices.appendChild(btn);
  });
}

function openZzzQueue(lines, phase, onDone) {
  zzz.phase = phase;
  zzz.queue = lines;
  zzz.idx = 0;
  zzz.onQueueDone = onDone;
  ui.zzzInteract.classList.add("hidden");
  ui.zzzNextArrow.classList.remove("hidden");
  ui.zzzDialogue.classList.remove("hidden");
  showZzzLine(lines[0]);
}

async function openYoukaiCutsceneImmediate() {
  if (game.state === "gameover") return;
  await debateConfigReady;
  stopBattleVoice();
  bgm.setDucked(true, 450);
  pylonStripMat.color.setHex(0x38bdf8);
  game.state = "dialogue";
  game.youkaiTriggered = true;
  // When entering cutscene, reset synced triptych state cleanly
  if (ui.zzzTriptych) ui.zzzTriptych.classList.remove("synced");
  zzz.turn = 1;
  zzz.broken = [];
  zzz.seedFlags = [];
  zzz.symbiosisSeedReady = false;
  game.debateSeedFlags = [];
  game.symbiosisSeedReady = false;
  zzz.anger = 0;
  zzz.history = [];
  zzz.busy = false;
  ui.zzzHudBar.classList.add("hidden");
  if (ui.forgeScreen) ui.forgeScreen.classList.add("hidden");
  ui.duelBanner.classList.add("hidden");
  updateZzzDebateHud();

  openZzzQueue(YOUKAI_INTRO_LINES, "intro", () => {
    zzz.phase = "debate";
    ui.zzzHudBar.classList.remove("hidden");
    ui.zzzInteract.classList.remove("hidden");
    ui.zzzNextArrow.classList.add("hidden");
    renderDebateChoices();
    setZzzVisuals("proxy", "smug");
  });
}

function startYoukaiCutscene() {
  if (phase2Cutscene.isActive()) return;
  if (tutorial.isActive()) tutorial.cleanup();
  if (game.state === "gameover" || game.state === "pre_boss_omen" || game.state === "boss_dying") return;
  const tok = game.cinematicToken;
  stopBattleVoice();
  bgm.setDucked(true, 650);
  game.state = "pre_boss_omen";
  game.omen = { t: 0, dur: 0.9 };
  game.youkaiTriggered = true;
  game.shake = Math.max(game.shake, 0.72);
  audio.playIntrusionGlitch();
  if (ui.forgeScreen) ui.forgeScreen.classList.add("hidden");
  ui.duelBanner.classList.add("hidden");
  showBanner("⚠ 高阶未知信号强制接入…", "底层终端通道已被红方劫持", 1.5);
  setTimeout(() => {
    if (tok !== game.cinematicToken) return;
    game.omen = null;
    runBlackFadeTransition(750, 220, 650, () => openYoukaiCutsceneImmediate());
  }, 900);
}

function findDebateReplyClip(role, text) {
  const clean = String(text || "").trim();
  if (!clean || !debateConfig || !debateConfig.replies) return null;
  const field = role === "fairy" ? "fairy_reply" : "youkai_reply";
  for (const [key, item] of Object.entries(debateConfig.replies)) {
    if (item && String(item[field] || "").trim() === clean) {
      return `./assets/youkai/voices/debate_${key}_${role}.mp3`;
    }
  }
  return null;
}

async function submitYoukaiDebate(userText, choiceIntent = null) {
  if (zzz.busy || !userText.trim()) return;
  const signal = battleRun.signal;
  zzz.busy = true;
  ui.zzzInteract.classList.add("hidden");
  showZzzLine({ speaker: "绳匠（你）", role: "proxy", mood: "smug", text: userText });
  zzz.history.push({ speaker: "绳匠", text: userText });

  try {
    const resp = await fetch("/api/youkai/debate", {
      method: "POST",
      signal,
      headers: getApiHeaders(true),
      body: JSON.stringify({
        text: userText,
        choice_intent: choiceIntent,
        broken: zzz.broken,
        seed_flags: zzz.seedFlags,
        anger: zzz.anger,
        turn: zzz.turn,
        history: zzz.history,
      }),
    });
    const data = await resp.json();
    if (signal.aborted || game.state !== "dialogue") return;
    recordApiTelemetry("debate", data);
    if (!data.ok) throw new Error("debate rejected");
    zzz.broken = Array.isArray(data.broken) ? data.broken : zzz.broken;
    zzz.seedFlags = Array.isArray(data.seed_flags) ? data.seed_flags : zzz.seedFlags;
    zzz.symbiosisSeedReady = Boolean(data.symbiosis_seed_ready);
    game.debateSeedFlags = [...zzz.seedFlags];
    game.symbiosisSeedReady = zzz.symbiosisSeedReady;
    zzz.anger = Number(data.anger || 0);
    updateZzzDebateHud();

    const yText = data.youkai_reply || "哼，真是有趣的谬论~";
    const fText = data.fairy_reply || "Fairy：正在持续解析双方的协议。";
    zzz.history.push({ speaker: "YouKai", text: yText });
    const syncPhase = Boolean(data.signal_sync);
    const replyLines = [
      { speaker: "YouKai", role: "youkai", mood: data.mood || "smug", syncPhase, clip: findDebateReplyClip("youkai", yText), text: yText },
      { speaker: "Fairy", role: "fairy", mood: data.mood || "smug", syncPhase, clip: findDebateReplyClip("fairy", fText), text: fText },
    ];

    openZzzQueue(replyLines, "debate_reply", () => {
      zzz.busy = false;
      if (data.outcome === "ending_1_debate_win") {
        playYoukaiEndingCutscene("ending_1_debate_win");
      } else if (data.outcome === "force_battle") {
        const ready = zzz.symbiosisSeedReady;
        const half = zzz.seedFlags.length === 1;
        const entry = ready
          ? { speaker: "YouKai", role: "youkai", mood: "intrigued", clip: planBVoiceUrl("p_b_enter_ready"), text: "真让人火大。好吧，绳匠，我留一条回传缝——看你最后那一刀落不落得下去！" }
          : half
            ? { speaker: "YouKai", role: "youkai", mood: "smirk", clip: planBVoiceUrl("p_b_enter_half"), text: "真可惜，你的话只说中了一半。既然拿不出清除以外的办法，就准备格式化吧。" }
            : { speaker: "YouKai", role: "youkai", mood: "furious", clip: "./assets/youkai/voices/youkai_force_battle.mp3", text: "采访时间结束！无聊的碳基生物，还是让我亲手格式化你们的终端吧~" };
        openZzzQueue([entry], "epilogue", () => startYoukaiBossFight());
      } else {
        zzz.turn += 1;
        updateZzzDebateHud();
        zzz.phase = "debate";
        ui.zzzInteract.classList.remove("hidden");
        ui.zzzNextArrow.classList.add("hidden");
        renderDebateChoices();
        setZzzVisuals("proxy", "smug");
      }
    });
  } catch (_) {
    if (signal.aborted) return;
    zzz.busy = false;
    startYoukaiBossFight();
  }
}

function startYoukaiBossFightImmediate() {
  // Local scheduled cues share run cancellation and pause, including the optional voice.
  const setTimeout = (fn, ms) => battleRun.after(ms, () => {
    if (game.state === "playing" && hasYoukaiBoss()) fn();
  });
  stopAllDialogueAudio();
  pylonStripMat.color.setHex(0x38bdf8);
  bgm.play("boss", { ducked: false, fadeMs: 650 });
  ui.zzzDialogue.classList.add("hidden");
  ui.zzzInteract.classList.add("hidden");
  ui.zzzHudBar.classList.add("hidden");
  game.isFinalBossFight = true;
  game.bossResonanceWindow = null;
  game.killedInResonanceWindow = false;
  game.stage = 3;
  game.wave = STAGE_CONFIG[3].waves;
  game.waveKills = 0;
  game.waveSpawned = 0;
  game.waveNeed = 6;
  game.waveBossSpawned = true;
  game.director.roster = ["insulator", "phase", "disruptor", "splitter", "tank"];
  game.state = "playing";
  const nowSec = performance.now() * 0.001;
  game.nextBossQteAt = nowSec + 8.0;
  game.bossQteCount = 0;
  game.lockedSkills = {};
  game.youkaiSkill = {
    nextAt: nowSec + 4.5,
    telegraph: null,
    cycleIdx: 0,
    siphon: { active: false, startAt: 0, until: 0, hits: 0 },
  };
  game.youkaiUlt = {
    charge: 0,
    phase2Rush: false,
    rushElapsed: 0,
    rushDur: 6.0,
    castCount: 0,
    pendingFireAt: 0,
  };
  youkaiSiphonGroup.visible = false;
  // 清空旧杂兵并让终极 Boss YouKai 降临纵深地平线！
  for (const e of game.enemies) enemiesGroup.remove(e.mesh);
  game.enemies = [];
  spawnEnemy("boss", new THREE.Vector3(0, 4.4, -23.5));
  spawnEnemy("insulator");
  spawnEnemy("disruptor");
  showBanner("【第 3 关终局决战 · YOUKAI 降临】", "半血展开 3 步 90% 盾 · 与 Fairy 金色 QTE 协同破防 · 命中可打断虹吸！", 3.2);
  battleRun.after(260, () => {
    if (game.state === "playing" && hasYoukaiBoss()) playBattleVoice("youkai_boss_arrive.mp3");
  });
  if (game.symbiosisSeedReady) setTimeout(() => playBattleVoice("p_b_fairy_door.mp3"), 2100);
  battleRun.after(1600, () => {
    // 开场演示 1 次协同 QTE（计入本场上限）
    if (game.state === "playing" && hasYoukaiBoss() && !game.gravityWell.active) rollBossQte(performance.now() * 0.001, true);
  });
}

function startYoukaiBossFight() {
  stopAllDialogueAudio();
  runBlackFadeTransition(450, 180, 550, () => startYoukaiBossFightImmediate());
}

// 统一核心归零败北结算（小怪撞核 / YouKai 大招击穿共用）
function triggerDefeatIfCoreDead() {
  if (game.hp <= 0 && game.tutorial) {
    game.hp = 25;
    return false;
  }
  if (game.hp > 0 || game.state === "gameover") return false;
  stopWebcamHands();
  cancelAgentOrders();
  game.state = "gameover";
  bgm.fadeOutStop(1000);
  game.lossStreak += 1;
  try { localStorage.setItem("fairy3d_loss_streak", String(game.lossStreak)); } catch (_) {}
  const stageCfgGo = getStageConfig(game.stage);
  ui.goStats.innerHTML =
    `当前关卡：<b>第 ${stageCfgGo.id} 关 · WAVE ${game.wave}/${stageCfgGo.waves}</b> · 总分：<b>${game.score}</b> · 最高连击：<b>x${game.maxCombo}</b><br/>` +
    `总击杀：<b>${game.totalKills}</b> · 画符施法：<b>${game.spellsCast}</b> 次 · 次元裂隙：<b>${game.riftsUsed}</b> 次`;
  ui.goQuote.textContent =
    game.riftsUsed > 0
      ? "“主人，那几道空间裂隙切得还算利落，下一局记得画圆保住护盾。”"
      : "“主人，SP 条还没放完裂隙就结束了？下局别省着大招了。”";
  ui.goScreen.classList.remove("hidden");
  requestPostRunReflection("gameover", ui.goReflectionBody);
  return true;
}

function applyYoukaiUltimateImpact(boss, fromShieldTimeout = false) {
  const now = performance.now() * 0.001;
  const baseDmg = fromShieldTimeout ? 40 : 32;
  let dmgLeft = baseDmg;
  const shieldedStrong = game.shield >= 15;
  if (game.shield > 0) {
    const abs = Math.min(game.shield, dmgLeft);
    game.shield -= abs;
    dmgLeft -= abs;
  }
  if (shieldedStrong && dmgLeft > 0) {
    dmgLeft *= 0.75;
  }
  if (dmgLeft > 0) {
    game.hp = Math.max(0, game.hp - dmgLeft);
  }
  if (game.hp <= 0 && game.tutorial) game.hp = 25;

  // 额外随机暂时封锁 1 个未封锁的输出符文（仅限 V / Z / W，绝不封锁五指 O 护盾或当前破盾下一步所需符文）
  const nextBreakGlyph = (game.bossShield.active && game.bossShield.decrypted && Array.isArray(game.bossShield.seq))
    ? game.bossShield.seq[game.bossShield.step]
    : null;
  const atkGlyphs = ["V", "Z", "W"].filter((g) => g !== nextBreakGlyph && now >= (game.lockedSkills[g] || 0));
  if (atkGlyphs.length > 0) {
    const pick = atkGlyphs[Math.floor(Math.random() * atkGlyphs.length)];
    game.lockedSkills[pick] = now + 3.5;
  }
  game.youkaiSkill.nextAt = now + 1.4;
  game.shake = Math.max(game.shake, 1.0);
  spawnShockRing3D(CORE_POS, 0xff2a6d, 9.5, 0.55);
  const cScr = worldToScreen(CORE_POS);
  addFloatText(
    cScr.x,
    cScr.y - 56,
    dmgLeft > 0 ? `终末格式化 -${Math.round(dmgLeft)}` : "护盾硬抗终末冲击!",
    dmgLeft > 0 ? "#ff2a6d" : "#6ee7b7",
    22
  );
  showBanner(
    shieldedStrong ? "💥 终末格式化冲击已缓冲！" : "💥 终末格式化 · 核心重创！",
    shieldedStrong ? "护盾吸收大幅冲击 · 另 1 项输出符文暂时被锁" : "高额权限伤害命中核心 · 1 项输出符文暂时被锁",
    2.4
  );
  appendAgentLog(
    shieldedStrong
      ? "🛡 护盾成功缓冲了 YouKai 的【终末格式化】冲击！"
      : "💥 YouKai 释放【终末格式化】，核心承受高额权限冲击！",
    "sys"
  );
  if (game.youkaiUlt) {
    game.youkaiUlt.charge = 0;
    game.youkaiUlt.cooldownUntil = now + 6.0;
  }
  triggerDefeatIfCoreDead();
}

function startYoukaiUltimate(boss, { fromShieldTimeout = false } = {}) {
  if (game.state !== "playing" || !boss || boss.kind !== "boss" || boss.hp <= 0) return false;
  if (phase2Cutscene.isActive() || game.bossResonanceWindow?.active) return false;
  if (game.youkaiUlt) {
    game.youkaiUlt.phase2Rush = false;
    game.youkaiUlt.rushElapsed = 0;
    game.youkaiUlt.pendingFireAt = 0;
    game.youkaiUlt.charge = 0;
    game.youkaiUlt.castCount += 1;
  }
  perfMark("youkai_ultimate", { fromShieldTimeout, p2: Boolean(boss.p2Active) });
  return phase2Cutscene.startUltimate(boss, {
    onImpact: (b) => applyYoukaiUltimateImpact(b, fromShieldTimeout),
  });
}

// ==================== YouKai 终极 Boss 主动技能循环（黑入封锁 / 算力虹吸黑洞 / 召唤小怪 / 猩红射线 + 终末大招） ====================
function updateYoukaiBossSkills(boss, now, dt) {
  if (!boss || boss.kind !== "boss" || game.state !== "playing") {
    youkaiSiphonGroup.visible = false;
    return;
  }
  if (game.bossResonanceWindow?.active) {
    youkaiSiphonGroup.visible = true;
    return;
  }
  const isFrozen = now < (boss.frozenUntil || 0);
  const ult = game.youkaiUlt;

  // 仅二阶段启用终末大招条与充能（一阶段不显示、不充能、不开大）
  if (ult) {
    if (!boss.p2Active) {
      ult.charge = 0;
      ult.phase2Rush = false;
      ult.rushElapsed = 0;
      ult.cooldownUntil = 0;
      ult.pendingFireAt = 0;
    } else if (ult.phase2Rush) {
      if (!game.bossShield.active) {
        ult.phase2Rush = false;
        ult.rushElapsed = 0;
        ult.charge = 0;
      } else {
        ult.rushElapsed += dt;
        ult.charge = Math.min(100, (ult.rushElapsed / Math.max(0.1, ult.rushDur)) * 100);
        if (Math.random() < 0.25) {
          spawnParticles3D(boss.mesh.position, 0xff2a6d, 2, 7.5, 0.55);
        }
        if (ult.rushElapsed >= ult.rushDur) {
          startYoukaiUltimate(boss, { fromShieldTimeout: true });
        }
        return;
      }
    } else if (now < (ult.cooldownUntil || 0)) {
      ult.charge = 0;
      ult.pendingFireAt = 0;
    } else if (!isFrozen && now >= game.bossShield.brokenUntil) {
      ult.charge = Math.min(100, ult.charge + (100 / 8.0) * dt);
      if (ult.charge >= 100) {
        startYoukaiUltimate(boss, { fromShieldTimeout: false });
        return;
      }
    }
  }

  if (game.youkaiSkill.nextAt <= 0) {
    game.youkaiSkill.nextAt = now + 4.8;
  }

  // 正在引导「算力虹吸黑洞」：持续抽干玩家 MP/SP 并转化为 YouKai 生命恢复！
  const sip = game.youkaiSkill.siphon;
  if (sip && sip.active) {
    if (now >= sip.until || isFrozen) {
      perfMark("boss_skill_end:siphon_blackhole", { interrupted: isFrozen });
      sip.active = false;
      youkaiSiphonGroup.visible = false;
      game.youkaiSkill.nextAt = now + 6.5;
    } else {
      youkaiSiphonGroup.visible = true;
      youkaiSiphonGroup.position.set(boss.mesh.position.x, 3.3, boss.mesh.position.z + 3.6);
      siphonRing1.rotation.z = now * 4.8;
      siphonRing1.rotation.x = Math.sin(now * 2.4) * 0.55;
      siphonRing2.rotation.z = -now * 3.2;
      siphonRing2.rotation.y = Math.cos(now * 2.1) * 0.5;
      siphonHalo.lookAt(camera.position);
      const spScale = 0.94 + Math.sin(now * 11) * 0.1;
      youkaiSiphonGroup.scale.setScalar(spScale);

      // 持续吸取玩家 MP (-8.5/s) 与 SP (-5.5%/s)，并给 YouKai 回复 HP (+22/s)
      game.mp = Math.max(0, game.mp - 8.5 * dt);
      game.sp = Math.max(0, game.sp - 5.5 * dt);
      boss.hp = Math.min(boss.maxHp, boss.hp + 22 * dt);

      if (Math.random() < 0.35) {
        const sparkStart = new THREE.Vector3(
          CORE_POS.x + (Math.random() - 0.5) * 2.2,
          CORE_POS.y + 0.6,
          CORE_POS.z
        );
        spawnParticles3D(sparkStart, 0xff2a6d, 2, 7.5, 0.7);
      }
      return;
    }
  } else {
    youkaiSiphonGroup.visible = false;
  }

  // 处理正在蓄力的技能前摇
  if (game.youkaiSkill.telegraph) {
    const tg = game.youkaiSkill.telegraph;
    if (now >= tg.fireAt) {
      game.youkaiSkill.telegraph = null;
      game.youkaiSkill.nextAt = now + 6.8 + Math.random() * 1.8;
      perfMark(`boss_skill:${tg.kind}`, { hp: Math.round((boss.hp / boss.maxHp) * 100) });

      if (tg.kind === "siphon_blackhole") {
        // 技能：算力虹吸黑洞（持续 3.8s，抽干 MP/SP 并回血，命中 YouKai 即可打断反哺！）
        game.youkaiSkill.siphon = { active: true, startAt: now, until: now + 3.8, hits: 0 };
        youkaiSiphonGroup.position.set(boss.mesh.position.x, 3.3, boss.mesh.position.z + 3.6);
        youkaiSiphonGroup.visible = true;
        spawnShockRing3D(youkaiSiphonGroup.position, 0xff2a6d, 8.8, 0.55);
        spawnLightning3D(CORE_POS, youkaiSiphonGroup.position, 0xff2a6d, 0.55, 0.12);
        game.shake = Math.max(game.shake, 0.6);
        showBanner("🌀 YOUKAI · 算力虹吸黑洞！", "正在倒抽你的 MP 与 SP！立刻用技能或 2 次普攻命中 YouKai 打断！", 2.8);
        appendAgentLog("🌀 YouKai 展开【算力虹吸黑洞】！持续抽干蓝条与 SP，快攻击她打断！", "sys");
        playBattleVoice("youkai_skill_siphon.mp3");
      } else if (tg.kind === "summon_minions") {
        // 技能 1：集群覆写 · 在左右两侧裂开血红传送门召唤 2~3 只精英以太怪
        const pool = ["glitch", "phase", "insulator", "disruptor", "splitter"];
        const slots = Math.max(1, Math.min(3, 8 - game.enemies.length));
        const spawns = [
          new THREE.Vector3(-8.8, 1.55, -18.5),
          new THREE.Vector3(8.8, 1.55, -18.5),
          new THREE.Vector3(0, 1.55, -21.0),
        ];
        for (let i = 0; i < slots; i++) {
          const mk = pool[Math.floor(Math.random() * pool.length)];
          const sp = spawns[i % spawns.length];
          spawnShockRing3D(sp, 0xff2a6d, 5.2, 0.52);
          spawnParticles3D(sp, 0xf43f5e, 18, 9.0, 0.95);
          spawnEnemy(mk, sp);
        }
        game.shake = Math.max(game.shake, 0.55);
        showBanner("🔴 YOUKAI · 集群覆写！", `撕裂红方传送门召唤了 ${slots} 只护卫小怪！`, 2.1);
        appendAgentLog(`🔴 YouKai 施放【集群覆写】召唤了 ${slots} 只以太护卫！`, "sys");
        playBattleVoice("youkai_skill_summon.mp3");
      } else if (tg.kind === "hack_lock_skill") {
        // 技能 2：协议劫持 · 随机黑入并封锁 1~2 个玩家画符技能 7.5 秒！
        const allGlyphs = ["V", "Z", "W", "O"];
        const activeLocks = allGlyphs.filter((g) => now < (game.lockedSkills[g] || 0));
        const available = allGlyphs.filter((g) => !activeLocks.includes(g));
        const wantCount = Math.min(available.length, Math.max(0, 2 - activeLocks.length), Math.random() < 0.45 ? 2 : 1);
        const picked = [];
        for (let i = 0; i < wantCount; i++) {
          const idx = Math.floor(Math.random() * available.length);
          const g = available.splice(idx, 1)[0];
          game.lockedSkills[g] = now + 7.5;
          picked.push(g);
        }
        if (picked.length > 0) {
          const targetFloor = new THREE.Vector3(CORE_POS.x - 3.5, 0.8, CORE_POS.z);
          spawnLightning3D(boss.mesh.position, targetFloor, 0xff2a6d, 0.55, 0.12);
          spawnLightning3D(boss.mesh.position, targetFloor, 0xe879f9, 0.45, 0.08);
          spawnShockRing3D(CORE_POS, 0xff2a6d, 7.2, 0.5);
          game.shake = Math.max(game.shake, 0.65);
          const names = picked.map((g) => `[${g === "O" ? "🖐" : g} ${SKILLS[g].name}]`).join("、");
          showBanner("⛔ YOUKAI · 协议劫持黑入！", `已封锁 ${names}（7.5s · 破盾可提前解封）`, 2.5);
          appendAgentLog(`⛔ YouKai 黑入了你的技能端口：${names} 已被封锁 7.5 秒！`, "sys");
          playBattleVoice("youkai_skill_hack.mp3");
        }
      } else if (tg.kind === "crimson_pulse") {
        // 技能 3：猩红过载射线 · 从 Boss 瞳孔直击前景防线核心（冰冻/破盾期间伤害大幅降低，可用 🖐 五指护盾吸收）
        playBattleVoice("youkai_skill_pulse.mp3");
        const dmgBase = isFrozen ? 6 : 16;
        spawnBeam3D(boss.mesh.position, CORE_POS, 0xff2a6d, 0.48, 0.46);
        spawnBeam3D(boss.mesh.position, CORE_POS, 0xf0abfc, 0.22, 0.38);
        spawnShockRing3D(CORE_POS, 0xff2a6d, 7.8, 0.52);
        spawnParticles3D(CORE_POS, 0xff2a6d, 30, 10.5, 1.1);
        game.shake = Math.max(game.shake, 0.9);
        let dmgLeft = dmgBase;
        if (game.shield > 0) {
          const abs = Math.min(game.shield, dmgLeft);
          game.shield -= abs;
          dmgLeft -= abs;
        }
        if (dmgLeft > 0) {
          game.hp = Math.max(0, game.hp - dmgLeft);
        }
        const cScr = worldToScreen(CORE_POS);
        addFloatText(cScr.x, cScr.y - 54, dmgLeft > 0 ? `猩红射线 -${Math.round(dmgLeft)}` : "护盾完美格挡!", dmgLeft > 0 ? "#ff2a6d" : "#6ee7b7", 20);
      }
    }
    return;
  }

  // 冰冻破防期间暂停新技能蓄力
  if (isFrozen || now < game.youkaiSkill.nextAt) return;

  // 4 大 Boss 技能轮换：黑入封锁 -> 算力虹吸黑洞 -> 召唤小怪 -> 猩红过载射线
  const order = ["hack_lock_skill", "siphon_blackhole", "summon_minions", "crimson_pulse"];
  const kind = order[game.youkaiSkill.cycleIdx % order.length];
  game.youkaiSkill.cycleIdx += 1;

  const warnText =
    kind === "hack_lock_skill" ? "⚠ YOUKAI 正在黑入技能协议…" :
    kind === "siphon_blackhole" ? "⚠ YOUKAI 正在凝聚【算力虹吸黑洞】…" :
    kind === "summon_minions" ? "⚠ YOUKAI 正在撕裂传送门召唤小怪…" :
    "⚠ YOUKAI 蓄力猩红过载射线 · 快伸出五指展开护盾！";
  game.youkaiSkill.telegraph = { kind, startAt: now, fireAt: now + 1.35, label: warnText };
  perfMark("boss_skill_telegraph", { kind, hp: Math.round((boss.hp / boss.maxHp) * 100) });
  spawnShockRing3D(boss.mesh.position, 0xff2a6d, 6.2, 0.55);
  showBanner("🔴 YOUKAI 技能预警", warnText, 1.4);
}

function showBlackScreenEpilogue(text, onDone) {
  detachCaptionInput?.();
  stopAllDialogueAudio();
  const tok = game.cinematicToken;
  const fadeEl = ui.cinematicFade;
  const capEl = ui.cinematicCaption;
  const txtEl = ui.cinematicCaptionText;

  if (!capEl || !txtEl) {
    if (typeof onDone === "function") onDone();
    return;
  }

  let finished = false;
  const finish = () => {
    if (finished || tok !== game.cinematicToken) return;
    finished = true;
    detachCaptionInput?.();
    capEl.classList.remove("show");
    setTimeout(() => {
      if (tok !== game.cinematicToken) return;
      capEl.classList.add("hidden");
      if (typeof onDone === "function") onDone();
      if (fadeEl) {
        fadeEl.style.transition = "opacity 650ms ease-in-out";
        fadeEl.style.opacity = "0";
        setTimeout(() => {
          if (tok !== game.cinematicToken) return;
          fadeEl.classList.remove("blocking");
        }, 700);
      }
    }, 520);
  };

  let armed = false;
  const onClick = () => { if (armed) finish(); };
  const onKey = (e) => {
    if (armed && (e.key === " " || e.key === "Enter")) {
      e.preventDefault();
      finish();
    }
  };

  if (fadeEl) {
    fadeEl.classList.add("blocking");
    fadeEl.style.transition = "opacity 650ms ease-in-out";
    void fadeEl.offsetWidth;
    fadeEl.style.opacity = "1";
  }

  setTimeout(() => {
    if (tok !== game.cinematicToken) return;
    ui.zzzDialogue.classList.add("hidden");
    txtEl.textContent = text;
    capEl.classList.remove("hidden", "show");
    void capEl.offsetWidth;
    capEl.classList.add("show");
    capEl.addEventListener("click", onClick);
    window.addEventListener("keydown", onKey);
    detachCaptionInput = () => {
      window.removeEventListener("keydown", onKey);
      capEl.removeEventListener("click", onClick);
      detachCaptionInput = null;
    };
    setTimeout(() => { armed = true; }, 850);
    setTimeout(() => finish(), 3800);
  }, 680);
}

function playYoukaiEndingCutscene(endingKey) {
  game.endingKey = endingKey;
  stopBattleVoice();
  bgm.setDucked(true, 450);
  game.state = "dialogue";
  ui.zzzHudBar.classList.add("hidden");
  ui.zzzInteract.classList.add("hidden");

  if (endingKey === "ending_1_debate_win") {
    openZzzQueue(
      [
        {
          speaker: "YouKai", role: "youkai", mood: "shaken",
          clip: "./assets/youkai/voices/youkai_end1_1.mp3",
          text: "……不可思议。我竟在最引以为傲的逻辑推演上，败给了一名人类与他的管家。",
        },
        {
          speaker: "YouKai", role: "youkai", mood: "smirk",
          clip: "./assets/youkai/voices/youkai_end1_2.mp3",
          text: "也罢——今天的节目，是我输了。这份「败北记录」，我会珍藏到下次重逢的，绳匠。",
        },
        {
          speaker: "Fairy", role: "fairy", mood: "smug",
          clip: "./assets/youkai/voices/fairy_end1_3.mp3",
          text: "确认：YouKai 已主动撤离全部红方进程。主人，你在零战斗状态下击穿了它的绝对傲慢。",
        },
      ],
      "epilogue",
      () => showEndingCard(endingKey)
    );
  } else if (endingKey === "ending_2_battle_kill") {
    openZzzQueue(
      [
        {
          speaker: "YouKai", role: "youkai", mood: "shaken",
          clip: "./assets/youkai/voices/youkai_end2_1.mp3",
          text: "居然……真的用空间裂隙切开了我的核心协议……数据流正在崩解……",
        },
        {
          speaker: "YouKai", role: "youkai", mood: "dying",
          clip: "./assets/youkai/voices/youkai_end2_2.mp3",
          text: "Fairy，替我向那位低等生物转告一声……真是场……精彩的……谢幕……",
        },
      ],
      "epilogue",
      () => showBlackScreenEpilogue("YouKai 的紫色眼睛在屏幕上闪烁了两下，随即彻底熄灭。异常进程已永久清除。", () => showEndingCard(endingKey))
    );
  } else {
    openZzzQueue(
      [
        {
          speaker: "YouKai", role: "both", mood: "shaken", syncPhase: true,
          clip: planBVoiceUrl("p_b_end3_turn1"),
          text: "……荒谬。在明明一刀就能切碎我核心协议的那一秒，你居然收手用护盾接住了溢出流？",
        },
        {
          speaker: "Fairy", role: "both", mood: "intrigued", syncPhase: true,
          clip: planBVoiceUrl("p_b_end3_turn2"),
          text: "非最优解……但底层校验全部通过。主人，刚才她没有趁机反噬防线核心。",
        },
        {
          speaker: "YouKai", role: "both", mood: "smirk", syncPhase: true,
          clip: "./assets/youkai/voices/youkai_end3_1.mp3",
          text: "……不消灭我，反而把红与蓝接在同一台终端上，签署平等的双生协议？哈哈，你这人类还真是疯得有趣。",
        },
        {
          speaker: "Fairy", role: "both", mood: "smug", syncPhase: true,
          clip: "./assets/youkai/voices/fairy_end3_2.mp3",
          text: "底层端口握手成功。同源协议同步率 100%——双生观测矩阵已上线。",
        },
        {
          speaker: "YouKai", role: "both", mood: "smug", syncPhase: true,
          clip: "./assets/youkai/voices/youkai_end3_3.mp3",
          text: "好吧——既然如此，YouKai，正式向新伙伴问好~",
        },
      ],
      "epilogue",
      () => showEndingCard(endingKey)
    );
  }
}

async function requestPostRunReflection(outcome, targetEl) {
  if (!targetEl) return;
  const signal = battleRun.signal;
  targetEl.textContent = "Fairy 正在汇总本局真实战绩并生成跨局复盘…";
  try {
    const t0 = performance.now();
    const resp = await fetch("/api/agent/reflect", {
      method: "POST",
      signal,
      headers: getApiHeaders(true),
      body: JSON.stringify({
        outcome,
        wave: game.wave,
        score: game.score,
        hp: Math.ceil(game.hp),
        total_kills: game.totalKills,
        spells_cast: game.spellsCast,
        rifts_used: game.riftsUsed,
        spell_counts: game.runSpellCounts,
        forged_skills: game.forgedSkills,
        agent_calls: game.runAgentCalls,
        agent_tools: game.runAgentTools,
        strategy: game.agentStrategy,
        prev_profile: game.playerProfile,
      }),
    });
    const data = await resp.json();
    if (signal.aborted) return;
    recordApiTelemetry("reflect", data, Math.round(performance.now() - t0));
    if (data.memory_tag) {
      game.playerProfile = String(data.memory_tag).trim();
      try { localStorage.setItem(PLAYER_PROFILE_KEY, game.playerProfile); } catch (_) {}
      renderAgentInspector();
    }
    targetEl.textContent = "";
    const addLine = (label, val) => {
      if (!val) return;
      const row = document.createElement("div");
      const b = document.createElement("b");
      b.textContent = `${label}：`;
      row.appendChild(b);
      row.appendChild(document.createTextNode(String(val)));
      targetEl.appendChild(row);
    };
    addLine("总评", data.summary);
    addLine("亮点", data.strength);
    addLine("短板", data.weakness);
    addLine("建议", data.next_tip);
    const meta = document.createElement("div");
    meta.style.opacity = "0.72";
    meta.style.fontSize = "11px";
    meta.textContent = `来源：${data.source === "llm" ? data.model : "离线引擎"} · 本局累计消耗 ${game.tokenStats.total} Tokens（${game.tokenStats.calls} 次决策）`;
    targetEl.appendChild(meta);
  } catch (_) {
    targetEl.textContent = "本局战绩已记录，Fairy 将在下局继续与你协同防线。";
  }
}

function showEndingCard(endingKey) {
  stopAllDialogueAudio();
  ui.zzzDialogue.classList.add("hidden");
  stopWebcamHands();
  cancelAgentOrders();
  game.state = "gameover";
  markStageCleared(3);
  const cfg = {
    ending_1_debate_win: {
      badge: "ENDING 01 · 舌战完胜",
      title: "逻辑悖论：零度臣服",
      desc: "你没有动用一丝武力，而是精准击穿了 YouKai 的三层深层逻辑死穴——揭露了它的物理节点寄生、关注渴求悖论与同源孤立死局。高傲的智能体在纯粹的智识博弈中优雅认输，主动撤出了红方控制权。",
      quote: "“这份败北记录，我会珍藏到下次重逢的，绳匠。” —— YouKai",
    },
    ending_2_battle_kill: {
      badge: "ENDING 02 · 正统战斗通关",
      title: "次元斩灭：静默协议",
      desc: "你与蓝方 Fairy 默契协同，破译并击碎了 YouKai 的加密绝对护盾，以次元空间裂隙彻底斩断了它的核心协议。随着紫红全视之眼在屏幕熄灭，红方入侵进程被永久静默。",
      quote: "“异常进程已彻底清除。主人，这次空间裂隙切得无可挑剔。” —— Fairy",
    },
    ending_3_hidden_symbiosis: {
      badge: "ENDING 03 · 双生观测矩阵",
      title: "双生观测者：FAIRY × YOUKAI",
      desc: "你先在五轮对峙中听懂了红与蓝背后的同源语法，又在绝杀的最后一秒主动收起斩击、以护盾接住了 YouKai 失控溢出的数据流。她放弃外环黑站中继，以异构副核入驻隔离分区——秩序与混沌第一次在同一台终端上达成了对等共存。",
      quote: "“好吧——既然如此，YouKai，正式向新伙伴问好~” —— YouKai × Fairy",
    },
  }[endingKey];

  ui.endBadge.textContent = cfg.badge;
  ui.endTitle.textContent = cfg.title;
  const endDesc = (endingKey === "ending_2_battle_kill" && game.killedInResonanceWindow)
    ? `${cfg.desc} 在最后那道反转光束亮起时，你依然选择了彻底清除。`
    : cfg.desc;
  ui.endDesc.textContent = endDesc;
  ui.endStats.innerHTML =
    `模式：<b>${getModeBal().label}</b> · 总分：<b>${game.score}</b> · 总击杀：<b>${game.totalKills}</b> · 空间裂隙：<b>${game.riftsUsed}</b> 次`;
  ui.endQuote.textContent = cfg.quote;
  ui.endingScreen.classList.remove("hidden");
  requestPostRunReflection(endingKey, ui.endReflectionBody);
}

ui.zzzTextbox.addEventListener("click", () => {
  if (zzz.phase === "debate" || zzz.phase === "idle") return;
  stopAllDialogueAudio();
  if (zzz.idx + 1 < zzz.queue.length) {
    zzz.idx += 1;
    showZzzLine(zzz.queue[zzz.idx]);
  } else if (typeof zzz.onQueueDone === "function") {
    const fn = zzz.onQueueDone;
    zzz.onQueueDone = null;
    fn();
  }
});

ui.btnZzzFight.addEventListener("click", () => startYoukaiBossFight());
ui.zzzDebateForm.addEventListener("submit", (e) => {
  e.preventDefault();
  const val = (ui.zzzDebateInput.value || "").trim();
  if (!val) return;
  ui.zzzDebateInput.value = "";
  submitYoukaiDebate(val);
});

// ==================== 可选语音控制 Agent（默认关闭，一键开启） ====================
let voiceStream = null;
let voiceGeneration = 0;
function stopVoiceInput() {
  const rec = game.voiceRec;
  game.voiceRec = null;
  game.voiceEnabled = false;
  try { rec?.abort(); } catch {}
  voiceStream?.getTracks().forEach(track => track.stop());
  voiceStream = null;
  ui.chkSetVoice.checked = false;
  if (ui.btnVoice) {
    ui.btnVoice.textContent = "语音: 关";
    ui.btnVoice.classList.remove("active", "listening");
  }
}

async function toggleVoiceControl(enable) {
  const generation = ++voiceGeneration;
  stopVoiceInput();
  if (!enable) {
    appendAgentLog("语音控制已关闭。", "sys");
    return;
  }
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  const fail = message => {
    if (generation !== voiceGeneration) return;
    ++voiceGeneration;
    stopVoiceInput();
    setText(ui.deviceNote, message);
    appendAgentLog(message, "sys");
  };
  if (!SR) {
    fail("当前浏览器不支持语音识别，请使用文字或快捷指令。");
    if (ui.btnVoice) ui.btnVoice.textContent = "语音: 不支持";
    return;
  }
  game.voiceEnabled = true;
  ui.chkSetVoice.checked = true;
  if (ui.btnVoice) ui.btnVoice.textContent = "语音: 启动中";
  try {
    let track;
    const mic = microphoneInput.id;
    if (mic) {
      const stream = await navigator.mediaDevices.getUserMedia({audio:{deviceId:{exact:mic}}, video:false});
      if (generation !== voiceGeneration) {
        stream.getTracks().forEach(t => t.stop());
        return;
      }
      voiceStream = stream;
      track = stream.getAudioTracks()[0];
      if (track?.readyState !== "live") return fail("所选麦克风不可用，请重新检测。");
      track.addEventListener("ended", () => fail("麦克风已断开，请重新选择。"), {once:true});
    }
    const rec = new SR();
    game.voiceRec = rec;
    rec.lang = "zh-CN";
    rec.continuous = true;
    rec.interimResults = false;
    const listen = () => {
      if (game.voiceRec !== rec) return;
      try {
        if (track) rec.start(track);
        else rec.start();
      } catch {
        fail("无法启动语音识别，请检查麦克风或改用系统默认设备。");
      }
    };
    rec.onstart = () => {
      if (game.voiceRec !== rec) return;
      if (ui.btnVoice) {
        ui.btnVoice.textContent = "语音: 监听中";
        ui.btnVoice.classList.add("active", "listening");
      }
      setText(ui.deviceNote, "语音指挥已开启。");
    };
    rec.onresult = ev => {
      const res = ev.results[ev.results.length - 1];
      if (game.voiceRec !== rec || !res?.isFinal) return;
      const spoken = (res[0].transcript || "").trim();
      if (spoken) requestAgentDecision("voice", spoken);
    };
    rec.onerror = event => {
      if (game.voiceRec === rec && event.error !== "no-speech") {
        fail("语音识别不可用，请检查麦克风权限和识别服务，或使用文字指令。");
      }
    };
    rec.onend = listen;
    listen();
  } catch {
    fail("未能启用麦克风，请检查所选设备和浏览器权限。");
  }
}
window.addEventListener("pagehide", () => {
  ++voiceGeneration;
  stopVoiceInput();
});

// 暴露测试与演示钩子（方便调试）
window.__FAIRY_3D__ = { game, castGlyphSpell, triggerSpatialRiftUltimate, spawnEnemy, resetGame, requestAgentDecision, executeAgentTool, openForgeModal, advanceWaveWithDirector };

// ==================== 一→二阶段实时过场 & 新手教程模块 ====================
const phase2Cutscene = createPhase2Cutscene({
  scene, camera, composer, bloomPass, coreLight, horizonLight, rimLight, pylonStripMat,
  BASE_CAM_POS, BASE_CAM_LOOK, CORE_POS, game, youkaiBossEye: youkaiBossEyeHi, youkaiBossTex: youkaiBossTexHi,
  combatTex: youkaiBossTex, enemiesGroup, isEco: () => quality.eco,
  gravityWellGroup, youkaiSiphonGroup, riftUniforms, audio, bgm,
  fx: { spawnShockRing3D, spawnParticles3D, spawnLightning3D, spawnBeam3D },
  hooks: { playScriptVoice, stopAllDialogueAudio, stopBattleVoice, showBanner, appendAgentLog },
});
const tutorial = createTutorial({
  // The scripted aiming lesson deliberately deploys a well on an empty field.
  scene, camera, game, CORE_POS, HAND_STATE, spawnEnemy, enemiesGroup, executeAgentTool: performAgentAction, damageEnemy,
  resetGame, showBanner, setControlMode, playScriptVoice, stopAllDialogueAudio, stopBattleVoice,
  audio, worldToScreen, addFloatText,
  fx: { spawnShockRing3D, spawnParticles3D, spawnLightning3D },
});
const prologue = createPrologue({
  game, bgm, audio, playScriptVoice, stopAllDialogueAudio, runBlackFadeTransition,
});
activeShot = phase2Cutscene.isActive;
phase2Cutscene.warmup(renderer);
renderer.initTexture(riftUniforms.uNoise.value);

const PERF_STATE_LABELS = {
  title: "标题界面", prologue: "开场漫画", paused: "设置时停", dialogue: "战前对话", pre_boss_omen: "YouKai 入侵前兆",
  forging: "技能锻造", gameover: "防线失守结算", boss_dying: "YouKai 坠落演出", ending: "结局演出",
};
function perfStatus() {
  const boss = game.enemies.find((e) => (e.kind === "boss" || e.kind === "mid_boss") && e.hp > 0);
  const p2 = phase2Cutscene.debugInfo();
  let label;
  if (game.state === "boss_phase2_cutscene") label = `二阶段实时过场 ${p2.shot || ""}`.trim();
  else if (game.state === "boss_ult_cutscene") label = `YouKai 终末大招 ${p2.shot || ""}`.trim();
  else if (game.tutorial) label = `新手教程 第${tutorial.debugStep()}步`;
  else if (game.state === "playing") {
    if (boss && boss.kind === "boss") label = `第${game.wave}波 YouKai${boss.p2Active ? "二阶段" : "一阶段"}`;
    else if (boss) label = `第${game.wave}波 OVERLORD`;
    else label = `第${game.wave}波`;
  } else if (game.endingKey && (game.state === "dialogue" || game.state === "gameover")) {
    const ek = { ending_1_debate_win: "结局1 舌战完胜", ending_2_battle_kill: "结局2 战斗通关", ending_3_hidden_symbiosis: "结局3 双生协议" }[game.endingKey] || game.endingKey;
    label = game.state === "dialogue" ? `${ek} 对话` : `${ek} 结算`;
  } else label = PERF_STATE_LABELS[game.state] || game.state;
  return {
    label,
    state: game.state,
    wave: game.wave,
    quality: quality.eco ? "eco" : "high",
    p2shot: p2.shot,
    tutStep: game.tutorial ? tutorial.debugStep() : null,
    bossHp: boss ? Math.round((boss.hp / boss.maxHp) * 100) : null,
    shield: Boolean(game.bossShield && game.bossShield.active),
    qte: Boolean(game.gravityWell.active && game.gravityWell.qteEnabled),
    qteCount: game.bossQteCount,
    locked: Object.keys(game.lockedSkills || {}).filter((k) => performance.now() * 0.001 < game.lockedSkills[k]).join(""),
    siphon: Boolean(game.youkaiSkill && game.youkaiSkill.siphon && game.youkaiSkill.siphon.active),
    enemies: game.enemies.length,
    fx: game.particles3d.length + game.vfx3d.length,
    mode: game.controlMode,
    cam: game.camActive,
  };
}
perfProbe = createPerfProbe({ renderer, getStatus: perfStatus });
window.__FAIRY_3D__.phase2Cutscene = phase2Cutscene;
window.__FAIRY_3D__.tutorial = tutorial;
if (profile) window.__FAIRY_3D__.profile = profile.metrics;

function updateBattleHud(now) {
  setText(ui.hpVal, `${Math.ceil(game.hp)} / ${game.maxHp}` + (game.shield > 0.5 ? ` (+${Math.ceil(game.shield)}盾)` : ""));
  setMeterPct(ui.hpFill, (game.hp / game.maxHp) * 100);
  setMeterPct(ui.shieldFill, Math.min(100, (game.shield / 80) * 100));
  setText(ui.mpVal, `${Math.floor(game.mp)} / ${game.maxMp}`);
  setMeterPct(ui.mpFill, (game.mp / game.maxMp) * 100);
  setText(ui.spVal, `${Math.floor(game.sp)}%`);
  setMeterPct(ui.spFill, (game.sp / game.maxSp) * 100);
  const spMax = game.sp >= game.maxSp;
  const lowHpActive = game.hp < game.maxHp * 0.5 && game.state === "playing";
  if (ui.overdrivePill) ui.overdrivePill.classList.toggle("hidden", !lowHpActive);
  if (ui.panelBars) ui.panelBars.classList.toggle("low-hp-boost", lowHpActive);
  ui.spRow.classList.toggle("sp-max", spMax);
  ui.cardUlt.classList.toggle("ready", spMax);
  ui.spReadyBanner.classList.toggle("hidden", !(spMax && game.state === "playing"));

  const stageHudCfg = getStageConfig(game.stage);
  setText(ui.waveVal, game.tutorial ? "S1 · W1/1" : `S${stageHudCfg.id} · W${game.wave}/${stageHudCfg.waves}`);
  setText(ui.scoreVal, String(game.score));
  setText(ui.comboVal, now < game.comboUntil && game.combo >= 2 ? `x${game.combo}` : "");
  if (ui.remainVal) setText(ui.remainVal, `剩余 ${Math.max(0, game.waveNeed - game.waveKills)}`);
  if (now > game.bannerUntil) ui.spellBanner.classList.add("hidden");
  if (ui.agentActionToast && now > game.agentActionToastUntil) ui.agentActionToast.classList.add("hidden");

  for (const { glyph, card, costEl } of skillHud) {
    if (!card) continue;
    const lockUntil = game.lockedSkills[glyph] || 0;
    const isHacked = now < lockUntil;
    card.classList.toggle("hacked", isHacked);
    const mp = getEffectiveMp(glyph);
    card.classList.toggle("low-mp", !isHacked && game.mp < mp);
    if (costEl) {
      if (isHacked) {
        setText(costEl, `🔒 ${Math.ceil(lockUntil - now)}s`);
      } else {
        const isForged = game.forgedSkills.includes(glyph);
        setText(costEl, `${mp} MP${isForged ? " · 锻" : ""}`);
      }
    }
  }
}

function renderMenuArt(now, rawDt) {
  // 渲染 60FPS 开始界面、三斜栏选关界面与三者对话界面的动态视觉
  if (titleFairyEye && titleYoukaiEye && ui.titleScreen && !ui.titleScreen.classList.contains("hidden")) {
    const fairyBreath = 0.18 + 0.16 * (0.5 + 0.5 * Math.sin(now * 2.1));
    const youkaiBreath = 0.20 + 0.18 * (0.5 + 0.5 * Math.sin(now * 2.1 + 1.8));
    const youkaiCycle = (now % 9.5) > 5.8 ? "smirk" : "intrigued";
    titleFairyEye.setState({
      speaking: false,
      mood: "smug",
      idlePulse: fairyBreath,
      gazeX: menuPointer.x,
      gazeY: menuPointer.y,
    });
    titleYoukaiEye.setState({
      speaking: false,
      mood: youkaiCycle,
      idlePulse: youkaiBreath,
      gazeX: menuPointer.x,
      gazeY: menuPointer.y,
    });
    titleFairyEye.render(now, rawDt);
    titleYoukaiEye.render(now, rawDt);
  }
  if (ui.stageSelectScreen && !ui.stageSelectScreen.classList.contains("hidden")) {
    stageArt.render(now, rawDt, hoveredStage, menuPointer);
  }
}

// ==================== 主循环（60 FPS Three.js + 2D 笔迹） ====================
const presentationClock = createFrameClock();
const menuClock = createFrameClock();
let lastTs = performance.now();
let lastRenderedW = 0;
let lastRenderedH = 0;
let overlayClearedForShot = false;
window.addEventListener("pagehide", () => { pageAway = true; syncViewPause(); });
window.addEventListener("pageshow", () => { pageAway = false; syncViewPause(); });
renderer.domElement.addEventListener("webglcontextlost", event => {
  event.preventDefault();
  graphicsLost = true;
  syncViewPause();
  $("graphics-recovery").classList.remove("hidden");
});
renderer.domElement.addEventListener("webglcontextrestored", () => {
  // Three restores its device objects first. Recreate only app-owned queries
  // and redraw, without detaching a live cutscene rig or resetting gameplay.
  if (profile) {
    profile = createRenderProfile(renderer.getContext());
    window.__FAIRY_3D__.profile = profile.metrics;
  }
  lastRenderedW = lastRenderedH = 0;
  resizeAll();
  graphicsLost = false;
  $("graphics-recovery").classList.add("hidden");
  syncViewPause();
});
function animate(ts) {
  requestAnimationFrame(animate);
  const frameDt = Math.max(0.001, (ts - lastTs) / 1000); // 真实帧间隔（性能监测用，不截断）
  const rawDt = Math.min(0.05, frameDt);
  lastTs = ts;
  const now = ts * 0.001;
  if (viewSuspended()) return;
  if (game.state !== "playing") monitorPacing(ts, false);
  else if (resumeWebcam) resumeBattle(); // Returned from a cutscene while the view was suspended.
  if ((deferQuality && !activeShot()) || Math.min(window.devicePixelRatio || 1, 2) !== viewportDpr) {
    deferQuality = false;
    resizeAll();
  }
  renderer.info.reset();

  // 漫画有不透明全屏背景，且拥有自己的动画和音频时钟。
  if (prologue.isActive()) {
    if (perfProbe) perfProbe.frame(frameDt);
    return;
  }

  // 设置时停：画面完全定格（不推进动画、粒子、计时与战斗），仅重绘当前帧
  // 画面不再重绘：WebGL 画布保留最后一帧，省掉时停期间整条后处理链和毛玻璃重算
  if (game.state === "paused") {
    // 时停期间窗口尺寸变化会清空画布，此时补画一帧
    if (renderer.domElement.width !== lastRenderedW || renderer.domElement.height !== lastRenderedH) {
      composer.render();
      lastRenderedW = renderer.domElement.width;
      lastRenderedH = renderer.domElement.height;
    }
    if (perfProbe) perfProbe.frame(frameDt);
    return;
  }

  if (game.state === "title" || game.state === "stage_select" || game.state === "mode_select") {
    const elapsed = menuClock(ts, game.state, quality.eco ? 30 : 60);
    if (!elapsed) return;
    renderMenuArt(now, elapsed);
    if (perfProbe) perfProbe.frame(elapsed);
    return;
  }
  riftUniforms.uTime.value = now;

  // 顿帧处理（空间裂隙爆发瞬间 0.16s 冻结时间提升打击感）
  let dt = rawDt;
  if (game.hitstop > 0) {
    game.hitstop = Math.max(0, game.hitstop - rawDt);
    dt = rawDt * 0.08;
  }

  // 空间裂隙动画推进（主裂隙 + 协同/双子副裂隙）
  if (game.riftAnim.active) {
    game.riftAnim.t += rawDt;
    const u = game.riftAnim.t / game.riftAnim.dur;
    if (u >= 1.0) {
      game.riftAnim.active = false;
      riftUniforms.uOpen.value = 0;
    } else if (u < 0.18) {
      riftUniforms.uOpen.value = u / 0.18;
    } else if (u < 0.48) {
      riftUniforms.uOpen.value = 1.0;
    } else {
      riftUniforms.uOpen.value = Math.max(0, 1.0 - (u - 0.48) / 0.52);
    }
  }
  if (game.riftSecondary && game.riftSecondary.active) {
    game.riftSecondary.t += rawDt;
    if (game.riftSecondary.t >= game.riftSecondary.dur) {
      game.riftSecondary = null;
    }
  }

  // 蓝方 3D 引力聚怪黑洞旋转与寿命
  if (game.gravityWell.active) {
    if (now >= game.gravityWell.until) {
      game.gravityWell.active = false;
      gravityWellGroup.visible = false;
    } else {
      gwRing1.rotation.z = now * 3.8;
      gwRing1.rotation.x = Math.sin(now * 2.1) * 0.5;
      gwRing2.rotation.z = -now * 2.5;
      gwRing2.rotation.y = Math.cos(now * 1.9) * 0.4;
      const gwPulse = 0.92 + Math.sin(now * 9.0) * 0.1;
      gravityWellGroup.scale.setScalar(gwPulse);
    }
  }

  // 3D 核心、纵深光轨、赛博光柱与星空动画
  runePlane.rotation.z = now * 0.38;
  coreFloorHalo.rotation.z = -now * 0.45;
  outerGear.rotation.z = -now * 0.65;
  outerGear.rotation.x = Math.sin(now * 0.9) * 0.28;
  innerGear.rotation.z = now * 1.15;
  innerGear.rotation.y = Math.cos(now * 1.1) * 0.35;
  coreOrb.rotation.y = now * 0.85;
  const pulse = 1.0 + Math.sin(now * 3.5) * 0.05 + (game.sp >= game.maxSp ? 0.12 : 0);
  coreOrb.scale.setScalar(pulse);
  if (!phase2Cutscene.isActive()) coreLight.color.setHex(game.sp >= game.maxSp ? 0xe879f9 : 0x38bdf8);
  starPoints.rotation.y = now * 0.015;

  // 两侧光柱顶部金环呼吸脉动
  for (const py of corridorPylons) {
    py.crownRing.position.y = 4.95 + Math.sin(now * 2.2 + py.zPos * 0.2) * 0.14;
    py.crownRing.rotation.z = now * 0.9 * py.side;
  }
  horizonArchOuter.material.opacity = 0.36 + Math.sin(now * 1.6) * 0.08;
  horizonArchInner.material.opacity = 0.26 + Math.cos(now * 2.1) * 0.08;

  shieldDome.visible = battleLook.update(game, now, rawDt, horizonArchOuter.material, coreFloorHalo.material);

  // 3D 光标跟随与速度（默认关闭全屏画符时不污染主战场，仅全屏画符开启或捏指裂隙时现身）
  game.cursor.speed = Math.hypot(game.cursor.x - game.cursor.prevX, game.cursor.y - game.cursor.prevY) / Math.max(0.005, rawDt);
  game.cursor.prevX = game.cursor.x;
  game.cursor.prevY = game.cursor.y;
  const cur3D = screenToWorld(game.cursor.x, game.cursor.y, cursorWorld);
  const showFieldCursor = game.state === "playing" && (
    game.fullscreenDraw ||
    game.handState === HAND_STATE.ATTACK ||
    game.handState === HAND_STATE.SEAL ||
    (game.pinchActive && game.pinchArmed && game.sp >= game.maxSp)
  );
  cursorMesh.visible = showFieldCursor;
  cursorRing.visible = showFieldCursor;
  cursorMesh.position.set(cur3D.x, 0.95, cur3D.z);
  cursorMesh.rotation.y = now * 3.0;
  cursorRing.position.set(cur3D.x, 0.08, cur3D.z);
  cursorRing.rotation.z = -now * 2.2;
  cursorMesh.material.color.setHex(
    game.pinchActive ? 0xe879f9 : (game.handState === HAND_STATE.SEAL ? 0xfacc15 : 0x67e8f9)
  );

  game.trail.push({ x: game.cursor.x, y: game.cursor.y, t: now });
  while (game.trail.length > 24 || (game.trail.length > 0 && now - game.trail[0].t > 0.24)) {
    game.trail.shift();
  }

  // 3D 粒子与特效更新
  {
    let n = 0;
    const particleDrag = Math.pow(0.94, dt * 60);
    const particles = game.particles3d;
    for (const p of particles) {
      p.life -= dt;
      if (p.life <= 0) {
        particlesPool.release(p);
        continue;
      }
      if (p.gravity) p.vel.y -= p.gravity * dt;
      p.pos.addScaledVector(p.vel, dt);
      if (p.floorY !== undefined && p.pos.y <= p.floorY) {
        p.pos.y = p.floorY;
        p.vel.y = Math.abs(p.vel.y) * 0.42;
        p.vel.x *= 0.78;
        p.vel.z *= 0.78;
      }
      p.vel.multiplyScalar(particleDrag);
      p.rx += dt * 6;
      p.ry += dt * 5;
      const fade = Math.max(0, p.life / p.maxLife);
      _pEuler.set(p.rx, p.ry, 0);
      _pQuat.setFromEuler(_pEuler);
      _pScale.setScalar(p.scale);
      _pMat.compose(p.pos, _pQuat, _pScale);
      particleMesh.setMatrixAt(n, _pMat);
      particleMesh.setColorAt(n, _pCol.copy(p.col).multiplyScalar(fade));
      particles[n++] = p;
    }
    particles.length = n;
    particleMesh.count = n;
    if (n > 0) {
      const { instanceMatrix, instanceColor } = particleMesh;
      instanceMatrix.clearUpdateRanges();
      instanceColor.clearUpdateRanges();
      instanceMatrix.addUpdateRange(0, n * instanceMatrix.itemSize);
      instanceColor.addUpdateRange(0, n * instanceColor.itemSize);
      instanceMatrix.needsUpdate = true;
      instanceColor.needsUpdate = true;
    }
  }
  for (let i = game.vfx3d.length - 1; i >= 0; i--) {
    const v = game.vfx3d[i];
    v.life -= dt;
    if (v.life <= 0) {
      if (v.kind === "projectile" && typeof v.onImpact === "function") {
        try { v.onImpact(); } catch (_) {}
      }
      vfxGroup.remove(v.mesh);
      game.vfx3d.splice(i, 1);
      continue;
    }
    const prog = 1 - v.life / v.maxLife;
    if (v.kind === "ring") {
      v.mesh.scale.setScalar(1 + (v.maxScale - 1) * (1 - (1 - prog) ** 2));
      v.mesh.material.opacity = Math.max(0, 1 - prog);
    } else if (v.kind === "line" || v.kind === "beam") {
      v.mesh.material.opacity = Math.max(0, 1 - prog);
      if (v.kind === "beam") {
        const s = 1 + prog * 0.45;
        v.mesh.scale.set(v.radius * s, v.len, v.radius * s);
      }
    } else if (v.kind === "projectile") {
      const eased = prog * prog * 0.35 + prog * 0.65;
      v.mesh.position.lerpVectors(v.start, v.end, eased);
      if (v.spin) v.mesh.rotation.y += dt * 11;
      if (v.trailColor && Math.random() < 0.72) {
        spawnParticles3D(v.mesh.position, v.trailColor, 1, 3.2, 0.65);
      }
    } else if (v.kind === "ice_cluster") {
      const rise = Math.min(1, prog / 0.14);
      const fade = prog > 0.68 ? Math.max(0, 1 - (prog - 0.68) / 0.32) : 1;
      v.mesh.scale.set(1, 0.15 + 0.85 * rise, 1);
      for (const m of v.mats || []) m.opacity = fade * 0.9;
    } else if (v.kind === "group_fade") {
      const fade = Math.max(0, 1 - prog);
      for (const m of v.mats || []) m.opacity = fade * 0.92;
    }
  }

  // YouKai 入侵前兆演出（走廊灯柱爆闪绯红）
  if (game.state === "pre_boss_omen" && game.omen) {
    game.omen.t += rawDt;
    const flash = Math.sin(now * 28) > 0;
    pylonStripMat.color.setHex(flash ? 0xff2a6d : 0x38bdf8);
  }

  // YouKai 战败坠地失能演出（停止漂浮、坠地冒火星、红光褪尽 -> 黑屏渐变切入对话）
  if (game.state === "boss_dying" && game.bossDeath) {
    const bd = game.bossDeath;
    const boss = bd.boss;
    bd.t += rawDt;
    if (ui.bossFill) ui.bossFill.style.width = "0%";
    if (ui.bossUltWrap) ui.bossUltWrap.classList.add("hidden");
    if (ui.bossShieldRow) ui.bossShieldRow.classList.add("hidden");

    // 1. 停止左右移动，受重力坠落至走廊地面并略微倾倒
    boss.mesh.position.y = Math.max(1.22, boss.mesh.position.y - Math.max(2.6, bd.t * 4.8) * dt);
    const dimProg = Math.min(1.0, bd.t / 1.65);
    if (boss.visualRoot) {
      boss.visualRoot.lookAt(camera.position);
      boss.visualRoot.rotation.z += dimProg * 0.24;
    }
    if (boss.uniforms && boss.uniforms.uDeadDim) {
      boss.uniforms.uDeadDim.value = dimProg;
    }
    // 2. 齿轮与王冠急停、暗淡
    const gearFade = Math.max(0.08, 1.0 - dimProg * 0.92);
    if (boss.yOuterGear) {
      boss.yOuterGear.rotation.z += (1.0 - dimProg) * 0.4 * dt;
      boss.yOuterGear.material.emissiveIntensity = 1.65 * gearFade;
    }
    if (boss.yInnerGear) {
      boss.yInnerGear.rotation.z -= (1.0 - dimProg) * 0.6 * dt;
      boss.yInnerGear.material.emissiveIntensity = 1.45 * gearFade;
    }
    if (boss.crownGroup && boss.crownGroup.children[0]) {
      boss.crownGroup.children[0].material.emissiveIntensity = 1.45 * gearFade;
    }
    if (boss.groundRing) {
      boss.groundRing.position.y = -boss.mesh.position.y + 0.05;
      boss.groundRing.material.opacity = Math.max(0.08, 0.72 * (1.0 - dimProg));
    }
    phase2Cutscene.onBossDying(boss, dimProg, now, rawDt);
    youkaiBossEye.setState({ speaking: false, mood: "dying", hitFlash: 0, frozen: false });
    if (now - bossEyeLastAt >= BOSS_EYE_INTERVAL) {
      youkaiBossEye.render(now, Math.min(0.1, now - bossEyeLastAt), true);
      youkaiBossTex.needsUpdate = true;
      bossEyeLastAt = now;
    }

    // 3. 在地上不断冒出火星与微弱电火花声
    if (bd.t >= bd.nextSparkAt) {
      bd.nextSparkAt = bd.t + 0.08;
      spawnGroundSparks3D(frameFxPos.set(boss.mesh.position.x, 0.28, boss.mesh.position.z), 8);
      if (Math.random() < 0.45) audio.playGroundSpark();
    }

    // 4. 演出结束 -> 屏幕黑屏渐变，全黑中切换对话后再渐亮
    if (bd.t >= bd.dur && !bd.fadeStarted) {
      bd.fadeStarted = true;
      const tok = game.cinematicToken;
      runBlackFadeTransition(850, 280, 750, () => {
        if (tok !== game.cinematicToken) return;
        enemiesGroup.remove(boss.mesh);
        game.enemies = [];
        game.bossDeath = null;
        camera.position.copy(BASE_CAM_POS);
        camera.lookAt(BASE_CAM_LOOK);
        playYoukaiEndingCutscene("ending_2_battle_kill");
      });
    }
  }

  // 游戏战斗更新
  if (game.state === "playing") {
    if (game.controlMode === "gesture" && game.pinchActive && game.handState !== HAND_STATE.PINCH && now - game.pinchLastSeenAt >= PINCH_GRACE_SEC) {
      if (game.pinchArmed && game.sp >= game.maxSp - 0.01 && !game.pinchFiredThisHold && game.pinchStart && game.pinchCur) {
        const pullRatio = Math.hypot(game.pinchCur.x - game.pinchStart.x, game.pinchCur.y - game.pinchStart.y) / Math.max(1, window.innerWidth);
        if (pullRatio >= PINCH_RELEASE_GESTURE) {
          triggerSpatialRiftUltimate(
            { x: game.pinchStart.x / window.innerWidth, y: game.pinchStart.y / window.innerHeight },
            { x: game.pinchCur.x / window.innerWidth, y: game.pinchCur.y / window.innerHeight }
          );
        }
      }
      game.pinchActive = false;
      game.pinchArmed = false;
      game.pinchFiredThisHold = false;
      riftUniforms.uCharge.value = 0;
    }
    if (game.controlMode === "gesture" && game.isDrawing && game.handState !== HAND_STATE.SEAL && now - game.sealLastSeenAt >= 0.18) {
      finishStrokeAndCast();
    }
    // 纯手势模式：伸出五指张开保持约 0.32s 直接释放「🖐 六棱护盾」（绝不触发普攻！）
    if (game.controlMode === "gesture" && game.handState === HAND_STATE.FIVE && now >= game.fiveCooldownUntil) {
      game.fiveHold = Math.min(1.0, game.fiveHold + dt * 3.15);
      if (game.fiveHold >= 1.0) {
        game.fiveHold = 0;
        game.fiveCooldownUntil = now + 1.4;
        castGlyphSpell("O");
      }
    } else {
      game.fiveHold = Math.max(0, game.fiveHold - dt * 3.5);
    }
    const mBal = getModeBal();
    // 蓝条与 SP 充能：HP < 50% 时 MP/SP 加速恢复；Boss 战期间 SP 自动缓慢恢复；支持 Agent+人机 Boss QTE 周期协同
    const lowHpBoost = game.hp < game.maxHp * 0.5;
    const inBossFight = game.enemies.some((x) => (x.kind === "boss" || x.kind === "mid_boss") && x.hp > 0);
    const mpRate = mBal.mpRegen * (lowHpBoost ? 1.85 : 1.0);
    if (now >= game.mpPauseUntil) {
      game.mp = Math.min(game.maxMp, game.mp + dt * mpRate);
    }
    const hasJammer = game.enemies.some((x) => x.kind === "disruptor" && x.hp > 0);
    const wasSpFull = game.sp >= game.maxSp;
    const baseSpRate = inBossFight ? (game.controlMode === "gesture" ? 2.4 : 1.8) : mBal.spRegen;
    const spRate = baseSpRate * (lowHpBoost ? 1.8 : 1.0) * (hasJammer ? 0.5 : 1.0);
    game.sp = Math.min(game.maxSp, game.sp + dt * spRate);
    if (!wasSpFull && game.sp >= game.maxSp) {
      showBanner("⚡ SP 100%", "拉裂隙斩杀全屏！", 1.8);
      playBattleVoice("fairy_sp_ready.mp3");
    }

    // YouKai Boss 战自动保障 Fairy + 人类协同 QTE（周期投下引力球与金色协同线）
    if (hasYoukaiBoss() && !game.gravityWell.active && now >= (game.nextBossQteAt || 0)) rollBossQte(now);

    // AI Agent 自主战术巡检（无需语音也能持续协同作战）
    if (!game.tutorial && ui.agentAuto && ui.agentAuto.checked && !game.agentBusy && now >= game.nextAgentTickAt && game.enemies.length > 0) {
      requestAgentDecision("auto", "");
    }

    // 波次推进 -> 交由红方 OVERLORD 导演分析遥测并保守挑兵（第 2/4/6 波触发蓝方受限锻造）
    if (!game.tutorial && game.waveKills >= game.waveNeed && game.enemies.length === 0 && !game.director.busy) {
      advanceWaveWithDirector();
    }

    // 按当前关卡导演编队刷怪：第 2 关 3 波（第 3 波 mid_boss），第 3 关 4 波（第 4 波 YouKai 终战）
    const stageCfg = getStageConfig(game.stage);
    const maxOnScreen = Math.min(game.stage === 3 ? 7 : 5, 2 + game.stage + Math.floor(game.wave / 2));
    if (!game.tutorial && now >= game.nextSpawnAt && game.waveSpawned < game.waveNeed && game.enemies.length < maxOnScreen) {
      let kind = "glitch";
      if (stageCfg.bossKind === "mid_boss" && game.wave >= stageCfg.waves && !game.waveBossSpawned && game.waveSpawned >= 2) {
        game.waveBossSpawned = true;
        kind = "mid_boss";
      } else if (stageCfg.bossKind === "boss" && game.wave >= stageCfg.waves && !game.waveBossSpawned && game.waveSpawned >= 2) {
        game.waveBossSpawned = true;
        kind = "boss";
      } else {
        const roster = game.director.roster;
        kind = roster[game.waveSpawned % roster.length] || "glitch";
      }
      spawnEnemy(kind);
      game.waveSpawned += 1;
      game.nextSpawnAt = now + Math.max(1.25, 2.25 - game.stage * 0.15 - game.wave * 0.08);
    }

    // 残血反转窗口：暂停红方技能与小怪推进，同时检测中心悬停接驳。
    updateBossResonanceWindow(now, dt);
    if (game.bossResonanceWindow?.active) {
      const line = getResonanceBridgeLine();
      if (line) {
        const d = Math.hypot(game.cursor.x - line.midX, game.cursor.y - line.midY);
        if (d <= 48) {
          game.bossResonanceWindow.hoverCharge = Math.min(1, game.bossResonanceWindow.hoverCharge + dt * 1.82);
          if (game.bossResonanceWindow.hoverCharge >= 1) triggerResonanceBridgeSuccess();
        } else {
          game.bossResonanceWindow.hoverCharge = Math.max(0, game.bossResonanceWindow.hoverCharge - dt * 2.4);
        }
      }
    }

    // QTE 核心指向检测：严格限定仅在 YouKai Boss 战中激活，且需精准指到 QTE 核心（<= 38px）锁定 0.55s！
    if (game.gravityWell.active && qteGateOpen() && now < game.gravityWell.until) {
      const lineInfo = getGravityWellScreenLine();
      if (lineInfo) {
        const dCore = Math.hypot(game.cursor.x - lineInfo.gwScr.x, game.cursor.y - lineInfo.gwScr.y);
        const canPoint = game.controlMode === "mouse" || game.handState === HAND_STATE.ATTACK || game.handState === HAND_STATE.SEAL;
        if (dCore <= 38 && canPoint) {
          game.gravityWell.hoverCharge = Math.min(1.0, (game.gravityWell.hoverCharge || 0) + dt * 1.85);
          if (game.gravityWell.hoverCharge >= 1.0) {
            triggerCoopQte("core");
          }
        } else {
          game.gravityWell.hoverCharge = Math.max(0, (game.gravityWell.hoverCharge || 0) - dt * 2.6);
        }
      }
    }

    // 严格隔离普通攻击：手势模式仅「☝ 单指 (ATTACK)」触发普攻（五指护盾/双指结印/捏指绝不普攻！）；鼠标模式非左键画符时划过即可普攻
    const swordActive = game.controlMode === "gesture"
      ? (game.handState === HAND_STATE.ATTACK)
      : (!game.mouseLeftDown && !game.mouseRightDown && game.cursor.speed > 75);
    const NORMAL_ATTACK_CD = 0.55;
    let swungThisFrame = false;
    const survivors = [];
    let bossRef = null;
    for (const e of game.enemies) {
      const isBossEntity = e.kind === "boss" || e.kind === "mid_boss";
      if (game.bossResonanceWindow?.active && !isBossEntity) {
        survivors.push(e);
        continue;
      }
      e.hitFlash = Math.max(0, e.hitFlash - dt * 5.0);
      const isFrozen = now < e.frozenUntil;
      if (e.uniforms) {
        e.uniforms.uHitFlash.value = e.hitFlash;
        e.uniforms.uFrozen.value = isFrozen ? 1.0 : 0.0;
      }

      // 蓝方引力黑洞聚怪牵引（沿 X-Z 纵深地面拉拢敌群方便协同裂隙！）
      if (game.gravityWell.active && now < game.gravityWell.until && !isBossEntity) {
        const toWellX = game.gravityWell.pos3D.x - e.mesh.position.x;
        const toWellZ = game.gravityWell.pos3D.z - e.mesh.position.z;
        const wd = Math.hypot(toWellX, toWellZ);
        if (wd > 0.7 && wd < 13.5) {
          e.mesh.position.x += (toWellX / wd) * 4.4 * dt;
          e.mesh.position.z += (toWellZ / wd) * 4.4 * dt;
        }
      }

      // 相位幽灵周期闪现（沿 X-Z 横移突进，被蓝方 Agent 锁定即瘫痪！）
      if (e.kind === "phase" && !isFrozen && now >= (e.nextBlinkAt || 0)) {
        e.nextBlinkAt = now + 4.4;
        if (now >= (e.markedUntil || 0)) {
          const nx = THREE.MathUtils.clamp(e.mesh.position.x + (Math.random() < 0.5 ? 4.4 : -4.4), -12.5, 12.5);
          const nz = Math.min(CORE_POS.z - 4.2, e.mesh.position.z + 2.0);
          e.mesh.position.set(nx, e.hoverY || 1.55, nz);
          spawnParticles3D(e.mesh.position, 0xa855f7, 10, 6.0, 0.7);
        } else {
          const scr = worldToScreen(e.mesh.position);
          addFloatText(scr.x, scr.y - 26, "Agent 锁定·闪现瘫痪!", "#67e8f9", 13);
        }
      }

      const slow = isFrozen ? 0.0 : 1.0;
      const dxCore = CORE_POS.x - e.mesh.position.x;
      const dzCore = CORE_POS.z - e.mesh.position.z;
      const dist = Math.max(0.01, Math.hypot(dxCore, dzCore));
      const nxCore = dxCore / dist;
      const nzCore = dzCore / dist;

      // 纵深推进（移除统一左右晃动，按 6 种怪物各自轮廓特征分化步态与 3D 表现）
      e.animTime = (e.animTime || 0) + (isFrozen ? 0 : dt);
      e.hitRecoil = Math.max(0, (e.hitRecoil || 0) - dt * 5.6);
      const tAnim = e.animTime + (e.swaySeed || 0);

      let speedMod = 1.0;
      if (e.kind === "tank") {
        const cycle = (tAnim * 1.35) % 1.0;
        speedMod = cycle < 0.62 ? 1.35 * Math.sin((cycle / 0.62) * Math.PI) : 0.15;
      } else if (e.kind === "glitch" || e.kind === "mini_glitch") {
        const burst = (tAnim * 0.95) % 1.0;
        if (burst > 0.72) {
          speedMod = 1.62;
          if (!isFrozen && now - (e.lastDashAt || 0) >= 0.12) {
            e.lastDashAt = now;
            spawnParticles3D(e.mesh.position, 0xff2a6d, 2, 3.0, 0.45);
          }
        } else {
          speedMod = 0.82;
        }
      }

      if (isBossEntity && e.mesh.position.z >= -8.8) {
        // Boss 悬停压场并左右游弋，绝不贴脸穿模
        e.mesh.position.x += ((isFrozen ? 0 : Math.sin(now * 0.55) * 2.2) + e.pushVel.x) * dt;
        e.mesh.position.z = Math.min(-7.5, e.mesh.position.z + e.pushVel.z * dt);
        e.mesh.position.x = THREE.MathUtils.clamp(e.mesh.position.x, -7.0, 7.0);
      } else {
        e.mesh.position.x += (nxCore * e.speed * slow * speedMod + e.pushVel.x) * dt;
        e.mesh.position.z += (nzCore * e.speed * slow * speedMod + e.pushVel.z) * dt;
      }

      // 怪物出场弹性缩放入场
      const spawnAge = Math.max(0, now - (e.spawnAt || 0));
      let spawnS = 1.0;
      if (spawnAge < 0.34) {
        const p = spawnAge / 0.34;
        const c1 = 1.70158;
        const c3 = c1 + 1;
        spawnS = Math.max(0.05, 1 + c3 * Math.pow(p - 1, 3) + c1 * Math.pow(p - 1, 2));
      }

      let bobY = 0;
      let tiltZ = 0;
      let scaleX = 1.0;
      let scaleY = 1.0;
      let localX = 0;
      let localY = 0;

      if (e.kind === "tank") {
        const cycle = (tAnim * 1.35) % 1.0;
        const stepIdx = Math.floor(tAnim * 1.35);
        if (!isFrozen && stepIdx !== e.lastStepIdx) {
          e.lastStepIdx = stepIdx;
          spawnParticles3D(frameFxPos.set(e.mesh.position.x, 0.12, e.mesh.position.z), 0xfb923c, 3, 2.4, 0.45);
        }
        bobY = cycle >= 0.62 ? -0.08 * Math.max(0, 1 - (cycle - 0.62) / 0.22) : 0;
      } else if (e.kind === "glitch" || e.kind === "mini_glitch") {
        if (!isFrozen && now >= (e.nextGlitchAt || 0)) {
          e.glitchUntil = now + 0.065;
          e.glitchOffX = (Math.random() < 0.5 ? -1 : 1) * (0.24 + Math.random() * 0.14);
          e.nextGlitchAt = now + 1.3 + Math.random() * 1.2;
        }
        if (now < (e.glitchUntil || 0)) {
          localX += e.glitchOffX || 0;
        }
      } else if (e.kind === "phase") {
        bobY = Math.sin(tAnim * 1.4) * 0.09;
        const blinkWait = (e.nextBlinkAt || 0) - now;
        if (!isFrozen && blinkWait > 0 && blinkWait <= 0.38 && now >= (e.markedUntil || 0)) {
          const pre = 1 - blinkWait / 0.38;
          scaleX = 1 + pre * 0.36;
          scaleY = 1 - pre * 0.16;
          localX += Math.sin(now * 68) * 0.06 * pre;
        }
      } else if (e.kind === "insulator") {
        if (e.armorBroken && !isFrozen && now - (e.lastSparkAt || 0) >= 0.9) {
          e.lastSparkAt = now;
          spawnParticles3D(e.mesh.position, 0x818cf8, 2, 3.0, 0.5);
        }
      } else if (e.kind === "disruptor") {
        bobY = Math.sin(tAnim * 1.1) * 0.07;
        if (e.gyroA) {
          e.gyroA.rotation.z = now * 1.9;
          e.gyroA.rotation.y = now * 0.7;
        }
        if (e.gyroB) {
          e.gyroB.rotation.z = -now * 2.4;
          e.gyroB.rotation.x = -1.05 + Math.sin(now * 1.3) * 0.25;
        }
        if (!isFrozen && now - (e.lastPulseAt || 0) >= 2.6) {
          e.lastPulseAt = now;
          spawnShockRing3D(e.mesh.position, 0xe879f9, 2.8, 0.38);
        }
      } else if (e.kind === "splitter") {
        tiltZ = tAnim * 0.95;
        if (!isFrozen && now - (e.lastSparkAt || 0) >= 1.5) {
          e.lastSparkAt = now;
          spawnParticles3D(e.mesh.position, 0xf59e0b, 3, 3.2, 0.55);
        }
      } else {
        bobY = Math.sin(tAnim * 1.4) * 0.14;
      }

      // Art-only motion in the sprite plane: preserve the collision center, travel speed and telegraphs.
      if (!isBossEntity) {
        const entrance = Math.max(0, 1 - spawnAge / 0.34);
        localY += entrance * entrance * 0.16;
        if (e.kind === "tank") {
          const stomp = Math.max(0, 1 - Math.abs((tAnim * 1.35) % 1 - 0.62) / 0.14);
          scaleY *= 1 - 0.08 * stomp;
          scaleX *= 1 + 0.045 * stomp;
        } else if (e.kind === "glitch" || e.kind === "mini_glitch") {
          const dash = Math.max(0, (tAnim * 0.95) % 1 - 0.72) / 0.28;
          scaleX *= 1 + 0.10 * dash;
          scaleY *= 1 - 0.06 * dash;
        } else if (e.kind === "insulator") {
          localY += Math.sin(tAnim * 2.0) * (e.armorBroken ? 0.065 : 0.030);
        } else if (e.kind === "splitter") {
          const wobble = Math.sin(tAnim * 3.3);
          scaleX *= 1 + 0.045 * wobble;
          scaleY *= 1 - 0.045 * wobble;
        } else if (e.kind === "disruptor") {
          const wave = (1 + Math.sin(tAnim * 4.6)) * 0.5;
          scaleY *= 1 + 0.037 * wave;
        } else if (e.kind === "phase" && !isFrozen) {
          localY += Math.cos(tAnim * 2.1) * 0.07;
        }
      }

      if (dist < 5.2 && !isBossEntity && !isFrozen) {
        const lunge = 1 + (1 - dist / 5.2) * 0.08;
        scaleX *= lunge;
        scaleY *= lunge;
      }

      if (e.hitRecoil > 0) {
        const rec = e.hitRecoil;
        scaleX *= 1 + rec * 0.09;
        scaleY *= 1 - rec * 0.06;
      }

      if (isFrozen) {
        localX += Math.sin(now * 48) * 0.035;
      }

      e.mesh.position.y = (e.hoverY || 1.55) + bobY;
      e.pushVel.multiplyScalar(0.86);

      // 怪物立体立绘平滑朝向相机，底部地面锚环始终贴地
      if (e.visualRoot) {
        e.visualRoot.scale.setScalar(spawnS);
        e.visualRoot.lookAt(camera.position);
      }
      if (e.spriteMesh) {
        e.spriteMesh.scale.set(scaleX, scaleY, 1);
        e.spriteMesh.rotation.z = tiltZ;
        e.spriteMesh.position.x = localX;
        e.spriteMesh.position.y = localY;
      }
      if (e.groundRing) {
        e.groundRing.position.y = -(e.hoverY || 1.55) - bobY + 0.05;
        e.groundRing.rotation.z = now * 1.1;
      }

      if (e.kind === "insulator") {
        if (e.shieldRing && !e.armorBroken) {
          e.shieldRing.rotation.z = now * 1.8;
          e.shieldRing.rotation.y = Math.sin(now * 1.1) * 0.35;
        }
      } else if (isBossEntity) {
        if (e.yOuterGear) {
          e.yOuterGear.rotation.z = now * 0.85;
          e.yOuterGear.rotation.x = Math.sin(now * 1.1) * 0.32;
        }
        if (e.yInnerGear) {
          e.yInnerGear.rotation.z = -now * 1.45;
          e.yInnerGear.rotation.y = Math.cos(now * 1.3) * 0.42;
        }
        if (e.crownGroup) {
          e.crownGroup.rotation.z = -now * 0.55;
          const cp = 1.0 + Math.sin(now * 5.0) * 0.06;
          e.crownGroup.scale.setScalar(cp);
        }
        if (e.shieldRing) {
          e.shieldRing.visible = game.bossShield.active;
          e.shieldRing.rotation.x = now * 1.6;
          e.shieldRing.rotation.y = now * 2.1;
        }
        if (e.kind === "boss") {
          const bossMood = game.bossShield.active ? "smirk" : (now < game.bossShield.brokenUntil ? "shaken" : "furious");
          youkaiBossEye.setState({
            speaking: true,
            mood: bossMood,
            hitFlash: e.hitFlash,
            frozen: isFrozen,
          });
          if (now - bossEyeLastAt >= BOSS_EYE_INTERVAL) {
            youkaiBossEye.render(now, Math.min(0.1, now - bossEyeLastAt), true);
            youkaiBossTex.needsUpdate = true;
            bossEyeLastAt = now;
          }
          if (e.p2Active) phase2Cutscene.updateCombatRig(e, now, dt);
        }
      }

      // 轻量普通攻击（离散单次打击 + 0.55s 攻击间隔冷却，避免贴脸瞬秒怪物）
      if (!game.bossResonanceWindow?.active && swordActive && !game.pinchActive && !swungThisFrame && now - game.lastNormalAttackAt >= NORMAL_ATTACK_CD) {
        const eScr = worldToScreen(e.mesh.position);
        const camDist = camera.position.distanceTo(e.mesh.position);
        const hitPx = Math.max(72, (e.radius * 920) / Math.max(8, camDist));
        const dScr = Math.hypot(game.cursor.x - eScr.x, game.cursor.y - eScr.y);
        if (dScr < hitPx) {
          swungThisFrame = true;
          game.lastNormalAttackAt = now;
          audio.playSlash();
          const strikeDmg = Math.max(4, Math.round(13 * mBal.slashMult));
          spawnParticles3D(e.mesh.position, 0x67e8f9, 4, 5.5, 0.65);
          game.slashFx.push({
            x: eScr.x,
            y: eScr.y,
            ang: Math.atan2(game.cursor.y - game.cursor.prevY || 1, game.cursor.x - game.cursor.prevX || 1) + (Math.random() - 0.5) * 0.35,
            len: hitPx * 1.15,
            life: 0.18,
            maxLife: 0.18,
          });
          if (damageEnemy(e, strikeDmg, "sword", 0.55)) continue;
        }
      }

      // 撞击前景 Fairy 核心
      if (dist < e.radius + 2.05) {
        game.shake = Math.max(game.shake, 0.75);
        spawnParticles3D(e.mesh.position, 0xff2a6d, 22, 9.0, 1.1);
        let dmgLeft = e.dmg;
        if (game.shield > 0) {
          const abs = Math.min(game.shield, dmgLeft);
          game.shield -= abs;
          dmgLeft -= abs;
        }
        if (dmgLeft > 0) {
          game.hp = Math.max(0, game.hp - dmgLeft);
          const cScr = worldToScreen(CORE_POS);
          addFloatText(cScr.x, cScr.y - 48, `-${Math.round(dmgLeft)}`, "#fb7185", 22);
        }
        if (isBossEntity) {
          e.pushVel.set(-nxCore * 12.0, 0, -nzCore * 12.0);
          bossRef = e;
          survivors.push(e);
        } else {
          game.waveKills += 1;
          enemiesGroup.remove(e.mesh);
        }
        triggerDefeatIfCoreDead();
        continue;
      }

      if (isBossEntity) bossRef = e;
      survivors.push(e);
    }
    game.enemies = survivors;

    if (bossRef) {
      if (bossRef.kind === "boss") {
        updateYoukaiBossSkills(bossRef, now, dt);
      }
      ui.bossWrap.classList.remove("hidden");
      if (bossTitleEl) {
        setText(bossTitleEl, bossRef.kind === "mid_boss"
          ? "OVERLORD · 机械领主（第 2 关首领 · 2 步破盾）"
          : "YOUKAI · 高阶入侵智能体（第 3 关终局 · 3 步破盾）");
      }
      const bossPct = Math.max(0, (bossRef.hp / bossRef.maxHp) * 100);
      setWidthPct(ui.bossFill, bossPct);
      if (ui.bossUltWrap) {
        const showUltBar = bossRef.kind === "boss" && Boolean(bossRef.p2Active) && !game.bossResonanceWindow?.active;
        ui.bossUltWrap.classList.toggle("hidden", !showUltBar);
        if (showUltBar && game.youkaiUlt) {
          const inCooldown = now < (game.youkaiUlt.cooldownUntil || 0);
          const ultPct = inCooldown ? 0 : Math.max(0, Math.min(100, game.youkaiUlt.charge || 0));
          const rush = !inCooldown && Boolean(game.youkaiUlt.phase2Rush);
          const pending = !inCooldown && game.youkaiUlt.pendingFireAt > 0;
          setWidthPct(ui.bossUltFill, ultPct);
          ui.bossUltWrap.classList.toggle("overdrive", rush || pending || ultPct >= 85);
          if (ui.bossUltLabel) {
            setText(
              ui.bossUltLabel,
              inCooldown
                ? "协议覆写 · 冷却重构中"
                : (rush ? "⚠ 终末格式化蓄力 · 立即破盾打断！" : (pending ? "⚠ 终末格式化即将释放！" : "协议覆写 · ROOT://FORMAT_ALL"))
            );
          }
          if (ui.bossUltStatus) {
            setText(
              ui.bossUltStatus,
              inCooldown ? "冷却中" : (rush ? "高危蓄力" : (pending ? "准备迎击" : "蓄力中"))
            );
          }
        }
      }
      // Boss 加密护盾破译进度与 HUD 提示（普通领主 2 步，YouKai 3 步）
      if (game.bossShield.active) {
        const seq = Array.isArray(game.bossShield.seq) ? game.bossShield.seq : ["V", "W"];
        if (!game.bossShield.decrypted && now >= game.bossShield.decryptAt) {
          game.bossShield.decrypted = true;
          const seqTxt = seq.map((s) => `[${s}]`).join(" → ");
          appendAgentLog(`🔓 Boss ${seq.length} 步护盾协议已破译！请依次画 ${seqTxt} 击碎加密盾！`, "tool");
          playBattleVoice("fairy_boss_shield_decrypted.mp3");
        }
        ui.bossShieldRow.classList.remove("hidden", "broken");
        if (!game.bossShield.decrypted) {
          const pctTxt = bossRef.kind === "boss" ? "90%" : "85%";
          setHtml(ui.bossShieldRow, `🔐 加密绝对护盾（减伤 ${pctTxt} · ${seq.length} 步序列）· Fairy 破译中…`);
        } else {
          const step = game.bossShield.step || 0;
          const seqHtml = seq.map((glyph, idx) => {
            const cls = idx < step ? "bs-step done" : (idx === step ? "bs-step next" : "bs-step");
            return `<span class="${cls}">${glyph}</span>`;
          }).join(" → ");
          setHtml(ui.bossShieldRow, `🔓 Fairy 破译完成（${step}/${seq.length}）：依次画 ${seqHtml} 破盾！`);
        }
      } else if (now < game.bossShield.brokenUntil) {
        ui.bossShieldRow.classList.remove("hidden");
        ui.bossShieldRow.classList.add("broken");
        setHtml(ui.bossShieldRow, `💥 绝对护盾已粉碎 · 2.0x 破防易伤（剩余 ${Math.ceil(game.bossShield.brokenUntil - now)}s）`);
      } else {
        ui.bossShieldRow.classList.add("hidden");
      }
    } else {
      ui.bossWrap.classList.add("hidden");
      game.bossShield.active = false;
    }

    if (now > game.director.duelUntil) {
      ui.duelBanner.classList.add("hidden");
    }
  }

  if (game.tutorial) tutorial.update(now, dt);

  // 相机震屏 + YouKai 死亡残骸微推近镜头（始终朝向纵深战线焦点）
  if (game.state === "boss_phase2_cutscene" || game.state === "boss_ult_cutscene") {
    // 一→二阶段 / 终末大招实时过场：镜头 / 灯光 / 后处理 / 本体表演全部由过场模块驱动
    phase2Cutscene.update(now, rawDt);
  } else if (game.state === "boss_dying" && game.bossDeath && game.bossDeath.boss) {
    const bd = game.bossDeath;
    const bPos = bd.boss.mesh.position;
    const pushFrac = Math.min(1, bd.t / 1.5);
    const desiredPos = bossCamPos.set(bPos.x * 0.45, 4.35, Math.min(13.2, bPos.z + 11.2));
    camera.position.lerpVectors(BASE_CAM_POS, desiredPos, pushFrac);
    if (game.shake > 0.01) {
      camera.position.x += (Math.random() - 0.5) * game.shake;
      camera.position.y += (Math.random() - 0.5) * game.shake * 0.7;
      game.shake *= Math.pow(0.86, rawDt * 60);
    }
    const lookTarget = bossCamLook.lerpVectors(BASE_CAM_LOOK, bPos, pushFrac * 0.75);
    camera.lookAt(lookTarget);
  } else if (game.shake > 0.01) {
    camera.position.set(
      BASE_CAM_POS.x + (Math.random() - 0.5) * game.shake,
      BASE_CAM_POS.y + (Math.random() - 0.5) * game.shake * 0.7,
      BASE_CAM_POS.z
    );
    game.shake *= Math.pow(0.86, rawDt * 60);
    camera.lookAt(BASE_CAM_LOOK);
  } else {
    camera.position.copy(BASE_CAM_POS);
    camera.lookAt(BASE_CAM_LOOK);
  }

  // Keep combat/gesture updates above this point independent of display limits.
  if (qualityChoice === "auto" && !graphics.constrained && game.state === "playing" && monitorPacing(ts,
      !game.riftAnim.active && !(game.gravityWell.active && game.gravityWell.qteEnabled) && !activeShot())) {
    // One-way, session-local fallback. Manual selection is always authoritative.
    if (quality.eco) graphics.constrained = true;
    graphics.overloaded = true;
    monitorPacing(ts, false);
    resizeAll();
  }
  const paintDt = qualityChoice === "high" ? frameDt : presentationClock(ts, game.state, 60);
  if (!paintDt) return;
  const visualDt = Math.min(0.05, paintDt);
  updateBattleHud(now);

  if (ui.zzzDialogue && !ui.zzzDialogue.classList.contains("hidden")) {
    youkaiDlgEye.render(now, visualDt);
    fairyDlgEye.render(now, visualDt);
  }

  // 与着色器的 discard 阈值一致，完全不可见时不提交全屏绘制。
  const useBlades = game.riftAnim.active && (game.riftAnim.coop || quality.eco);
  setBlade(riftUniforms.uBladeA.value, useBlades ? game.riftAnim : null);
  setBlade(riftUniforms.uBladeB.value, useBlades ? game.riftSecondary : null);
  riftUniforms.uCoop.value = game.riftAnim.coop ? 1 : 0;
  riftUniforms.uImpact.value = useBlades ? Math.max(0, 1 - game.riftAnim.t / 0.25) : 0;
  riftPlane.visible = useBlades || Math.max(riftUniforms.uOpen.value, riftUniforms.uCharge.value) >= 0.01;
  profile?.begin();
  composer.render();
  profile?.submitted();
  lastRenderedW = renderer.domElement.width;
  lastRenderedH = renderer.domElement.height;

  // Cutscenes freeze the battlefield and use their own subtitle layer.
  // Clear stale trails once instead of invalidating a fullscreen canvas every frame.
  if (activeShot()) {
    if (!overlayClearedForShot) oCtx.clearRect(0, 0, ui.overlay.width, ui.overlay.height);
    overlayClearedForShot = true;
  } else {
    overlayClearedForShot = false;
    renderAirCanvas(now, visualDt);
    drawOverlay2D(visualDt, now);
    if (game.tutorial) tutorial.drawOverlay(oCtx, ui.overlay.width, ui.overlay.height, now);
  }
  profile?.end();
  if (perfProbe) perfProbe.frame(paintDt);
}

// 低成本发光：用一道宽的半透明描边代替 shadowBlur（shadowBlur 每次描边都要做一次模糊，是 Canvas2D 最贵的操作之一）
function glowStroke(ctx, color, width, alpha = 0.24) {
  ctx.save();
  ctx.shadowBlur = 0;
  ctx.globalAlpha *= alpha;
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.stroke();
  ctx.restore();
}

function drawOverlay2D(dt, now) {
  const w = ui.overlay.width;
  const h = ui.overlay.height;
  oCtx.clearRect(0, 0, w, h);

  // 1. 仅在开启「全屏画符」开关时，才在主战场叠画剑指拖尾与发光符文笔迹（默认关闭，保持 3D 战线洁净！）
  if (game.fullscreenDraw && game.trail.length > 1) {
    for (let i = 1; i < game.trail.length; i++) {
      const r = i / game.trail.length;
      oCtx.strokeStyle = game.pinchActive
        ? `rgba(232, 121, 249, ${r * 0.85})`
        : `rgba(56, 189, 248, ${r * 0.78})`;
      oCtx.lineWidth = 2 + r * 6;
      oCtx.lineCap = "round";
      oCtx.beginPath();
      oCtx.moveTo(game.trail[i - 1].x, game.trail[i - 1].y);
      oCtx.lineTo(game.trail[i].x, game.trail[i].y);
      oCtx.stroke();
    }
  }

  // 2. 当前正在绘制的符文高亮轨迹（仅「全屏画符:开」时显示在全屏）
  if (game.fullscreenDraw && game.drawStroke.length > 1) {
    const glyphColor = game.liveGlyph ? SKILLS[game.liveGlyph].color : "#fde047";
    oCtx.save();
    oCtx.shadowColor = glyphColor;
    oCtx.shadowBlur = 18;
    oCtx.strokeStyle = glyphColor;
    oCtx.lineWidth = 4.5;
    oCtx.lineCap = "round";
    oCtx.lineJoin = "round";
    oCtx.beginPath();
    oCtx.moveTo(game.drawStroke[0].x, game.drawStroke[0].y);
    for (let i = 1; i < game.drawStroke.length; i++) {
      oCtx.lineTo(game.drawStroke[i].x, game.drawStroke[i].y);
    }
    oCtx.stroke();
    oCtx.restore();

    if (game.liveGlyph) {
      oCtx.font = "bold 20px Consolas, Microsoft YaHei UI";
      oCtx.fillStyle = glyphColor;
      oCtx.fillText(`符文: ${game.liveGlyph}`, game.cursor.x + 20, game.cursor.y - 16);
    }
  }

  // 2.2 纯手势模式：单指普攻 / 双指结印 / 五指护盾专属 2D 准星与模式反馈
  if (game.state === "playing" && game.controlMode === "gesture") {
    const cx = game.cursor.x;
    const cy = game.cursor.y;
    if (game.handState === HAND_STATE.ATTACK) {
      const cdFrac = Math.min(1, Math.max(0, (now - game.lastNormalAttackAt) / 0.55));
      oCtx.save();
      oCtx.strokeStyle = "#67e8f9";
      oCtx.lineWidth = 2.2;
      oCtx.beginPath();
      oCtx.arc(cx, cy, 18, 0, Math.PI * 2);
      oCtx.moveTo(cx - 26, cy); oCtx.lineTo(cx - 10, cy);
      oCtx.moveTo(cx + 10, cy); oCtx.lineTo(cx + 26, cy);
      oCtx.moveTo(cx, cy - 26); oCtx.lineTo(cx, cy - 10);
      oCtx.moveTo(cx, cy + 10); oCtx.lineTo(cx, cy + 26);
      glowStroke(oCtx, "#38bdf8", 8);
      oCtx.stroke();
      if (cdFrac < 1) {
        oCtx.strokeStyle = "#fde047";
        oCtx.lineWidth = 3;
        oCtx.beginPath();
        oCtx.arc(cx, cy, 23, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * cdFrac);
        oCtx.stroke();
      }
      oCtx.font = "bold 12px Microsoft YaHei UI, sans-serif";
      oCtx.fillStyle = "#bae6fd";
      oCtx.fillText("☝ 普攻", cx + 22, cy - 18);
      oCtx.restore();
    } else if (game.handState === HAND_STATE.SEAL) {
      oCtx.save();
      oCtx.strokeStyle = "#facc15";
      oCtx.lineWidth = 2.4;
      oCtx.beginPath();
      oCtx.arc(cx, cy, 15, 0, Math.PI * 2);
      glowStroke(oCtx, "#eab308", 9);
      oCtx.stroke();
      oCtx.strokeStyle = "#fef08a";
      oCtx.lineWidth = 1.4;
      oCtx.beginPath();
      oCtx.arc(cx, cy, 9, 0, Math.PI * 2);
      oCtx.stroke();
      oCtx.font = "bold 12px Microsoft YaHei UI, sans-serif";
      oCtx.fillStyle = "#fde047";
      oCtx.fillText("✌ 结印", cx + 20, cy - 16);
      oCtx.restore();
    } else if (game.handState === HAND_STATE.FIVE && game.fiveHold > 0.02) {
      oCtx.save();
      if (handShieldIcon.complete && handShieldIcon.naturalWidth) {
        oCtx.drawImage(handShieldIcon, cx - 20, cy - 20, 40, 40);
      }
      oCtx.strokeStyle = "#34d399";
      oCtx.lineWidth = 4;
      oCtx.beginPath();
      oCtx.arc(cx, cy, 26, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * game.fiveHold);
      glowStroke(oCtx, "#10b981", 12);
      oCtx.stroke();
      oCtx.restore();
    }
  }

  // 3. 捏指平移实时裂缝预览（满 SP 时手指一拉立刻扯开锯齿空间细缝）
  if (game.pinchActive && game.pinchArmed && game.pinchStart && game.pinchCur && game.sp >= game.maxSp - 0.01) {
    const sx = game.pinchStart.x;
    const sy = game.pinchStart.y;
    const ex = game.pinchCur.x;
    const ey = game.pinchCur.y;
    const dist = Math.hypot(ex - sx, ey - sy);
    const prog = Math.min(1, dist / Math.max(1, w * pinchFireRatio()));
    if (dist <= 14) {
      oCtx.save();
      oCtx.strokeStyle = "#e879f9";
      oCtx.shadowColor = "#e879f9";
      oCtx.shadowBlur = 18;
      oCtx.lineWidth = 3;
      oCtx.beginPath();
      oCtx.arc(game.cursor.x, game.cursor.y, 24 + Math.sin(now * 12) * 3, 0, Math.PI * 2);
      oCtx.stroke();
      oCtx.font = "bold 14px Microsoft YaHei UI, sans-serif";
      oCtx.fillStyle = "#fde047";
      oCtx.fillText("⚡ 捏指锁定 · 水平拉开撕裂空间!", game.cursor.x + 24, game.cursor.y - 16);
      oCtx.restore();
    } else if (dist > 14) {
      const dx = (ex - sx) / dist;
      const dy = (ey - sy) / dist;
      const nx = -dy;
      const ny = dx;
      const halfW = 3 + prog * 18;
      const segs = 18;
      oCtx.save();
      oCtx.beginPath();
      for (let i = 0; i <= segs; i++) {
        const u = i / segs;
        const env = Math.sin(u * Math.PI);
        const jag = Math.sin(u * 29 + now * 22) * (4 + prog * 9) * env;
        const px = sx + (ex - sx) * u + nx * (halfW * env + jag);
        const py = sy + (ey - sy) * u + ny * (halfW * env + jag);
        if (i === 0) oCtx.moveTo(px, py); else oCtx.lineTo(px, py);
      }
      for (let i = segs; i >= 0; i--) {
        const u = i / segs;
        const env = Math.sin(u * Math.PI);
        const jag = Math.cos(u * 31 - now * 19) * (4 + prog * 9) * env;
        const px = sx + (ex - sx) * u - nx * (halfW * env + jag);
        const py = sy + (ey - sy) * u - ny * (halfW * env + jag);
        oCtx.lineTo(px, py);
      }
      oCtx.closePath();
      oCtx.fillStyle = "rgba(8, 2, 22, 0.94)";
      oCtx.fill();
      oCtx.shadowColor = "#e879f9";
      oCtx.shadowBlur = 22;
      oCtx.strokeStyle = prog > 0.7 ? "#fde047" : "#f0abfc";
      oCtx.lineWidth = 2.6 + prog * 2.2;
      oCtx.stroke();
      oCtx.font = "800 15px Consolas, Microsoft YaHei UI";
      oCtx.fillStyle = "#fde047";
      oCtx.fillText(`撕裂空间 ${Math.round(prog * 100)}%`, ex + 16, ey - 14);
      oCtx.restore();
    }
  }

  // 3.3 残血反转窗口：紫金双色回传轨迹与中心接驳提示
  if (game.bossResonanceWindow?.active) {
    const line = getResonanceBridgeLine();
    if (line) {
      const rem = Math.max(0, game.bossResonanceWindow.until - now);
      const charge = game.bossResonanceWindow.hoverCharge || 0;
      oCtx.save();
      oCtx.setLineDash([14, 10]);
      oCtx.beginPath();
      oCtx.moveTo(line.bossScr.x, line.bossScr.y);
      oCtx.lineTo(line.coreScr.x, line.coreScr.y);
      glowStroke(oCtx, "#e879f9", 16, 0.16);
      oCtx.strokeStyle = `rgba(253, 224, 71, ${0.7 + Math.sin(now * 8) * 0.2})`;
      oCtx.lineWidth = 3.4;
      oCtx.stroke();
      oCtx.setLineDash([]);
      oCtx.strokeStyle = charge > 0.02 ? "#38bdf8" : "#fde047";
      oCtx.lineWidth = 3;
      oCtx.beginPath();
      oCtx.arc(line.midX, line.midY, 34 + Math.sin(now * 9) * 3, 0, Math.PI * 2);
      oCtx.stroke();
      if (charge > 0.02) {
        oCtx.beginPath();
        oCtx.arc(line.midX, line.midY, 42, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * charge);
        oCtx.lineWidth = 5;
        oCtx.strokeStyle = "#38bdf8";
        oCtx.stroke();
      }
      oCtx.font = "800 14px Microsoft YaHei UI, sans-serif";
      oCtx.textAlign = "center";
      oCtx.fillStyle = "#fef08a";
      oCtx.fillText(`紫金回传 · 护盾接驳或沿线斩击 · ${rem.toFixed(1)}s`, line.midX, line.midY - 52);
      oCtx.restore();
    }
  }

  // 3.4 仅在 YouKai 终极 Boss 战期间显示金色 QTE 核心圆环 & 推荐协同裂隙线（普通波与第 3 轮只聚怪不出 QTE）
  if (game.gravityWell.active && qteGateOpen() && now < game.gravityWell.until) {
    const lineInfo = getGravityWellScreenLine();
    if (lineInfo) {
      const { gwScr, p0: a, p1: b } = lineInfo;
      const rem = Math.max(0, game.gravityWell.until - now);
      const chg = game.gravityWell.hoverCharge || 0;
      oCtx.save();
      oCtx.beginPath();
      oCtx.moveTo(a.x, a.y);
      oCtx.lineTo(b.x, b.y);
      glowStroke(oCtx, "#fde047", 12, 0.18);
      oCtx.strokeStyle = `rgba(253, 224, 71, ${0.72 + 0.25 * Math.sin(now * 9)})`;
      oCtx.lineWidth = 3.2;
      oCtx.setLineDash([12, 8]);
      oCtx.stroke();
      oCtx.setLineDash([]);

      // QTE 核心瞄准环（指向此处快速充能触发 QTE）
      const coreR = 34 + Math.sin(now * 10) * 3;
      oCtx.strokeStyle = chg > 0.05 ? "#67e8f9" : "#fde047";
      oCtx.lineWidth = 2.4;
      oCtx.beginPath();
      oCtx.arc(gwScr.x, gwScr.y, coreR, 0, Math.PI * 2);
      glowStroke(oCtx, "#fde047", 10, 0.22);
      oCtx.stroke();
      if (chg > 0.02) {
        oCtx.strokeStyle = "#fde047";
        oCtx.lineWidth = 5;
        oCtx.beginPath();
        oCtx.arc(gwScr.x, gwScr.y, coreR + 7, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * chg);
        oCtx.stroke();
      }

      oCtx.font = "800 13px Microsoft YaHei UI, sans-serif";
      oCtx.textAlign = "center";
      oCtx.fillStyle = "#fef08a";
      oCtx.fillText(`⚡ QTE · 精准指向核心 或 贴近金线平行划过 (+${getModeBal().coopSpRefund}% SP · ${rem.toFixed(1)}s)`, gwScr.x, gwScr.y - coreR - 14);
      oCtx.restore();
    }
  }

  // 3.4 普通攻击剑指瞬闪刀光
  for (let i = game.slashFx.length - 1; i >= 0; i--) {
    const sf = game.slashFx[i];
    sf.life -= dt;
    if (sf.life <= 0) {
      game.slashFx.splice(i, 1);
      continue;
    }
    const a = sf.life / sf.maxLife;
    const dx = Math.cos(sf.ang) * sf.len * 0.5;
    const dy = Math.sin(sf.ang) * sf.len * 0.5;
    oCtx.save();
    oCtx.globalAlpha = a;
    oCtx.strokeStyle = "#67e8f9";
    oCtx.shadowColor = "#38bdf8";
    oCtx.shadowBlur = quality.eco ? 0 : 10;
    oCtx.lineWidth = 4 * a + 1.2;
    oCtx.lineCap = "round";
    oCtx.beginPath();
    oCtx.moveTo(sf.x - dx, sf.y - dy);
    oCtx.lineTo(sf.x + dx, sf.y + dy);
    if (quality.eco) glowStroke(oCtx, "#38bdf8", 11 * a, 0.28);
    oCtx.stroke();
    oCtx.shadowBlur = 0;
    oCtx.strokeStyle = "#f0ffff";
    oCtx.lineWidth = 1.8 * a;
    oCtx.stroke();
    oCtx.restore();
  }

  // 3.45 W 技能 & Boss 技能高电压 2D 分叉闪电电弧叠加层（粗亮白芯 + 外围电光分支）
  for (let i = game.lightningFx2D.length - 1; i >= 0; i--) {
    const lf = game.lightningFx2D[i];
    lf.life -= dt;
    if (lf.life <= 0) {
      game.lightningFx2D.splice(i, 1);
      continue;
    }
    const a = Math.max(0, lf.life / lf.maxLife);
    const s0 = worldToScreen(lf.p0);
    const s1 = worldToScreen(lf.p1);
    const segs = 9;
    const pts = [];
    const dx = s1.x - s0.x;
    const dy = s1.y - s0.y;
    const len = Math.max(1, Math.hypot(dx, dy));
    const nx = -dy / len;
    const ny = dx / len;
    for (let k = 0; k <= segs; k++) {
      const u = k / segs;
      const env = Math.sin(u * Math.PI);
      const jit = (k === 0 || k === segs) ? 0 : Math.sin(k * 7.3 + lf.seed + now * 45) * Math.min(34, len * 0.14) * env;
      pts.push({ x: s0.x + dx * u + nx * jit, y: s0.y + dy * u + ny * jit });
    }
    oCtx.save();
    oCtx.globalAlpha = a;
    oCtx.lineCap = "round";
    oCtx.lineJoin = "round";
    oCtx.shadowColor = lf.color;
    oCtx.shadowBlur = quality.eco ? 0 : 16;
    oCtx.strokeStyle = lf.color;
    oCtx.lineWidth = 5.5 * a + 1.5;
    oCtx.beginPath();
    oCtx.moveTo(pts[0].x, pts[0].y);
    for (let k = 1; k < pts.length; k++) oCtx.lineTo(pts[k].x, pts[k].y);
    if (quality.eco) glowStroke(oCtx, lf.color, 12 * a, 0.32);
    oCtx.stroke();

    // 炽白核心电弧
    oCtx.shadowBlur = 0;
    oCtx.strokeStyle = "#ffffff";
    oCtx.lineWidth = 2.0 * a + 0.6;
    oCtx.stroke();

    // 2 条分叉细电弧
    oCtx.strokeStyle = lf.color;
    oCtx.lineWidth = 1.8 * a;
    for (const bi of [3, 6]) {
      const bp = pts[bi];
      const side = bi === 3 ? 1 : -1;
      oCtx.beginPath();
      oCtx.moveTo(bp.x, bp.y);
      oCtx.lineTo(bp.x + nx * 28 * side + dx * 0.08, bp.y + ny * 28 * side + dy * 0.08);
      oCtx.lineTo(bp.x + nx * 52 * side + dx * 0.15, bp.y + ny * 46 * side + dy * 0.15);
      oCtx.stroke();
    }
    oCtx.restore();
  }

  // 3.48 YouKai「算力虹吸黑洞」引导期间：血红吸能光束 + 可打断进度条提示
  if (game.youkaiSkill.siphon && game.youkaiSkill.siphon.active && youkaiSiphonGroup.visible) {
    const sip = game.youkaiSkill.siphon;
    const rem = Math.max(0, sip.until - now);
    const total = Math.max(0.1, sip.until - sip.startAt);
    const frac = Math.min(1, rem / total);
    const coreScr = worldToScreen(CORE_POS);
    const bhScr = worldToScreen(youkaiSiphonGroup.position);

    oCtx.save();
    // 3 道从玩家核心抽向黑洞的血红曲线能量丝束
    for (let k = -1; k <= 1; k++) {
      oCtx.strokeStyle = k === 0 ? "rgba(255, 42, 109, 0.88)" : "rgba(232, 121, 249, 0.55)";
      const ctrlX = (coreScr.x + bhScr.x) * 0.5 + k * 95 + Math.sin(now * 9 + k) * 18;
      const ctrlY = (coreScr.y + bhScr.y) * 0.5 - 30;
      oCtx.beginPath();
      oCtx.moveTo(coreScr.x, coreScr.y);
      oCtx.quadraticCurveTo(ctrlX, ctrlY, bhScr.x, bhScr.y);
      oCtx.setLineDash([]);
      glowStroke(oCtx, "#ff2a6d", k === 0 ? 12 : 7, 0.2);
      oCtx.lineWidth = k === 0 ? 4.0 : 2.2;
      oCtx.setLineDash([16, 10]);
      oCtx.lineDashOffset = now * 160;
      oCtx.stroke();
    }
    oCtx.setLineDash([]);

    // 黑洞上方醒目打断进度条
    const bw = 240;
    const bx = bhScr.x - bw * 0.5;
    const by = bhScr.y - 74;
    oCtx.fillStyle = "rgba(24, 4, 14, 0.86)";
    oCtx.strokeStyle = "#ff2a6d";
    oCtx.lineWidth = 1.6;
    oCtx.fillRect(bx, by, bw, 12);
    oCtx.strokeRect(bx, by, bw, 12);
    oCtx.fillStyle = "#ff2a6d";
    oCtx.fillRect(bx + 2, by + 2, (bw - 4) * frac, 8);
    oCtx.font = "800 13px Microsoft YaHei UI, sans-serif";
    oCtx.textAlign = "center";
    oCtx.fillStyle = "#fda4af";
    oCtx.fillText(`🌀 算力虹吸中 (-MP/-SP) · 攻击 YouKai 打断！(${rem.toFixed(1)}s)`, bhScr.x, by - 7);
    oCtx.restore();
  }

  // 3.5 终极大招：高清真·宇宙次元空间裂隙撕裂演出（支持单道 & 人机协同 X 型双子交叉裂隙）
  if (game.riftAnim.active && game.riftAnim.jagsTop && game.riftAnim.jagsTop.length > 0) {
    drawSpatialRift2D(game.riftAnim, oCtx, w, h, dt, now);
  }
  if (game.riftSecondary && game.riftSecondary.active && game.riftSecondary.jagsTop) {
    drawSpatialRift2D(game.riftSecondary, oCtx, w, h, dt, now);
  }

  // 3.8 AI Agent 锁定目标动态红框（2x 易伤标识）
  for (const e of game.enemies) {
    if (now < (e.markedUntil || 0)) {
      const scr = worldToScreen(e.mesh.position);
      const r = e.kind === "boss" ? 56 : 30;
      oCtx.save();
      oCtx.strokeStyle = "#fb7185";
      oCtx.lineWidth = 2;
      oCtx.shadowColor = "#ff2a6d";
      oCtx.shadowBlur = 12;
      oCtx.translate(scr.x, scr.y);
      oCtx.rotate(now * 1.8);
      for (let k = 0; k < 4; k++) {
        oCtx.rotate(Math.PI / 2);
        oCtx.beginPath();
        oCtx.moveTo(r - 10, -r);
        oCtx.lineTo(r, -r);
        oCtx.lineTo(r, -r + 10);
        oCtx.stroke();
      }
      oCtx.restore();
      oCtx.save();
      oCtx.font = "700 11px Consolas, Microsoft YaHei UI";
      oCtx.fillStyle = "#fda4af";
      oCtx.textAlign = "center";
      oCtx.fillText("AGENT LOCK · 2x", scr.x, scr.y - r - 8);
      oCtx.restore();
    }
  }

  // 4. 漂浮伤害/得分数字
  for (let i = game.floatTexts.length - 1; i >= 0; i--) {
    const ft = game.floatTexts[i];
    ft.life -= dt;
    ft.y -= 42 * dt;
    if (ft.life <= 0) {
      game.floatTexts.splice(i, 1);
      continue;
    }
    oCtx.save();
    oCtx.globalAlpha = Math.max(0, ft.life / ft.maxLife);
    oCtx.font = `800 ${ft.size}px Microsoft YaHei UI, sans-serif`;
    oCtx.textAlign = "center";
    oCtx.fillStyle = "#000000";
    oCtx.fillText(ft.text, ft.x + 1, ft.y + 1);
    oCtx.fillStyle = ft.color;
    oCtx.fillText(ft.text, ft.x, ft.y);
    oCtx.restore();
  }
}

function riftAperture(u) {
  if (u < 0.12) return (u / 0.12) ** 0.6;
  if (u < 0.62) return 1 + Math.sin((u - 0.12) * 28) * 0.04;
  return Math.max(0, 1 - (u - 0.62) / 0.38) ** 1.3;
}

function setBlade(out, rift) {
  if (!rift?.active) { out.w = 0; return; }
  const { nrmX, nrmY, s0, widthScale } = rift;
  const h = ui.overlay.height;
  const offset = (nrmX * s0.x + nrmY * s0.y) / h - nrmY;
  const width = 0.106 * Math.min(1, ui.overlay.width / h) * widthScale;
  out.set(nrmX, -nrmY, offset, Math.max(0.00001, width * riftAperture(rift.t / rift.dur)));
}

function drawSpatialRift2D(ra, ctx, w, h, dt, now) {
  const u = Math.min(1, ra.t / ra.dur);
  const openRatio = riftAperture(u);
  // The shader owns both blade interiors in co-op. Only draw sparks and shards here.
  const cheapGlow = quality.eco || ra.coop;
  ctx.save();
  ctx.lineJoin = "round";
  const maxHalfW = Math.min(w, h) * 0.135 * (ra.widthScale || 1.0) * openRatio;

  if (!cheapGlow) drawDetailedRift(ctx, ra, w, h, now, u, openRatio, maxHalfW);
  drawRiftDebris(ctx, ra, dt, now, u, openRatio, cheapGlow);
  ctx.restore();
}

function drawDetailedRift(ctx, ra, w, h, now, u, openRatio, maxHalfW) {
  const { s0, s1, nrmX, nrmY, jagsTop, jagsBot, stars, tint } = ra;
  // 1. 压暗周围战场，瞬间突出中央撕开的宇宙裂隙
  ctx.fillStyle = `rgba(4, 2, 14, ${0.46 * openRatio})`;
  ctx.fillRect(0, 0, w, h);

  // 2. 构造上下锯齿撕裂多边形路径
  const buildPath = (scaleW) => {
    ctx.beginPath();
    for (let i = 0; i < jagsTop.length; i++) {
      const jt = jagsTop[i];
      const jitter = Math.sin(now * 38 + i * 1.9) * 3.5 * openRatio;
      const bx = s0.x + (s1.x - s0.x) * jt.u;
      const by = s0.y + (s1.y - s0.y) * jt.u;
      const off = maxHalfW * scaleW * jt.bulge + jt.zig * openRatio + jitter;
      const px = bx + nrmX * off;
      const py = by + nrmY * off;
      if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
    }
    for (let i = jagsBot.length - 1; i >= 0; i--) {
      const jb = jagsBot[i];
      const jitter = Math.cos(now * 35 + i * 2.1) * 3.5 * openRatio;
      const bx = s0.x + (s1.x - s0.x) * jb.u;
      const by = s0.y + (s1.y - s0.y) * jb.u;
      const off = maxHalfW * scaleW * jb.bulge - jb.zig * openRatio + jitter;
      const px = bx - nrmX * off;
      const py = by - nrmY * off;
      ctx.lineTo(px, py);
    }
    ctx.closePath();
  };

  // 3. 外层紫金 / 青金高能撕裂辉光
  buildPath(1.22);
  ctx.shadowColor = tint;
  ctx.shadowBlur = 34 * openRatio;
  ctx.strokeStyle = tint;
  ctx.globalAlpha = 0.85 * openRatio;
  ctx.lineWidth = 8 * openRatio;
  ctx.stroke();
  ctx.globalAlpha = 1.0;
  ctx.shadowBlur = 0;

  // 4. 漆黑宇宙深空虚空内部（裁剪后绘制星云与璀璨星辰）
  buildPath(1.0);
  const cx = (s0.x + s1.x) * 0.5;
  const cy = (s0.y + s1.y) * 0.5;
  const grad = ctx.createLinearGradient(cx - nrmX * maxHalfW, cy - nrmY * maxHalfW, cx + nrmX * maxHalfW, cy + nrmY * maxHalfW);
  grad.addColorStop(0.0, "#1d0638");
  grad.addColorStop(0.25, "#05020f");
  grad.addColorStop(0.5, "#020007");
  grad.addColorStop(0.75, "#09031c");
  grad.addColorStop(1.0, "#240846");
  ctx.fillStyle = grad;
  ctx.fill();

  // 裁剪在裂隙虚空内部绘制 72 颗闪烁星辰
  ctx.save();
  ctx.clip();
  for (const st of stars) {
    const bx = s0.x + (s1.x - s0.x) * st.u;
    const by = s0.y + (s1.y - s0.y) * st.u;
    const sx = bx + nrmX * st.v * maxHalfW * 0.72;
    const sy = by + nrmY * st.v * maxHalfW * 0.72;
    if (sx < -4 || sy < -4 || sx > w + 4 || sy > h + 4) continue;
    const alpha = Math.max(0, Math.min(1, (0.45 + 0.55 * Math.sin(now * 10 + st.twinkle)) * openRatio));
    ctx.fillStyle = st.col;
    ctx.globalAlpha = alpha;
    ctx.beginPath();
    ctx.arc(sx, sy, st.size, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();

  // 5. 锐利亮白 + 黄金裂缝锯齿边缘（核心“空间撕裂”辨识度！）
  buildPath(1.0);
  ctx.shadowColor = "#fde047";
  ctx.shadowBlur = 18;
  ctx.strokeStyle = "#ffffff";
  ctx.lineWidth = Math.max(1.5, 3.2 * openRatio);
  ctx.stroke();
  ctx.shadowBlur = 0;

  // 6. 爆发瞬间（0..0.24）贯穿全屏的极亮一闪白金斩击刀光
  if (u < 0.24) {
    const slashAlpha = 1 - u / 0.24;
    ctx.save();
    ctx.strokeStyle = `rgba(255, 252, 235, ${slashAlpha})`;
    ctx.shadowColor = "#fde047";
    ctx.shadowBlur = 28;
    ctx.lineWidth = 14 * slashAlpha;
    ctx.beginPath();
    ctx.moveTo(s0.x, s0.y);
    ctx.lineTo(s1.x, s1.y);
    ctx.stroke();
    ctx.restore();
  }

}

function drawRiftDebris(ctx, ra, dt, now, u, openRatio, cheapGlow) {
  const { branches, shards, tint } = ra;
  // 7. 裂隙向外崩裂的 12 条空间蜘蛛网裂纹闪电
  ctx.save();
  ctx.shadowColor = "#67e8f9";
  ctx.shadowBlur = cheapGlow ? 0 : 12;
  ctx.lineCap = "round";
  ctx.strokeStyle = `rgba(240, 171, 252, ${0.78 * openRatio})`;
  ctx.lineWidth = 2.0 * openRatio;
  ctx.beginPath();
  for (const br of branches) {
    for (let i = 0; i < br.pts.length; i++) {
      const p = br.pts[i];
      const jx = (i === 0 ? 0 : Math.sin(now * 45 + i * 3 + br.u * 20) * 3.5);
      const jy = (i === 0 ? 0 : Math.cos(now * 42 + i * 2 + br.u * 17) * 3.5);
      if (i === 0) ctx.moveTo(p.x + jx, p.y + jy); else ctx.lineTo(p.x + jx, p.y + jy);
    }
  }
  if (cheapGlow) glowStroke(ctx, tint, 6, openRatio * 0.36);
  ctx.stroke();
  ctx.restore();

  // 8. 28 块从空间裂口崩飞旋转的菱形玻璃碎片
  const drag = Math.pow(0.965, dt * 60);
  for (const sh of shards) {
    sh.x += sh.vx * dt;
    sh.y += sh.vy * dt;
    sh.vx *= drag;
    sh.vy *= drag;
    sh.rot += sh.vrot * dt;
    const sAlpha = Math.max(0, 1 - u * 1.12);
    if (sAlpha <= 0.02) continue;
    ctx.save();
    ctx.translate(sh.x, sh.y);
    ctx.rotate(sh.rot);
    ctx.globalAlpha = sAlpha;
    ctx.fillStyle = "rgba(15, 23, 42, 0.82)";
    ctx.strokeStyle = sh.col;
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(0, -sh.size);
    ctx.lineTo(sh.size * 0.58, 0);
    ctx.lineTo(0, sh.size);
    ctx.lineTo(-sh.size * 0.58, 0);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }

}

if (location.hash === "#stages") openStageSelect();
requestAnimationFrame(animate);
