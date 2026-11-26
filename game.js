import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { DEFAULTS } from './config.js';
import { generateLevel } from './level.js';
import { HALF_PI, worldAngle, caughtIds, sweep } from './geom.js';
import { buildPanel, resetParams } from './ui.js';

const params = structuredClone(DEFAULTS);
const LAYOUT_KEYS = new Set(['cols', 'rows', 'ringCount', 'seed']);
const ASSET_SLOT = { ringImage: 'ring', candyImage: 'candy', effectImage: 'effect', fingerImage: 'finger' };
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
  if (slot === 'ring') rebuildBoard();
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
const candies = [];
const particles = [];
let collected = 0;
let won = false;

function newLevel() {
  let res;
  try {
    res = generateLevel({
      cols: params.cols,
      rows: params.rows,
      ringCount: params.ringCount,
      seed: params.seed,
      geo: geo(),
    });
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
  candies.length = 0;
  particles.length = 0;
  rebuildBoard();
  updateCount();
  setStatus(`关卡已生成,共 ${level.rings.length} 个环。按住环拖动可自由转动,缺口对准卡扣后环会自动碎裂。`);
}

function worldPos(x, y) {
  return new THREE.Vector3(x - (params.cols - 1) / 2, y - (params.rows - 1) / 2, 0);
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
  buildTrack();
  const pal = palette();
  for (const r of level.rings) {
    addRing(r, pal[r.color]);
    if (r.gone) retireRingBody(r.id);
  }
}

function buildTrack() {
  const { cols, rows, trackWidth, trackColor } = params;
  const back = new THREE.Mesh(
    new THREE.PlaneGeometry(cols + 0.8, rows + 0.8),
    new THREE.MeshBasicMaterial({ color: trackColor, transparent: true, opacity: 0.25 }),
  );
  back.position.z = -0.5;
  boardGroup.add(back);

  // 只接收阴影的平面:环的投影落在这里
  const shadowCatcher = new THREE.Mesh(
    new THREE.PlaneGeometry(cols + 3, rows + 3),
    new THREE.ShadowMaterial({ opacity: 0.28 }),
  );
  shadowCatcher.position.z = -0.45;
  shadowCatcher.receiveShadow = true;
  boardGroup.add(shadowCatcher);

  const railX = cols / 2 + 0.25 + (trackWidth - 1) * 0.3;
  const railGeo = new THREE.BoxGeometry(0.14, rows + 0.8, 0.14);
  const railMat = new THREE.MeshStandardMaterial({ color: trackColor, roughness: 0.5 });
  for (const sx of [-1, 1]) {
    const rail = new THREE.Mesh(railGeo, railMat);
    rail.position.set(sx * railX, 0, -0.2);
    rail.castShadow = true;
    boardGroup.add(rail);
  }

  const floorY = floorLevel();
  const sleigh = new THREE.Mesh(
    new THREE.BoxGeometry(cols * 0.9, 0.5, 0.4),
    new THREE.MeshStandardMaterial({ color: 0x9e2a2a, roughness: 0.6 }),
  );
  sleigh.position.set(0, floorY - 0.25, 0);
  sleigh.castShadow = true;
  sleigh.receiveShadow = true;
  boardGroup.add(sleigh);
}

function floorLevel() {
  return -params.rows / 2 - 0.9;
}

// 卡扣:两个,位于缺口两侧(gl+1 与 gl+3),随环旋转
function makeClasps(gl) {
  const len = params.claspLength;
  const th = params.claspThickness;
  const mat = new THREE.MeshPhysicalMaterial({
    color: params.claspColor,
    roughness: 0.25,
    clearcoat: 0.6,
    clearcoatRoughness: 0.2,
  });
  const group = new THREE.Group();
  for (const d of [(gl + 1) % 4, (gl + 3) % 4]) {
    const pivot = new THREE.Group();
    pivot.rotation.z = worldAngle(d);
    const capsule = new THREE.Mesh(new THREE.CapsuleGeometry(th, len, 6, 14), mat);
    capsule.rotation.z = HALF_PI;
    capsule.position.set(params.ringRadius + len / 2 - th * 0.5, 0, th * 1.4);
    capsule.castShadow = true;
    pivot.add(capsule);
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
  body.rotation.z = worldAngle(r.gl) + opening / 2;
  body.castShadow = true;
  body.receiveShadow = true;
  group.add(body);

  const clasps = makeClasps(r.gl);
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
  const bodies = [];
  for (const [id, v] of ringViews) if (!ringById.get(id).gone) bodies.push({ id, mesh: v.body });
  const hits = raycaster.intersectObjects(bodies.map((b) => b.mesh), false);
  if (!hits.length) return null;
  return bodies.find((b) => b.mesh === hits[0].object)?.id ?? null;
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

  const res = sweep(r, level.rings, geo(), r.theta + delta, SWEEP_STEP);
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
  for (const id of caughtIds(r, level.rings, geo())) {
    const bv = ringViews.get(id);
    if (bv) bv.flash = 0.45;
  }
}

// 缺口对准卡扣:只碎裂这一个环,它自己的卡扣一起消失
function breakRing(id) {
  const r = ringById.get(id);
  r.gone = true;
  shatterRing(id);
  drag = null;
  setStatus('缺口对准卡扣,这个环碎掉了。');
}

// ---------- 动画:碎裂、糖果、特效 ----------
// 环碎裂后只移除环身与高光,卡扣组留在原位继续参与判定
function retireRingBody(id) {
  const v = ringViews.get(id);
  v.group.remove(v.body, v.hl);
  v.body.geometry.dispose();
  v.hl.geometry.dispose();
  v.mat.dispose();
  v.hmat.dispose();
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
    candies.push({ sprite, vx: rand(-1.2, 1.2), vy: rand(0.5, 2.0), bounces: 0, landed: false, life: 0 });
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

    // 悬停或拖动时显示边缘高光
    const target = id === hoveredId || (drag && drag.id === id) ? 1 : 0;
    v.hover += (target - v.hover) * Math.min(1, dt * 10);
    v.hmat.opacity = v.hover * 0.85 * params.highlightStrength;
    if (v.flash > 0) {
      v.flash -= dt;
      v.mat.emissive.set(0xff4444);
      v.mat.emissiveIntensity = 0.8;
    } else {
      v.mat.emissive.set(params.highlightColor);
      v.mat.emissiveIntensity = v.hover * 0.35 * params.highlightStrength;
    }

    if (v.shake > 0) v.shake -= dt;
    const base = worldPos(r.x, r.y);
    v.group.position.x = base.x + (v.shake > 0 ? Math.sin(v.shake * 60) * 0.06 : 0);
    v.group.position.y = base.y;
  }
}

function updateCandies(dt) {
  const floorY = floorLevel() + 0.25;
  const g = params.candyFallSpeed * GRAVITY_SCALE;
  for (let i = candies.length - 1; i >= 0; i--) {
    const c = candies[i];
    if (!c.landed) {
      c.vy -= g * dt;
      c.sprite.position.x += c.vx * dt;
      c.sprite.position.y += c.vy * dt;
      if (c.sprite.position.y <= floorY) {
        c.sprite.position.y = floorY;
        c.bounces++;
        c.vy = -c.vy * 0.35;
        c.vx *= 0.6;
        if (Math.abs(c.vy) < 0.4 || c.bounces >= 2) {
          c.landed = true;
          collected++;
          updateCount();
        }
      }
    } else {
      c.life += dt;
      const k = Math.max(0, 1 - c.life / 0.4);
      c.sprite.material.opacity = k;
      if (k <= 0) {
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
  if (!won && level && remainingRings() === 0 && shards.length === 0 && candies.every((c) => c.landed)) {
    won = true;
    setStatus(`通关!共收集 ${collected} 颗糖果。点击"重新生成关卡"可换一关。`);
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

function updateCount() {
  countEl.textContent = `x ${collected}`;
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
  const halfH = Math.max(params.rows / 2 + 1.5, (params.cols / 2 + 1.0) / aspect);
  camera.left = -halfH * aspect;
  camera.right = halfH * aspect;
  camera.top = halfH;
  camera.bottom = -halfH;
  camera.updateProjectionMatrix();

  const s = Math.max(params.cols, params.rows) + 3;
  const sc = sun.shadow.camera;
  sc.left = -s;
  sc.right = s;
  sc.top = s;
  sc.bottom = -s;
  sc.near = 0.5;
  sc.far = 30;
  sc.updateProjectionMatrix();
}

let last = performance.now();
function frame(now) {
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  updateRings(dt);
  updateShards(dt);
  updateCandies(dt);
  updateParticles(dt);
  updateFinger(dt);
  checkWin();
  renderer.render(scene, camera);
  requestAnimationFrame(frame);
}

// ---------- 参数面板 ----------
function onParamChange(key, value) {
  if (ASSET_SLOT[key]) return loadAsset(key, value);
  if (key === 'bgColor' || key === 'bgImage') return applyBackground();
  if (LAYOUT_KEYS.has(key)) return newLevel();
  rebuildBoard();
}

function openPanel() {
  buildPanel(document.getElementById('panel'), params, onParamChange, regenerate, resetAll);
}

function regenerate() {
  params.seed = 1 + Math.floor(Math.random() * 99998);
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
resize();
openPanel();
newLevel();
requestAnimationFrame((t) => {
  last = t;
  frame(t);
});
