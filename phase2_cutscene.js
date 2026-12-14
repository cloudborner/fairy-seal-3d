/**
 * YouKai 一→二阶段 · 引擎内实时渲染过场（docs/PHASE2_CUTSCENE.md 的实现）
 * - 全程序化：几何体 / GLSL / 粒子 / 灯光 / 后处理，零预渲染视频、零外部模型
 * - 所有资源在初始化时一次性预创建，过场期间零 new Geometry/Material 热分配
 * - 与战斗衔接：触发即冻结战场 → 计时器整体顺延 → 结尾展开 90% 加密护盾并恢复战斗；可随时跳过
 */
import * as THREE from "three";
import { ShaderPass } from "three/addons/postprocessing/ShaderPass.js";

// ==================== 缓动函数 ====================
const EASE = {
  linear: (u) => u,
  inQuad: (u) => u * u,
  outQuad: (u) => 1 - (1 - u) * (1 - u),
  inOutQuad: (u) => (u < 0.5 ? 2 * u * u : 1 - Math.pow(-2 * u + 2, 2) / 2),
  inCubic: (u) => u * u * u,
  outCubic: (u) => 1 - Math.pow(1 - u, 3),
  inOutCubic: (u) => (u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2),
  outQuart: (u) => 1 - Math.pow(1 - u, 4),
  inOutSine: (u) => -(Math.cos(Math.PI * u) - 1) / 2,
  outBack: (u) => {
    const c1 = 1.70158;
    const c3 = c1 + 1;
    return 1 + c3 * Math.pow(u - 1, 3) + c1 * Math.pow(u - 1, 2);
  },
};
const clamp01 = (v) => Math.min(1, Math.max(0, v));
const DEG = Math.PI / 180;

// ==================== 关键帧轨道（数值 / 颜色） ====================
// keys: [[t, value, easeName?], ...]，easeName 作用于「上一帧 → 本帧」区间
function makeTrack(keys, isColor = false) {
  const ks = keys.map(([t, v, e]) => ({ t, v: isColor ? new THREE.Color(v) : v, e: e || "inOutSine" }));
  const tmp = new THREE.Color();
  return (t) => {
    if (t <= ks[0].t) return ks[0].v;
    for (let i = 1; i < ks.length; i++) {
      if (t <= ks[i].t) {
        const a = ks[i - 1];
        const b = ks[i];
        const u = (EASE[b.e] || EASE.inOutSine)(clamp01((t - a.t) / Math.max(1e-4, b.t - a.t)));
        if (isColor) return tmp.copy(a.v).lerp(b.v, u);
        return a.v + (b.v - a.v) * u;
      }
    }
    return ks[ks.length - 1].v;
  };
}

// ==================== GLSL ====================
const P2_SPRITE_VERT = `
  varying vec2 vUv;
  varying vec2 vLocal;
  void main() {
    vUv = uv;
    vLocal = position.xy;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

// 二阶段核心光瞳：沿用 youkaiBossTex，叠加超频金边 / 暴怒红化 / UV 撕裂错位 / 熄灭褪色
const P2_EYE_FRAG = `
  uniform sampler2D uMap;
  uniform float uHitFlash;
  uniform float uFrozen;
  uniform float uDeadDim;
  uniform float uOverclock;
  uniform float uRage;
  uniform float uGlitch;
  uniform float uOpacity;
  uniform float uTime;
  varying vec2 vUv;
  float h1(float n) { return fract(sin(n * 91.345) * 47453.5453); }
  void main() {
    vec2 uv = vUv;
    if (uGlitch > 0.001) {
      float band = floor(uv.y * 26.0);
      float n = h1(band + floor(uTime * 30.0));
      if (n < uGlitch * 0.6) uv.x += (n - 0.3) * 0.18 * uGlitch;
    }
    vec2 c = uv - vec2(0.5);
    float r = length(c);
    if (r > 0.495) discard;
    float edgeMask = 1.0 - smoothstep(0.455, 0.495, r);
    float rim = smoothstep(0.38, 0.475, r) * edgeMask * (1.0 - uDeadDim * 0.92);
    vec3 tex = texture2D(uMap, uv).rgb;
    if (uGlitch > 0.001) {
      tex.r = texture2D(uMap, uv + vec2(0.012 * uGlitch, 0.0)).r;
      tex.b = texture2D(uMap, uv - vec2(0.012 * uGlitch, 0.0)).b;
    }
    vec3 rimCol = mix(vec3(0.95, 0.20, 0.48), vec3(0.96, 0.80, 0.24), uOverclock);
    vec3 col = tex * (0.86 + uRage * 0.04) + rimCol * rim * (0.48 + uRage * 0.16 + uOverclock * 0.15);
    col = mix(col, col * vec3(1.04, 0.84, 0.90), uRage * 0.25);
    // Two rotating sets of etched marks sit between the iris and the outer rim.
    float aa = max(fwidth(r), 0.001);
    if (r > 0.31 && r < 0.41) {
      float a = atan(c.y, c.x) / 6.283185 + uTime * 0.045;
      float arc = smoothstep(0.08, 0.19, abs(fract(a * 4.0) - 0.5));
      float line = 1.0 - smoothstep(0.001, 0.003 + aa, abs(r - 0.373));
      float tick = (1.0 - smoothstep(0.038, 0.060 + aa * 14.0, abs(fract(a * 48.0) - 0.5)))
                 * (1.0 - smoothstep(0.004, 0.009 + aa, abs(r - 0.358)));
      col += mix(rimCol, vec3(1.0, 0.88, 0.65), 0.48)
           * (line * 0.38 + tick * 0.25) * arc * (0.62 + 0.38 * uOverclock);
    }
    if (uFrozen > 0.5) col = mix(col, vec3(0.35, 0.88, 1.0), 0.48);
    col = mix(col, vec3(1.0, 0.96, 0.90), uHitFlash * 0.88);
    float lum = dot(col, vec3(0.299, 0.587, 0.114));
    vec3 deadTone = mix(vec3(lum * 0.30), vec3(0.26, 0.05, 0.09), 0.48);
    col = mix(col, deadTone, clamp(uDeadDim, 0.0, 1.0));
    gl_FragColor = vec4(col, edgeMask * uOpacity);
  }
`;

// 情绪棱镜波纹环：极坐标反向锯齿波 + fbm，uRage 越高尖刺越密越亮，uCollapse 让扇区阶梯错位撕裂
const P2_HALO_FRAG = `
  uniform float uTime;
  uniform float uRage;
  uniform float uCollapse;
  uniform float uOpacity;
  uniform float uDeadDim;
  uniform vec3 uColorA;
  uniform vec3 uColorB;
  uniform vec3 uGold;
  uniform float uGoldMix;
  varying vec2 vLocal;
  float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  float noise(vec2 p) {
    vec2 i = floor(p); vec2 f = fract(p); vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x), u.y);
  }
  float fbm(vec2 p) { float v = 0.0; float a = 0.5; for (int i = 0; i < 4; i++) { v += a * noise(p); p *= 2.03; a *= 0.5; } return v; }
  void main() {
    float r = length(vLocal);
    float rimAA = fwidth(r);
    if (r <= 2.6 || r >= 5.8 || uOpacity <= 0.0) discard;
    float th = atan(vLocal.y, vLocal.x);
    float sector = floor((th + 3.14159) / 6.28318 * 24.0);
    th += uCollapse * (hash(vec2(sector, floor(uTime * 12.0))) - 0.5) * 0.55;
    float spikes = mix(10.0, 20.0, uRage);
    float sawA = fract(th / 6.28318 * spikes + uTime * (0.35 + uRage * 0.9));
    float sawB = fract(-th / 6.28318 * (spikes * 0.5) + uTime * (0.22 + uRage * 0.6));
    float tri = abs(sawA - 0.5) * 2.0;
    float tri2 = abs(sawB - 0.5) * 2.0;
    float n = fbm(vec2(th * 2.4, r * 1.6 - uTime * (0.8 + uRage * 2.2)));
    float pulse = 0.5 + 0.5 * sin(uTime * (3.0 + uRage * 9.0) - r * 3.2);
    float band = 1.0 - smoothstep(0.0, 1.0 + (1.0 - uRage) * 0.9, abs(r - (3.2 + 0.9 * pulse * (0.4 + uRage))));
    float spike = smoothstep(0.55, 1.0, tri) * (1.0 - smoothstep(2.9, 5.8, r)) * (0.55 + uRage * 0.9);
    float glow = (band * 0.85 + spike + tri2 * 0.18) * (0.55 + n * 0.9);
    float inner = smoothstep(2.6, 2.95, r);
    float outer = 1.0 - smoothstep(4.9, 5.8, r);
    vec3 col = mix(uColorA, uColorB, n);
    col = mix(col, uGold, uGoldMix);
    // A finely etched rim on the halo plane, always outside the pupil.
    float rim = 1.0 - smoothstep(0.018, 0.048 + rimAA, abs(r - 3.35));
    float glint = rim * (0.55 + 0.45 * sin(3.0 * th - uTime * 1.8));
    col = mix(col, uGold, glint * 0.65);
    float a = clamp((glow + glint * 0.55) * inner * outer, 0.0, 1.0) * uOpacity * (1.0 - uDeadDim * 0.9);
    gl_FragColor = vec4(col * (0.5 + uRage * 0.3), a * 0.75);
  }
`;

const P2_DOME_VERT = `
  varying vec3 vLocal;
  varying vec3 vNormalW;
  varying vec3 vViewDir;
  void main() {
    vLocal = position;
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vNormalW = normalize(mat3(modelMatrix) * normal);
    vViewDir = normalize(cameraPosition - wp.xyz);
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;
// 加密六角穹壳：自下而上扫描生长 + 扫描前缘金白强光 + Fresnel 边缘辉光 + 跑马加密条纹
const P2_DOME_FRAG = `
  uniform float uTime;
  uniform float uProgress;
  uniform float uRadius;
  uniform float uOpacity;
  uniform vec3 uGold;
  uniform vec3 uRed;
  varying vec3 vLocal;
  varying vec3 vNormalW;
  varying vec3 vViewDir;
  void main() {
    float h = (vLocal.y + uRadius) / (2.0 * uRadius);
    if (h > uProgress + 0.001) discard;
    float front = 1.0 - smoothstep(0.0, 0.07, uProgress - h);
    float fres = pow(max(0.0, 1.0 - abs(dot(normalize(vNormalW), normalize(vViewDir)))), 2.6);
    float stripe = 0.5 + 0.5 * sin(uTime * 8.0 + vLocal.x * 4.0 + vLocal.y * 1.5);
    vec3 col = mix(uGold, uRed, 0.25 + 0.25 * sin(uTime * 3.0 + vLocal.y));
    col = col * (0.22 + fres * 0.8 + stripe * 0.2) + vec3(1.0, 0.97, 0.85) * front * 0.8;
    float a = clamp(0.06 + fres * 0.45 + front * 0.55 + stripe * 0.05, 0.0, 1.0) * uOpacity;
    gl_FragColor = vec4(col, a);
  }
`;

const P2_POINTS_VERT = `
  attribute vec3 aColor;
  attribute float aSize;
  attribute float aAlpha;
  uniform float uScale;
  varying vec3 vColor;
  varying float vAlpha;
  void main() {
    vColor = aColor;
    vAlpha = aAlpha;
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    gl_PointSize = max(1.0, aSize * uScale / max(0.1, -mv.z));
    gl_Position = projectionMatrix * mv;
  }
`;
const P2_POINTS_FRAG = `
  varying vec3 vColor;
  varying float vAlpha;
  void main() {
    vec2 c = gl_PointCoord - vec2(0.5);
    float d = length(c);
    if (d > 0.5) discard;
    float soft = 1.0 - smoothstep(0.0, 0.5, d);
    gl_FragColor = vec4(vColor * (0.55 + 0.45 * soft), soft * vAlpha * 0.75);
  }
`;

// 过场后处理（平时 enabled=false，不改变原有画面）：径向色差 + 径向模糊 + 暗角 + 闪白 + 横向撕裂
const P2_GRADE_SHADER = {
  uniforms: {
    tDiffuse: { value: null },
    uChroma: { value: 0 },
    uVignette: { value: 0 },
    uFlash: { value: 0 },
    uRadial: { value: 0 },
    uEco: { value: 0 },
    uGlitch: { value: 0 },
    uTime: { value: 0 },
    uCenter: { value: new THREE.Vector2(0.5, 0.5) },
  },
  vertexShader: `
    varying vec2 vUv;
    void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }
  `,
  fragmentShader: `
    uniform sampler2D tDiffuse;
    uniform float uChroma;
    uniform float uVignette;
    uniform float uFlash;
    uniform float uRadial;
    uniform float uEco;
    uniform float uGlitch;
    uniform float uTime;
    uniform vec2 uCenter;
    varying vec2 vUv;
    float h1(float n) { return fract(sin(n * 78.233) * 43758.5453); }
    void main() {
      vec2 uv = vUv;
      if (uGlitch > 0.001) {
        float band = floor(uv.y * 42.0);
        float n = h1(band + floor(uTime * 26.0) * 7.0);
        if (n < uGlitch * 0.32) uv.x += (n - 0.16) * 0.11 * uGlitch;
      }
      vec2 dir = uv - uCenter;
      // Keep the focal region crisp even during a heavy impact.
      float peripheral = smoothstep(0.012, 0.24, dot(dir, dir));
      vec2 off = dir * uChroma * (0.35 + peripheral);
      vec2 smear = dir * uRadial * (0.05 + 0.15 * peripheral);
      vec3 col;
      // Outside radial impulses, all ten taps have identical coordinates.
      if (uRadial == 0.0) {
        col = texture2D(tDiffuse, uv).rgb;
        if (uChroma > (uEco > 0.5 ? 0.004 : 0.0)) {
          col.r = texture2D(tDiffuse, uv + off).r;
          col.b = texture2D(tDiffuse, uv - off).b;
        }
      } else if (uEco > 0.5) {
        // Four weighted RGB taps, no separate channel fetches on the impulse frame.
        col = texture2D(tDiffuse, uv).rgb * 0.40
            + texture2D(tDiffuse, uv - smear * 0.16).rgb * 0.30
            + texture2D(tDiffuse, uv - smear * 0.32).rgb * 0.20
            + texture2D(tDiffuse, uv - smear * 0.48).rgb * 0.10;
      } else {
        vec3 acc = vec3(0.0);
        float wsum = 0.0;
        for (int i = 0; i < 10; i++) {
          float k = float(i) / 9.0;
          vec2 suv = uv - smear * k;
          float w = 1.0 - k * 0.6;
          acc.r += texture2D(tDiffuse, suv + off).r * w;
          acc.g += texture2D(tDiffuse, suv).g * w;
          acc.b += texture2D(tDiffuse, suv - off).b * w;
          wsum += w;
        }
        col = acc / wsum;
      }
      float vig = 1.0 - smoothstep(0.22, 0.92, length(dir * vec2(1.0, 0.82)));
      col *= mix(1.0, vig, uVignette);
      // Local warm kick, not a wash of white across the whole frame.
      col = mix(col, vec3(1.0, 0.82, 0.72), clamp(uFlash * 0.44, 0.0, 0.10) * vig);
      // Hue-preserving shoulder after additive bloom. Pass midtones through unchanged.
      float peak = max(col.r, max(col.g, col.b));
      float over = max(0.0, peak - 0.78);
      col *= (0.78 + 0.20 * over / (0.20 + over)) / max(peak, 0.78);
      gl_FragColor = vec4(col, 1.0);
    }
  `,
};

// ==================== 情绪状态表（docs §3.4） ====================
// spread = 翼刃扇形展开角(°)；sweep = 翼刃前后掠角(°，负=尖端后掠，正=前指玩家)
const MOODS = {
  shaken_crack: {
    eye: "shaken", gearOuter: -0.4, gearInner: 0.3, scale: 0.92, bobAmp: 0.04, bobHz: 0.6, sink: -0.25,
    spread: 18, sweep: -12, flapAmp: 1.5, flapHz: 6, emissive: 0.42, rage: 0.25, collapse: 0.85, overclock: 0,
    gold: 0, jitterPos: 0.14, jitterRot: 0, jitterHz: 28, cageSpin: 0.2, cageOpacity: 0.18, haloOpacity: 0.26,
    dur: 0.18, ease: "outQuad",
  },
  humiliated_fury: {
    eye: "furious", gearOuter: 4.8, gearInner: -6.2, scale: 1.18, bobAmp: 0.35, bobHz: 9, sink: 0,
    spread: 68, sweep: -28, flapAmp: 7, flapHz: 11, emissive: 0.92, rage: 1.0, collapse: 0.2, overclock: 0,
    gold: 0, jitterPos: 0.05, jitterRot: 0.22, jitterHz: 22, cageSpin: 2.4, cageOpacity: 0.28, haloOpacity: 0.38,
    dur: 0.45, ease: "outBack",
  },
  obsessive_overclock: {
    eye: "intrigued", gearOuter: -3.8, gearInner: 5.2, scale: 1.06, bobAmp: 0.08, bobHz: 1.4, sink: 0,
    spread: 46, sweep: 24, flapAmp: 0.8, flapHz: 3, emissive: 0.82, rage: 0.75, collapse: 0, overclock: 1.0,
    gold: 0.65, jitterPos: 0.03, jitterRot: 0, jitterHz: 40, cageSpin: -1.2, cageOpacity: 0.24, haloOpacity: 0.34,
    dur: 0.85, ease: "inOutCubic",
  },
  phase2_combat: {
    eye: null, gearOuter: -2.4, gearInner: 3.1, scale: 1.0, bobAmp: 0.22, bobHz: 2.2, sink: 0,
    spread: 38, sweep: -18, flapAmp: 6, flapHz: 1.8, emissive: 0.75, rage: 0.45, collapse: 0, overclock: 0.2,
    gold: 0, jitterPos: 0, jitterRot: 0, jitterHz: 1, cageSpin: 0.6, cageOpacity: 0.22, haloOpacity: 0.3,
    dur: 0.6, ease: "inOutSine",
  },
  ult_overdrive: {
    eye: "furious", gearOuter: -7.5, gearInner: 9.2, scale: 1.16, bobAmp: 0.14, bobHz: 6, sink: 0,
    spread: 74, sweep: 16, flapAmp: 4.5, flapHz: 10, emissive: 0.95, rage: 1.0, collapse: 0, overclock: 1.0,
    gold: 0.85, jitterPos: 0.04, jitterRot: 0.08, jitterHz: 32, cageSpin: -3.2, cageOpacity: 0.30, haloOpacity: 0.36,
    dur: 0.35, ease: "outBack",
  },
};
const MOOD_KEYS = Object.keys(MOODS.phase2_combat).filter((k) => typeof MOODS.phase2_combat[k] === "number" && k !== "dur");

// ==================== 台词（docs §6，对白原文未改动） ====================
export const YOUKAI_PHASE2_LINES = [
  { id: "p2_01", startSec: 0.3, speaker: "Fairy", role: "fairy", mood: "shaken", clip: "p2_fairy_01", text: "目标核心完整度跌破百分之五十，逻辑冗余表层开始撕裂！" },
  { id: "p2_02", startSec: 2.6, speaker: "YouKai", role: "youkai", mood: "shaken", clip: "p2_youkai_01", text: "啧……仅仅是两个旧终端的配合，怎么可能把算力撕开到这种地步？" },
  { id: "p2_03", startSec: 6.0, speaker: "YouKai", role: "youkai", mood: "furious", clip: "p2_youkai_02", text: "别用那种胜券在握的眼神看我！这可是我的舞台——全部超频，给我停下！" },
  { id: "p2_04", startSec: 10.8, speaker: "YouKai", role: "youkai", mood: "smirk", clip: "p2_youkai_03", text: "哈……我明白了。能逼我动用最高加密盾，你们确实有资格留在台下了。" },
  { id: "p2_05", startSec: 14.6, speaker: "Fairy", role: "fairy", mood: "furious", clip: "p2_fairy_02", text: "警告：目标情绪越过阈值，九成减伤的绝对加密壁垒正在重构！" },
  { id: "p2_06", startSec: 17.8, speaker: "YouKai", role: "youkai", mood: "smirk", clip: "p2_youkai_04", text: "加密协议重写完毕~ 来吧，用你们引以为傲的符文拆穿我试试看？" },
];

// 镜头边界处若上一句语音尚未说完则「定格等待」（避免语音被截断；每处最多等 5s）
const HOLD_POINTS = [2.4, 5.6, 10.5, 14.2, 17.5, 20.0];
const HOLD_MAX_SEC = 5.0;
const TOTAL_SEC = 22.0;

export function createPhase2Cutscene(ctx) {
  const {
    scene, camera, composer, bloomPass, coreLight, horizonLight, rimLight, pylonStripMat,
    BASE_CAM_POS, BASE_CAM_LOOK, CORE_POS, game, youkaiBossEye, youkaiBossTex, enemiesGroup,
    isEco = () => false,
    combatTex = youkaiBossTex, // 战斗用低分辨率光瞳贴图；youkaiBossEye / youkaiBossTex 是过场专用高清版
    gravityWellGroup, youkaiSiphonGroup, riftUniforms, audio, bgm, fx, hooks,
  } = ctx;

  // ---------- 战斗基准值（结束/跳过时精确复位） ----------
  const BASE = {
    core: { color: coreLight.color.getHex(), i: coreLight.intensity },
    horizon: { color: horizonLight.color.getHex(), i: horizonLight.intensity },
    rim: { color: rimLight.color.getHex(), i: rimLight.intensity },
    bloom: { s: bloomPass.strength, r: bloomPass.radius, t: bloomPass.threshold },
    fogColor: scene.fog ? scene.fog.color.getHex() : 0x030714,
    fogDensity: scene.fog ? scene.fog.density : 0.0165,
    bg: scene.background && scene.background.isColor ? scene.background.getHex() : 0x030714,
    pylon: 0x38bdf8,
    fov: 48,
  };

  // ---------- 后处理 pass（预创建，平时关闭） ----------
  const gradePass = new ShaderPass(P2_GRADE_SHADER);
  gradePass.enabled = false;
  composer.addPass(gradePass);
  const gU = gradePass.uniforms;

  // ---------- Boss 专属点光（预先加入场景，强度 0，避免中途增删灯导致着色器重编译卡顿） ----------
  const bossLight = new THREE.PointLight(0xff2a6d, 0, 26, 1.6);
  scene.add(bossLight);

  // ---------- 程序化 3D 本体 p2BodyGroup ----------
  const rig = new THREE.Group();
  rig.name = "p2BodyGroup";
  rig.visible = false;
  rig.userData.noDispose = true; // 预创建、跨局复用：Boss 被移出场景时不要释放它的几何体
  const rigInner = new THREE.Group(); // 承载缩放 / 抖动 / 下沉
  rig.add(rigInner);
  const face = new THREE.Group(); // 始终朝向镜头的「看着你」核心层
  rigInner.add(face);

  const eyeUniforms = {
    uMap: { value: youkaiBossTex },
    uHitFlash: { value: 0 },
    uFrozen: { value: 0 },
    uDeadDim: { value: 0 },
    uOverclock: { value: 0 },
    uRage: { value: 0 },
    uGlitch: { value: 0 },
    uOpacity: { value: 1 },
    uTime: { value: 0 },
  };
  const eyePlane = new THREE.Mesh(
    new THREE.PlaneGeometry(4.6, 4.6),
    new THREE.ShaderMaterial({ vertexShader: P2_SPRITE_VERT, fragmentShader: P2_EYE_FRAG, uniforms: eyeUniforms, transparent: true, depthWrite: false })
  );
  eyePlane.name = "p2CoreEyePlane";
  eyePlane.position.z = 0.32;
  eyePlane.renderOrder = 3;
  face.add(eyePlane);

  const haloUniforms = {
    uTime: { value: 0 },
    uRage: { value: 0.25 },
    uCollapse: { value: 0 },
    uOpacity: { value: 0.8 },
    uDeadDim: { value: 0 },
    uColorA: { value: new THREE.Color(0xff2a6d) },
    uColorB: { value: new THREE.Color(0xa855f7) },
    uGold: { value: new THREE.Color(0xfde047) },
    uGoldMix: { value: 0 },
  };
  const haloRing = new THREE.Mesh(
    new THREE.RingGeometry(2.6, 5.8, 96, 1),
    new THREE.ShaderMaterial({
      vertexShader: P2_SPRITE_VERT, fragmentShader: P2_HALO_FRAG, uniforms: haloUniforms,
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
    })
  );
  haloRing.name = "p2HaloShaderRing";
  haloRing.position.z = -0.18;
  haloRing.renderOrder = 2;
  face.add(haloRing);

  const cageMat = new THREE.MeshBasicMaterial({ color: 0xf43f5e, transparent: true, opacity: 0.42, wireframe: true, blending: THREE.AdditiveBlending, depthWrite: false });
  const cage = new THREE.Mesh(new THREE.IcosahedronGeometry(2.65, 1), cageMat);
  cage.name = "p2PrismCage";
  cage.position.z = 0.15;
  rigInner.add(cage);

  // 6 枚黑曜石翼刃（单个 InstancedMesh = 1 个 Draw Call）
  const WING_COUNT = 6;
  const WING_PIVOT_R = 2.45;
  const WING_LEN = 2.95;
  const wingMat = new THREE.MeshStandardMaterial({ color: 0x1e0716, emissive: 0xff2a6d, emissiveIntensity: 0.95, metalness: 0.88, roughness: 0.16 });
  const wings = new THREE.InstancedMesh(new THREE.OctahedronGeometry(1, 0), wingMat, WING_COUNT);
  wings.name = "p2WingRibs";
  wings.frustumCulled = false;
  rigInner.add(wings);
  const wingEmRed = new THREE.Color(0xff2a6d);
  const wingEmGold = new THREE.Color(0xfde047);

  const DOME_R = 3.85;
  const domeUniforms = {
    uTime: { value: 0 },
    uProgress: { value: 0 },
    uRadius: { value: DOME_R },
    uOpacity: { value: 0.55 },
    uGold: { value: new THREE.Color(0xfde047) },
    uRed: { value: new THREE.Color(0xff2a6d) },
  };
  const dome = new THREE.Mesh(
    new THREE.IcosahedronGeometry(DOME_R, 2),
    new THREE.ShaderMaterial({
      vertexShader: P2_DOME_VERT, fragmentShader: P2_DOME_FRAG, uniforms: domeUniforms,
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, wireframe: true,
    })
  );
  dome.name = "p2EncryptDome";
  dome.position.z = 0.1;
  dome.visible = false;
  rigInner.add(dome);

  // ---------- 大招实时播片程序化 3D 特效组（准星锁定环 + 格式化十字光瀑） ----------
  const ULT_BOSS_POS = new THREE.Vector3(0, 5.2, -16.5);
  const ULT_TOTAL_SEC = 4.0;
  const ultReticleGroup = new THREE.Group();
  ultReticleGroup.name = "ultReticleGroup";
  ultReticleGroup.visible = false;
  const ultRetRingOuter = new THREE.Mesh(
    new THREE.TorusGeometry(2.6, 0.065, 10, 64),
    new THREE.MeshBasicMaterial({ color: 0xff2a6d, transparent: true, opacity: 0.72, blending: THREE.AdditiveBlending, depthWrite: false })
  );
  const ultRetRingInner = new THREE.Mesh(
    new THREE.TorusGeometry(1.75, 0.055, 10, 48),
    new THREE.MeshBasicMaterial({ color: 0xfde047, transparent: true, opacity: 0.68, blending: THREE.AdditiveBlending, depthWrite: false })
  );
  ultReticleGroup.add(ultRetRingOuter, ultRetRingInner);
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2 + Math.PI * 0.25;
    const br = new THREE.Mesh(
      new THREE.BoxGeometry(0.18, 0.95, 0.12),
      new THREE.MeshBasicMaterial({ color: 0xff2a6d, transparent: true, opacity: 0.78, blending: THREE.AdditiveBlending, depthWrite: false })
    );
    br.position.set(Math.cos(a) * 3.15, Math.sin(a) * 3.15, 0);
    br.rotation.z = a;
    ultReticleGroup.add(br);
  }
  ultReticleGroup.position.lerpVectors(ULT_BOSS_POS, CORE_POS, 0.62);
  ultReticleGroup.lookAt(CORE_POS);
  scene.add(ultReticleGroup);

  const ultBeamGroup = new THREE.Group();
  ultBeamGroup.name = "ultBeamGroup";
  ultBeamGroup.visible = false;
  const ultBeamDir = new THREE.Vector3().subVectors(CORE_POS, ULT_BOSS_POS);
  const ultBeamLen = ultBeamDir.length() + 2.0;
  ultBeamGroup.position.lerpVectors(ULT_BOSS_POS, CORE_POS, 0.5);
  ultBeamGroup.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), ultBeamDir.clone().normalize());
  const ultBeamCore = new THREE.Mesh(
    new THREE.CylinderGeometry(0.55, 0.55, ultBeamLen, 20, 1, true),
    new THREE.MeshBasicMaterial({ color: 0xff2a6d, transparent: true, opacity: 0.85, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide })
  );
  const ultBeamOuter = new THREE.Mesh(
    new THREE.CylinderGeometry(1.35, 1.35, ultBeamLen, 24, 1, true),
    new THREE.MeshBasicMaterial({ color: 0xa855f7, transparent: true, opacity: 0.38, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide })
  );
  // 两片固定轴向羽光：只有边线能量和横截面变化，不做 UV 弯曲或绕轴旋转。
  const beamStrike = { value: 0 };
  const beamTravel = { value: 0 };
  function beamRibbon(width, color, gain) {
    const mat = new THREE.ShaderMaterial({
      uniforms: { uTint: { value: new THREE.Color(color) }, uGain: { value: gain }, uStrike: beamStrike, uTravel: beamTravel },
      vertexShader: P2_SPRITE_VERT,
      fragmentShader: `
        varying vec2 vUv;
        uniform vec3 uTint;
        uniform float uGain;
        uniform float uStrike;
        uniform float uTravel;
        void main() {
          float d = abs(vUv.x * 2.0 - 1.0);
          float edge = 1.0 - smoothstep(0.02, 0.98, d);
          float rail = 1.0 - smoothstep(0.012, 0.035 + fwidth(d), abs(d - 0.68));
          float cap = smoothstep(0.0, 0.04, min(vUv.y, 1.0 - vUv.y));
          // vUv.y runs from the emitter to the core on both planes.
          float phase = fract(3.0 * vUv.y - uTravel * 2.5 + step(0.5, vUv.x) * 0.5);
          float tracer = smoothstep(0.35, 0.92, phase) * (1.0 - smoothstep(0.92, 1.0, phase));
          float spine = 1.0 - smoothstep(0.012, 0.115 + fwidth(d), d);
          vec3 light = uTint * (0.56 * edge + (0.17 + 0.30 * uStrike) * rail);
          light += vec3(1.0, 0.84, 0.55) * (spine * (1.14 + uStrike) + rail * tracer * 1.45);
          gl_FragColor = vec4(light, uGain * cap);
        }
      `,
      transparent: true, blending: THREE.AdditiveBlending, depthWrite: false,
      side: THREE.DoubleSide, forceSinglePass: true,
    });
    return new THREE.Mesh(new THREE.PlaneGeometry(width, ultBeamLen), mat);
  }
  const ultSlashPlaneA = beamRibbon(5.2, 0xf43f5e, 0.52);
  const ultSlashPlaneB = beamRibbon(4.4, 0xfde047, 0.45);
  ultSlashPlaneB.rotation.y = Math.PI / 2;
  ultBeamGroup.add(ultBeamCore, ultBeamOuter, ultSlashPlaneA, ultSlashPlaneB);
  scene.add(ultBeamGroup);

  // 加色叠加不依赖前后排序，关闭透明双面物体的二次提交。
  ultBeamCore.material.forceSinglePass = true;
  ultBeamOuter.material.forceSinglePass = true;
  haloRing.material.forceSinglePass = true;

  // ---------- 粒子系统（单个 Points，峰值 260 枚 = 1 个 Draw Call） ----------
  const PMAX = 260;
  const pPos = new Float32Array(PMAX * 3);
  const pCol = new Float32Array(PMAX * 3);
  const pSize = new Float32Array(PMAX);
  const pAlpha = new Float32Array(PMAX);
  const pVel = new Float32Array(PMAX * 3);
  const pLife = new Float32Array(PMAX);
  const pMax = new Float32Array(PMAX);
  const pMode = new Uint8Array(PMAX); // 0 空闲 / 1 发射器A碎片 / 2 发射器B螺旋
  const pAng = new Float32Array(PMAX);
  const pRad = new Float32Array(PMAX);
  const pGeo = new THREE.BufferGeometry();
  pGeo.setAttribute("position", new THREE.BufferAttribute(pPos, 3).setUsage(THREE.DynamicDrawUsage));
  pGeo.setAttribute("aColor", new THREE.BufferAttribute(pCol, 3).setUsage(THREE.DynamicDrawUsage));
  pGeo.setAttribute("aSize", new THREE.BufferAttribute(pSize, 1).setUsage(THREE.DynamicDrawUsage));
  pGeo.setAttribute("aAlpha", new THREE.BufferAttribute(pAlpha, 1).setUsage(THREE.DynamicDrawUsage));
  const pUniforms = { uScale: { value: 600 } };
  const points = new THREE.Points(pGeo, new THREE.ShaderMaterial({
    vertexShader: P2_POINTS_VERT, fragmentShader: P2_POINTS_FRAG, uniforms: pUniforms,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
  }));
  points.frustumCulled = false;
  points.visible = false;
  scene.add(points);
  const colA0 = new THREE.Color(0xf0abfc);
  const colA1 = new THREE.Color(0x881337);
  const colB0 = new THREE.Color(0xff2a6d);
  const colB1 = new THREE.Color(0xfff1f2);
  const colB2 = new THREE.Color(0xfde047);
  const tmpC = new THREE.Color();

  let particleSpan = 0; // 最高活动槽位 + 1；空镜不扫描或提交整个池
  function allocParticle() {
    for (let i = 0; i < particleSpan; i++) if (pMode[i] === 0) return i;
    return particleSpan < PMAX ? particleSpan++ : -1;
  }
  function emitBurstA(center, count) {
    for (let n = 0; n < count; n++) {
      const i = allocParticle();
      if (i < 0) return;
      const u = Math.random() * 2 - 1;
      const th = Math.random() * Math.PI * 2;
      const s = Math.sqrt(1 - u * u);
      const nx = s * Math.cos(th), ny = u, nz = s * Math.sin(th);
      pPos[i * 3] = center.x + nx * 2.8;
      pPos[i * 3 + 1] = center.y + ny * 2.8;
      pPos[i * 3 + 2] = center.z + nz * 2.8;
      const spd = 5.5 + Math.random() * 5.5;
      pVel[i * 3] = nx * spd; pVel[i * 3 + 1] = ny * spd; pVel[i * 3 + 2] = nz * spd;
      pLife[i] = 1.4; pMax[i] = 1.4; pMode[i] = 1;
    }
  }
  function emitSpiralB(count) {
    for (let n = 0; n < count; n++) {
      const i = allocParticle();
      if (i < 0) return;
      pAng[i] = Math.random() * Math.PI * 2;
      pRad[i] = 7.5;
      pLife[i] = 1.6; pMax[i] = 1.6; pMode[i] = 2;
    }
  }
  function updateParticles(dt, bossPos) {
    if (particleSpan === 0) return;
    const drag = Math.pow(0.985, dt * 60);
    let activeEnd = 0;
    for (let i = 0; i < particleSpan; i++) {
      if (pMode[i] === 0) continue;
      pLife[i] -= dt;
      if (pLife[i] <= 0) { pMode[i] = 0; pAlpha[i] = 0; pSize[i] = 0; continue; }
      activeEnd = i + 1;
      const k = 1 - pLife[i] / pMax[i];
      if (pMode[i] === 1) {
        pVel[i * 3 + 1] -= 3.2 * dt;
        pVel[i * 3] *= drag; pVel[i * 3 + 1] *= drag; pVel[i * 3 + 2] *= drag;
        pPos[i * 3] += pVel[i * 3] * dt;
        pPos[i * 3 + 1] += pVel[i * 3 + 1] * dt;
        pPos[i * 3 + 2] += pVel[i * 3 + 2] * dt;
        tmpC.copy(colA0).lerp(colA1, k);
        pSize[i] = 0.32 * (1 - k);
        pAlpha[i] = 1 - k * 0.5;
      } else {
        pAng[i] += 3.4 * dt;
        pRad[i] = Math.max(0.15, pRad[i] - 3.8 * dt);
        pPos[i * 3] = bossPos.x + Math.cos(pAng[i]) * pRad[i];
        pPos[i * 3 + 1] = bossPos.y + Math.sin(pAng[i]) * pRad[i];
        pPos[i * 3 + 2] = bossPos.z + 0.6 + (pRad[i] / 7.5) * 1.2;
        const near = 1 - pRad[i] / 7.5;
        tmpC.copy(colB0).lerp(near < 0.6 ? colB1 : colB2, near < 0.6 ? near / 0.6 : (near - 0.6) / 0.4);
        pSize[i] = k < 0.5 ? 0.18 + (0.42 - 0.18) * (k / 0.5) : 0.42 - (0.42 - 0.04) * ((k - 0.5) / 0.5);
        pAlpha[i] = 0.95;
      }
      pCol[i * 3] = tmpC.r; pCol[i * 3 + 1] = tmpC.g; pCol[i * 3 + 2] = tmpC.b;
    }
    particleSpan = activeEnd;
    points.visible = particleSpan > 0;
    pGeo.setDrawRange(0, particleSpan);
    if (!points.visible) return;
    const height = composer.readBuffer?.height || window.innerHeight * Math.min(window.devicePixelRatio || 1, 2);
    pUniforms.uScale.value = 0.5 * height * camera.projectionMatrix.elements[5];
    pGeo.attributes.position.needsUpdate = true;
    pGeo.attributes.aColor.needsUpdate = true;
    pGeo.attributes.aSize.needsUpdate = true;
    pGeo.attributes.aAlpha.needsUpdate = true;
  }
  function clearParticles() {
    particleSpan = 0;
    pGeo.setDrawRange(0, 0);
    pMode.fill(0); pAlpha.fill(0); pSize.fill(0);
    pGeo.attributes.aAlpha.needsUpdate = true;
    pGeo.attributes.aSize.needsUpdate = true;
    points.visible = false;
  }

  // ---------- 情绪参数混合 ----------
  const cur = {};
  for (const k of MOOD_KEYS) cur[k] = MOODS.phase2_combat[k];
  let moodFrom = { ...cur };
  let moodTo = MOODS.phase2_combat;
  let moodT0 = 0;
  let moodName = "phase2_combat";
  let eyeMoodOverride = null;
  const rigState = { gearOuterA: 0, gearInnerA: 0, cageA: 0, popT: 1, dieT: 0 };

  function setMood(name, now, instant = false) {
    const target = MOODS[name];
    if (!target) return;
    moodFrom = { ...cur };
    moodTo = target;
    moodT0 = instant ? now - 10 : now;
    moodName = name;
    if (target.eye) eyeMoodOverride = target.eye;
  }
  function blendMood(now) {
    const u = clamp01((now - moodT0) / Math.max(0.01, moodTo.dur));
    const e = (EASE[moodTo.ease] || EASE.inOutSine)(u);
    for (const k of MOOD_KEYS) cur[k] = moodFrom[k] + (moodTo[k] - moodFrom[k]) * e;
  }

  const _q = new THREE.Quaternion();
  const _m = new THREE.Matrix4();
  const _p = new THREE.Vector3();
  const _s = new THREE.Vector3();
  const _dir = new THREE.Vector3();
  const _up = new THREE.Vector3(0, 1, 0);

  function updateRig(boss, now, dt) {
    blendMood(now);
    rigState.gearOuterA += cur.gearOuter * dt;
    rigState.gearInnerA += cur.gearInner * dt;
    rigState.cageA += cur.cageSpin * dt;
    rigState.popT = Math.min(1, rigState.popT + dt / 0.35);

    const pop = EASE.outBack(rigState.popT);
    const sc = cur.scale * (0.6 + 0.4 * pop);
    rigInner.scale.setScalar(sc);
    const jw = cur.jitterHz * Math.PI * 2;
    const jx = (Math.sin(now * jw) + 0.5 * Math.sin(now * jw * 1.73 + 1.3)) * 0.66 * cur.jitterPos;
    const jy = (Math.cos(now * jw * 1.21) + 0.5 * Math.sin(now * jw * 0.67 + 2.1)) * 0.66 * cur.jitterPos;
    rigInner.position.set(jx, cur.sink + Math.sin(now * cur.bobHz * Math.PI * 2) * cur.bobAmp + jy, 0);
    rigInner.rotation.z = Math.sin(now * jw * 0.9) * cur.jitterRot;

    // 核心层始终凝视镜头
    face.lookAt(camera.position);

    cage.rotation.y = rigState.cageA;
    cage.rotation.x = rigState.cageA * 0.37;
    cageMat.opacity = cur.cageOpacity * (1 - rigState.dieT * 0.85);

    // 翼刃：上下各 3 枚扇形分布（上组中心 90°，下组中心 270°）
    const spread = cur.spread * DEG;
    const sweep = cur.sweep * DEG;
    const droop = rigState.dieT * 55 * DEG;
    for (let i = 0; i < WING_COUNT; i++) {
      const group = i < 3 ? 0 : 1;
      const j = (i % 3) - 1; // -1, 0, 1
      const baseA = (group === 0 ? 90 * DEG : 270 * DEG) + j * spread;
      const flap = Math.sin(now * cur.flapHz * Math.PI * 2 + i * 1.1) * cur.flapAmp * DEG;
      const a = baseA + flap * (j === 0 ? 0.5 : 1) - (group === 0 ? droop * j : -droop * j);
      const ca = Math.cos(a), sa = Math.sin(a);
      const sw = sweep - droop;
      _dir.set(ca * Math.cos(sw), sa * Math.cos(sw), Math.sin(sw)).normalize();
      _p.set(ca * WING_PIVOT_R, sa * WING_PIVOT_R, 0).addScaledVector(_dir, WING_LEN * 0.5);
      _q.setFromUnitVectors(_up, _dir);
      _s.set(0.36, WING_LEN * 0.5 * (j === 0 ? 1.12 : 1.0), 0.36);
      _m.compose(_p, _q, _s);
      wings.setMatrixAt(i, _m);
    }
    wings.instanceMatrix.needsUpdate = true;
    wingMat.emissive.copy(wingEmRed).lerp(wingEmGold, cur.gold);
    wingMat.emissiveIntensity = cur.emissive * (1 - rigState.dieT * 0.92);

    // 复用一阶段外环齿轮（位于 visualRoot，随镜头朝向，保持平行不穿插眼部）
    if (boss.yOuterGear) {
      boss.yOuterGear.rotation.x = 0;
      boss.yOuterGear.rotation.y = 0;
      boss.yOuterGear.rotation.z = rigState.gearOuterA;
      boss.yOuterGear.material.emissiveIntensity = 1.8 * (cur.emissive / 1.55) * (1 - rigState.dieT * 0.92);
    }
    if (boss.yInnerGear) {
      boss.yInnerGear.rotation.z = rigState.gearInnerA;
      boss.yInnerGear.material.emissiveIntensity = 1.45 * (cur.emissive / 1.55) * (1 - rigState.dieT * 0.92);
    }

    haloUniforms.uTime.value = now;
    haloUniforms.uRage.value = cur.rage;
    haloUniforms.uCollapse.value = cur.collapse;
    haloUniforms.uOpacity.value = cur.haloOpacity;
    haloUniforms.uGoldMix.value = cur.gold * 0.7;
    haloUniforms.uDeadDim.value = rigState.dieT;

    eyeUniforms.uTime.value = now;
    eyeUniforms.uOverclock.value = cur.overclock;
    eyeUniforms.uRage.value = cur.rage;
    if (boss.uniforms) {
      eyeUniforms.uHitFlash.value = boss.uniforms.uHitFlash ? boss.uniforms.uHitFlash.value : 0;
      eyeUniforms.uFrozen.value = boss.uniforms.uFrozen ? boss.uniforms.uFrozen.value : 0;
      eyeUniforms.uDeadDim.value = boss.uniforms.uDeadDim ? boss.uniforms.uDeadDim.value : 0;
    }

    domeUniforms.uTime.value = now;
    if (boss.visualRoot) boss.visualRoot.lookAt(camera.position);
  }

  function attachRig(boss) {
    boss.mesh.add(rig);
    rig.position.set(0, 0, 0);
    rig.rotation.set(0, 0, 0);
    rig.visible = false;
    dome.visible = false;
    domeUniforms.uProgress.value = 0;
    rigState.gearOuterA = 0;
    rigState.gearInnerA = 0;
    rigState.cageA = 0;
    rigState.popT = 1;
    rigState.dieT = 0;
    eyeUniforms.uGlitch.value = 0;
    eyeUniforms.uOpacity.value = 1;
    setMood("shaken_crack", performance.now() * 0.001, true);
  }

  function swapToRig(boss, now) {
    if (boss.discMesh) boss.discMesh.visible = false;
    if (boss.crownGroup) boss.crownGroup.visible = false;
    if (boss.shieldRing) boss.shieldRing.visible = false;
    if (boss.yInnerGear) boss.yInnerGear.visible = false;
    rig.visible = true;
    rigState.popT = 0;
    boss.p2Active = true;
  }

  // ---------- 关键帧轨道（docs §5 表演时间轴） ----------
  const T = {
    // 保留战斗基准 0.76 / 0.25；镜头内降强度、升阈值，末端由调色 pass 控制高光。
    bloomS: makeTrack([[0, BASE.bloom.s], [0.25, 0.58, "outQuad"], [0.85, 0.52], [5.6, 0.52], [5.9, 0.64, "outQuad"], [10.5, 0.64], [10.9, 0.52], [14.2, 0.52], [14.6, 0.58], [17.5, 0.58], [17.8, 0.62, "outQuad"], [20.0, BASE.bloom.s]]),
    bloomR: makeTrack([[0, BASE.bloom.r], [0.25, 0.36], [17.5, 0.36], [20.0, BASE.bloom.r]]),
    bloomT: makeTrack([[0, BASE.bloom.t], [0.25, 0.48], [17.5, 0.48], [20.0, BASE.bloom.t]]),
    chroma: makeTrack([[0, 0.008], [0.85, 0.004], [2.4, 0.002], [5.6, 0.002], [5.75, 0.006, "outQuad"], [10.5, 0.006], [10.9, 0.002], [17.5, 0.002], [17.65, 0.006, "outQuad"], [20.0, 0]]),
    vignette: makeTrack([[0, 0.15], [0.85, 0.38], [2.4, 0.45], [10.5, 0.45], [10.9, 0.48], [14.2, 0.48], [14.6, 0.32], [20.0, 0.15], [22.0, 0]]),
    glitch: makeTrack([[0, 0.2], [0.3, 0.0], [0.62, 0.0], [0.72, 0.7, "outQuad"], [0.98, 0.7], [1.25, 0.0], [5.55, 0.0], [5.62, 0.4, "outQuad"], [5.9, 0.0]]),
    horizonC: makeTrack([[0, BASE.horizon.color], [0.4, 0xff2a6d], [5.6, 0xff2a6d], [5.8, 0xff1e56], [17.5, 0xff1e56], [18.3, 0x9333ea], [20.0, BASE.horizon.color]], true),
    horizonI: makeTrack([[0, BASE.horizon.i], [0.4, 3.1], [5.6, 3.1], [5.8, 3.8, "outQuad"], [17.5, 3.8], [18.3, 3.0], [20.0, BASE.horizon.i]]),
    coreC: makeTrack([[0, BASE.core.color], [0.85, BASE.core.color], [1.4, 0x1e40af], [17.5, 0x1e40af], [18.2, BASE.core.color]], true),
    coreI: makeTrack([[0, BASE.core.i], [0.85, BASE.core.i], [1.4, 2.2], [17.5, 2.2], [18.2, BASE.core.i]]),
    rimC: makeTrack([[0, BASE.rim.color], [2.4, BASE.rim.color], [3.0, 0xf43f5e], [14.2, 0xf43f5e], [14.6, 0xfde047], [20.0, BASE.rim.color]], true),
    rimI: makeTrack([[0, BASE.rim.i], [2.4, BASE.rim.i], [3.0, 1.6], [14.2, 1.6], [14.6, 1.8], [20.0, BASE.rim.i]]),
    bossLC: makeTrack([[0, 0xff2a6d], [10.5, 0xff2a6d], [10.9, 0xe879f9], [17.5, 0xe879f9], [18.5, 0xfde047]], true),
    bossLI: makeTrack([[0, 0], [5.6, 0], [5.8, 1.35, "outQuad"], [10.5, 1.35], [10.9, 1.15], [17.5, 1.15], [18.5, 0.65], [20.0, 0]]),
    fogD: makeTrack([[0, BASE.fogDensity], [0.85, BASE.fogDensity], [1.6, 0.026], [17.5, 0.026], [18.6, BASE.fogDensity]]),
    fogC: makeTrack([[0, BASE.fogColor], [5.6, BASE.fogColor], [5.9, 0x12030c], [10.5, 0x12030c], [10.9, 0x100412], [17.5, 0x100412], [18.6, BASE.fogColor]], true),
    bossX: null, // 由 bossTrack 动态生成（起点为触发时 Boss 实际位置）
  };

  // 一次性冲击（闪白 / 径向模糊）：[{t0, dur, amp}]
  const impulses = { flash: [], radial: [] };
  function impulse(kind, amp, dur) { impulses[kind].push({ t0: S.ct, dur, amp }); }
  function evalImpulse(kind) {
    let v = 0;
    const list = impulses[kind];
    for (let i = list.length - 1; i >= 0; i--) {
      const it = list[i];
      const u = (S.ct - it.t0) / it.dur;
      if (u >= 1) { list.splice(i, 1); continue; }
      if (u >= 0) v = Math.max(v, it.amp * (1 - EASE.outQuad(u)));
    }
    return v;
  }

  // ---------- 运行状态 ----------
  const S = {
    active: false,
    mode: "phase2",
    ct: 0,
    boss: null,
    startNow: 0,
    bossStart: new THREE.Vector3(),
    events: [],
    lineIdx: 0,
    voice: null,
    voiceLine: null,
    holdT: 0,
    nextHold: 0,
    holding: false,
    holdOff: new THREE.Vector3(),
    savedWell: null,
    hiddenMinions: [],
    shake: 0,
    emitB: false,
    emitAcc: 0,
    shieldSeq: ["V", "W"],
    subtitleHideAt: 0,
    ultOrigPos: new THREE.Vector3(),
    ultWasP2: false,
    ultOnImpact: null,
    ultFired: false,
    ultShot: null,
  };

  const P_RECOIL = new THREE.Vector3(0, 4.6, -23.5);
  const P_RISE = new THREE.Vector3(0, 6.4, -25.8);
  const P_FINAL = new THREE.Vector3(0, 4.4, -22.5);
  const _bp = new THREE.Vector3();
  function bossPosAt(ct, out) {
    if (ct <= 1.5) return out.lerpVectors(S.bossStart, P_RECOIL, EASE.outCubic(clamp01(ct / 1.5)));
    if (ct <= 3.5) return out.copy(P_RECOIL);
    if (ct <= 7.2) return out.lerpVectors(P_RECOIL, P_RISE, EASE.inOutCubic((ct - 3.5) / 3.7));
    if (ct <= 17.5) return out.copy(P_RISE);
    if (ct <= 18.1) return out.lerpVectors(P_RISE, P_FINAL, EASE.inCubic((ct - 17.5) / 0.6));
    return out.copy(P_FINAL);
  }

  // ---------- 镜头表（docs §4，S1–S7） ----------
  const cam = { pos: new THREE.Vector3(), look: new THREE.Vector3(), fov: 48 };
  const V = (x, y, z) => new THREE.Vector3(x, y, z);
  // 轨道向量只在初始化时建立。中段偏移的两端位置与斜率均为零，不移动切镜锚点。
  function rail(from, to, x = 0, y = 0, z = 0) {
    return (u, out) => {
      out.lerpVectors(from, to, u);
      const bow = 16 * u * u * (1 - u) * (1 - u);
      out.x += x * bow;
      out.y += y * bow;
      out.z += z * bow;
      return out;
    };
  }

  function orbit(center, from, to) {
    const a0 = Math.atan2(from.z - center.z, from.x - center.x);
    const a1 = Math.atan2(to.z - center.z, to.x - center.x);
    const r0 = Math.hypot(from.x - center.x, from.z - center.z);
    const r1 = Math.hypot(to.x - center.x, to.z - center.z);
    return (u, out) => {
      const a = a0 + (a1 - a0) * u;
      const r = r0 + (r1 - r0) * u;
      return out.set(center.x + Math.cos(a) * r, from.y + (to.y - from.y) * u, center.z + Math.sin(a) * r);
    };
  }

  const camIn = V(0, 5.6, 4.0);
  const camLeft = V(-9.86, 3.4, -4.96);
  const camHit = V(0, 4.4, 1.5);
  const camOut = V(0, 4.8, 7.5);
  const ultPush = rail(BASE_CAM_POS, V(0, 5.1, -6.5), 0.36, -0.14);
  const ultAim = rail(V(4.6, 3.6, -24), V(2.2, 4.4, -22.2), 0, -0.18);
  const ultWide = V(9.2, 9.6, 9.5);
  const ultLook = V(0, 2.2, -4.5);
  const ultSweep = rail(V(13.5, 12.2, 4.5), ultWide, -0.36, 0.28);

  // 取景原则：YouKai 本体（翼刃 + 光环半径约 5~7）占画面高度 50%~70%；唯一近景 S4 只框到光瞳，约占画面高度一半
  const SHOTS = [
    { id: "S1", t0: 0.0, t1: 2.4, fov: [48, 44], ease: "outCubic", shake: [0.12, 0.02], hz: 18,
      pos: rail(BASE_CAM_POS, camIn, -0.40, -0.12),
      look: (u, o, bp) => o.lerpVectors(BASE_CAM_LOOK, bp, EASE.outCubic(u)) },
    { id: "S2", t0: 2.4, t1: 5.6, fov: [44, 40], ease: "inOutQuad", shake: [0.02, 0.02], hz: 6,
      pos: orbit(V(0, 4.4, -23.5), camIn, camLeft),
      look: (u, o, bp) => o.copy(bp).add(_lookOff.set(0, 0.2 * u, 0)) },
    { id: "S3", t0: 5.6, t1: 10.5, fov: [40, 50], ease: "outQuart", shake: [0.07, 0.07], hz: 22,
      pos: orbit(V(0, 5.5, -24.5), camLeft, V(10.5, 4.2, -5.2)),
      look: (u, o, bp) => o.copy(bp) },
    { id: "S4", cut: true, t0: 10.5, t1: 14.2, fov: [36, 32], ease: "inOutCubic", shake: [0.012, 0.012], hz: 28,
      pos: rail(V(0.9, 6.6, -5.5), V(0.3, 6.5, -8.0), 0.16, 0, -0.24),
      look: (u, o, bp) => o.copy(bp) },
    { id: "S5", cut: true, t0: 14.2, t1: 17.5, fov: [46, 50], ease: "outCubic", shake: [0.03, 0.03], hz: 10,
      pos: rail(V(0, 4.6, -2.0), camIn, 0.42, 0.12),
      look: rail(P_RISE, V(0, 5.2, -24.0)) },
    { id: "S6", t0: 17.5, t1: 20.0, fov: [50, 54], ease: "linear", shake: [0.04, 0.04], hz: 18,
      // 17.5–18.1 随 Boss 压前跟进，18.1 护盾爆开后被冲击波反推（easeOutBack）
      pos: (u, o) => {
        const ct = 17.5 + u * 2.5;
        if (ct <= 18.1) return o.lerpVectors(camIn, camHit, EASE.inQuad((ct - 17.5) / 0.6));
        return o.lerpVectors(camHit, camOut, EASE.outBack(clamp01((ct - 18.1) / 1.9)));
      },
      look: (u, o, bp) => o.copy(bp) },
    { id: "S7", t0: 20.0, t1: 22.0, fov: [54, 48], ease: "inOutCubic", shake: [0, 0], hz: 1,
      pos: rail(camOut, BASE_CAM_POS),
      look: rail(P_FINAL, BASE_CAM_LOOK) },
  ];
  const _lookOff = new THREE.Vector3();
  const _drift = new THREE.Vector3();

  function commitCamera(now, rawDt) {
    // 冲击余振按秒衰减，保留原 60 Hz 的包络；相邻帧采样同一条轨迹。
    if (S.shake > 0.01) {
      const t = (now - S.startNow) * Math.PI * 2;
      cam.pos.x += S.shake * (0.32 * Math.sin(12 * t) + 0.14 * Math.cos(7 * t));
      cam.pos.y += S.shake * (0.22 * Math.cos(10 * t) + 0.10 * Math.sin(6 * t));
      S.shake *= Math.pow(0.86, rawDt * 60);
    }
    camera.position.copy(cam.pos);
    camera.lookAt(cam.look);
    if (Math.abs(camera.fov - cam.fov) > 0.01) {
      camera.fov = cam.fov;
      camera.updateProjectionMatrix();
    }
  }

  function evalCamera(ct, bp, now, rawDt) {
    let shot = SHOTS[SHOTS.length - 1];
    for (const s of SHOTS) { if (ct < s.t1) { shot = s; break; } }
    if (shot !== S.lastShot) {
      if (shot.cut) S.holdOff.set(0, 0, 0); // 硬切镜头不继承上一镜的定格漂移
      S.lastShot = shot;
    }
    const raw = clamp01((ct - shot.t0) / (shot.t1 - shot.t0));
    const u = (EASE[shot.ease] || EASE.linear)(raw);
    shot.pos(u, cam.pos, bp);
    shot.look(u, cam.look, bp);
    cam.fov = shot.fov[0] + (shot.fov[1] - shot.fov[0]) * u;
    // 定格等待语音时镜头不死停：缓慢向目标推近 + 轻微横移；松开后 0.8s 内平滑回收偏移
    const rdt = Math.min(0.05, Math.max(0.001, now - (S.lastNow || now)));
    S.lastNow = now;
    if (S.holding) {
      _drift.subVectors(cam.look, cam.pos).normalize();
      S.holdOff.addScaledVector(_drift, 0.12 * rdt);
      _drift.cross(_up).normalize();
      S.holdOff.addScaledVector(_drift, Math.sin(now * 0.7) * 0.08 * rdt);
    } else {
      S.holdOff.multiplyScalar(Math.exp(-rdt * 3.2));
    }
    cam.pos.add(S.holdOff);
    const amp = shot.shake[0] + (shot.shake[1] - shot.shake[0]) * raw;
    const w = shot.hz * Math.PI * 2;
    if (amp > 0) {
      cam.pos.x += (Math.sin(now * w) + 0.5 * Math.sin(now * w * 1.7 + 1.3)) * 0.66 * amp;
      cam.pos.y += (Math.cos(now * w * 1.13) + 0.5 * Math.sin(now * w * 0.61 + 2.4)) * 0.66 * amp;
    }
    commitCamera(now, rawDt);
  }

  // ---------- DOM（字幕 / 黑边 / 跳过键），全部判空 ----------
  const dom = {
    lbTop: document.getElementById("p2-letterbox-top"),
    lbBot: document.getElementById("p2-letterbox-bot"),
    sub: document.getElementById("p2-subtitle-bar"),
    subSpeaker: document.getElementById("p2-sub-speaker"),
    subText: document.getElementById("p2-sub-text"),
    skip: document.getElementById("btn-p2-skip"),
  };
  if (dom.skip) dom.skip.addEventListener("click", (e) => { e.stopPropagation(); skip(); });

  function showSubtitle(line) {
    if (!dom.sub) return;
    if (dom.subSpeaker) {
      dom.subSpeaker.textContent = line.speaker;
      dom.subSpeaker.className = "p2-sub-speaker " + (line.role === "fairy" ? "sp-fairy" : "sp-youkai");
    }
    if (dom.subText) dom.subText.textContent = line.text;
    dom.sub.classList.remove("hidden");
  }
  function hideSubtitle() { if (dom.sub) dom.sub.classList.add("hidden"); }
  function setCinematicChrome(on) {
    document.body.classList.toggle("p2-cinematic", on);
    if (dom.skip) dom.skip.classList.toggle("hidden", !on);
    if (!on) hideSubtitle();
  }

  // ---------- 一次性事件（docs §5） ----------
  function pylonPick(ct, now) {
    if (ct < 0.85) return Math.sin(now * 88) > 0 ? 0xff2a6d : 0x38bdf8;
    if (ct < 5.6) return 0xff2a6d;
    if (ct < 14.2) return 0xff1e56;
    if (ct < 20.0) return Math.sin(now * 9) > 0 ? 0xfde047 : 0xff1e56;
    return BASE.pylon;
  }

  function buildEvents() {
    const boss = S.boss;
    const at = (t, fn) => S.events.push({ t, fn, done: false });
    S.events = [];
    at(0.0, () => {
      fx.spawnShockRing3D(boss.mesh.position, 0xffffff, 11.0, 0.45);
      S.shake = 0.6;
      impulse("flash", 0.22, 0.18);
      impulse("radial", 0.25, 0.4);
      audio.playBossPowerDown();
    });
    at(0.62, () => { eyeUniforms.uGlitch.value = 1; });
    at(0.85, () => {
      swapToRig(boss, performance.now() * 0.001);
      setMood("shaken_crack", performance.now() * 0.001);
      impulse("flash", 0.15, 0.3);
      emitBurstA(boss.mesh.position, 120);
      S.shake = Math.max(S.shake, 0.25);
      audio.playIntrusionGlitch();
    });
    at(1.25, () => { eyeUniforms.uGlitch.value = 0; });
    at(2.4, () => {
      fx.spawnParticles3D(boss.mesh.position, 0xf43f5e, 24, 6.0, 1.0);
      S.shake = Math.max(S.shake, 0.08);
    });
    at(5.6, () => {
      setMood("humiliated_fury", performance.now() * 0.001);
      fx.spawnShockRing3D(boss.mesh.position, 0xff2a6d, 13.5, 0.7);
      const p = boss.mesh.position;
      for (const sx of [-1, 0, 1]) {
        fx.spawnLightning3D(new THREE.Vector3(p.x + sx * 4.5, p.y + 13, p.z - 2), new THREE.Vector3(sx * 11, 0.2, -33), 0xff2a6d, 0.6, 0.14);
      }
      S.shake = Math.max(S.shake, 0.55);
      impulse("radial", 0.3, 0.25);
      audio.playOverloadRoar();
    });
    at(10.5, () => {
      setMood("obsessive_overclock", performance.now() * 0.001);
      eyeMoodOverride = "intrigued";
      S.emitB = true;
      S.shake = Math.max(S.shake, 0.15);
      impulse("flash", 0.08, 0.2);
    });
    at(12.0, () => { eyeMoodOverride = "smirk"; });
    at(14.2, () => {
      eyeMoodOverride = "smirk";
      fx.spawnBeam3D(boss.mesh.position.clone(), CORE_POS.clone(), 0xff2a6d, 0.12, 1.2);
      S.shake = Math.max(S.shake, 0.3);
      bgm.setDucked(false, 900);
    });
    at(17.5, () => {
      S.emitB = false;
      dome.visible = true;
      domeUniforms.uProgress.value = 0;
    });
    at(18.1, () => {
      fx.spawnShockRing3D(boss.mesh.position, 0xfde047, 14.0, 0.75);
      fx.spawnShockRing3D(boss.mesh.position, 0xff2a6d, 10.0, 0.6);
      S.shake = Math.max(S.shake, 0.7);
      impulse("flash", 0.18, 0.35);
      impulse("radial", 0.3, 0.45);
      audio.playSpatialRift();
      audio.playSpell("O");
    });
    at(20.0, () => {
      setMood("phase2_combat", performance.now() * 0.001);
      eyeMoodOverride = null;
    });
  }

  // ---------- 计时器整体顺延（docs §1.2，按真实代码字段核对后的完整清单） ----------
  function shiftTimers(shift) {
    if (shift <= 0) return;
    const g = game;
    const bump = (obj, key) => { if (obj && typeof obj[key] === "number" && obj[key] > S.startNow - 0.001) obj[key] += shift; };
    bump(g, "nextSpawnAt");
    bump(g, "nextAgentTickAt");
    bump(g, "nextBossQteAt");
    bump(g, "mpPauseUntil");
    bump(g, "lastCastAt");
    bump(g, "lastNormalAttackAt");
    bump(g, "fiveCooldownUntil");
    bump(g, "comboUntil");
    bump(g.director, "duelUntil");
    // 波次计时起点是「过去时刻」：无条件顺延，使过场时长不计入本波用时遥测
    if (g.telemetry && typeof g.telemetry.waveStartAt === "number") g.telemetry.waveStartAt += shift;
    bump(g.bossShield, "decryptAt");
    bump(g.bossShield, "brokenUntil");
    if (g.lockedSkills) for (const k of Object.keys(g.lockedSkills)) bump(g.lockedSkills, k);
    if (g.youkaiSkill) bump(g.youkaiSkill, "nextAt");
    if (g.youkaiUlt) {
      bump(g.youkaiUlt, "pendingFireAt");
      bump(g.youkaiUlt, "cooldownUntil");
    }
    for (const e of g.enemies) {
      bump(e, "frozenUntil");
      bump(e, "markedUntil");
      bump(e, "nextBlinkAt");
    }
  }

  function freezeBattlefield(boss, now) {
    const g = game;
    // 算力虹吸 / 技能前摇 / 大招待发：强制终止
    if (g.youkaiSkill) {
      g.youkaiSkill.telegraph = null;
      if (g.youkaiSkill.siphon) g.youkaiSkill.siphon.active = false;
    }
    if (g.youkaiUlt) g.youkaiUlt.pendingFireAt = 0;
    if (youkaiSiphonGroup) youkaiSiphonGroup.visible = false;
    // 引力奇点 + QTE：冻结隐藏，结束后带顺延恢复
    S.savedWell = null;
    if (g.gravityWell && g.gravityWell.active && now < g.gravityWell.until) {
      S.savedWell = { ...g.gravityWell, pos3D: g.gravityWell.pos3D.clone() };
    }
    if (g.gravityWell) { g.gravityWell.active = false; g.gravityWell.hoverCharge = 0; }
    if (gravityWellGroup) gravityWellGroup.visible = false;
    // 杂兵：冻结并隐藏（战斗循环在非 playing 状态下本就不推进位移与撞核判定）
    S.hiddenMinions = [];
    for (const e of g.enemies) {
      if (e === boss) continue;
      if (e.mesh.visible) { e.mesh.visible = false; S.hiddenMinions.push(e); }
    }
    // 输入与 2D 残留
    g.drawStroke = [];
    g.trail = [];
    g.isDrawing = false;
    g.liveGlyph = null;
    g.pinchActive = false;
    g.pinchArmed = false;
    g.pinchFiredThisHold = false;
    g.mouseLeftDown = false;
    g.mouseRightDown = false;
    g.fiveHold = 0;
    g.floatTexts = [];
    g.slashFx = [];
    g.lightningFx2D = [];
    g.hitstop = 0;
    g.riftAnim.active = false;
    g.riftSecondary = null;
    if (riftUniforms) { riftUniforms.uOpen.value = 0; riftUniforms.uCharge.value = 0; }
    boss.pushVel.set(0, 0, 0);
  }

  function restoreBattlefield(now, shift) {
    const g = game;
    for (const e of S.hiddenMinions) if (e.mesh) e.mesh.visible = true;
    S.hiddenMinions = [];
    if (S.savedWell) {
      const w = S.savedWell;
      w.until += shift;
      if (w.until > now + 0.5) {
        g.gravityWell = w;
        if (gravityWellGroup) { gravityWellGroup.position.copy(w.pos3D); gravityWellGroup.visible = true; }
      }
      S.savedWell = null;
    }
  }

  function applyLook(ct, now) {
    bloomPass.strength = T.bloomS(ct);
    bloomPass.radius = T.bloomR(ct);
    bloomPass.threshold = T.bloomT(ct);
    gU.uChroma.value = T.chroma(ct);
    gU.uVignette.value = T.vignette(ct);
    gU.uGlitch.value = T.glitch(ct);
    gU.uFlash.value = evalImpulse("flash");
    gU.uRadial.value = evalImpulse("radial");
    gU.uTime.value = now;
    horizonLight.color.copy(T.horizonC(ct));
    let hi = T.horizonI(ct);
    if (ct > 2.4 && ct < 5.6) hi *= 1 + 0.25 * Math.sin(now * 6.0);
    horizonLight.intensity = hi;
    coreLight.color.copy(T.coreC(ct));
    coreLight.intensity = T.coreI(ct);
    rimLight.color.copy(T.rimC(ct));
    rimLight.intensity = T.rimI(ct);
    bossLight.color.copy(T.bossLC(ct));
    bossLight.intensity = T.bossLI(ct);
    if (scene.fog) {
      scene.fog.density = T.fogD(ct);
      scene.fog.color.copy(T.fogC(ct));
    }
    if (scene.background && scene.background.isColor) scene.background.copy(T.fogC(ct));
    pylonStripMat.color.setHex(pylonPick(ct, now));
  }

  function restoreLook() {
    bloomPass.strength = BASE.bloom.s;
    bloomPass.radius = BASE.bloom.r;
    bloomPass.threshold = BASE.bloom.t;
    gradePass.enabled = false;
    gU.uChroma.value = 0; gU.uVignette.value = 0; gU.uFlash.value = 0; gU.uRadial.value = 0; gU.uGlitch.value = 0;
    impulses.flash.length = 0;
    impulses.radial.length = 0;
    coreLight.color.setHex(BASE.core.color); coreLight.intensity = BASE.core.i;
    horizonLight.color.setHex(BASE.horizon.color); horizonLight.intensity = BASE.horizon.i;
    rimLight.color.setHex(BASE.rim.color); rimLight.intensity = BASE.rim.i;
    bossLight.intensity = 0;
    if (scene.fog) { scene.fog.density = BASE.fogDensity; scene.fog.color.setHex(BASE.fogColor); }
    if (scene.background && scene.background.isColor) scene.background.setHex(BASE.bg);
    pylonStripMat.color.setHex(BASE.pylon);
    camera.fov = BASE.fov;
    camera.updateProjectionMatrix();
    camera.position.copy(BASE_CAM_POS);
    camera.lookAt(BASE_CAM_LOOK);
  }

  // 只给高清光瞳的 Canvas 绘制和纹理上传限频。镜头、粒子和语音仍逐帧更新。
  const EYE_INTERVAL = 1 / 30;
  let eyeElapsed = 0;
  let eyePhase = 0;
  let lastEyeMood = null;
  let lastEyeSpeaking = false;

  function resetEyeClock() {
    eyeElapsed = eyePhase = 0;
    lastEyeMood = null; // 每次入场首帧必须刷新，包括跳过后直接重播
  }

  function updateCutsceneEye(now, rawDt, speaking, mood) {
    const changed = mood !== lastEyeMood || speaking !== lastEyeSpeaking;
    eyeElapsed += rawDt;
    eyePhase += rawDt;
    if (!changed && eyePhase + 1e-6 < EYE_INTERVAL) return;

    youkaiBossEye.setState({ speaking, mood, hitFlash: 0, frozen: false });
    youkaiBossEye.render(now, eyeElapsed, true);
    youkaiBossTex.needsUpdate = true;
    lastEyeMood = mood;
    lastEyeSpeaking = speaking;
    eyeElapsed = 0;
    // 保留不足一个周期的余量，避免 48 Hz 下退化为 24 Hz；卡顿时不补绘旧帧。
    eyePhase = changed ? 0 : Math.max(0, eyePhase - EYE_INTERVAL) % EYE_INTERVAL;
  }

  // ---------- 公开接口 ----------
  function start(boss) {
    if (S.active || !boss) return false;
    resetEyeClock();
    const now = performance.now() * 0.001;
    S.mode = "phase2";
    S.active = true;
    S.boss = boss;
    S.ct = 0;
    S.startNow = now;
    S.bossStart.copy(boss.mesh.position);
    S.lineIdx = 0;
    S.voice = null;
    S.voiceLine = null;
    S.holdT = 0;
    S.nextHold = 0;
    S.shake = 0;
    S.holding = false;
    S.holdOff.set(0, 0, 0);
    S.lastNow = now;
    S.lastShot = null;
    S.emitB = false;
    S.emitAcc = 0;
    const YOUKAI_SHIELD_SEQS = [
      ["V", "W", "Z"],
      ["V", "Z", "W"],
      ["W", "V", "Z"],
      ["W", "Z", "V"],
      ["Z", "V", "W"],
      ["Z", "W", "V"],
    ];
    S.shieldSeq = YOUKAI_SHIELD_SEQS[Math.floor(Math.random() * YOUKAI_SHIELD_SEQS.length)];
    impulses.flash.length = 0;
    impulses.radial.length = 0;
    clearParticles();
    attachRig(boss);
    eyeMoodOverride = "shaken";
    // 过场期间一阶段贴片与新本体都用高清光瞳
    eyeUniforms.uMap.value = youkaiBossTex;
    if (boss.uniforms && boss.uniforms.uMap) boss.uniforms.uMap.value = youkaiBossTex;

    game.state = "boss_phase2_cutscene";
    game.cinematicToken += 1;
    freezeBattlefield(boss, now);
    hooks.stopBattleVoice();
    hooks.stopAllDialogueAudio();
    bgm.setDucked(true, 400);
    gU.uEco.value = isEco() ? 1 : 0;
    gradePass.enabled = true;
    setCinematicChrome(true);
    buildEvents();
    return true;
  }

  function lineVoiceBusy() {
    return S.voice && !S.voice.done;
  }

  const ULT_LOOK = {
    bloomS: makeTrack([[0, BASE.bloom.s], [0.25, 0.56], [2.1, 0.56], [2.22, 0.62], [3.15, 0.58], [4.0, BASE.bloom.s]]),
    bloomR: makeTrack([[0, BASE.bloom.r], [0.25, 0.36], [3.15, 0.36], [4.0, BASE.bloom.r]]),
    bloomT: makeTrack([[0, BASE.bloom.t], [0.25, 0.48], [3.15, 0.48], [4.0, BASE.bloom.t]]),
    chroma: makeTrack([[0, 0.005], [0.9, 0.003], [2.1, 0.004], [2.22, 0.009], [3.15, 0.004], [4.0, 0]]),
    vignette: makeTrack([[0, 0.16], [0.5, 0.42], [2.1, 0.46], [3.15, 0.35], [4.0, 0]]),
    glitch: makeTrack([[0, 0.42], [0.35, 0.0], [2.05, 0.0], [2.16, 0.55], [2.45, 0.0]]),
    horizonC: makeTrack([[0, BASE.horizon.color], [0.35, 0xff1e56], [3.15, 0x9333ea], [4.0, BASE.horizon.color]], true),
    horizonI: makeTrack([[0, BASE.horizon.i], [0.35, 3.2], [2.12, 3.4], [3.15, 2.8], [4.0, BASE.horizon.i]]),
    coreC: makeTrack([[0, BASE.core.color], [0.9, 0x1e40af], [3.15, 0x38bdf8], [4.0, BASE.core.color]], true),
    coreI: makeTrack([[0, BASE.core.i], [0.9, 2.2], [3.15, 2.4], [4.0, BASE.core.i]]),
    bossLI: makeTrack([[0, 0], [0.35, 1.15], [2.15, 1.25], [3.15, 0.85], [4.0, 0]]),
    fogC: makeTrack([[0, BASE.fogColor], [0.4, 0x0c0209], [3.15, 0x090412], [4.0, BASE.fogColor]], true),
  };

  function evalUltLook(ct, now) {
    bloomPass.strength = ULT_LOOK.bloomS(ct);
    bloomPass.radius = ULT_LOOK.bloomR(ct);
    bloomPass.threshold = ULT_LOOK.bloomT(ct);
    gU.uChroma.value = ULT_LOOK.chroma(ct);
    gU.uVignette.value = ULT_LOOK.vignette(ct);
    gU.uGlitch.value = ULT_LOOK.glitch(ct);
    gU.uFlash.value = evalImpulse("flash");
    gU.uRadial.value = evalImpulse("radial");
    gU.uTime.value = now;
    horizonLight.color.copy(ULT_LOOK.horizonC(ct));
    horizonLight.intensity = ULT_LOOK.horizonI(ct);
    coreLight.color.copy(ULT_LOOK.coreC(ct));
    coreLight.intensity = ULT_LOOK.coreI(ct);
    bossLight.color.setHex(ct >= 2.1 && ct < 3.2 ? 0xe879f9 : 0xff2a6d);
    bossLight.intensity = ULT_LOOK.bossLI(ct);
    if (scene.fog) {
      scene.fog.density = BASE.fogDensity * (ct < 3.15 ? 1.3 : 1.0);
      scene.fog.color.copy(ULT_LOOK.fogC(ct));
    }
    if (scene.background && scene.background.isColor) scene.background.copy(ULT_LOOK.fogC(ct));
    pylonStripMat.color.setHex(ct < 3.3 ? 0xff1e56 : BASE.pylon);
  }

  function evalUltCamera(ct, bp, now, rawDt) {
    let shotId = "U4";
    if (ct < 0.9) {
      shotId = "U1";
      const u = EASE.outCubic(clamp01(ct / 0.9));
      ultPush(u, cam.pos);
      cam.look.lerpVectors(BASE_CAM_LOOK, bp, u);
      cam.fov = 48 + (34 - 48) * u;
    } else if (ct < 2.1) {
      shotId = "U2";
      const u = EASE.inOutCubic(clamp01((ct - 0.9) / 1.2));
      ultAim(u, cam.pos);
      cam.look.set(CORE_POS.x, CORE_POS.y + 0.15, CORE_POS.z);
      cam.fov = 44 + (38 - 44) * u;
    } else if (ct < 3.15) {
      shotId = "U3";
      const u = EASE.outCubic(clamp01((ct - 2.1) / 1.05));
      ultSweep(u, cam.pos);
      cam.look.copy(ultLook);
      cam.fov = 54 + (58 - 54) * u;
    } else {
      shotId = "U4";
      const u = EASE.inOutCubic(clamp01((ct - 3.15) / 0.85));
      cam.pos.lerpVectors(ultWide, BASE_CAM_POS, u);
      cam.look.lerpVectors(ultLook, BASE_CAM_LOOK, u);
      cam.fov = 58 + (48 - 58) * u;
    }
    S.ultShot = shotId;
    commitCamera(now, rawDt);
  }

  function startUltimate(boss, opts = {}) {
    if (S.active || !boss || !boss.mesh) return false;
    resetEyeClock();
    const now = performance.now() * 0.001;
    S.mode = "ult";
    S.active = true;
    S.boss = boss;
    S.ct = 0;
    S.startNow = now;
    S.ultOrigPos.copy(boss.mesh.position);
    S.ultWasP2 = Boolean(boss.p2Active);
    S.ultOnImpact = typeof opts.onImpact === "function" ? opts.onImpact : null;
    S.ultFired = false;
    S.ultShot = "U1";
    S.shake = 0.28;
    S.emitB = true;
    S.emitAcc = 0;
    impulses.flash.length = 0;
    impulses.radial.length = 0;
    clearParticles();

    if (!S.ultWasP2) {
      attachRig(boss);
      swapToRig(boss, now);
    }
    eyeUniforms.uMap.value = youkaiBossTex;
    if (boss.uniforms && boss.uniforms.uMap) boss.uniforms.uMap.value = youkaiBossTex;
    setMood("humiliated_fury", now, true);
    eyeMoodOverride = "furious";
    ultReticleGroup.visible = false;
    ultBeamGroup.visible = false;
    ultBeamGroup.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), ultBeamDir.clone().normalize());
    ultSlashPlaneA.rotation.y = 0;
    ultSlashPlaneB.rotation.y = Math.PI / 2;
    dome.visible = Boolean(S.ultWasP2 && game.bossShield && game.bossShield.active);

    game.state = "boss_ult_cutscene";
    game.cinematicToken += 1;
    freezeBattlefield(boss, now);
    hooks.stopBattleVoice();
    bgm.setDucked(true, 260);
    gU.uEco.value = isEco() ? 1 : 0;
    gradePass.enabled = true;
    setCinematicChrome(true);
    audio.playUltCharge?.();
    hooks.playScriptVoice("youkai", "权限覆盖完毕——终末格式化，启动！", "youkai_ult_1");
    showSubtitle({ speaker: "YouKai", role: "youkai", text: "权限覆盖完毕——终末格式化，启动！" });
    return true;
  }

  function finishUltimate(skipped) {
    if (!S.active || S.mode !== "ult") return;
    const now = performance.now() * 0.001;
    const boss = S.boss;
    const onImpact = S.ultOnImpact;
    S.active = false;
    S.mode = "phase2";
    S.ultOnImpact = null;
    S.emitB = false;
    if (skipped) hooks.stopAllDialogueAudio();
    ultReticleGroup.visible = false;
    ultBeamGroup.visible = false;
    clearParticles();
    setCinematicChrome(false);
    restoreLook();
    eyeUniforms.uMap.value = combatTex;
    if (boss && boss.uniforms && boss.uniforms.uMap) boss.uniforms.uMap.value = combatTex;
    eyeMoodOverride = null;

    if (boss && boss.mesh) {
      boss.mesh.position.copy(S.ultOrigPos);
      boss.pushVel.set(0, 0, 0);
      if (boss.visualRoot) boss.visualRoot.position.x = 0;
      if (S.ultWasP2) {
        setMood("phase2_combat", now, true);
        dome.visible = Boolean(game.bossShield && game.bossShield.active);
        domeUniforms.uProgress.value = 1;
      } else {
        rig.visible = false;
        dome.visible = false;
        if (rig.parent) rig.parent.remove(rig);
        boss.p2Active = false;
        if (boss.discMesh) boss.discMesh.visible = true;
        if (boss.crownGroup) boss.crownGroup.visible = true;
        if (boss.yOuterGear && boss.yOuterGear.material) boss.yOuterGear.material.emissiveIntensity = 1.65;
        if (boss.yInnerGear && boss.yInnerGear.material) boss.yInnerGear.material.emissiveIntensity = 1.45;
      }
    }

    const shift = now - S.startNow;
    shiftTimers(shift);
    restoreBattlefield(now, shift);
    bgm.setDucked(false, 350);
    game.state = "playing";
    S.boss = null;
    if (onImpact && boss) onImpact(boss);
  }

  function updateUltimate(now, rawDt) {
    if (!S.active || S.mode !== "ult") return false;
    const boss = S.boss;
    if (!boss || !boss.mesh) { finishUltimate(true); return false; }

    // U3 光瀑命中瞬间 0.14s 顿帧打击感
    const dt = (S.ct >= 2.12 && S.ct < 2.26) ? rawDt * 0.25 : rawDt;
    S.ct += dt;

    // 站位平滑抬升至中轴施法位
    if (S.ct < 0.85) {
      _bp.lerpVectors(S.ultOrigPos, ULT_BOSS_POS, EASE.outCubic(clamp01(S.ct / 0.85)));
    } else if (S.ct < 3.15) {
      _bp.copy(ULT_BOSS_POS);
    } else {
      _bp.lerpVectors(ULT_BOSS_POS, S.ultOrigPos, EASE.inOutCubic(clamp01((S.ct - 3.15) / 0.85)));
    }
    boss.mesh.position.copy(_bp);
    bossLight.position.set(_bp.x, _bp.y + 1.2, _bp.z + 3.2);

    if (S.ct >= 0.9 && S.ct < 3.15 && moodName !== "ult_overdrive") {
      setMood("ult_overdrive", now);
    } else if (S.ct >= 3.15 && S.ultWasP2 && moodName !== "phase2_combat") {
      setMood("phase2_combat", now);
      eyeMoodOverride = null;
    }

    // U2 准星锁死核心
    if (S.ct >= 0.9 && S.ct < 2.12) {
      ultReticleGroup.visible = true;
      const u2 = clamp01((S.ct - 0.9) / 1.2);
      const rScale = 2.4 - (2.4 - 0.82) * EASE.outCubic(u2);
      ultReticleGroup.scale.setScalar(rScale);
      ultRetRingOuter.rotation.z = now * 3.8;
      ultRetRingInner.rotation.z = -now * 5.2;
    } else {
      ultReticleGroup.visible = false;
    }

    // U3 格式化十字光瀑爆发
    if (S.ct >= 2.12 && !S.ultFired) {
      S.ultFired = true;
      audio.playUltBeamBlast?.();
      fx.spawnShockRing3D(CORE_POS, 0xff2a6d, 13.0, 0.72);
      fx.spawnShockRing3D(CORE_POS, 0xfde047, 8.5, 0.52);
      fx.spawnParticles3D(CORE_POS, 0xff2a6d, 46, 13.5, 1.2);
      impulse("flash", 0.14, 0.28);
      impulse("radial", 0.34, 0.38);
      S.shake = 0.55;
      S.emitB = false;
      hooks.playScriptVoice("youkai", "ROOT://FORMAT_ALL —— 彻底抹除！", "youkai_ult_2");
      showSubtitle({ speaker: "YouKai", role: "youkai", text: "ROOT://FORMAT_ALL —— 彻底抹除！" });
    }
    if (S.ct >= 2.12 && S.ct < 3.45) {
      ultBeamGroup.visible = true;
      beamTravel.value = S.ct - 2.12;
      beamStrike.value = 1 - clamp01(beamTravel.value / 0.65);
      const attack = EASE.outCubic(clamp01((S.ct - 2.12) / 0.16));
      const release = 1 - EASE.inCubic(clamp01((S.ct - 3.15) / 0.30));
      const width = 1.05 + Math.sin(now * 42) * 0.14;
      const bw = (0.3 + (width - 0.3) * attack) * release;
      ultBeamGroup.scale.set(Math.max(0.02, bw), 1, Math.max(0.02, bw));
      ultBeamCore.material.opacity = 0.48 + Math.sin(now * 36) * 0.055;
      ultBeamOuter.material.opacity = 0.21 + Math.sin(now * 24) * 0.04;
    } else {
      ultBeamGroup.visible = false;
    }

    // 先完成本帧镜头，再让光瞳朝向它；反打切镜时不沿用上一帧的朝向。
    evalUltCamera(S.ct, _bp, now, rawDt);
    updateRig(boss, now, rawDt);
    updateCutsceneEye(now, rawDt, true, S.ct >= 2.12 ? "smirk" : "furious");

    if (S.emitB && S.ct < 2.05) {
      S.emitAcc += rawDt * 70;
      const n = Math.floor(S.emitAcc);
      if (n > 0) { emitSpiralB(n); S.emitAcc -= n; }
    }
    updateParticles(rawDt, _bp);

    evalUltLook(S.ct, now);

    if (S.ct >= ULT_TOTAL_SEC - 1e-3) finishUltimate(false);
    return true;
  }

  function update(now, rawDt) {
    if (!S.active) return false;
    if (S.mode === "ult") return updateUltimate(now, rawDt);
    const boss = S.boss;
    if (!boss || !boss.mesh) { finish(true); return false; }

    // 1. 时间推进（镜头边界处等待上一句语音说完）
    let dt = rawDt;
    const hp = HOLD_POINTS[S.nextHold];
    if (hp !== undefined && S.ct + dt >= hp) {
      if (lineVoiceBusy() && S.holdT < HOLD_MAX_SEC) {
        S.holdT += rawDt;
        S.holding = true;
        dt = Math.max(0, hp - S.ct - 1e-4);
      } else {
        S.nextHold += 1;
        S.holdT = 0;
        S.holding = false;
      }
    } else {
      S.holding = false;
    }
    S.ct += dt;

    // 2. 事件
    for (const ev of S.events) {
      if (!ev.done && S.ct >= ev.t) {
        ev.done = true;
        try { ev.fn(); } catch (err) { console.warn("[p2 cutscene event]", err); }
      }
    }

    // 3. 台词
    const line = YOUKAI_PHASE2_LINES[S.lineIdx];
    if (line && S.ct >= line.startSec && !lineVoiceBusy()) {
      S.lineIdx += 1;
      S.voiceLine = line;
      S.voice = hooks.playScriptVoice(line.role, line.text, line.clip);
      S.subtitleHideAt = 0;
      showSubtitle(line);
    }
    if (S.voiceLine && S.voice && S.voice.done) {
      if (!S.subtitleHideAt) S.subtitleHideAt = now + 0.45;
      if (now >= S.subtitleHideAt) { hideSubtitle(); S.voiceLine = null; S.subtitleHideAt = 0; }
    }

    // 4. Boss 位置 + 本体表演
    bossPosAt(S.ct, _bp);
    boss.mesh.position.copy(_bp);
    bossLight.position.set(_bp.x, _bp.y + 1.2, _bp.z + 3.2);
    evalCamera(S.ct, _bp, now, rawDt);
    if (rig.visible) updateRig(boss, now, rawDt);
    else if (boss.visualRoot) {
      boss.visualRoot.lookAt(camera.position);
      // 0–0.85s 一阶段贴片受创停顿：齿轮刹停打滑 + 贴片高频抖动
      boss.visualRoot.position.x = Math.sin(now * 170) * 0.08;
      if (boss.yOuterGear) boss.yOuterGear.rotation.z += -0.4 * rawDt;
    }
    if (rig.visible && boss.visualRoot) boss.visualRoot.position.x = 0;
    if (dome.visible) domeUniforms.uProgress.value = clamp01((S.ct - 17.5) / 0.9);

    const speakingYoukai = Boolean(S.voiceLine && S.voiceLine.role === "youkai" && S.voice && !S.voice.done);
    updateCutsceneEye(now, rawDt, speakingYoukai, eyeMoodOverride || "smirk");

    // 5. 粒子
    if (S.emitB) {
      S.emitAcc += rawDt * (140 / 1.6);
      const n = Math.floor(S.emitAcc);
      if (n > 0) { emitSpiralB(n); S.emitAcc -= n; }
    }
    updateParticles(rawDt, _bp);

    // 6. 灯光与后处理
    applyLook(S.ct, now);

    if (S.ct >= TOTAL_SEC - 1e-3) finish(false);
    return true;
  }

  function finish(skipped) {
    if (!S.active) return;
    const now = performance.now() * 0.001;
    const boss = S.boss;
    S.active = false;
    if (skipped) {
      hooks.stopAllDialogueAudio();
      hooks.stopBattleVoice();
    }
    S.voice = null;
    S.voiceLine = null;
    clearParticles();
    setCinematicChrome(false);
    restoreLook();
    eyeUniforms.uMap.value = combatTex;
    if (boss && boss.uniforms && boss.uniforms.uMap) boss.uniforms.uMap.value = combatTex;

    if (boss && boss.mesh) {
      if (!rig.visible) swapToRig(boss, now);
      rigState.popT = 1;
      boss.mesh.position.copy(P_FINAL);
      boss.pushVel.set(0, 0, 0);
      if (boss.visualRoot) boss.visualRoot.position.x = 0;
      setMood("phase2_combat", now, true);
      eyeMoodOverride = null;
      dome.visible = true;
      domeUniforms.uProgress.value = 1;
    }

    const shift = now - S.startNow;
    shiftTimers(shift);
    restoreBattlefield(now, shift);
    if (game.youkaiSkill) {
      game.youkaiSkill.telegraph = null;
      if (game.youkaiSkill.siphon) game.youkaiSkill.siphon.active = false;
      game.youkaiSkill.nextAt = Math.max(game.youkaiSkill.nextAt || 0, now + 5.2);
    }
    // 展开 90% 加密绝对护盾并立即启动二阶段终末蓄力（Fairy 0.85s 后破译出 3 步符文序列）
    game.bossShield = { active: true, decrypted: false, decryptAt: now + 0.85, seq: S.shieldSeq, step: 0, brokenUntil: 0 };
    if (game.youkaiUlt) {
      game.youkaiUlt.phase2Rush = true;
      game.youkaiUlt.rushElapsed = 0;
      game.youkaiUlt.rushDur = 8.0;
      game.youkaiUlt.cooldownUntil = 0;
      game.youkaiUlt.charge = 0;
      game.youkaiUlt.pendingFireAt = 0;
    }
    game.state = "playing";
    bgm.setDucked(false, 400);
    hooks.showBanner("🔐 YOUKAI 展开 90% 绝对盾并启动终末蓄力！", "立即按 Fairy 破译的 3 步符文序列破盾打断！", 2.8);
    hooks.appendAgentLog("🔐 YouKai 展开【90% 加密绝对盾】并开始终末格式化蓄力！请迅速破盾打断！", "tool");
    S.boss = null;
  }

  function skip() {
    if (!S.active) return;
    if (S.mode === "ult") finishUltimate(true);
    else finish(true);
  }

  // 二阶段常态战斗中每帧调用（战斗循环 boss 分支内，齿轮赋值之后）
  function updateCombatRig(boss, now, dt) {
    if (!boss || !boss.p2Active || S.active) return;
    if (rig.parent !== boss.mesh) return;
    if (moodName !== "phase2_combat") setMood("phase2_combat", now);
    if (eyeUniforms.uMap.value !== combatTex) eyeUniforms.uMap.value = combatTex;
    updateRig(boss, now, dt);
    if (boss.shieldRing) boss.shieldRing.visible = false;
    dome.visible = Boolean(game.bossShield && game.bossShield.active);
    domeUniforms.uProgress.value = 1;
  }

  // 战败坠落演出时让本体一并熄灭垂落
  function onBossDying(boss, dimProg, now, dt) {
    if (!boss || !boss.p2Active || rig.parent !== boss.mesh) return;
    rigState.dieT = clamp01(dimProg);
    dome.visible = false;
    updateRig(boss, now, dt);
  }

  // R 重开 / 结局重玩：无条件彻底复位
  function reset() {
    if (S.active) {
      S.active = false;
      hooks.stopAllDialogueAudio();
    }
    S.mode = "phase2";
    S.boss = null;
    S.ultOnImpact = null;
    S.hiddenMinions = [];
    S.savedWell = null;
    clearParticles();
    setCinematicChrome(false);
    restoreLook();
    ultReticleGroup.visible = false;
    ultBeamGroup.visible = false;
    if (rig.parent) rig.parent.remove(rig);
    rig.visible = false;
    dome.visible = false;
    rigState.dieT = 0;
    eyeUniforms.uMap.value = combatTex;
    moodName = "phase2_combat";
    eyeMoodOverride = null;
  }

  // 启动时预编译过场用到的全部着色器，避免半血触发瞬间首次编译造成卡顿
  function warmup(renderer) {
    if (!renderer || typeof renderer.compile !== "function") return;
    const prevParent = rig.parent;
    const toScreen = composer.renderToScreen;
    const beamVisible = ultBeamGroup.visible;
    const gradeEnabled = gradePass.enabled;
    try {
      scene.add(rig);
      rig.visible = true;
      dome.visible = true;
      points.visible = true;
      // compile() alone leaves texture upload, framebuffer allocation and the
      // first bloom / grade draws on the first impact. Prime them behind the title.
      rig.position.copy(ULT_BOSS_POS);
      ultBeamGroup.visible = true;
      renderer.compile(scene, camera);
      composer.renderToScreen = false;
      gradePass.enabled = true;
      gU.uEco.value = isEco() ? 1 : 0;
      composer.render(0);
    } catch (err) {
      console.warn("[p2 cutscene warmup]", err);
    } finally {
      composer.renderToScreen = toScreen;
      gradePass.enabled = gradeEnabled;
      ultBeamGroup.visible = beamVisible;
      rig.position.set(0, 0, 0);
      rig.visible = false;
      dome.visible = false;
      points.visible = false;
      scene.remove(rig);
      if (prevParent && prevParent !== scene) prevParent.add(rig);
    }
  }

  return {
    start,
    startUltimate,
    update,
    skip,
    reset,
    warmup,
    debugInfo: () => ({ shot: S.active ? (S.mode === "ult" ? S.ultShot : (S.lastShot ? S.lastShot.id : null)) : null, ct: S.active ? +S.ct.toFixed(2) : null }),
    updateCombatRig,
    onBossDying,
    isActive: () => S.active,
  };
}
