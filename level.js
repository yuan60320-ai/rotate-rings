// 关卡生成与可解性验证(纯逻辑,不依赖渲染)
// 模型:每个环占一个格子,带一个退出方向。环沿退出方向直线移出棋盘,
// 只要路径上没有其他环就能移走。

export const DIRS = [
  { name: 'up', dx: 0, dy: 1, angle: Math.PI / 2 },
  { name: 'down', dx: 0, dy: -1, angle: -Math.PI / 2 },
  { name: 'left', dx: -1, dy: 0, angle: Math.PI },
  { name: 'right', dx: 1, dy: 0, angle: 0 },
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

function key(x, y) {
  return `${x},${y}`;
}

// 返回从 (x,y) 沿 dir 到棋盘边缘的所有格子
function pathCells(x, y, dir, cols, rows) {
  const cells = [];
  let cx = x + dir.dx;
  let cy = y + dir.dy;
  while (cx >= 0 && cx < cols && cy >= 0 && cy < rows) {
    cells.push([cx, cy]);
    cx += dir.dx;
    cy += dir.dy;
  }
  return cells;
}

// 倒序放置:先放的环最后被移走。新环的退出路径不能穿过已放置的环,
// 因此按放置的逆序移除,每一步都有可移走的环。
export function generateLevel({ cols, rows, ringCount, seed, colorCount = 4 }) {
  const rng = makeRng(seed);
  const cells = [];
  for (let x = 0; x < cols; x++) for (let y = 0; y < rows; y++) cells.push([x, y]);
  const n = Math.min(ringCount, cells.length);

  for (let attempt = 0; attempt < 200; attempt++) {
    const occupied = new Map();
    const rings = [];
    const pool = cells.slice();
    let ok = true;

    for (let i = 0; i < n; i++) {
      // 在剩余格子中随机尝试,找到一个退出路径不穿过已放置环的组合
      let placed = false;
      const tries = pool.length * 4;
      for (let t = 0; t < tries && !placed; t++) {
        const idx = Math.floor(rng() * pool.length);
        const [x, y] = pool[idx];
        const dir = DIRS[Math.floor(rng() * DIRS.length)];
        const path = pathCells(x, y, dir, cols, rows);
        const blocked = path.some(([px, py]) => occupied.has(key(px, py)));
        if (!blocked) {
          pool.splice(idx, 1);
          occupied.set(key(x, y), rings.length);
          rings.push({ id: rings.length, x, y, dir: dir.name, color: Math.floor(rng() * colorCount) });
          placed = true;
        }
      }
      if (!placed) {
        ok = false;
        break;
      }
    }

    if (ok) {
      // 放置顺序的逆序即为移除顺序,这里仅保留放置顺序,求解器再独立验证一次
      const layout = { cols, rows, rings };
      if (isSolvable(layout)) return { layout, attempt };
    }
  }
  throw new Error(`无法生成可解关卡: ${cols}x${rows}, ${n} 个环`);
}

// 贪心求解:移走任意可移走的环不会让其他环变得不可移走,所以贪心即完备
export function isSolvable(layout) {
  const { cols, rows } = layout;
  const alive = new Map(layout.rings.map((r) => [key(r.x, r.y), r]));
  let removedAny = true;
  let left = layout.rings.length;
  while (left > 0 && removedAny) {
    removedAny = false;
    for (const r of layout.rings) {
      if (r.removed) continue;
      const dir = DIRS.find((d) => d.name === r.dir);
      const path = pathCells(r.x, r.y, dir, cols, rows);
      if (!path.some(([px, py]) => alive.has(key(px, py)))) {
        r.removed = true;
        alive.delete(key(r.x, r.y));
        left--;
        removedAny = true;
      }
    }
  }
  const solved = left === 0;
  layout.rings.forEach((r) => delete r.removed);
  return solved;
}

// 判断某个环当前是否可以移走(用于点击反馈)
export function canRemove(layout, ring, aliveSet) {
  const dir = DIRS.find((d) => d.name === ring.dir);
  return !pathCells(ring.x, ring.y, dir, layout.cols, layout.rows).some(([px, py]) =>
    aliveSet.has(key(px, py)),
  );
}

export function aliveSetOf(rings) {
  return new Set(rings.map((r) => key(r.x, r.y)));
}

export function blockersOf(layout, ring, aliveSet) {
  const dir = DIRS.find((d) => d.name === ring.dir);
  return pathCells(ring.x, ring.y, dir, layout.cols, layout.rows)
    .filter(([px, py]) => aliveSet.has(key(px, py)))
    .map(([px, py]) => key(px, py));
}
