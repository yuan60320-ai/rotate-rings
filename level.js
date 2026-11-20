// 关卡生成与可解性验证(纯逻辑,不依赖渲染)
//
// 规则:
// - 每个环占一个格子,有 4 个朝向(每次顺时针转 90 度)。
// - 缺口和卡扣都随环一起转动。缺口方向 = (gl + t) % 4,卡扣方向 = (cl + t) % 4。
// - 卡扣指向相邻格子;指向的那个环被这个环"卡住"(它是持有者)。
// - 环被卡住时,只有缺口正对持有者方向才能消除;消除是原地碎掉。
// - 没有被卡住的环:缺口正对一个空格子时可以消除。
// - 转动被挡:环转动时,卡扣扫过的对角格子若有其他环,则转动被挡住。
// - 一个环同时被两个以上的环卡住时,无法消除。
// - 消除是自动的:缺口一旦对准,环立即碎掉,并可能引起连锁消除。

// 方向顺序为顺时针:0 上, 1 右, 2 下, 3 左
export const DIR_VEC = [
  [0, 1],
  [1, 0],
  [0, -1],
  [-1, 0],
];

// 简单可复现随机数(mulberry32)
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

const k2 = (x, y) => `${x},${y}`;

export const gapDir = (r) => (r.gl + r.t) % 4;
export const claspDir = (r) => (r.cl + r.t) % 4;

function dirIndex(dx, dy) {
  return DIR_VEC.findIndex(([x, y]) => x === dx && y === dy);
}

function occupiedCells(rings) {
  const m = new Set();
  for (const r of rings) if (!r.gone) m.add(k2(r.x, r.y));
  return m;
}

// 卡住 K 的持有者:未消除、且卡扣指向 K 所在格子的环
export function holdersOf(K, rings) {
  const out = [];
  for (const L of rings) {
    if (L.gone || L === K) continue;
    const [dx, dy] = DIR_VEC[claspDir(L)];
    if (L.x + dx === K.x && L.y + dy === K.y) out.push(L);
  }
  return out;
}

// 环当前是否可以消除(缺口已对准卡扣/空位)
export function canBreak(K, rings) {
  if (K.gone) return false;
  const holders = holdersOf(K, rings);
  if (holders.length > 1) return false;
  if (holders.length === 1) {
    const H = holders[0];
    return gapDir(K) === dirIndex(Math.sign(H.x - K.x), Math.sign(H.y - K.y));
  }
  const [dx, dy] = DIR_VEC[gapDir(K)];
  return !occupiedCells(rings).has(k2(K.x + dx, K.y + dy));
}

// 顺时针转 90 度时,卡扣扫过对角格子;若被其他环占据则转不动
export function canRotate(K, rings) {
  if (K.gone) return false;
  const d = claspDir(K);
  const d2 = (d + 1) % 4;
  const cx = K.x + DIR_VEC[d][0] + DIR_VEC[d2][0];
  const cy = K.y + DIR_VEC[d][1] + DIR_VEC[d2][1];
  return !occupiedCells(rings).has(k2(cx, cy));
}

// 反复消除所有已对准的环,直到稳定(消除会引起连锁)
export function settle(rings) {
  let changed = true;
  while (changed) {
    changed = false;
    for (const K of rings) {
      if (canBreak(K, rings)) {
        K.gone = true;
        changed = true;
      }
    }
  }
  return rings;
}

// 生成关卡:随机放置环,随机设置卡扣持有关系,保证开局没有可直接消除的环,且可解
export function generateLevel({ cols, rows, ringCount, seed, cap = 200000 }) {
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
        t: Math.floor(rng() * 4),
        gl: Math.floor(rng() * 4),
        cl: Math.floor(rng() * 4),
        color: Math.floor(rng() * 4),
        gone: false,
      });
    }

    // 卡扣:每个环最多卡住一个相邻环,每个环最多被卡住一次
    const clasping = new Set();
    const heldBy = new Map();
    const shuffled = rings.slice().sort(() => rng() - 0.5);
    for (const K of shuffled) {
      if (rng() < 0.25) continue;
      const nbrs = rings.filter(
        (L) =>
          L !== K &&
          !clasping.has(L) &&
          !heldBy.has(K) &&
          Math.abs(L.x - K.x) + Math.abs(L.y - K.y) === 1,
      );
      if (!nbrs.length) continue;
      const L = nbrs[Math.floor(rng() * nbrs.length)];
      L.cl = (dirIndex(Math.sign(K.x - L.x), Math.sign(K.y - L.y)) - L.t + 4) % 4;
      clasping.add(L);
      heldBy.set(K, L);
    }

    // 被卡住的环,开局缺口不能正对持有者
    for (const K of rings) {
      const H = heldBy.get(K);
      if (!H) continue;
      const want = dirIndex(Math.sign(H.x - K.x), Math.sign(H.y - K.y));
      if (gapDir(K) === want) K.gl = (K.gl + 1) % 4;
    }

    // 开局不能有已经可以消除的环
    if (rings.some((K) => canBreak(K, rings))) continue;

    const layout = { cols, rows, rings };
    try {
      if (isSolvable(layout, cap)) return { layout, attempt };
    } catch {
      // 求解超出上限,视为不可用,换一组随机数
    }
  }
  throw new Error(`无法生成可解关卡: ${cols}x${rows}, ${n} 个环`);
}

// 深度优先求解:状态 = 每个环的朝向 + 哪些环已消除
export function isSolvable(layout, cap = 200000) {
  const start = settle(layout.rings.map((r) => ({ ...r, gone: false })));
  const seen = new Set();
  let nodes = 0;
  const keyOf = (rs) => rs.map((r) => (r.gone ? 'x' : r.t)).join('');

  function dfs(rs) {
    if (rs.every((r) => r.gone)) return true;
    const k = keyOf(rs);
    if (seen.has(k)) return false;
    seen.add(k);
    if (++nodes > cap) throw new Error('求解超出上限');
    for (let i = 0; i < rs.length; i++) {
      const K = rs[i];
      if (K.gone || !canRotate(K, rs)) continue;
      const next = rs.map((r) => ({ ...r }));
      next[i].t = (next[i].t + 1) % 4;
      settle(next);
      if (dfs(next)) return true;
    }
    return false;
  }
  return dfs(start);
}
