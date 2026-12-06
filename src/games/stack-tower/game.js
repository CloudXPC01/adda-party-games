// Stack Tower: one-tap 3D stacking. three.js is loaded lazily; a CSS fallback shows if WebGL fails.
import './style.css';

const PALETTE = ['#ff4fa3', '#ffd23f', '#7fd1ff', '#b8f06a', '#ff8a3d', '#c4b1ff', '#4fe0b5'];
const KRAFT = 0xc49a6c;
const SLAB_H = 0.6;
const START = 3.0;
const AMP = 3.1;
const TOL = 0.14;
const KEEP = 30;           // slabs kept in the scene; older ones are far below the view
const CAM_OFF = [20, 22, 20];

export async function mount(root, ctx) {
  const { h, ui, sound, haptic, store } = ctx;

  const hud = h('div.st-hud');
  const wrap = h('div.st-wrap');
  root.append(ctx.topbar('Stack Tower'), h('div.stage', wrap));

  let THREE;
  let renderer = null;
  try {
    THREE = await import('three');
    const canvas = h('canvas.st-canvas');
    renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    wrap.append(canvas);
  } catch (e) {
    console.warn('WebGL unavailable', e);
    renderer = null;
  }
  if (!renderer) {
    wrap.append(h('div.st-fallback',
      h('div.stk.paper', { style: { padding: '16px' } }, h('p', 'This phone cannot draw the 3D tower. Try another browser or device.')),
      ui.button('Done', () => ctx.exit(), { color: 'sun' })));
    return () => {};
  }
  if (!root.isConnected) { renderer.dispose(); return () => {}; }

  const canvas = renderer.domElement;
  renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(KRAFT);
  scene.fog = new THREE.Fog(KRAFT, 36, 54);
  const camera = new THREE.OrthographicCamera(-5, 5, 7, -7, 0.1, 120);

  scene.add(new THREE.HemisphereLight(0xffffff, 0xc49a6c, 1.45));
  const sun = new THREE.DirectionalLight(0xfff4e6, 2.0);
  sun.castShadow = true;
  sun.shadow.mapSize.set(1024, 1024);
  Object.assign(sun.shadow.camera, { left: -9, right: 9, top: 9, bottom: -9, near: 1, far: 45 });
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 0.03;
  scene.add(sun, sun.target);

  const ground = new THREE.Mesh(new THREE.PlaneGeometry(80, 80), new THREE.ShadowMaterial({ opacity: 0.25 }));
  ground.rotation.x = -Math.PI / 2;
  ground.receiveShadow = true;
  scene.add(ground);

  // ---- slab geometry: coloured body + slightly wider white cap (die-cut lip), unit size, centred ----
  const body = new THREE.BoxGeometry(0.98, 0.86, 0.98).translate(0, 0.43 - 0.5, 0).toNonIndexed();
  const cap = new THREE.BoxGeometry(1, 0.14, 1).translate(0, 0.93 - 0.5, 0).toNonIndexed();
  const bodyCount = body.attributes.position.count;
  const total = bodyCount + cap.attributes.position.count;
  const unit = new THREE.BufferGeometry();
  const pos = new Float32Array(total * 3), nor = new Float32Array(total * 3);
  pos.set(body.attributes.position.array, 0); pos.set(cap.attributes.position.array, bodyCount * 3);
  nor.set(body.attributes.normal.array, 0); nor.set(cap.attributes.normal.array, bodyCount * 3);
  unit.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  unit.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  body.dispose(); cap.dispose();
  const slabMat = new THREE.MeshLambertMaterial({ vertexColors: true });
  const tmpColor = new THREE.Color();

  function slabColor(idx) {
    tmpColor.set(PALETTE[idx % PALETTE.length]).offsetHSL(Math.floor(idx / PALETTE.length) * 0.012, 0, 0);
    return tmpColor;
  }
  function makeSlab(idx) {
    const geo = unit.clone();
    const c = slabColor(idx);
    const col = new Float32Array(total * 3);
    for (let i = 0; i < total; i++) {
      if (i < bodyCount) { col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b; }
      else { col[i * 3] = 1; col[i * 3 + 1] = 1; col[i * 3 + 2] = 1; }
    }
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    const mesh = new THREE.Mesh(geo, slabMat);
    mesh.castShadow = true; mesh.receiveShadow = true;
    scene.add(mesh);
    return mesh;
  }
  function killMesh(m) { scene.remove(m); m.geometry.dispose(); }

  // ---- HUD ----
  const scoreEl = h('div.stk.st-score.print', '0');
  const bestEl = h('span.pill', `Best ${store.get('best', 0)}`);
  const comboEl = h('div.stk.st-combo.print.c-lime', { hidden: true });
  hud.append(scoreEl, bestEl, comboEl);
  const hint = h('div.st-hint.marker', 'Tap to drop the slab');
  wrap.append(hud, hint);

  // ---- state ----
  let state = 'play';     // play | over
  let score = 0, combo = 0, bestScore = store.get('best', 0);
  let tower = [];          // { mesh, x, z, w, d }
  let cur = null;          // moving slab
  let falling = [];
  let pulses = [];
  let camY = 0, lightY = 0;
  let overEl = null;
  const timers = new Set();
  const later = (fn, ms) => { const t = setTimeout(() => { timers.delete(t); fn(); }, ms); timers.add(t); };
  const topY = () => (score + 1) * SLAB_H;       // base of the next slab

  function setScore(v) {
    scoreEl.textContent = String(v);
    scoreEl.classList.remove('st-score--pop'); void scoreEl.offsetWidth; scoreEl.classList.add('st-score--pop');
  }
  function showCombo(c) {
    if (c < 1) { comboEl.hidden = true; return; }
    comboEl.textContent = c === 1 ? 'PERFECT!' : `PERFECT x${c}`;
    comboEl.hidden = false;
    comboEl.classList.remove('st-combo--show'); void comboEl.offsetWidth; comboEl.classList.add('st-combo--show');
  }

  function omega() { return 1.9 + Math.min(score * 0.05, 2.2); }

  function spawn() {
    const top = tower[tower.length - 1];
    const idx = score + 1;
    const axis = idx % 2 === 1 ? 'x' : 'z';
    const mesh = makeSlab(idx);
    mesh.scale.set(top.w, SLAB_H, top.d);
    mesh.position.set(top.x, idx * SLAB_H + SLAB_H / 2, top.z);
    cur = { mesh, axis, phase: Math.random() < 0.5 ? -Math.PI / 2 : Math.PI / 2, pos: 0, idx };
    cur.pos = AMP * Math.sin(cur.phase);
    mesh.position[axis] = cur.pos;
  }

  function startGame() {
    for (const t of tower) killMesh(t.mesh);
    if (cur) killMesh(cur.mesh);
    for (const f of falling) killMesh(f.mesh);
    tower = []; falling = []; pulses = []; cur = null;
    score = 0; combo = 0; state = 'play';
    scoreEl.textContent = '0'; showCombo(0);
    hint.hidden = false;
    if (overEl) { overEl.remove(); overEl = null; }
    const mesh = makeSlab(0);
    mesh.scale.set(START, SLAB_H, START);
    mesh.position.set(0, SLAB_H / 2, 0);
    tower.push({ mesh, x: 0, z: 0, w: START, d: START });
    camY = topY() - 2.2; lightY = camY;
    spawn();
  }

  function addFalling(x, z, w, d, y, idx, axis, dirSign) {
    const mesh = makeSlab(idx);
    mesh.scale.set(w, SLAB_H, d);
    mesh.position.set(x, y, z);
    falling.push({
      mesh,
      vx: axis === 'x' ? dirSign * 1.6 : 0,
      vz: axis === 'z' ? dirSign * 1.6 : 0,
      vy: 1.5,
      wx: axis === 'z' ? dirSign * 2.6 : 0,
      wz: axis === 'x' ? -dirSign * 2.6 : 0,
    });
  }

  function drop() {
    if (state !== 'play' || !cur) return;
    hint.hidden = true;
    const top = tower[tower.length - 1];
    const { axis, mesh, idx } = cur;
    const p = cur.pos;
    const c = top[axis];
    const s = axis === 'x' ? top.w : top.d;
    const delta = p - c, ad = Math.abs(delta), sg = Math.sign(delta) || 1;
    const y = idx * SLAB_H + SLAB_H / 2;
    const other = axis === 'x' ? 'z' : 'x';

    if (ad >= s) {          // clean miss
      mesh.position[axis] = p;
      falling.push({ mesh, vx: axis === 'x' ? sg * 1.2 : 0, vz: axis === 'z' ? sg * 1.2 : 0, vy: 0, wx: axis === 'z' ? sg * 1.4 : 0, wz: axis === 'x' ? -sg * 1.4 : 0 });
      cur = null;
      gameOver();
      return;
    }

    let nx = top.x, nz = top.z, nw = top.w, nd = top.d;
    if (ad <= TOL) {        // perfect: snap
      combo++;
      mesh.position[axis] = c;
      if (combo >= 4) { if (axis === 'x') nw = Math.min(START, nw + 0.3); else nd = Math.min(START, nd + 0.3); }
      pulses.push({ mesh, t: 0 });
      sound.play('correct', { volume: 0.8, rate: 1 + Math.min(combo, 10) * 0.05 });
      haptic('success');
      showCombo(combo);
    } else {
      combo = 0; showCombo(0);
      const overlap = s - ad, center = (p + c) / 2;
      if (axis === 'x') { nx = center; nw = overlap; } else { nz = center; nd = overlap; }
      const cutCenter = center + sg * (s / 2);
      if (axis === 'x') addFalling(cutCenter, top.z, ad, top.d, y, idx, 'x', sg);
      else addFalling(top.x, cutCenter, top.w, ad, y, idx, 'z', sg);
      sound.play('block', { volume: 0.85, vary: true });
      haptic('tap');
    }
    if (axis === 'x') { if (ad <= TOL) nx = c; } else if (ad <= TOL) nz = c;
    mesh.scale.set(nw, SLAB_H, nd);
    mesh.position.x = nx; mesh.position.z = nz;
    void other;
    tower.push({ mesh, x: nx, z: nz, w: nw, d: nd });
    if (tower.length > KEEP) killMesh(tower.shift().mesh);
    cur = null;
    score++;
    setScore(score);
    spawn();
  }

  function gameOver() {
    state = 'over';
    sound.play('wrong'); haptic('fail');
    showCombo(0);
    const isBest = score > bestScore;
    if (isBest) { bestScore = score; store.set('best', score); bestEl.textContent = `Best ${score}`; }
    later(() => {
      overEl = h('div.st-over',
        h('div.stk.paper.st-over__card',
          h('span.label', isBest ? 'New best!' : 'Tower down'),
          h('div.print', `${score} high`),
          h('span.pill', `Best ${bestScore}`)),
        h('div.st-over__row',
          ui.button('Retry', () => startGame(), { color: 'sun', size: 'xl', iconName: 'refresh', sfx: 'tap' }),
          ui.button('Done', () => ctx.exit(), { color: 'white', size: 'xl' })));
      wrap.append(overEl);
      if (isBest && score > 2) ctx.celebrate({ count: 70 });
    }, 700);
  }

  // ---- input ----
  const onDown = (e) => { e.preventDefault(); drop(); };
  const onKey = (e) => { if (e.code === 'Space') { e.preventDefault(); drop(); } };
  canvas.addEventListener('pointerdown', onDown);
  window.addEventListener('keydown', onKey);

  // ---- sizing ----
  function layout() {
    const w = wrap.clientWidth, hh = wrap.clientHeight;
    if (!w || !hh) return;
    renderer.setSize(w, hh, false);
    const aspect = w / hh;
    let vh = 14, vw = vh * aspect;
    if (vw < 10.2) { vw = 10.2; vh = vw / aspect; }
    camera.left = -vw / 2; camera.right = vw / 2; camera.top = vh / 2; camera.bottom = -vh / 2;
    camera.updateProjectionMatrix();
  }
  const ro = new ResizeObserver(layout);
  ro.observe(wrap);
  layout();

  // ---- loop ----
  let last = performance.now();
  function tick(now) {
    const dt = Math.min(0.05, (now - last) / 1000); last = now;
    if (state === 'play' && cur) {
      cur.phase += omega() * dt;
      cur.pos = AMP * Math.sin(cur.phase);
      cur.mesh.position[cur.axis] = cur.pos;
    }
    for (let i = falling.length - 1; i >= 0; i--) {
      const f = falling[i];
      f.vy -= 30 * dt;
      f.mesh.position.x += f.vx * dt; f.mesh.position.y += f.vy * dt; f.mesh.position.z += f.vz * dt;
      f.mesh.rotation.x += f.wx * dt; f.mesh.rotation.z += f.wz * dt;
      if (f.mesh.position.y < camY - 16) { killMesh(f.mesh); falling.splice(i, 1); }
    }
    for (let i = pulses.length - 1; i >= 0; i--) {
      const p = pulses[i];
      p.t += dt / 0.28;
      const k = p.t >= 1 ? 1 : 1 + 0.09 * Math.sin(p.t * Math.PI);
      const t = tower.find((q) => q.mesh === p.mesh);
      if (t) p.mesh.scale.set(t.w * k, SLAB_H, t.d * k);
      if (p.t >= 1) pulses.splice(i, 1);
    }
    const goal = topY() - 2.2;
    camY += (goal - camY) * (1 - Math.exp(-5 * dt));
    camera.position.set(CAM_OFF[0], camY + CAM_OFF[1], CAM_OFF[2]);
    camera.lookAt(0, camY, 0);
    const ly = topY() - 1;
    if (ly !== lightY) { lightY = ly; }
    sun.position.set(8, lightY + 13, 4);
    sun.target.position.set(0, lightY, 0);
    renderer.render(scene, camera);
  }

  startGame();
  renderer.setAnimationLoop(tick);

  return () => {
    renderer.setAnimationLoop(null);
    ro.disconnect();
    for (const t of timers) clearTimeout(t);
    timers.clear();
    canvas.removeEventListener('pointerdown', onDown);
    window.removeEventListener('keydown', onKey);
    for (const t of tower) killMesh(t.mesh);
    if (cur) killMesh(cur.mesh);
    for (const f of falling) killMesh(f.mesh);
    tower = []; falling = []; cur = null;
    unit.dispose(); slabMat.dispose();
    ground.geometry.dispose(); ground.material.dispose();
    sun.shadow.map?.dispose();
    renderer.dispose();
    renderer.forceContextLoss?.();
    canvas.remove();
  };
}
