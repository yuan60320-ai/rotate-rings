// 关卡布局与可解性验证(纯逻辑,不依赖渲染)
//
// 布局完全复刻参考视频 解环.mp4 的开局:
// 3 列网格,9 环(2 红 / 3 绿 / 3 紫 / 1 黄),缺口约 60°,朝向如下;
// 卡扣 10 个,全部骑在"持有环"的缺口端头、压住"目标环"的弧身。
// 坐标换算:视频原图(360x640)环心 x ∈ {100, 180, 260},y ∈ {140, 190, 240, 325, 375};
// 归一化到以格为单位(x-1, y-1.5),列距 1 格、中排与上下排行距 0.5 格、上下排行距 1 格。
//
// 规则(与 geom.js 一致):
// - theta 连续可拖,缺口与卡扣随环转动;卡扣卡住目标环的弧身则目标环不能滑脱;
// - 缺口对准持有环的卡扣且不被其他卡扣卡住时,环解开消失;卡扣留在原位继续卡别的环。
import { HALF_PI, canBreak, sweep } from './geom.js';

export { DIR_VEC } from './geom.js';

// 几何(与布局同一比例,1 格=50px):外径半径 52px→R=1.04;管厚 15px→T=0.3;
// 卡扣长边约 50px→L=1.0;缺口 60°
export const DEFAULT_GEO = { R: 0.88, T: 0.26, L: 0.44, th: 0.14, gap: (Math.PI / 180) * 60 };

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

// 缺口朝向:0 上 1 右 2 下 3 左(与 worldAngle 编号一致)
const UP = 0, RIGHT = 1, DOWN = 2, LEFT = 3;
// 材质颜色索引:red=0 orange=1 purple=2 blue=3 cyan=4 green=5 yellow=6
const C_RED = 0, C_PURPLE = 2, C_GREEN = 5, C_YELLOW = 6;

// 视频开局布局(逐像素测量,360x640 原始帧,1 格 = 50px):
// 环心像素:R1(180,140)、R2(265,140)、G1(180,242)、G2(178,192)、G3(267,242)、
//           P1(180,390)、P2(178,340)、P3(267,390)、Y(222,507);环外径半径 52px、管厚 15px。
// 坐标换算:x'=(x-222)/50, y'=-(y-340)/50(翻转使红在上)。
// 相邻圆心距≈85-102px≈2R,弧只在卡扣附近轻微咬合,与视频一致。
const VIDEO_LAYOUT = [
  // id, x, y, gl(缺口朝向), color —— 左中右三列(x=-0.87/0/0.87),中列环嵌在侧列环之间
  { id: 0, x: -0.87, y: 4.0, gl: UP, color: C_RED }, // R1 左上红
  { id: 1, x: 0.87, y: 4.0, gl: UP, color: C_RED }, // R2 右上红
  { id: 2, x: -0.87, y: 2.0, gl: LEFT, color: C_GREEN }, // G1 左绿
  { id: 3, x: 0.0, y: 3.0, gl: UP, color: C_GREEN }, // G2 中绿(嵌在 G1/G3 之间偏上)
  { id: 4, x: 0.87, y: 2.0, gl: RIGHT, color: C_GREEN }, // G3 右绿
  { id: 5, x: -0.87, y: 0.2, gl: LEFT, color: C_PURPLE }, // P1 左紫
  { id: 6, x: 0.0, y: 1.1, gl: UP, color: C_PURPLE }, // P2 中紫(嵌在 P1/P3 之间)
  { id: 7, x: 0.87, y: 0.2, gl: RIGHT, color: C_PURPLE }, // P3 右紫
  { id: 8, x: 0.0, y: -1.0, gl: DOWN, color: C_YELLOW }, // Y1 黄
];

// 卡扣连接表:持有环(卡扣随它转、骑其缺口端头) → 目标环(被压住弧身)
// 视频:G1 卡 R1,G3 卡 R2,G2 双扣卡 G1/G3,G1/G3 各扣 P2,P2 双扣 P1/P3,P1/P3 各扣 Y1
export const VIDEO_CLASPS = [
  { holder: 2, target: 0 }, // G1 的扣卡 R1
  { holder: 4, target: 1 }, // G3 的扣卡 R2
  { holder: 3, target: 2 }, // G2 左扣卡 G1
  { holder: 3, target: 4 }, // G2 右扣卡 G3
  { holder: 2, target: 6 }, // G1 下扣卡 P2
  { holder: 4, target: 6 }, // G3 下扣卡 P2
  { holder: 6, target: 5 }, // P2 左扣卡 P1
  { holder: 6, target: 7 }, // P2 右扣卡 P3
  { holder: 5, target: 8 }, // P1 下扣卡 Y1
  { holder: 7, target: 8 }, // P3 下扣卡 Y1
];

// 求解:DFS 在离散朝向上搜索,每步 ±90 度;深度与状态数有上限
export function isSolvable(layout, geo = DEFAULT_GEO, timeLimitMs = 200, info) {
  const start = layout.rings.map((r) => ({ ...r }));
  const seen = new Set();
  const deadline = performance.now() + timeLimitMs;
  const norm = (a) => ((Math.round(a / SUB_STEP) % 36) + 36) % 36;
  const keyOf = (rs) => rs.map((r) => norm(r.theta) + (r.gone ? 'x' : '')).join(',');
  let nodes = 0;

  function dfs(rs, depth) {
    if (depth > 80 || nodes++ > 60000) return false;
    if (rs.every((r) => r.gone)) return true;
    const k = keyOf(rs);
    if (seen.has(k)) return false;
    seen.add(k);
    if (performance.now() > deadline) return false;
    for (let i = 0; i < rs.length; i++) {
      const K = rs[i];
      if (K.gone) continue;
      for (const dir of [1, -1]) {
        const res = sweep(K, rs, geo, K.theta + dir * HALF_PI, SUB_STEP, layout.clasps);
        if (!res.ok && !res.broke) continue;
        const next = rs.map((r) => ({ ...r }));
        next[i].theta = norm(res.theta) * SUB_STEP;
        if (res.broke) next[i].gone = true;
        if (dfs(next, depth + 1)) return true;
      }
    }
    return false;
  }
  const ok = dfs(start, 0);
  if (info) info.states = seen.size;
  return ok;
}

// 生成关卡:默认返回视频复刻布局(含连接表);
// 其他 seed 时在视频布局基础上随机化初始转角(保持连接结构,仍验证可解)
export function generateLevel({ seed, geo = DEFAULT_GEO, timeLimitMs = 500, stats }) {
  const useVideo = !seed; // seed=0 → 视频原版布局
  for (let attempt = 0; attempt < 40; attempt++) {
    const rng = makeRng((seed || 1) + attempt * 131);
    const rings = VIDEO_LAYOUT.map((r) => ({
      ...r,
      theta: useVideo ? 0 : Math.floor(rng() * 4) * HALF_PI,
      gone: false,
    }));
    const layout = { cols: 3, rows: 3, rings, clasps: VIDEO_CLASPS };
    if (useVideo) return { layout, attempt };
    if (rings.some((K) => canBreak(K, rings, geo))) continue;
    try {
      if (isSolvable(layout, geo, timeLimitMs)) return { layout, attempt };
    } catch {
      /* 超时继续 */
    }
  }
  // 兜底:返回视频原始布局(未验证,但结构来自视频本身)
  return {
    layout: { cols: 3, rows: 3, rings: VIDEO_LAYOUT.map((r) => ({ ...r, theta: 0, gone: false })), clasps: VIDEO_CLASPS },
    attempt: -1,
  };
}
