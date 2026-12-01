import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { DEFAULTS } from './config.js';
import { generateLevel } from './level.js';
import { HALF_PI, worldAngle, caughtIds, sweep } from './geom.js';
import { buildPanel, resetParams } from './ui.js';

const params = structuredClone(DEFAULTS);
const LAYOUT_KEYS = new Set(["seed"]);
// 彩块材质:7 色 × (full/gap/clasp),从 assets/materials 加载
const MATERIAL_COLORS = ['red', 'orange', 'purple', 'blue', 'cyan', 'green', 'yellow'];
const matTex = { full: new Map(), gap: new Map(), clasp: new Map() };
const HUD_KEYS = new Set([
  'titleText', 'titleSize', 'titleColor', 'logoText', 'logoColor',
  'badgeIconText', 'badgeIconColor', 'badgeGlowColor', 'badgeGlowTime',
]);
const ASSET_SLOT = {
  ringImage: 'ring',
  candyImage: 'candy',
  effectImage: 'effect',
  fingerImage: 'finger',
  santaImage: 'santa',
};
const GRAVITY_SCALE = 1.5;
const SWEEP_STEP = Math.PI / 360;

// 几何参数由面板决定,每次使用时现算
const geo = () => ({
  R: params.ringRadius,
  T: params.ringThickness,
  L: params.claspLength,
  th: params.claspThickness,
  gap: THREE.MathUtils.degToRad(params.ringOpening),
});

const stage = document.getElementById('stage');
const statusEl = document.getElementById('status');
const countEl = document.getElementById('count');
const countNumEl = document.getElementById('countNum');
const titleEl = document.getElementById('title');
const logoEl = document.getElementById('logo');
let badgeGlowUntil = 0;

function applyHud() {
  titleEl.textContent = params.titleText;
  titleEl.style.fontSize = `${params.titleSize}px`;
  titleEl.style.color = params.titleColor;
  logoEl.textContent = params.logoText;
  logoEl.style.color = params.logoColor;
  countEl.querySelector('.icon').textContent = params.badgeIconText;
  countEl.querySelector('.icon').style.color = params.badgeIconColor;
  countEl.style.setProperty('--glow', params.badgeGlowColor);
}

// ---------- 渲染基础 ----------
const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
stage.appendChild(renderer.domElement);

const scene = new THREE.Scene();
const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 100);
camera.position.set(0, 0, 10);
camera.lookAt(0, 0, 0);

// 环境光反射:让金属与清漆材质有真实的高光与明暗过渡
const pmrem = new THREE.PMREMGenerator(renderer);
scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;

scene.add(new THREE.AmbientLight(0xffffff, 0.25));
const sun = new THREE.DirectionalLight(0xffffff, 1.1);
sun.position.set(-2, 3, 6);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
sun.shadow.bias = -0.0005;
scene.add(sun);

const boardGroup = new THREE.Group();
const fxGroup = new THREE.Group();
scene.add(boardGroup, fxGroup);

// ---------- 彩块材质(assets/materials,7 色 × full/gap/clasp) ----------
const matLoader = new THREE.TextureLoader();
function loadMaterials() {
  for (const color of MATERIAL_COLORS) {
    matTex.full.set(color, matLoader.load(`./assets/materials/${color}_full.png`, (t) => { t.colorSpace = THREE.SRGBColorSpace; }));
    matTex.gap.set(color, matLoader.load(`./assets/materials/${color}_gap.png`, (t) => { t.colorSpace = THREE.SRGBColorSpace; }));
    matTex.clasp.set(color, matLoader.load(`./assets/materials/${color}_clasp.png`, (t) => { t.colorSpace = THREE.SRGBColorSpace; }));
  }
}

// ---------- 纹理:默认素材由 canvas 生成,可被本地图片替换 ----------
function canvasTex(size, draw) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  draw(c.getContext('2d'), size);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

const FALLBACK = {
  ring: () => null,
  santa: () => null,
  candy: () =>
    canvasTex(128, (g, s) => {
      const grd = g.createRadialGradient(s * 0.4, s * 0.35, s * 0.05, s / 2, s / 2, s / 2);
      grd.addColorStop(0, '#ffffff');
      grd.addColorStop(1, '#dddddd');
      g.fillStyle = grd;
      g.beginPath();
      g.arc(s / 2, s / 2, s / 2 - 4, 0, Math.PI * 2);
      g.fill();
    }),
  effect: () =>
    canvasTex(64, (g, s) => {
      const grd = g.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
      grd.addColorStop(0, 'rgba(255,255,255,1)');
      grd.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = grd;
      g.fillRect(0, 0, s, s);
    }),
  finger: () =>
    canvasTex(128, (g, s) => {
      g.fillStyle = '#f4c3a0';
      g.strokeStyle = '#b5704a';
      g.lineWidth = 6;
      g.beginPath();
      g.roundRect(s * 0.3, s * 0.35, s * 0.36, s * 0.6, s * 0.18);
      g.fill();
      g.stroke();
      g.beginPath();
      g.arc(s * 0.48, s * 0.3, s * 0.18, 0, Math.PI * 2);
      g.fill();
      g.stroke();
    }),
};

const tex = {};
for (const slot of Object.keys(FALLBACK)) tex[slot] = FALLBACK[slot]();

const loader = new THREE.TextureLoader();
function loadAsset(key, url) {
  const slot = ASSET_SLOT[key];
  if (!url) {
    tex[slot] = FALLBACK[slot]();
    refreshAssets(slot);
    return;
  }
  loader.load(url, (t) => {
    t.colorSpace = THREE.SRGBColorSpace;
    tex[slot] = t;
    refreshAssets(slot);
  });
}

function refreshAssets(slot) {
  if (slot === 'ring' || slot === 'santa') rebuildBoard();
  if (slot === 'finger' && finger) finger.material.map = tex.finger;
}

function applyBackground() {
  stage.style.background = params.bgImage
    ? `url("${params.bgImage}") center / cover no-repeat`
    : params.bgColor;
}

// ---------- 关卡状态 ----------
const palette = () => [params.colorA, params.colorB, params.colorC, params.colorD].map((c) => new THREE.Color(c));
let level = null;
const ringById = new Map();
const ringViews = new Map();
const shards = [];
const vanishing = [];
const candies = [];
const particles = [];
let collected = 0;
let won = false;

function newLevel() {
  let res;
  try {
    res = generateLevel({ seed: params.seed, geo: geo() });
  } catch (err) {
    setStatus(err.message);
    return;
  }
  level = res.layout;
  ringById.clear();
  for (const r of level.rings) ringById.set(r.id, r);
  collected = 0;
  won = false;
  fxGroup.clear();
  shards.length = 0;
  vanishing.length = 0;
  candies.length = 0;
  particles.length = 0;
  rebuildBoard();
  updateCount();
  setStatus(`关卡已生成,共 ${level.rings.length} 个环。按住环拖动可自由转动,缺口转到卡扣处环会解开飞出。`);
}

// 布局坐标已按视频测量换算(y 已翻转为渲染方向,红在上)
function worldPos(x, y) {
  return new THREE.Vector3(x, y, 0);
}

// ---------- 棋盘可视化 ----------
function disposeGroup(group) {
  group.traverse((o) => {
    if (o.geometry) o.geometry.dispose();
    if (o.material) {
      if (Array.isArray(o.material)) o.material.forEach((m) => m.dispose());
      else o.material.dispose();
    }
  });
  group.clear();
}

function rebuildBoard() {
  if (!level) return;
  disposeGroup(boardGroup);
  ringViews.clear();
  sceneGroup = null;
  bagGroup = null;
  buildScene();
  // 视频布局的 color 是材质色索引;3D 模式用面板调色板按索引取色
  const pal = palette();
  const matHex = { 0: '#f04b4b', 2: '#b25ce6', 5: '#3ec95b', 6: '#f5c518' };
  for (const r of level.rings) {
    addRing(r, new THREE.Color(params.useMaterials ? matHex[r.color] || '#f04b4b' : pal[r.color % 4]));
    if (r.gone) retireRingBody(r.id);
  }
}

// ---------- 场景装饰:糖果棒立柱、滑道、雪橇、礼物袋、圣诞老人 ----------
// 布局参考视频:左右两根条纹糖果棒,底部向内弯成滑道,通向中央的雪橇与礼物袋;
// 圣诞老人站在右侧;环的投影落在阴影承接面上。
let sceneGroup = null;
let bagGroup = null;
let bagPulse = 0;

function bagMouthPos() {
  if (bagGroup) return bagGroup.position.clone().add(new THREE.Vector3(0, 0.8, 0));
  return new THREE.Vector3(0, bagY() + 0.68, 0.15);
}

function bagY() {
  return -4.2;
}

function poleTexture() {
  return canvasTex(128, (g, s) => {
    const n = Math.max(3, params.poleStripes);
    const band = s / n;
    g.fillStyle = params.poleStripeB;
    g.fillRect(0, 0, s, s);
    g.fillStyle = params.poleStripeA;
    // 斜条纹:水平方向随 y 偏移,缠绕到圆柱上呈螺旋糖果纹
    for (let i = 0; i < n; i++) {
      g.beginPath();
      const y = i * band;
      g.moveTo(0, y + band * 0.5);
      g.lineTo(s, y + band * 0.5 - band);
      g.lineTo(s, y + band * 1.5 - band);
      g.lineTo(0, y + band * 1.5);
      g.closePath();
      g.fill();
    }
  });
}

function buildScene() {
  sceneGroup = new THREE.Group();
  boardGroup.add(sceneGroup);

  const cols = 3.4, rows = 8.6;
  const rC = 0.85; // 立柱底部弯钩半径
  const poleX = 3.4;
  const y0 = bagY() + 0.95; // 弯钩起点高度
  const topY = 5.6;

  // 只接收阴影的平面:环的投影落在这里
  const shadowCatcher = new THREE.Mesh(
    new THREE.PlaneGeometry(9, 13),
    new THREE.ShadowMaterial({ opacity: 0.28 }),
  );
  shadowCatcher.position.z = -0.45;
  shadowCatcher.receiveShadow = true;
  sceneGroup.add(shadowCatcher);

  const poleTex = poleTexture();
  const poleMat = new THREE.MeshStandardMaterial({ map: poleTex, roughness: 0.35 });
  const capMat = new THREE.MeshStandardMaterial({ color: params.poleStripeA, roughness: 0.35 });

  if (params.poleShow) {
    const tube = params.poleThickness / 2;
    for (const sx of [-1, 1]) {
      // 垂直立柱
      const h = topY - y0;
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(tube, tube, h, 20), poleMat);
      pole.position.set(sx * poleX, y0 + h / 2, 0);
      pole.castShadow = true;
      sceneGroup.add(pole);

      // 顶端圆球
      const cap = new THREE.Mesh(new THREE.SphereGeometry(tube * 1.55, 16, 12), capMat);
      cap.position.set(sx * poleX, topY + tube * 0.6, 0);
      cap.castShadow = true;
      sceneGroup.add(cap);

      // 底部 J 形弯钩:从竖直转为朝内水平,通向中央
      const hook = new THREE.Mesh(new THREE.TorusGeometry(rC, tube, 12, 24, HALF_PI), poleMat);
      hook.position.set(sx * (poleX - rC), y0, 0);
      hook.rotation.z = sx === -1 ? Math.PI : -HALF_PI;
      hook.castShadow = true;
      sceneGroup.add(hook);
    }
  }

  // 滑道:弯钩末端的水平浅槽,通向礼物袋
  if (params.slideShow) {
    const slideMat = new THREE.MeshStandardMaterial({ color: params.slideColor, roughness: 0.45 });
    const slideLen = poleX - rC - 0.3;
    for (const sx of [-1, 1]) {
      const slide = new THREE.Mesh(
        new THREE.BoxGeometry(slideLen, 0.07, params.poleThickness * 1.6),
        slideMat,
      );
      slide.position.set(sx * (poleX - rC - slideLen / 2 - 0.0), y0 - rC + 0.04, 0);
      slide.castShadow = true;
      slide.receiveShadow = true;
      sceneGroup.add(slide);
    }
  }

  if (params.sleighShow) buildSleigh();
  if (params.bagShow) buildBag();
  if (params.santaShow) buildSanta();
}

function buildSleigh() {
  const cols = 3, sleighColor = params.sleighColor;
  const g = new THREE.Group();
  const bodyMat = new THREE.MeshStandardMaterial({ color: sleighColor, roughness: 0.4 });
  const goldMat = new THREE.MeshStandardMaterial({ color: 0xd9a13b, roughness: 0.3, metalness: 0.7 });

  const w = Math.min(cols * 0.9, 2.2);
  const body = new THREE.Mesh(new THREE.BoxGeometry(w, 0.34, 0.55), bodyMat);
  body.position.y = 0.1;
  body.castShadow = true;
  g.add(body);

  // 高靠背与前端卷曲
  const back = new THREE.Mesh(new THREE.BoxGeometry(w * 0.9, 0.42, 0.5), bodyMat);
  back.position.set(-w * 0.38, 0.34, 0);
  back.rotation.z = 0.12;
  back.castShadow = true;
  g.add(back);

  const curl = new THREE.Mesh(new THREE.TorusGeometry(0.16, 0.05, 10, 20, Math.PI * 1.5), bodyMat);
  curl.position.set(w * 0.48, 0.3, 0);
  curl.castShadow = true;
  g.add(curl);

  // 滑板
  const runner = new THREE.Mesh(new THREE.BoxGeometry(w + 0.35, 0.05, 0.07), goldMat);
  for (const z of [0.22, -0.22]) {
    const r = runner.clone();
    r.position.set(0, -0.14, z);
    g.add(r);
  }
  const skid = new THREE.Mesh(new THREE.TorusGeometry(0.09, 0.035, 8, 14, Math.PI), goldMat);
  skid.position.set(w * 0.48 + 0.08, -0.11, 0.22);
  skid.rotation.y = HALF_PI;
  g.add(skid.clone());
  g.children[g.children.length - 1].position.z = -0.22;

  g.position.set(0, bagY() - 0.35, 0);
  sceneGroup.add(g);
}

function buildBag() {
  bagGroup = new THREE.Group();
  const mat = new THREE.MeshStandardMaterial({ color: params.bagColor, roughness: 0.8 });
  // 布袋轮廓:底部圆润,颈部收紧,袋口外翻
  const pts = [
    new THREE.Vector2(0.02, 0),
    new THREE.Vector2(0.3, 0.02),
    new THREE.Vector2(0.4, 0.18),
    new THREE.Vector2(0.34, 0.42),
    new THREE.Vector2(0.2, 0.56),
    new THREE.Vector2(0.17, 0.66),
    new THREE.Vector2(0.26, 0.74),
    new THREE.Vector2(0.28, 0.8),
  ];
  const sack = new THREE.Mesh(new THREE.LatheGeometry(pts, 24), mat);
  sack.castShadow = true;
  bagGroup.add(sack);

  const mouthMat = new THREE.MeshStandardMaterial({ color: params.bagColor, roughness: 0.8 });
  const mouth = new THREE.Mesh(new THREE.TorusGeometry(0.26, 0.05, 10, 22), mouthMat);
  mouth.position.y = 0.8;
  mouth.rotation.x = HALF_PI;
  mouth.scale.set(1, 1, 0.55);
  bagGroup.add(mouth);

  bagGroup.position.set(0, bagY() - 0.12, 0.15);
  sceneGroup.add(bagGroup);
}

function buildSanta() {
  const g = new THREE.Group();
  const s = params.santaScale;

  if (params.santaImage) {
    const mat = new THREE.SpriteMaterial({ map: tex.santa, transparent: true });
    const sprite = new THREE.Sprite(mat);
    sprite.scale.set(1.1 * s, 1.4 * s, 1);
    g.add(sprite);
  } else {
    const red = new THREE.MeshStandardMaterial({ color: 0xc03434, roughness: 0.6 });
    const white = new THREE.MeshStandardMaterial({ color: 0xf6f6f6, roughness: 0.8 });
    const skin = new THREE.MeshStandardMaterial({ color: 0xf4c3a0, roughness: 0.7 });

    const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.17, 0.2, 6, 12), red);
    body.position.y = 0.3;
    body.castShadow = true;
    g.add(body);

    const trim = new THREE.Mesh(new THREE.TorusGeometry(0.17, 0.035, 8, 18), white);
    trim.rotation.x = HALF_PI;
    trim.position.y = 0.2;
    g.add(trim);

    const head = new THREE.Mesh(new THREE.SphereGeometry(0.105, 14, 12), skin);
    head.position.y = 0.62;
    head.castShadow = true;
    g.add(head);

    const beard = new THREE.Mesh(new THREE.SphereGeometry(0.09, 12, 10), white);
    beard.scale.set(1, 0.85, 0.72);
    beard.position.set(0, 0.545, 0.045);
    g.add(beard);

    const hat = new THREE.Mesh(new THREE.ConeGeometry(0.1, 0.17, 12), red);
    hat.position.set(0.02, 0.76, 0);
    hat.rotation.z = -0.28;
    g.add(hat);

    const brim = new THREE.Mesh(new THREE.TorusGeometry(0.09, 0.028, 8, 16), white);
    brim.rotation.x = HALF_PI;
    brim.position.set(0, 0.695, 0);
    g.add(brim);

    const pom = new THREE.Mesh(new THREE.SphereGeometry(0.032, 10, 8), white);
    pom.position.set(-0.09, 0.83, 0);
    g.add(pom);

    // 手臂略微抬起(参考视频)
    for (const sx of [-1, 1]) {
      const arm = new THREE.Mesh(new THREE.CapsuleGeometry(0.05, 0.16, 4, 8), red);
      arm.position.set(sx * 0.19, 0.36, 0.03);
      arm.rotation.z = sx * -0.85;
      g.add(arm);
      const mitten = new THREE.Mesh(new THREE.SphereGeometry(0.045, 10, 8), white);
      mitten.position.set(sx * 0.265, 0.45, 0.03);
      g.add(mitten);
    }
    g.scale.setScalar(s);
  }

  const x = Math.min(3 / 2 + 1.1, 2.2);
  g.position.set(x, bagY() - 0.35, 0.3);
  sceneGroup.add(g);
}

// 卡扣:按连接表。视频结构:持有环同色的横向圆角长方块(约 1.5:1),
// 骑在目标环弧的正上方(遮挡目标环弧),通过短窄颈连到持有环弧;
// 放置在持有环与目标环圆心连线上、靠近目标环弧的位置,随持有环旋转。
function makeClasps(r, ringColor) {
  const len = params.claspLength;
  const th = params.claspThickness;
  const group = new THREE.Group();
  const useMat = params.useMaterials && matTex.clasp.size > 0;
  let mat = null;
  if (!useMat) {
    mat = new THREE.MeshPhysicalMaterial({
      color: params.claspFollowColor ? ringColor : params.claspColor,
      roughness: 0.25,
      clearcoat: 0.6,
      clearcoatRoughness: 0.2,
    });
  }
  const links = (level.clasps || []).filter((c) => c.holder === r.id);
  for (const c of links) {
    const T0 = ringById.get(c.target);
    if (!T0) continue;
    const pivot = new THREE.Group();
    // 卡扣朝向:持有环圆心 → 目标环圆心(随持有环的组旋转;布局坐标即渲染坐标)
    const a0 = Math.atan2(T0.y - r.y, T0.x - r.x);
    pivot.rotation.z = a0;
    // 持有环→目标环的圆心距(布局坐标),换算为渲染半径上的位置
    const dist = Math.hypot(T0.x - r.x, T0.y - r.y);
    const R = params.ringRadius;
    // 卡扣中心:目标环弧附近(距持有环心 = dist - R,即压在目标环的弧带上)
    const claspR = Math.max(R * 0.4, dist - R);
    if (useMat) {
      // 贴图:卡扣图里方块约占图边 21%(2048 图中约 430px)。
      // 平面尺寸 = 卡扣视觉长 len 的 2 倍再除以 0.21
      const s = len / 0.21;
      const m = new THREE.MeshBasicMaterial({
        map: matTex.clasp.get(MATERIAL_COLORS[r.color % MATERIAL_COLORS.length]),
        transparent: true,
        depthWrite: false,
      });
      const plane = new THREE.Mesh(new THREE.PlaneGeometry(s, s), m);
      plane.position.set(claspR, 0, 0.06);
      plane.rotation.z = -HALF_PI;
      plane.renderOrder = 3;
      pivot.add(plane);
    } else {
      // 横向圆角长方块,长边沿目标环弧切向(即垂直于 pivot 的 x 轴)
      const shape = new THREE.Shape();
      const w = len * 0.5; // 半宽
      const h = len * 0.35; // 半高
      const rr = th * 0.55;
      shape.moveTo(-w + rr, -h);
      shape.lineTo(w - rr, -h);
      shape.quadraticCurveTo(w, -h, w, -h + rr);
      shape.lineTo(w, h - rr);
      shape.quadraticCurveTo(w, h, w - rr, h);
      shape.lineTo(-w + rr, h);
      shape.quadraticCurveTo(-w, h, -w, h - rr);
      shape.lineTo(-w, -h + rr);
      shape.quadraticCurveTo(-w, -h, -w + rr, -h);
      const box = new THREE.Mesh(
        new THREE.ExtrudeGeometry(shape, { depth: th * 1.2, bevelEnabled: false }),
        mat,
      );
      box.rotation.z = HALF_PI; // 长边转为垂直 pivot 轴向(沿目标弧切向)
      box.position.set(claspR, 0, th * 1.1);
      box.castShadow = true;
      box.renderOrder = 3;
      pivot.add(box);
    }
    group.add(pivot);
  }
  return group;
}

function addRing(r, color) {
  const R = params.ringRadius;
  const T = params.ringThickness;
  const opening = THREE.MathUtils.degToRad(params.ringOpening);
  const arc = Math.PI * 2 - opening;

  const group = new THREE.Group();
  group.position.copy(worldPos(r.x, r.y));
  // 环与卡扣都在组内,组旋转 = theta(逆时针为正),缺口与卡扣随之转动
  group.rotation.z = r.theta;

  // 彩块材质模式:整张贴图平面(材质自带缺口、质感、光影)
  if (params.useMaterials && matTex.gap.size > 0) {
    // 材质图内环外径约占图边 79%(2048 图中约 1610px),平面尺寸按此校准,
    // 使贴图环的实际外径 = R + T/2
    const s = (R + T / 2) * 2 / 0.79 * 0.9;
    const m = new THREE.MeshBasicMaterial({
      map: matTex.gap.get(MATERIAL_COLORS[r.color % MATERIAL_COLORS.length]),
      transparent: true,
      depthWrite: false,
    });
    const body = new THREE.Mesh(new THREE.PlaneGeometry(s, s), m);
    // 贴图缺口在 12 点方向;gl=0(上)对应旋转 0,gl 编号顺时针 → 旋转 = -gl·90°
    body.rotation.z = -r.gl * HALF_PI;
    group.add(body);

    const clasps = makeClasps(r, color);
    group.add(clasps);

    boardGroup.add(group);
    ringViews.set(r.id, { group, body, mat: m, hl: null, hmat: null, hover: 0, shake: 0, flash: 0 });
    return;
  }

  const mat = new THREE.MeshPhysicalMaterial({
    color: tex.ring ? 0xffffff : color,
    map: tex.ring,
    roughness: 0.3,
    metalness: 0.05,
    clearcoat: 0.8,
    clearcoatRoughness: 0.12,
    emissive: new THREE.Color(params.highlightColor),
    emissiveIntensity: 0,
  });
  const body = new THREE.Mesh(new THREE.TorusGeometry(R, T, 20, 96, arc), mat);
  // 缺口位于 gl 方向:弧线从缺口一侧开始
  // 3D 环体:gl=0(上)时 TorusGeometry 弧从 0° 起画,缺口中心对准 -gl·90°
  body.rotation.z = -r.gl * HALF_PI + opening / 2;
  body.castShadow = true;
  body.receiveShadow = true;
  group.add(body);

  const clasps = makeClasps(r, color);
  group.add(clasps);

  // 边缘高光:悬停或转动时显示
  const hmat = new THREE.MeshBasicMaterial({
    color: params.highlightColor,
    transparent: true,
    opacity: 0,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const hl = new THREE.Mesh(new THREE.TorusGeometry(R, T * 0.45, 8, 96, arc), hmat);
  hl.rotation.z = body.rotation.z;
  hl.position.z = T * 0.6;
  group.add(hl);

  boardGroup.add(group);
  ringViews.set(r.id, {
    group,
    body,
    mat,
    hl,
    hmat,
    hover: 0,
    shake: 0,
    flash: 0,
  });
}

// ---------- 交互 ----------
const raycaster = new THREE.Raycaster();
const pointerNDC = new THREE.Vector2();
const plane = new THREE.Plane(new THREE.Vector3(0, 0, 1), 0);
const hit = new THREE.Vector3();
let finger = null;
let hoveredId = null;

function setPointer(e) {
  const rect = renderer.domElement.getBoundingClientRect();
  pointerNDC.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
  pointerNDC.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
  raycaster.setFromCamera(pointerNDC, camera);
  if (raycaster.ray.intersectPlane(plane, hit)) {
    if (finger) finger.position.set(hit.x + 0.35, hit.y - 0.35, 1);
  }
}

function pickRing() {
  // 几何拾取:指针到各环圆弧带(半径 R±(T/2+余量))的最短距离,取最近且未消失的环。
  // 不依赖渲染矩阵与贴图透明区域,重叠时选弧带最近的环。
  let best = null;
  let bestDist = Infinity;
  for (const r of level.rings) {
    if (r.gone) continue;
    const c = worldPos(r.x, r.y);
    const d = Math.hypot(hit.x - c.x, hit.y - c.y);
    const off = Math.abs(d - params.ringRadius);
    if (off > params.ringThickness * 1.6) continue;
    // 距离权重:弧带偏移为主,同一环选离圆心近的(视觉上环体在前)
    if (off < bestDist) {
      bestDist = off;
      best = r.id;
    }
  }
  return best;
}

renderer.domElement.addEventListener('pointermove', (e) => {
  setPointer(e);
  if (finger) finger.visible = true;
  if (drag) dragRing();
  else hoveredId = pickRing();
});
renderer.domElement.addEventListener('pointerleave', () => {
  if (!drag) hoveredId = null;
  if (finger) finger.visible = false;
});
renderer.domElement.addEventListener('pointerdown', (e) => {
  setPointer(e);
  if (finger) finger.userData.press = 0.18;
  if (won) return;
  const id = pickRing();
  if (id === null) return;
  renderer.domElement.setPointerCapture(e.pointerId);
  drag = { id, lastAngle: pointerAngle(ringById.get(id)) };
  hoveredId = id;
});
renderer.domElement.addEventListener('pointerup', endDrag);
renderer.domElement.addEventListener('pointercancel', endDrag);

let drag = null;
function endDrag() {
  drag = null;
}

// 指针相对环圆心的角度(世界坐标平面)
function pointerAngle(r) {
  const c = worldPos(r.x, r.y);
  return Math.atan2(hit.y - c.y, hit.x - c.x);
}

const wrapAngle = (a) => Math.atan2(Math.sin(a), Math.cos(a));

// 按住拖动:环跟随指针的角度增量转动,想转多少转多少;被卡扣挡住则停在最后一个可行角度
function dragRing() {
  const r = ringById.get(drag.id);
  const v = ringViews.get(drag.id);
  if (!r || r.gone || !v) return;
  const a = pointerAngle(r);
  const delta = wrapAngle(a - drag.lastAngle);
  drag.lastAngle = a;
  if (Math.abs(delta) < 1e-6) return;

  const res = sweep(r, level.rings, geo(), r.theta + delta, SWEEP_STEP, level.clasps || []);
  r.theta = res.theta;
  v.group.rotation.z = r.theta;
  if (res.broke) {
    breakRing(drag.id);
    return;
  }
  if (!res.ok) {
    v.shake = 0.25;
    flashBlockers(r);
    setStatus('转动被其他环的卡扣挡住了。');
  }
}

// 被卡住的环闪红,提示是哪个环的卡扣挡住了转动
function flashBlockers(r) {
  for (const id of caughtIds(r, level.rings, geo(), level.clasps || [])) {
    const bv = ringViews.get(id);
    if (bv) bv.flash = 0.45;
  }
}

// 缺口对准卡扣:环解开。视频模式 = 整环瞬间消失+小碎片爆散;否则碎成弧段。卡扣留在原位
function breakRing(id) {
  const r = ringById.get(id);
  r.gone = true;
  if (params.vanishMode) vanishRing(id);
  else shatterRing(id);
  drag = null;
  setStatus('缺口对准卡扣,这个环解开了。');
}

// 视频消除:整环快速淡出(数十毫秒),小碎片从缺口端头附近爆出
function vanishRing(id) {
  const v = ringViews.get(id);
  const r = ringById.get(id);
  if (!v) return;
  const pos = v.group.position.clone();
  const rot = v.group.rotation.z;

  // 环身挂进 fx 组做快速淡出,卡扣组留在原位
  const wrapper = new THREE.Group();
  wrapper.position.copy(pos);
  wrapper.rotation.z = rot;
  v.group.remove(v.body);
  v.body.position.set(0, 0, 0);
  wrapper.add(v.body);
  v.body = null;
  if (v.hl) {
    v.group.remove(v.hl);
    v.hl.geometry.dispose();
    v.hmat.dispose();
    v.hl = null;
  }
  fxGroup.add(wrapper);
  vanishing.push({ g: wrapper, mat: v.mat, life: params.vanishTime, total: params.vanishTime });

  // 小碎片:从缺口两侧端头附近爆出,小而快
  const gapA = worldAngle(r.gl) + r.theta;
  const pal = palette();
  const color = pal[r.color] || new THREE.Color(params.claspColor);
  const N = params.burstPieces;
  for (let i = 0; i < N; i++) {
    const side = i % 2 === 0 ? 1 : -1;
    const a = gapA + side * THREE.MathUtils.degToRad(params.ringOpening) * 0.25;
    const pieceMat = new THREE.MeshBasicMaterial({ color, transparent: true });
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.06, 0.06), pieceMat);
    mesh.position.set(
      pos.x + params.ringRadius * Math.cos(a),
      pos.y + params.ringRadius * Math.sin(a),
      0.3,
    );
    fxGroup.add(mesh);
    shards.push({
      mesh,
      vx: Math.cos(a) * rand(1.5, 3.5) + side * 0.6,
      vy: Math.sin(a) * rand(1.5, 3.5) + rand(0.3, 1.2),
      w: rand(-10, 10),
      life: 0.45,
      total: 0.45,
    });
  }

  spawnCandies(r, pos);
}

function updateVanishing(dt) {
  for (let i = vanishing.length - 1; i >= 0; i--) {
    const f = vanishing[i];
    f.life -= dt;
    const k = Math.max(0, f.life / f.total);
    f.mat.transparent = true;
    f.mat.opacity = k;
    if (f.life <= 0) {
      fxGroup.remove(f.g);
      f.g.traverse((o) => {
        if (o.geometry) o.geometry.dispose();
      });
      f.mat.dispose();
      vanishing.splice(i, 1);
    }
  }
}

// 自动化测试读取内部状态用;不影响玩法
window.__rrDebug = {
  broken: () => (level ? level.rings.filter((r) => r.gone).length : 0),
  state: () =>
    level ? level.rings.map((r) => ({ id: r.id, x: r.x, y: r.y, theta: r.theta, gl: r.gl, gone: r.gone })) : [],
  clasps: () => (level ? level.clasps : []),
  step,
};

// ---------- 动画:碎裂、糖果、特效 ----------
// 环碎裂后只移除环身与高光,卡扣组留在原位继续参与判定
function retireRingBody(id) {
  const v = ringViews.get(id);
  v.group.remove(v.body);
  if (v.hl) v.group.remove(v.hl);
  v.body.geometry.dispose();
  if (v.hl) v.hl.geometry.dispose();
  v.mat.dispose();
  if (v.hmat) v.hmat.dispose();
  v.body = null;
  v.hl = null;
}

function shatterRing(id) {
  const v = ringViews.get(id);
  const r = ringById.get(id);
  if (!v) return;
  const pos = v.group.position.clone();
  const N = Math.max(4, params.shatterPieces);
  const seg = (Math.PI * 2) / N;
  const arcLen = seg * 0.85;
  const base = v.group.rotation.z;
  for (let i = 0; i < N; i++) {
    const mesh = new THREE.Mesh(
      new THREE.TorusGeometry(params.ringRadius, params.ringThickness, 8, 12, arcLen),
      v.mat.clone(),
    );
    mesh.material.transparent = true;
    mesh.castShadow = true;
    const center = base + i * seg + seg / 2;
    mesh.rotation.z = center - arcLen / 2;
    mesh.position.copy(pos);
    fxGroup.add(mesh);
    const speed = rand(1.2, 2.4);
    shards.push({
      mesh,
      vx: Math.cos(center) * speed,
      vy: Math.sin(center) * speed + rand(0.5, 1.2),
      w: rand(-6, 6),
      life: 0.7,
      total: 0.7,
    });
  }
  retireRingBody(id);
  spawnCandies(r, pos);
  spawnEffect(pos, r.color);
}

function updateShards(dt) {
  for (let i = shards.length - 1; i >= 0; i--) {
    const s = shards[i];
    s.life -= dt;
    s.vy -= 6 * dt;
    s.mesh.position.x += s.vx * dt;
    s.mesh.position.y += s.vy * dt;
    s.mesh.rotation.z += s.w * dt;
    s.mesh.material.opacity = Math.max(0, s.life / s.total);
    if (s.life <= 0) {
      fxGroup.remove(s.mesh);
      s.mesh.geometry.dispose();
      s.mesh.material.dispose();
      shards.splice(i, 1);
    }
  }
}

function spawnCandies(r, pos) {
  const pal = palette();
  const customCandy = !!params.candyImage;
  for (let i = 0; i < params.candyPerRing; i++) {
    const mat = new THREE.SpriteMaterial({
      map: tex.candy,
      color: customCandy ? 0xffffff : pal[r.color],
      transparent: true,
    });
    const sprite = new THREE.Sprite(mat);
    sprite.scale.set(0.28, 0.28, 1);
    sprite.position.copy(pos).add(new THREE.Vector3(rand(-0.15, 0.15), rand(-0.1, 0.1), 0.5));
    fxGroup.add(sprite);
    candies.push({ sprite, vx: rand(-1.2, 1.2), vy: rand(0.5, 2.0), phase: 'fly', life: 0 });
  }
}

function spawnEffect(pos) {
  const count = params.effectParticles;
  const color = new THREE.Color(params.effectColor);
  for (let i = 0; i < count; i++) {
    const mat = new THREE.SpriteMaterial({ map: tex.effect, color, transparent: true, depthWrite: false });
    const s = new THREE.Sprite(mat);
    s.scale.set(0.2, 0.2, 1);
    s.position.copy(pos).setZ(0.8);
    const a = rand(0, Math.PI * 2);
    const sp = rand(1, 3);
    fxGroup.add(s);
    particles.push({ sprite: s, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, life: params.effectDuration, total: params.effectDuration });
  }
  // 碎裂时的冲击环
  const ringMat = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.9, depthWrite: false });
  const ring = new THREE.Mesh(new THREE.RingGeometry(params.ringRadius * 0.9, params.ringRadius, 48), ringMat);
  ring.position.copy(pos).setZ(0.6);
  fxGroup.add(ring);
  particles.push({ sprite: ring, shockwave: true, life: params.effectDuration, total: params.effectDuration, ringMat });
}

function updateRings(dt) {
  for (const [id, v] of ringViews) {
    const r = ringById.get(id);
    v.group.rotation.z = r.theta;
    if (r.gone) continue;

    const target = id === hoveredId || (drag && drag.id === id) ? 1 : 0;
    v.hover += (target - v.hover) * Math.min(1, dt * 10);
    if (params.useMaterials) {
      // 贴图模式:悬停微亮,被挡闪红(用 color 混合)
      if (v.flash > 0) {
        v.flash -= dt;
        v.mat.color.setRGB(1, 0.45, 0.45);
      } else if (v.hover > 0.02) {
        const k = 1 + v.hover * 0.22 * params.highlightStrength;
        v.mat.color.setRGB(k, k, k);
      } else {
        v.mat.color.setRGB(1, 1, 1);
      }
    } else {
      // 悬停或拖动时显示边缘高光
      v.hmat.opacity = v.hover * 0.85 * params.highlightStrength;
      if (v.flash > 0) {
        v.flash -= dt;
        v.mat.emissive.set(0xff4444);
        v.mat.emissiveIntensity = 0.8;
      } else {
        v.mat.emissive.set(params.highlightColor);
        v.mat.emissiveIntensity = v.hover * 0.35 * params.highlightStrength;
      }
    }

    if (v.shake > 0) v.shake -= dt;
    const base = worldPos(r.x, r.y);
    v.group.position.x = base.x + (v.shake > 0 ? Math.sin(v.shake * 60) * 0.06 : 0);
    v.group.position.y = base.y;
  }
}

// 糖果三段:抛出(重力)→ 归位(朝袋口加速)→ 被收集(缩放淡出,袋口脉动,计数发光)
function updateCandies(dt) {
  const g = params.candyFallSpeed * GRAVITY_SCALE;
  const mouth = bagMouthPos();
  const homeY = mouth.y;
  for (let i = candies.length - 1; i >= 0; i--) {
    const c = candies[i];
    const p = c.sprite.position;
    if (c.phase === 'fly') {
      c.vy -= g * dt;
      p.x += c.vx * dt;
      p.y += c.vy * dt;
      // 掉到袋口高度后转为朝袋口归位
      if (c.vy < 0 && p.y <= homeY + 0.5) {
        c.phase = 'home';
        c.t = 0;
      }
    } else if (c.phase === 'home') {
      c.t += dt;
      const k = Math.min(1, dt * (3 + c.t * 6));
      p.x += (mouth.x - p.x) * k;
      p.y += (mouth.y - p.y) * k;
      p.z += (0.15 - p.z) * k;
      if (Math.hypot(p.x - mouth.x, p.y - mouth.y) < 0.12) {
        c.phase = 'in';
        c.life = 0;
        collected++;
        updateCount(true);
        bagPulse = 0.35;
      }
    } else {
      c.life += dt;
      const s = Math.max(0, 1 - c.life / 0.25);
      c.sprite.scale.setScalar(0.28 * s);
      c.sprite.material.opacity = s;
      if (s <= 0) {
        fxGroup.remove(c.sprite);
        c.sprite.material.dispose();
        candies.splice(i, 1);
      }
    }
  }
}

function updateParticles(dt) {
  for (let i = particles.length - 1; i >= 0; i--) {
    const p = particles[i];
    p.life -= dt;
    const k = Math.max(0, p.life / p.total);
    if (p.shockwave) {
      const s = 1 + (1 - k) * 0.8;
      p.sprite.scale.set(s, s, 1);
      p.ringMat.opacity = k * 0.9;
    } else {
      p.sprite.position.x += p.vx * dt;
      p.sprite.position.y += p.vy * dt;
      p.vx *= 0.96;
      p.vy *= 0.96;
      p.sprite.material.opacity = k;
    }
    if (p.life <= 0) {
      fxGroup.remove(p.sprite);
      if (p.shockwave) {
        p.sprite.geometry.dispose();
        p.ringMat.dispose();
      } else p.sprite.material.dispose();
      particles.splice(i, 1);
    }
  }
}

function remainingRings() {
  return level ? level.rings.filter((r) => !r.gone).length : 0;
}

function checkWin() {
  if (!won && level && remainingRings() === 0 && shards.length === 0 && vanishing.length === 0 && candies.length === 0) {
    won = true;
    setStatus(`通关!共收集 ${collected} 颗糖果。点击"重新生成关卡"可换一关。`);
  }
}

// 场景动态:袋口接糖时脉动张开、徽章发光超时熄灭
function updateScene(dt) {
  if (bagPulse > 0) {
    bagPulse -= dt;
    const k = Math.max(0, bagPulse / 0.35);
    const open = 1 + params.bagOpenScale * k * 0.6;
    if (bagGroup) {
      bagGroup.children[1].scale.set(open, open * 0.55, 1);
    }
  } else if (bagGroup) {
    bagGroup.children[1].scale.set(1, 0.55, 1);
  }
  if (countEl.classList.contains('glow') && performance.now() > badgeGlowUntil) {
    countEl.classList.remove('glow');
  }
}

// ---------- 手指 ----------
function createFinger() {
  const mat = new THREE.SpriteMaterial({ map: tex.finger, transparent: true, depthTest: false });
  finger = new THREE.Sprite(mat);
  finger.renderOrder = 10;
  finger.visible = false;
  finger.userData.press = 0;
  scene.add(finger);
}

function updateFinger(dt) {
  if (!finger) return;
  const s = 1.1 * params.fingerScale;
  const press = finger.userData.press > 0 ? 0.85 : 1;
  finger.userData.press = Math.max(0, finger.userData.press - dt);
  finger.scale.set(s * press, s * press, 1);
}

// ---------- 状态与计数 ----------
function setStatus(text) {
  statusEl.textContent = text;
}

function updateCount(glow) {
  countNumEl.textContent = `x ${collected}`;
  if (glow) {
    badgeGlowUntil = performance.now() + params.badgeGlowTime * 1000;
    countEl.classList.add('glow');
  }
}

function rand(a, b) {
  return a + Math.random() * (b - a);
}

// ---------- 尺寸与主循环 ----------
function resize() {
  const w = stage.clientWidth;
  const h = stage.clientHeight;
  renderer.setSize(w, h, false);
  const aspect = w / h;
  const halfH = Math.max(5.6, 3.0 / aspect);
  camera.left = -halfH * aspect;
  camera.right = halfH * aspect;
  camera.top = halfH;
  camera.bottom = -halfH;
  camera.updateProjectionMatrix();

  const s = 12;
  const sc = sun.shadow.camera;
  sc.left = -s;
  sc.right = s;
  sc.top = s;
  sc.bottom = -s;
  sc.near = 0.5;
  sc.far = 30;
  sc.updateProjectionMatrix();
}

function step(dt) {
  updateRings(dt);
  updateVanishing(dt);
  updateShards(dt);
  updateCandies(dt);
  updateParticles(dt);
  updateFinger(dt);
  updateScene(dt);
  checkWin();
  renderer.render(scene, camera);
}

let last = performance.now();
function frame(now) {
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  step(dt);
  requestAnimationFrame(frame);
}

// ---------- 参数面板 ----------
function onParamChange(key, value) {
  if (ASSET_SLOT[key]) return loadAsset(key, value);
  if (key === 'bgColor' || key === 'bgImage') return applyBackground();
  if (HUD_KEYS.has(key)) return applyHud();
  if (LAYOUT_KEYS.has(key)) return newLevel();
  rebuildBoard();
}

function openPanel() {
  buildPanel(document.getElementById('panel'), params, onParamChange, regenerate, resetAll);
}

function regenerate() {
  params.seed = Math.floor(Math.random() * 99999);
  openPanel();
  newLevel();
}

function resetAll() {
  resetParams(params);
  for (const slot of Object.keys(FALLBACK)) tex[slot] = FALLBACK[slot]();
  applyBackground();
  openPanel();
  newLevel();
}

// ---------- 启动 ----------
window.addEventListener('resize', resize);
createFinger();
applyBackground();
applyHud();
loadMaterials();
resize();
openPanel();
newLevel();
requestAnimationFrame((t) => {
  last = t;
  frame(t);
});
