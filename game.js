import * as THREE from 'three';
import { DEFAULTS } from './config.js';
import { DIRS, generateLevel, aliveSetOf, canRemove, blockersOf } from './level.js';
import { buildPanel, resetParams } from './ui.js';

const params = structuredClone(DEFAULTS);
const LAYOUT_KEYS = new Set(['cols', 'rows', 'ringCount', 'seed']);
const ASSET_SLOT = { ringImage: 'ring', candyImage: 'candy', effectImage: 'effect', fingerImage: 'finger' };

const stage = document.getElementById('stage');
const statusEl = document.getElementById('status');
const countEl = document.getElementById('count');

// ---------- 渲染基础 ----------
const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
stage.appendChild(renderer.domElement);

const scene = new THREE.Scene();
const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 100);
camera.position.set(0, 0, 10);
camera.lookAt(0, 0, 0);

scene.add(new THREE.AmbientLight(0xffffff, 0.75));
const sun = new THREE.DirectionalLight(0xffffff, 0.9);
sun.position.set(-2, 3, 6);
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
let alive = new Set();
const ringById = new Map();
const ringAt = new Map();
const ringViews = new Map();
let collected = 0;
let activeAnims = 0;
let won = false;

function newLevel() {
  let res;
  try {
    res = generateLevel({
      cols: params.cols,
      rows: params.rows,
      ringCount: params.ringCount,
      seed: params.seed,
      colorCount: 4,
    });
  } catch (err) {
    setStatus(err.message);
    return;
  }
  level = res.layout;
  alive = aliveSetOf(level.rings);
  ringById.clear();
  ringAt.clear();
  for (const r of level.rings) {
    ringById.set(r.id, r);
    ringAt.set(`${r.x},${r.y}`, r);
  }
  collected = 0;
  won = false;
  activeAnims = 0;
  fxGroup.clear();
  candies.length = 0;
  particles.length = 0;
  rebuildBoard();
  updateCount();
  setStatus(`关卡已生成,共 ${level.rings.length} 个环。点击可移出的环即可解开。`);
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
    if (r.gone) continue;
    addRing(r, pal[r.color]);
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

  const railX = cols / 2 + 0.25 + (trackWidth - 1) * 0.3;
  const railGeo = new THREE.BoxGeometry(0.14, rows + 0.8, 0.14);
  const railMat = new THREE.MeshStandardMaterial({ color: trackColor, roughness: 0.5 });
  for (const sx of [-1, 1]) {
    const rail = new THREE.Mesh(railGeo, railMat);
    rail.position.set(sx * railX, 0, -0.2);
    boardGroup.add(rail);
  }

  const floorY = floorLevel();
  const sleigh = new THREE.Mesh(
    new THREE.BoxGeometry(cols * 0.9, 0.5, 0.4),
    new THREE.MeshStandardMaterial({ color: 0x9e2a2a, roughness: 0.6 }),
  );
  sleigh.position.set(0, floorY - 0.25, 0);
  boardGroup.add(sleigh);
}

function floorLevel() {
  return -params.rows / 2 - 0.9;
}

function addRing(r, color) {
  const opening = THREE.MathUtils.degToRad(params.ringOpening);
  const arc = Math.PI * 2 - opening;
  const dir = DIRS.find((d) => d.name === r.dir);
  const angle = dir.angle + opening / 2;

  const group = new THREE.Group();
  const p = worldPos(r.x, r.y);
  group.position.copy(p);

  const mat = new THREE.MeshStandardMaterial({
    color: tex.ring ? 0xffffff : color,
    map: tex.ring,
    roughness: 0.35,
    metalness: 0.05,
    emissive: new THREE.Color(params.highlightColor),
    emissiveIntensity: 0,
  });
  const body = new THREE.Mesh(
    new THREE.TorusGeometry(params.ringRadius, params.ringThickness, 16, 72, arc),
    mat,
  );
  body.rotation.z = angle;
  group.add(body);

  // 边缘高光:转动或悬停时显示
  const hmat = new THREE.MeshBasicMaterial({
    color: params.highlightColor,
    transparent: true,
    opacity: 0,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const hl = new THREE.Mesh(
    new THREE.TorusGeometry(params.ringRadius, params.ringThickness * 0.45, 8, 72, arc),
    hmat,
  );
  hl.rotation.z = angle;
  hl.position.z = params.ringThickness * 0.6;
  group.add(hl);

  boardGroup.add(group);
  ringViews.set(r.id, { group, body, mat, hl, hmat, hover: 0, shake: 0, flash: 0, anim: null });
}

// ---------- 交互 ----------
const raycaster = new THREE.Raycaster();
const pointerNDC = new THREE.Vector2();
const plane = new THREE.Plane(new THREE.Vector3(0, 0, 1), 0);
const hit = new THREE.Vector3();
let finger = null;
let hoveredId = null;
let pointerInside = false;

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
  pointerInside = true;
  setPointer(e);
  if (finger) finger.visible = true;
  hoveredId = pickRing();
});
renderer.domElement.addEventListener('pointerleave', () => {
  pointerInside = false;
  hoveredId = null;
  if (finger) finger.visible = false;
});
renderer.domElement.addEventListener('pointerdown', (e) => {
  setPointer(e);
  const id = pickRing();
  if (id !== null) tryRemove(id);
  if (finger) finger.userData.press = 0.18;
});

function tryRemove(id) {
  if (!level || won) return;
  const r = ringById.get(id);
  if (!r || r.gone) return;
  if (canRemove(level, r, alive)) {
    r.gone = true;
    alive.delete(`${r.x},${r.y}`);
    startRemoval(r);
    setStatus(`解开一个环,剩余 ${alive.size} 个。`);
  } else {
    const view = ringViews.get(id);
    if (view) view.shake = 0.35;
    const keys = new Set(blockersOf(level, r, alive));
    for (const k of keys) {
      const b = ringAt.get(k);
      const bv = b && ringViews.get(b.id);
      if (bv) bv.flash = 0.45;
    }
    setStatus('这个环被其他环挡住了,先解开挡住它的环。');
  }
}

// ---------- 动画:环移出、糖果、特效 ----------
const candies = [];
const particles = [];
const GRAVITY_SCALE = 1.5;

function startRemoval(r) {
  const view = ringViews.get(r.id);
  if (!view) return;
  const dir = DIRS.find((d) => d.name === r.dir);
  const pos = view.group.position.clone();
  view.anim = { t: 0, dur: 0.5, dx: dir.dx, dy: dir.dy, from: pos };
  activeAnims++;
  spawnCandies(r, pos);
  spawnEffect(pos, r.color);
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

function spawnEffect(pos, colorIndex) {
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
  // 消失时的冲击环
  const ringMat = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.9, depthWrite: false });
  const ring = new THREE.Mesh(new THREE.RingGeometry(params.ringRadius * 0.9, params.ringRadius, 48), ringMat);
  ring.position.copy(pos).setZ(0.6);
  fxGroup.add(ring);
  particles.push({ sprite: ring, shockwave: true, life: params.effectDuration, total: params.effectDuration, ringMat });
}

function updateRings(dt) {
  for (const [id, v] of ringViews) {
    // 悬停:边缘高光 + 轻微摆动模拟转动
    const target = id === hoveredId && !v.anim ? 1 : 0;
    v.hover += (target - v.hover) * Math.min(1, dt * 10);
    v.hmat.opacity = v.hover * 0.85 * params.highlightStrength;
    v.mat.emissiveIntensity = v.hover * 0.35 * params.highlightStrength;
    v.group.rotation.z = Math.sin(performance.now() / 160) * 0.05 * v.hover;

    if (v.flash > 0) {
      v.flash -= dt;
      v.mat.emissiveIntensity = Math.max(v.mat.emissiveIntensity, 0.8);
      v.mat.emissive.set(0xff4444);
    } else {
      v.mat.emissive.set(params.highlightColor);
    }

    if (!v.anim) {
      const r = ringById.get(id);
      const base = worldPos(r.x, r.y);
      if (v.shake > 0) v.shake -= dt;
      v.group.position.x = base.x + (v.shake > 0 ? Math.sin(v.shake * 60) * 0.06 : 0);
      v.group.position.y = base.y;
    } else {
      const a = v.anim;
      a.t += dt;
      const k = Math.min(1, a.t / a.dur);
      const e = k * k;
      const dist = params.cols + params.rows + 2;
      v.group.position.set(a.from.x + a.dx * dist * e, a.from.y + a.dy * dist * e, 0);
      v.group.scale.setScalar(1 - 0.3 * k);
      v.mat.transparent = true;
      v.mat.opacity = 1 - k;
      if (k >= 1) {
        boardGroup.remove(v.group);
        disposeGroup(v.group);
        ringViews.delete(id);
        activeAnims--;
      }
    }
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

function checkWin() {
  if (!won && level && alive.size === 0 && activeAnims === 0 && candies.every((c) => c.landed)) {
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
}

let last = performance.now();
function frame(now) {
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  updateRings(dt);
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
