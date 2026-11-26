// 关卡生成与可解性验证(纯逻辑,不依赖渲染)
//
// 规则:
// - 每个环占一个格子,角度 theta 连续可拖动(逆时针为正)。缺口与两个卡扣随环一起转。
// - 两个卡扣位于缺口两侧,指向相邻格子里的环。穿过对方缺口为"对准",卡在对方身上为"卡住"。
// - 环被任何卡扣卡住时不能消除;有卡扣穿过自己的缺口且没被卡住时,立即碎裂。
// - 碎裂只影响这一个环,它自己的卡扣一起消失,不连锁消除其他环。
import { HALF_PI, canBreak, sweep } from './geom.js';

export { DIR_VEC } from './geom.js';

export const DEFAULT_GEO = { R: 0.36, T: 0.12, L: 0.2, th: 0.045, gap: Math.PI / 2 };

// 求解器中环的单次转动为 90 度,途中按 10 度检查
const SUB_STEP = Math.PI / 18;

export function makeRng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// 求解:DFS 在 4^n 个 90 度朝向上搜索。每一步转动为 ±90 度,途中不能新增被卡住的情况。
export function isSolvable(layout, geo = DEFAULT_GEO, timeLimitMs = 200, info) {
  const start = layout.rings.map((r) => ({ ...r }));
  const seen = new Set();
  const deadline = performance.now() + timeLimitMs;
  const keyOf = (rs) =>
    rs.map((r) => ((Math.round(r.theta / SUB_STEP) % 36) + 36) % 36 + (r.gone ? 'x' : '')).join(',');

  function dfs(rs) {
    if (rs.every((r) => r.gone)) return true;
    const k = keyOf(rs);
    if (seen.has(k)) return false;
    seen.add(k);
    if (performance.now() > deadline) throw new Error('求解超时');
    for (let i = 0; i < rs.length; i++) {
      const K = rs[i];
      if (K.gone) continue;
      for (const dir of [1, -1]) {
        const res = sweep(K, rs, geo, K.theta + dir * HALF_PI, SUB_STEP);
        if (!res.ok) continue;
        const next = rs.map((r) => ({ ...r }));
        next[i].theta = res.theta;
        if (res.broke) next[i].gone = true;
        if (dfs(next)) return true;
      }
    }
    return false;
  }
  const ok = dfs(start);
  if (info) info.states = seen.size;
  return ok;
}

// 生成关卡:随机摆放环与朝向,保证开局没有已对准的环,且经求解器验证可解
export function generateLevel({ cols, rows, ringCount, seed, geo = DEFAULT_GEO, timeLimitMs = 200, stats }) {
  const rng = makeRng(seed);
  const cells = [];
  for (let x = 0; x < cols; x++) for (let y = 0; y < rows; y++) cells.push([x, y]);
  const n = Math.min(ringCount, cells.length);

  for (let attempt = 0; attempt < 800; attempt++) {
    const pool = cells.slice();
    const rings = [];
    for (let i = 0; i < n; i++) {
      const [x, y] = pool.splice(Math.floor(rng() * pool.length), 1)[0];
      rings.push({
        id: i,
        x,
        y,
        theta: Math.floor(rng() * 4) * HALF_PI,
        gl: Math.floor(rng() * 4),
        color: Math.floor(rng() * 4),
        gone: false,
      });
    }

    // 孤立环没有任何卡扣能穿过它的缺口,永远无法消除
    const isolated = rings.some(
      (K) => !rings.some((J) => J.id !== K.id && Math.abs(J.x - K.x) + Math.abs(J.y - K.y) === 1),
    );
    if (isolated) {
      if (stats) stats.isolated = (stats.isolated || 0) + 1;
      continue;
    }

    if (rings.some((K) => canBreak(K, rings, geo))) {
      if (stats) stats.startBreakable = (stats.startBreakable || 0) + 1;
      continue;
    }

    const layout = { cols, rows, rings };
    try {
      if (isSolvable(layout, geo, timeLimitMs)) return { layout, attempt };
      if (stats) stats.unsolvable = (stats.unsolvable || 0) + 1;
    } catch {
      if (stats) stats.timeout = (stats.timeout || 0) + 1;
    }
  }
  throw new Error(`无法生成可解关卡: ${cols}x${rows}, ${n} 个环`);
}
