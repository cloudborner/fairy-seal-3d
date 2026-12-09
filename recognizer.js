/**
 * 剑指手势分类器 + 混合几何/$1 单笔画符文识别器（专为 V / Z / W / ○ 优化，极高容错、零混淆）。
 */

export const HAND_STATE = {
  NONE: "NONE",
  ATTACK: "ATTACK", // 仅伸出食指（纯普通攻击与 QTE 核心指向，绝不触发画符！）
  SEAL: "SEAL",     // 双指剑指（食指+中指伸直，起手进入画符模式画 V/Z/W，绝不触发普攻！）
  SWORD: "SEAL",    // 向后兼容别名（指向 SEAL）
  PINCH: "PINCH",   // 拇指 + 食指捏合（满 SP 平移撕裂空间大招 / Boss 战沿金线拉 QTE）
  FIVE: "FIVE",     // 伸出五指张开手掌（纯六棱护盾，绝不触发普攻与画符！）
  OPEN: "OPEN",     // 握拳/放松手型（结束画符结算符文，不误触护盾或普攻）
};

function dist2(a, b) {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

function isFingerExtended(lm, tip, pip, mcp, wrist) {
  const dTip = dist2(lm[tip], wrist);
  const dPip = dist2(lm[pip], wrist);
  const dMcp = dist2(lm[mcp], wrist);
  return dTip > dMcp * 1.28 && (dTip > dPip * 1.10 || lm[tip].y < lm[pip].y - 0.016);
}

function isFingerCurled(lm, tip, pip, mcp, wrist) {
  const dTip = dist2(lm[tip], wrist);
  const dPip = dist2(lm[pip], wrist);
  return !isFingerExtended(lm, tip, pip, mcp, wrist) || dTip < dPip * 1.15 || lm[tip].y > lm[pip].y - 0.012;
}

/**
 * 基于 MediaPipe 21 点分类单手手势（距离+角度双判定，抗倾斜与纵深透视畸变）：
 * - PINCH: 拇指尖(4) 与 食指尖(8) 紧捏（用于满 SP 平移撕裂空间大招 / YouKai QTE）
 * - FIVE: 五指张开（纯六棱护盾）
 * - SEAL: 双指剑指/比耶（食指+中指伸直，无名指+小指收起 -> 进入结印画符）
 * - ATTACK: 仅单根食指伸出（中指/无名指/小指收起 -> 纯普通攻击）
 * - OPEN: 握拳/放松（收笔结算符文）
 */
export function classifyHand21(lm, opts = {}) {
  if (!lm || lm.length < 21) return { state: HAND_STATE.NONE, x: 0.5, y: 0.5 };

  const wrist = lm[0];
  const midMcp = lm[9];
  const palmScale = Math.max(0.055, dist2(wrist, midMcp));

  const pinchDist = dist2(lm[4], lm[8]) / palmScale;
  const idxExt = isFingerExtended(lm, 8, 6, 5, wrist);
  const midExt = isFingerExtended(lm, 12, 10, 9, wrist);
  const ringExt = isFingerExtended(lm, 16, 14, 13, wrist);
  const pinkyExt = isFingerExtended(lm, 20, 18, 17, wrist);

  const midCurled = isFingerCurled(lm, 12, 10, 9, wrist);
  const ringCurled = isFingerCurled(lm, 16, 14, 13, wrist);
  const pinkyCurled = isFingerCurled(lm, 20, 18, 17, wrist);

  const thumbOut = dist2(lm[4], lm[17]) / palmScale > 0.68 && dist2(lm[4], lm[9]) / palmScale > 0.36;

  // 1. 单手捏指（拇指+食指靠近捏合；SP 满格及持续拖拽期间自动放宽阈值，同时严格隔离五指/握拳/单指放松）
  const dThumbToIdxTip = dist2(lm[4], lm[8]);
  const dThumbToIdxPip = Math.max(0.001, dist2(lm[4], lm[6]));
  const dThumbToIdxMcp = Math.max(0.001, dist2(lm[4], lm[5]));
  const notFist = dist2(lm[8], wrist) > dist2(lm[5], wrist) * 1.06;
  const thumbAimedAtTip = (dThumbToIdxTip <= dThumbToIdxPip * 1.48 && dThumbToIdxTip <= dThumbToIdxMcp * 1.18) || pinchDist < 0.28;
  const pinchThresh = opts.pinchActive ? 0.56 : (opts.spFull ? 0.44 : 0.36);
  const isFivePose = idxExt && midExt && ringExt && pinkyExt && thumbOut && pinchDist > 0.38;
  if (pinchDist < pinchThresh && notFist && thumbAimedAtTip && !isFivePose) {
    return {
      state: HAND_STATE.PINCH,
      x: 1.0 - (lm[4].x + lm[8].x) * 0.5,
      y: (lm[4].y + lm[8].y) * 0.5,
      palmScale,
    };
  }

  // 2. 伸出五指张开手掌 -> 专属释放六棱护盾
  if (isFivePose) {
    return {
      state: HAND_STATE.FIVE,
      x: 1.0 - lm[9].x,
      y: lm[9].y,
      palmScale,
    };
  }

  // 3. 双指剑指（食指 + 中指伸出，无名指与小指收起；并拢或微张均认可）-> 结印画符模式
  if (idxExt && midExt && ringCurled && pinkyCurled) {
    const px = (lm[8].x + lm[12].x) * 0.5;
    const py = (lm[8].y + lm[12].y) * 0.5;
    return {
      state: HAND_STATE.SEAL,
      x: 1.0 - px,
      y: py,
      palmScale,
    };
  }

  // 4. 仅伸出单根食指（中指、无名指、小指收起）-> 专属普通攻击模式
  if (idxExt && midCurled && ringCurled && pinkyCurled) {
    return {
      state: HAND_STATE.ATTACK,
      x: 1.0 - lm[8].x,
      y: lm[8].y,
      palmScale,
    };
  }

  // 5. 握拳/放松过渡手型 -> 收笔结算符文
  return {
    state: HAND_STATE.OPEN,
    x: 1.0 - lm[8].x,
    y: lm[8].y,
    palmScale,
  };
}

// ==================== 混合几何 + $1 模板画符识别器（V / Z / W / O） ====================

function pathLength(pts) {
  let d = 0;
  for (let i = 1; i < pts.length; i++) d += dist2(pts[i - 1], pts[i]);
  return d;
}

function resample(points, n = 48) {
  const pts = points.map((p) => ({ x: p.x, y: p.y }));
  const I = pathLength(pts) / (n - 1);
  if (I < 1e-6) return pts;
  let D = 0;
  const out = [pts[0]];
  for (let i = 1; i < pts.length; i++) {
    const d = dist2(pts[i - 1], pts[i]);
    if (D + d >= I) {
      const qx = pts[i - 1].x + ((I - D) / d) * (pts[i].x - pts[i - 1].x);
      const qy = pts[i - 1].y + ((I - D) / d) * (pts[i].y - pts[i - 1].y);
      const q = { x: qx, y: qy };
      out.push(q);
      pts.splice(i, 0, q);
      D = 0;
    } else {
      D += d;
    }
  }
  while (out.length < n) out.push({ ...pts[pts.length - 1] });
  return out;
}

function boundingBox(pts) {
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const p of pts) {
    if (p.x < minX) minX = p.x;
    if (p.x > maxX) maxX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.y > maxY) maxY = p.y;
  }
  return { minX, maxX, minY, maxY, w: Math.max(1, maxX - minX), h: Math.max(1, maxY - minY) };
}

function normalizeUnit(pts) {
  const b = boundingBox(pts);
  const scale = Math.max(b.w, b.h, 1);
  const cx = (b.minX + b.maxX) * 0.5;
  const cy = (b.minY + b.maxY) * 0.5;
  return pts.map((p) => ({ x: (p.x - cx) / scale, y: (p.y - cy) / scale }));
}

function pathDistance(a, b) {
  let d = 0;
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) d += dist2(a[i], b[i]);
  return d / n;
}

function makeCircleTemplate(cw = true, startAngle = -Math.PI / 2) {
  const pts = [];
  const dir = cw ? 1 : -1;
  for (let i = 0; i <= 40; i++) {
    const a = startAngle + dir * (i / 40) * Math.PI * 2;
    pts.push({ x: Math.cos(a), y: Math.sin(a) });
  }
  return normalizeUnit(resample(pts, 48));
}

function makePolyTemplate(verts) {
  return normalizeUnit(resample(verts.map(([x, y]) => ({ x, y })), 48));
}

// 预构建正反向多变体模板（支持从左到右、从右到左、顺逆时针）
const TEMPLATES = [
  // V（下勾 + 左右反向）
  { name: "V", pts: makePolyTemplate([[0, 0], [0.5, 1.0], [1.0, 0]]) },
  { name: "V", pts: makePolyTemplate([[1.0, 0], [0.5, 1.0], [0, 0]]) },
  { name: "V", pts: makePolyTemplate([[0, 0], [0.45, 1.0], [1.0, 0.1]]) },
  // Z（正 Z + 镜像 Z + 左手自下而上反笔顺）
  { name: "Z", pts: makePolyTemplate([[0, 0], [1.0, 0], [0, 1.0], [1.0, 1.0]]) },
  { name: "Z", pts: makePolyTemplate([[0, 0.05], [1.0, 0], [0.05, 0.95], [1.0, 1.0]]) },
  { name: "Z", pts: makePolyTemplate([[1.0, 0], [0, 0], [1.0, 1.0], [0, 1.0]]) },
  { name: "Z", pts: makePolyTemplate([[1.0, 1.0], [0, 1.0], [1.0, 0], [0, 0]]) },
  // W（标准 W + 反向 W）
  { name: "W", pts: makePolyTemplate([[0, 0], [0.25, 1.0], [0.5, 0.35], [0.75, 1.0], [1.0, 0]]) },
  { name: "W", pts: makePolyTemplate([[0, 0], [0.25, 1.0], [0.5, 0.15], [0.75, 1.0], [1.0, 0]]) },
  { name: "W", pts: makePolyTemplate([[1.0, 0], [0.75, 1.0], [0.5, 0.35], [0.25, 1.0], [0, 0]]) },
  { name: "W", pts: makePolyTemplate([[1.0, 0], [0.75, 1.0], [0.5, 0.15], [0.25, 1.0], [0, 0]]) },
  // O（顺/逆时针 + 4 起点）
  { name: "O", pts: makeCircleTemplate(true, -Math.PI / 2) },
  { name: "O", pts: makeCircleTemplate(false, -Math.PI / 2) },
  { name: "O", pts: makeCircleTemplate(true, 0) },
  { name: "O", pts: makeCircleTemplate(false, 0) },
  { name: "O", pts: makeCircleTemplate(true, Math.PI / 2) },
  { name: "O", pts: makeCircleTemplate(false, Math.PI / 2) },
  { name: "O", pts: makeCircleTemplate(true, Math.PI) },
  { name: "O", pts: makeCircleTemplate(false, Math.PI) },
];

/**
 * 识别一段屏幕点列（[{x, y}, ...]）属于 V / Z / W / O 中的哪一个。
 * 返回 { glyph: "V"|"Z"|"W"|"O"|null, score: 0..1 }
 */
export function recognizeGlyph(rawPoints, allowCircle = true) {
  if (!rawPoints || rawPoints.length < 8) return { glyph: null, score: 0 };
  const totalLen = pathLength(rawPoints);
  if (totalLen < 120) return { glyph: null, score: 0 };

  const b = boundingBox(rawPoints);
  const diag = Math.hypot(b.w, b.h);
  if (diag < 70) return { glyph: null, score: 0 };

  const startEndDist = dist2(rawPoints[0], rawPoints[rawPoints.length - 1]);
  const closureRatio = startEndDist / Math.max(1, diag);

  // 1. 强特征优先判断闭合圆（○，仅鼠标模式保留兼容，手势模式改用伸出五指释放护盾）
  const sampled = resample(rawPoints, 48);
  const norm = normalizeUnit(sampled);
  if (allowCircle && closureRatio < 0.36 && totalLen > diag * 2.15 && b.w / b.h > 0.45 && b.w / b.h < 2.2) {
    let meanR = 0;
    const rs = norm.map((p) => {
      const r = Math.hypot(p.x, p.y);
      meanR += r;
      return r;
    });
    meanR /= rs.length;
    const stdR = Math.sqrt(rs.reduce((acc, r) => acc + (r - meanR) ** 2, 0) / rs.length);
    if (stdR / Math.max(0.01, meanR) < 0.30) {
      return { glyph: "O", score: Math.min(0.99, 1.0 - stdR) };
    }
  }

  // 2. $1 多模板匹配（V / Z / W / 可选 O）
  let bestName = null;
  let bestDist = Infinity;
  for (const tpl of TEMPLATES) {
    if (!allowCircle && tpl.name === "O") continue;
    const d = pathDistance(norm, tpl.pts);
    if (d < bestDist) {
      bestDist = d;
      bestName = tpl.name;
    }
  }
  const score = Math.max(0, 1.0 - bestDist / 0.55);

  // 防直线误判：首尾距离几乎等于路径总长时视为普通剑指划切，不触发符文
  if (totalLen / Math.max(1, startEndDist) < 1.28) {
    return { glyph: null, score: 0 };
  }

  // 防止未闭合的 V/W 误认成 O
  if (bestName === "O" && closureRatio > 0.48) {
    return { glyph: null, score: 0 };
  }

  if (score >= 0.44) {
    return { glyph: bestName, score };
  }
  return { glyph: null, score };
}
