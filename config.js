// 参数表:面板由 SCHEMA 自动生成,DEFAULTS 为初始值。
// 类型: range(数值滑块) | color(颜色) | file(本地素材,替换对应元素) | int(整数滑块)

export const SCHEMA = [
  {
    group: '棋盘',
    items: [
      { key: 'cols', label: '列数', type: 'int', min: 2, max: 5, step: 1 },
      { key: 'rows', label: '行数', type: 'int', min: 2, max: 6, step: 1 },
      { key: 'ringCount', label: '环数量', type: 'int', min: 3, max: 18, step: 1 },
      { key: 'seed', label: '随机种子', type: 'int', min: 1, max: 99999, step: 1 },
      { key: 'trackWidth', label: '竖向通道宽度', type: 'range', min: 0.6, max: 2, step: 0.05 },
      { key: 'trackColor', label: '通道颜色', type: 'color' },
    ],
  },
  {
    group: '环',
    items: [
      { key: 'ringRadius', label: '环半径', type: 'range', min: 0.25, max: 0.5, step: 0.01 },
      { key: 'ringThickness', label: '环粗细', type: 'range', min: 0.06, max: 0.22, step: 0.01 },
      { key: 'ringOpening', label: '缺口角度(度)', type: 'range', min: 40, max: 140, step: 1 },
      { key: 'shatterPieces', label: '碎裂块数', type: 'int', min: 4, max: 20, step: 1 },
      { key: 'colorA', label: '颜色 1', type: 'color' },
      { key: 'colorB', label: '颜色 2', type: 'color' },
      { key: 'colorC', label: '颜色 3', type: 'color' },
      { key: 'colorD', label: '颜色 4', type: 'color' },
      { key: 'highlightColor', label: '转动边缘高光颜色', type: 'color' },
      { key: 'highlightStrength', label: '高光强度', type: 'range', min: 0, max: 2, step: 0.05 },
      { key: 'ringImage', label: '环造型图片(本地)', type: 'file' },
    ],
  },
  {
    group: '卡扣与转动',
    items: [
      { key: 'claspLength', label: '卡扣长度', type: 'range', min: 0.08, max: 0.4, step: 0.01 },
      { key: 'claspThickness', label: '卡扣粗细', type: 'range', min: 0.02, max: 0.08, step: 0.005 },
      { key: 'claspColor', label: '卡扣颜色', type: 'color' },
      { key: 'rotateDuration', label: '转动时长(秒)', type: 'range', min: 0.05, max: 0.6, step: 0.01 },
    ],
  },
  {
    group: '糖果',
    items: [
      { key: 'candyPerRing', label: '每环糖果数', type: 'int', min: 1, max: 8, step: 1 },
      { key: 'candyFallSpeed', label: '下落速度', type: 'range', min: 1, max: 15, step: 0.5 },
      { key: 'candyImage', label: '糖果图片(本地)', type: 'file' },
    ],
  },
  {
    group: '特效',
    items: [
      { key: 'effectDuration', label: '消失特效时长(秒)', type: 'range', min: 0.2, max: 2, step: 0.05 },
      { key: 'effectParticles', label: '粒子数量', type: 'int', min: 0, max: 80, step: 1 },
      { key: 'effectColor', label: '特效颜色', type: 'color' },
      { key: 'effectImage', label: '消失特效图片(本地)', type: 'file' },
    ],
  },
  {
    group: '手指与背景',
    items: [
      { key: 'fingerScale', label: '手指大小', type: 'range', min: 0.3, max: 2, step: 0.05 },
      { key: 'fingerImage', label: '手指图片(本地)', type: 'file' },
      { key: 'bgColor', label: '背景颜色', type: 'color' },
      { key: 'bgImage', label: '背景图片(本地)', type: 'file' },
    ],
  },
];

export const DEFAULTS = {
  cols: 3,
  rows: 3,
  ringCount: 7,
  seed: 1,
  trackWidth: 1.2,
  trackColor: '#f7c948',
  ringRadius: 0.36,
  ringThickness: 0.12,
  ringOpening: 90,
  shatterPieces: 10,
  claspLength: 0.2,
  claspThickness: 0.045,
  claspColor: '#e8e8e8',
  rotateDuration: 0.18,
  colorA: '#3ec95b',
  colorB: '#b25ce6',
  colorC: '#f5c518',
  colorD: '#f04b4b',
  highlightColor: '#ffffff',
  highlightStrength: 0.8,
  ringImage: null,
  candyPerRing: 3,
  candyFallSpeed: 6,
  candyImage: null,
  effectDuration: 0.6,
  effectParticles: 30,
  effectColor: '#ffe066',
  effectImage: null,
  fingerScale: 1,
  fingerImage: null,
  bgColor: '#a9dcf5',
  bgImage: null,
};
