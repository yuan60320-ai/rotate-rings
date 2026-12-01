// 几何判定(纯函数,渲染与逻辑共用)
//
// 模型(复刻 解环.mp4):
// - 环心固定在网格点,theta 连续可拖(逆时针为正);缺口朝向 = worldAngle(gl) + theta。
// - 卡扣属于"持有环",骑在持有环缺口两侧端头(±gap/2),随持有环转动。
// - 卡扣压住"目标环"的弧身:目标环缺口没对准卡扣时,卡扣所在方向的目标环弧身被压住;
//   目标环把缺口转到卡扣方向(卡扣进入缺口)即"对准",此时目标环不再被该卡扣卡住。
// - 连接关系由 layout.clasps 显式给出(holder → target),不做自动邻接推断。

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

// 持有环的卡扣初始世界角度:朝向目标环(holder→target 圆心连线方向);
// 随持有环转动(theta 加在其上)。卡扣只有一个朝向。
export function claspAngleTo(holder, target) {
  const a = Math.atan2(target.y - holder.y, target.x - holder.x);
  return a + holder.theta;
}

// 卡扣(holder→target)对目标环 target 当前状态的作用:
// 'caught'   卡住(卡扣压在 target 的弧身上,缺口没对准)
// 'threaded' 对准(卡扣正处 target 的缺口里,不再压弧)
// 'none'     持有环已把卡扣转离 target(不接触)
export function claspEffect(holder, target, geo) {
  if (!holder || !target) return 'none';
  const phi = claspAngleTo(holder, target);
  // 卡扣尖端最远可及位置:持有环半径 + 卡扣长
  const reach = geo.R + geo.L;
  const tipX = holder.x + reach * Math.cos(phi);
  const tipY = holder.y + reach * Math.sin(phi);
  // 接触判定:卡扣尖端落在目标环弧带附近(圆心距 ≈ 环半径 ± 容差)
  const d = Math.hypot(tipX - target.x, tipY - target.y);
  const tol = geo.T + geo.L * 0.6;
  if (Math.abs(d - geo.R) > tol) return 'none';
  // 卡扣相对 target 圆心的方向
  const alpha = Math.atan2(holder.y - target.y, holder.x - target.x);
  const gapT = worldAngle(target.gl) + target.theta;
  // 卡扣落在 target 缺口张角内 → 对准;否则压住弧身
  if (angDiff(alpha, gapT) <= geo.gap / 2 + 0.15) return 'threaded';
  return 'caught';
}

// 所有卡住 K 的环的 id 集合(通过 clasps 连接表)
export function caughtIds(K, rings, geo, clasps = []) {
  const s = new Set();
  for (const c of clasps) {
    if (c.target !== K.id) continue;
    const holder = rings.find((r) => r.id === c.holder);
    if (!holder || holder.gone) continue;
    if (claspEffect(holder, K, geo) === 'caught') s.add(holder.id);
  }
  return s;
}

// 环 K 是否可以解开:无任何卡扣卡住,且(有卡扣对准缺口 或 完全没有卡扣接触它——自由环)。
export function canBreak(K, rings, geo, clasps = []) {
  if (K.gone) return false;
  let contact = false;
  let threaded = false;
  for (const c of clasps) {
    if (c.target !== K.id) continue;
    const holder = rings.find((r) => r.id === c.holder);
    if (!holder || holder.gone) continue;
    const e = claspEffect(holder, K, geo);
    if (e === 'caught') return false;
    if (e === 'threaded') threaded = true;
    if (e !== 'none') contact = true;
  }
  return threaded || !contact;
}

// K 从当前角度转到 theta1:途中对准(卡扣滑进缺口)立即 broke=true;
// 终点仍被卡则停在最后一个可行角度,途中瞬时接触允许滑过。
export function sweep(K, rings, geo, theta1, step, clasps = []) {
  const dir = theta1 >= K.theta ? 1 : -1;
  const startCaught = caughtIds(K, rings, geo, clasps);
  const endCaught = caughtIds({ ...K, theta: theta1 }, rings, geo, clasps);
  const blockedAtEnd = [...endCaught].some((id) => !startCaught.has(id));
  let theta = K.theta;
  let lastFree = K.theta;
  while (dir * (theta1 - theta) > 1e-9) {
    const next = dir * (theta1 - theta) < step ? theta1 : theta + dir * step;
    const probe = { ...K, theta: next };
    theta = next;
    if (canBreak(probe, rings, geo, clasps)) return { ok: true, theta, broke: true };
    if (!blockedAtEnd) {
      lastFree = theta;
    } else {
      const c = caughtIds(probe, rings, geo, clasps);
      if (c.size > startCaught.size) return { ok: false, theta: lastFree, broke: false };
      lastFree = theta;
    }
  }
  if (blockedAtEnd) return { ok: false, theta: lastFree, broke: false };
  return { ok: true, theta, broke: false };
}
