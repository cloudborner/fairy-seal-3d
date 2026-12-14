import * as THREE from "three";

// One world-space deck pass replaces the pulse meshes, texture layer and grid lines.
const deckVert = `
  varying vec2 vFloor;
  varying vec2 vUv;
  void main() {
    vFloor = (modelMatrix * vec4(position, 1.0)).xz;
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;
const deckFrag = `
  varying vec2 vFloor;
  varying vec2 vUv;
  uniform sampler2D uMap;
  uniform float uTime, uPressure, uCast;
  uniform vec3 uColor;
  float line(float d, float width, float pixel) {
    return (1.0 - smoothstep(width, width + pixel, d)) * min(1.0, (width * 2.0) / pixel);
  }
  void main() {
    vec2 p = vec2(abs(vFloor.x), vFloor.y);
    vec2 px = max(fwidth(vFloor), vec2(0.001));
    vec2 spacing = vec2(2.1, 4.0);
    vec2 d = abs(fract(p / spacing + 0.5) - 0.5) * spacing;
    float grid = max(line(d.x, 0.012, px.x), line(d.y, 0.021, px.y));
    float rail = min(abs(p.x-8.4), abs(p.x-14.7));
    float rim = line(rail, 0.028, px.x);
    float edge = 1.0 - smoothstep(16.0, 19.0, p.x);
    float depth = smoothstep(-34.0, -13.0, p.y) * (1.0-smoothstep(10.0,14.0,p.y));
    float lane = abs(p.x - 6.3);
    float tick = line(lane, 0.116, px.x) * (1.0 - smoothstep(0.14,0.17+px.y,d.y));
    float wave = abs(fract((p.y - uTime * 5.0) / 9.0) - 0.5) * 9.0;
    float pulse = line(wave, 0.046, px.y) + 0.18 * max(0.0, 1.0-wave*1.8);
    vec3 cool = mix(vec3(0.026,0.56,0.94), vec3(0.95,0.045,0.26), uPressure);
    vec3 amber = mix(vec3(0.97,0.56,0.09),vec3(1.0,0.22,0.08),uPressure);
    float r = length(vec2(vFloor.x, p.y - 7.6));
    float sweep = 1.0 - smoothstep(0.0,0.82,abs(r - 19.0*(1.0-uCast)));
    vec3 col = texture2D(uMap,vUv).rgb * vec3(0.11,0.22,0.36);
    col += cool * (grid * 0.33 + pulse * 0.23 + tick * 0.55 + 0.026);
    col += amber * (rim * 0.56 + 0.085 / (1.0 + rail*rail*6.0));
    col += uColor * sweep * uCast * (0.23 + 0.72*grid);
    gl_FragColor = vec4(col, edge * depth);
  }`;

const sphereVert = `
  varying vec3 vNormalView, vView, vLocal;
  void main() {
    vec4 view = modelViewMatrix * vec4(position, 1.0);
    vView = -view.xyz;
    vNormalView = normalMatrix * normal;
    vLocal = position;
    gl_Position = projectionMatrix * view;
  }`;
const sphereFrag = `
  varying vec3 vNormalView, vView, vLocal;
  uniform float uTime, uShield, uHit, uCast;
  uniform vec3 uColor;
  void main() {
    vec3 p = normalize(vLocal);
    float facing = clamp(dot(normalize(vNormalView), normalize(vView)), 0.0, 1.0);
    float rim = 1.0 - facing;
    #ifdef DOME
      // A hex lattice projected from the front stays aligned with the defence node.
      vec2 q = p.xy * 5.4;
      vec2 cell = vec2(1.0,1.73205);
      vec2 a = mod(q+cell*0.5,cell)-cell*0.5;
      vec2 b = mod(q,cell)-cell*0.5;
      vec2 h = abs(dot(a,a)<dot(b,b) ? a : b);
      float sd = max(h.x, dot(h,vec2(0.5,0.866025)));
      float seam = smoothstep(0.46,0.495,sd);
      float ripple = uHit * (1.0-smoothstep(0.01,0.15,abs(length(p.xy)-1.1*(1.0-uHit))));
      float energy = 0.016 + seam*(0.105+0.22*rim) + 0.39*rim*rim + ripple*0.38;
      gl_FragColor = vec4(mix(vec3(0.03,0.94,0.65), vec3(0.8,1.0,0.9), ripple), energy*uShield);
    #else
      float facet = 0.5+0.5*dot(normalize(vNormalView),vec3(-0.48,0.60,0.63));
      float band = 1.0-smoothstep(0.0,0.085,abs(p.y-0.68*sin(uTime*1.75)));
      vec3 tint = mix(vec3(0.025,0.55,0.97), uColor, uCast);
      vec3 col = tint * (0.11+0.36*facet+0.54*rim+0.24*band);
      col += vec3(0.58,0.78,0.88)*pow(facing,18.0);
      gl_FragColor = vec4(col,1.0);
    #endif
  }`;

export function createBattleLook(map) {
  const uniforms = {
    uTime: {value:0}, uPressure: {value:0}, uShield: {value:0}, uHit: {value:0},
    uCast: {value:0}, uColor: {value:new THREE.Color()}, uMap: {value:map},
  };
  const overlay = { transparent:true, blending:THREE.AdditiveBlending, depthWrite:false };
  const deck = new THREE.ShaderMaterial({ uniforms, vertexShader:deckVert, fragmentShader:deckFrag, ...overlay });
  const core = new THREE.ShaderMaterial({ uniforms, vertexShader:sphereVert, fragmentShader:sphereFrag });
  const shield = new THREE.ShaderMaterial({ uniforms, vertexShader:sphereVert, fragmentShader:sphereFrag, ...overlay, defines:{DOME:1} });
  const colors = { V:0x70eaff, Z:0xff7024, W:0xffd251, O:0x3bffb6 };
  const cold = new THREE.Color(0x38bdf8);
  const hot = new THREE.Color(0xff275b);
  let shieldValue = 0;
  function reset() {
    shieldValue = uniforms.uPressure.value = uniforms.uShield.value = uniforms.uCast.value = uniforms.uHit.value = 0;
  }
  function cast(glyph) {
    uniforms.uColor.value.setHex(colors[glyph] ?? 0x38bdf8);
    uniforms.uCast.value = 1;
  }
  function update(game, now, dt, arch, halo) {
    uniforms.uTime.value = now;
    const pressure = game.isFinalBossFight ? (game.enemies.some(e => e.p2Active) ? 1 : 0.78)
      : Math.min(0.63, Math.max(0, game.enemies.length - 3) * 0.09);
    uniforms.uPressure.value += (pressure - uniforms.uPressure.value) * (1-Math.exp(-dt*2.2));
    arch.color.copy(cold).lerp(hot,uniforms.uPressure.value);
    uniforms.uCast.value = Math.max(0, uniforms.uCast.value - dt * 1.65);
    halo.color.copy(cold).lerp(uniforms.uColor.value,uniforms.uCast.value);
    uniforms.uHit.value = game.shield < shieldValue - 0.1 ? 1 : Math.max(0, uniforms.uHit.value - dt * 2.8);
    shieldValue = game.shield;
    const target = game.shield > 0.5 || uniforms.uHit.value > 0.05 ? 1 : 0;
    uniforms.uShield.value += (target-uniforms.uShield.value) * (1-Math.exp(-dt*10));
    return uniforms.uShield.value > 0.002;
  }
  return { deck, core, shield, reset, cast, update };
}
