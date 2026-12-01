// 几何判定(纯函数,渲染与逻辑共用)
//
// 环的角度 theta 为连续值(弧度,逆时针为正)。缺口中心方向 = worldAngle(gl) + theta。
// 每个环有两个卡扣,位于缺口两侧(gl+1 与 gl+3),方向相反,随环一起转动。
// 卡扣只会与相邻格子里的环发生作用。

export const HALF_PI = Math.PI / 2;
export const DIR_VEC = [
  [0, 1],
  [1, 0],
  [0, -1],
  [-1, 0],
];

// 方向 d(0 上 1 右 2 下 3 左)对应的屏幕角度,顺时针编号
export const worldAngle = (d) => HALF_PI - d * HALF_PI;

const TWO_PI = Math.PI * 2;
export function angDiff(a, b) {
  let d = (a - b) % TWO_PI;
  if (d > Math.PI) d -= TWO_PI;
  if (d < -Math.PI) d += TWO_PI;
  return Math.abs(d);
}

// 环 J 的两个卡扣的世界角度:位于缺口两侧(正交方向),随环转动。
export function claspAngles(J) {
  return [worldAngle((J.gl + 1) % 4) + J.theta, worldAngle((J.gl + 3) % 4) + J.theta];
}

// 卡扣 J 对环 K 的作用:
// 'caught' 卡在环身上(碰到身体但不在缺口处);'threaded' 穿过缺口(对准);'none' 没有接触。
// geo: { R, T, L, th, gap } 半径、粗细、卡扣长度、卡扣粗细、缺口角度(弧度)
export function claspEffect(J, K, geo) {
  const dx = J.x - K.x;
  const dy = J.y - K.y;
  if (Math.abs(dx) + Math.abs(dy) !== 1) return 'none';
  const gapK = worldAngle(K.gl) + K.theta;
  const reach = geo.T + geo.th;
  let best = 'none';
  for (const phi of claspAngles(J)) {
    for (let s = 0; s <= 6; s++) {
      const rho = geo.R + (geo.L * s) / 6;
      // 卡扣上一点相对 K 圆心的位置
      const qx = dx + rho * Math.cos(phi);
      const qy = dy + rho * Math.sin(phi);
      const dist = Math.hypot(qx, qy);
      if (Math.abs(dist - geo.R) >= reach) continue;
      const alpha = Math.atan2(qy, qx);
      if (angDiff(alpha, gapK) > geo.gap / 2) return 'caught';
      best = 'threaded';
    }
  }
  return best;
}

// 所有卡住 K 的环的 id 集合
export function caughtIds(K, rings, geo) {
  const s = new Set();
  for (const J of rings) {
    if (J.id === K.id) continue;
    if (claspEffect(J, K, geo) === 'caught') s.add(J.id);
  }
  return s;
}

// 环 K 是否可以消除:有卡扣穿过缺口(对准),且没有任何卡扣卡住它
export function canBreak(K, rings, geo) {
  if (K.gone) return false;
  let threaded = false;
  for (const J of rings) {
    if (J.id === K.id) continue;
    const e = claspEffect(J, K, geo);
    if (e === 'caught') return false;
    if (e === 'threaded') threaded = true;
  }
  return threaded;
}

// K 从当前角度转到 theta1。途中对准卡扣立即返回 broke=true(环解开,停在对准处)。
// 卡住判定看的是"整条路径都被卡"而不是瞬时接触:中途瞬时碰到别的卡扣、
// 但终点没有新增被卡,视为滑过(连续拖动时可挤过);终点被卡则停在最后一个自由角度。
export function sweep(K, rings, geo, theta1, step) {
  const dir = theta1 >= K.theta ? 1 : -1;
  const startCaught = caughtIds(K, rings, geo);
  const endCaught = caughtIds({ ...K, theta: theta1 }, rings, geo);
  const blockedAtEnd = [...endCaught].some((id) => !startCaught.has(id));
  let theta = K.theta;
  let lastFree = K.theta;
  while (dir * (theta1 - theta) > 1e-9) {
    const next = dir * (theta1 - theta) < step ? theta1 : theta + dir * step;
    const probe = { ...K, theta: next };
    theta = next;
    if (canBreak(probe, rings, geo)) return { ok: true, theta, broke: true };
    if (!blockedAtEnd) lastFree = theta;
    else {
      const c = caughtIds(probe, rings, geo);
      if (c.size > startCaught.size) return { ok: false, theta: lastFree, broke: false };
      lastFree = theta;
    }
  }
  if (blockedAtEnd) return { ok: false, theta: lastFree, broke: false };
  return { ok: true, theta, broke: false };
}
