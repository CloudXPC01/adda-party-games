// The 3D bomb. Lazy loaded by game.js so three.js never weighs down the home screen.
import * as THREE from 'three';

const SHARD_COLORS = [0xff4fa3, 0xffd23f, 0x7fd1ff, 0xb8f06a, 0xff8a3d, 0xc4b1ff, 0xffffff];

function glowTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d');
  const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  grad.addColorStop(0, 'rgba(255,255,255,1)');
  grad.addColorStop(0.25, 'rgba(255,255,255,.7)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grad; g.fillRect(0, 0, 64, 64);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function decalTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const g = c.getContext('2d');
  g.clearRect(0, 0, 256, 256);
  g.fillStyle = '#ffffff';
  g.beginPath(); g.arc(128, 128, 120, 0, Math.PI * 2); g.fill();
  g.fillStyle = '#ff4fa3';
  g.beginPath(); g.arc(128, 128, 100, 0, Math.PI * 2); g.fill();
  g.fillStyle = '#141414';
  g.font = '170px "Dela Gothic One", "Arial Black", sans-serif';
  g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText('!', 128, 138);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** Creates the bomb inside `container`. Throws if WebGL is unavailable. */
export function createBomb(container) {
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'low-power' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setClearColor(0x000000, 0);
  const canvas = renderer.domElement;
  canvas.className = 'pb-canvas';
  canvas.setAttribute('aria-label', 'A bomb with a lit fuse');
  container.append(canvas);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(32, 1, 0.1, 50);
  const disposables = [];
  const track = (o) => { disposables.push(o); return o; };

  // lights
  scene.add(new THREE.HemisphereLight(0xffffff, 0x8a5a3a, 1.4));
  const key = new THREE.DirectionalLight(0xffffff, 3.2); key.position.set(-3, 4, 5); scene.add(key);
  const rim = new THREE.DirectionalLight(0xff4fa3, 2.2); rim.position.set(4, 1, -3); scene.add(rim);

  const root = new THREE.Group();   // wobble / squash / shake
  scene.add(root);
  const bomb = new THREE.Group();
  root.add(bomb);

  // body
  const bodyMat = track(new THREE.MeshStandardMaterial({ color: 0x1b1b1f, roughness: 0.32, metalness: 0.25, emissive: 0xff1010, emissiveIntensity: 0 }));
  const body = new THREE.Mesh(track(new THREE.SphereGeometry(1, 56, 40)), bodyMat);
  bomb.add(body);

  // sticker decal on the front
  const decalMat = track(new THREE.MeshStandardMaterial({ map: track(decalTexture()), transparent: true, alphaTest: 0.5, roughness: 0.5, emissive: 0xff1010, emissiveIntensity: 0 }));
  const decal = new THREE.Mesh(track(new THREE.SphereGeometry(1.012, 32, 24, Math.PI / 2 - 0.42, 0.84, Math.PI / 2 - 0.42, 0.84)), decalMat);
  decal.rotation.x = 0.0;
  bomb.add(decal);

  // cap
  const capMat = track(new THREE.MeshStandardMaterial({ color: 0x8b919c, roughness: 0.35, metalness: 0.8 }));
  const cap = new THREE.Mesh(track(new THREE.CylinderGeometry(0.24, 0.32, 0.3, 28)), capMat);
  cap.position.y = 1.04;
  bomb.add(cap);
  const ring = new THREE.Mesh(track(new THREE.TorusGeometry(0.3, 0.05, 12, 32)), capMat);
  ring.rotation.x = Math.PI / 2; ring.position.y = 0.92;
  bomb.add(ring);

  // fuse
  const curve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, 1.18, 0), new THREE.Vector3(0.04, 1.5, 0), new THREE.Vector3(0.34, 1.8, 0),
    new THREE.Vector3(0.74, 1.74, 0), new THREE.Vector3(0.92, 2.0, 0),
  ]);
  const fuseMat = track(new THREE.MeshStandardMaterial({ color: 0xd8b078, roughness: 0.9 }));
  const fuse = new THREE.Mesh(track(new THREE.TubeGeometry(curve, 40, 0.055, 8, false)), fuseMat);
  bomb.add(fuse);
  const tip = curve.getPoint(1);

  // spark sprites
  const glowTex = track(glowTexture());
  const N = 42;
  const pos = new Float32Array(N * 3);
  const col = new Float32Array(N * 3);
  const life = new Float32Array(N);
  const vel = new Float32Array(N * 3);
  const sparkGeo = track(new THREE.BufferGeometry());
  sparkGeo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  sparkGeo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  const sparkMat = track(new THREE.PointsMaterial({ size: 0.34, map: glowTex, vertexColors: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, sizeAttenuation: true }));
  const sparks = new THREE.Points(sparkGeo, sparkMat);
  sparks.frustumCulled = false;
  bomb.add(sparks);
  for (let i = 0; i < N; i++) life[i] = Math.random();
  const tipGlowMat = track(new THREE.SpriteMaterial({ map: glowTex, color: 0xffb347, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
  const tipGlow = new THREE.Sprite(tipGlowMat);
  tipGlow.position.copy(tip); tipGlow.scale.setScalar(0.9);
  bomb.add(tipGlow);
  const tipLight = new THREE.PointLight(0xffa040, 4, 6, 2);
  tipLight.position.copy(tip).add(new THREE.Vector3(0, 0.1, 0.5));
  bomb.add(tipLight);
  const redLight = new THREE.PointLight(0xff2040, 0, 8, 2);
  redLight.position.set(0, 0.2, 2.4);
  scene.add(redLight);

  // explosion pieces
  const shardGeo = track(new THREE.TetrahedronGeometry(0.2));
  const shardMats = SHARD_COLORS.map((c) => track(new THREE.MeshBasicMaterial({ color: c })));
  const shards = [];
  const flashMat = track(new THREE.SpriteMaterial({ map: glowTex, color: 0xff4fa3, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, opacity: 0 }));
  const flash = new THREE.Sprite(flashMat);
  flash.position.set(0, 0.3, 0.5);
  scene.add(flash);

  // state
  let tension = 0, remainMs = 1e9;
  let exploded = false, explodeAt = 0;
  let sq = 0, sqv = 0;      // squash spring
  let rz = 0, rzv = 0;      // wobble spring
  let ry = 0, ryv = 0;
  let last = performance.now();
  let raf = 0;
  let disposed = false;

  function layout() {
    const w = Math.max(1, container.clientWidth), hgt = Math.max(1, container.clientHeight);
    renderer.setSize(w, hgt, false);
    camera.aspect = w / hgt;
    const tan = Math.tan((camera.fov * Math.PI) / 360);
    const needH = 4.1, needW = 3.5; // world units that must fit
    const dist = Math.max(needH / 2 / tan, needW / 2 / (tan * camera.aspect)) + 1;
    camera.position.set(0, 0.55, dist);
    camera.lookAt(0, 0.55, 0);
    camera.updateProjectionMatrix();
  }
  layout();
  const ro = new ResizeObserver(layout);
  ro.observe(container);

  function emit(i) {
    pos[i * 3] = tip.x + (Math.random() - 0.5) * 0.05;
    pos[i * 3 + 1] = tip.y + 0.04;
    pos[i * 3 + 2] = (Math.random() - 0.5) * 0.05;
    vel[i * 3] = (Math.random() - 0.3) * 1.2;
    vel[i * 3 + 1] = 0.8 + Math.random() * 1.6;
    vel[i * 3 + 2] = (Math.random() - 0.5) * 1.2;
    life[i] = 1;
  }

  function frame(now) {
    raf = requestAnimationFrame(frame);
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    const t = now / 1000;
    const danger = remainMs < 4000 ? 1 - remainMs / 4000 : 0;
    const pulse = 0.55 + 0.45 * Math.sin(t * (10 + danger * 22));

    if (!exploded) {
      // springs
      sqv += (-70 * sq - 9 * sqv) * dt; sq += sqv * dt;
      rzv += (-60 * rz - 5 * rzv) * dt; rz += rzv * dt;
      ryv += (-40 * ry - 4 * ryv) * dt; ry += ryv * dt;
      const idle = Math.sin(t * 1.6) * 0.03;
      bomb.scale.set(1 - sq * 0.55, 1 + sq, 1 - sq * 0.55);
      bomb.position.y = idle - (sq < 0 ? sq * 0.2 : 0);
      const amp = danger * 0.07 + tension * tension * 0.015;
      root.position.set((Math.random() - 0.5) * amp, (Math.random() - 0.5) * amp, 0);
      root.rotation.set(0, ry + Math.sin(t * 0.9) * 0.25, rz + Math.sin(t * 1.3) * 0.03 + (Math.random() - 0.5) * danger * 0.06);
      const glow = tension ** 3 * 0.45 + danger * (0.55 + 0.6 * pulse);
      bodyMat.emissiveIntensity = glow; decalMat.emissiveIntensity = glow * 0.6;
      redLight.intensity = glow * 14;
      tipLight.intensity = 3 + Math.sin(t * 30) * 1.2 + tension * 4;
      tipGlow.scale.setScalar(0.7 + Math.sin(t * 28) * 0.1 + tension * 0.5);
      // sparks
      const rate = 1 + tension * 1.5;
      for (let i = 0; i < N; i++) {
        life[i] -= dt * (1.4 + rate * 0.5);
        if (life[i] <= 0) emit(i);
        pos[i * 3] += vel[i * 3] * dt;
        pos[i * 3 + 1] += vel[i * 3 + 1] * dt;
        pos[i * 3 + 2] += vel[i * 3 + 2] * dt;
        vel[i * 3 + 1] -= 3.2 * dt;
        const f = Math.max(0, life[i]);
        col[i * 3] = f; col[i * 3 + 1] = f * (0.45 + 0.4 * f); col[i * 3 + 2] = f * 0.12;
      }
      sparkGeo.attributes.position.needsUpdate = true;
      sparkGeo.attributes.color.needsUpdate = true;
    } else {
      const age = (now - explodeAt) / 1000;
      for (const s of shards) {
        s.v.y -= 5 * dt;
        s.mesh.position.addScaledVector(s.v, dt);
        s.mesh.rotation.x += s.spin.x * dt; s.mesh.rotation.y += s.spin.y * dt;
        const k = Math.max(0, 1 - age / 1.9);
        s.mesh.scale.setScalar(s.base * (0.3 + 0.7 * k));
        s.mesh.visible = k > 0.02;
      }
      flashMat.opacity = Math.max(0, 1 - age * 2.6);
      flash.scale.setScalar(2 + age * 9);
      redLight.intensity = Math.max(0, 14 * (1 - age * 3));
    }
    renderer.render(scene, camera);
  }
  raf = requestAnimationFrame(frame);

  return {
    canvas,
    /** wobble + squash on each pass */
    pass() {
      if (exploded) return;
      sqv -= 5.5; rzv += (Math.random() > 0.5 ? 1 : -1) * 3.2; ryv += (Math.random() - 0.5) * 6;
    },
    setTension(t, remaining) { tension = Math.max(0, Math.min(1, t)); remainMs = remaining; },
    explode() {
      if (exploded) return;
      exploded = true; explodeAt = performance.now();
      bomb.visible = false; root.position.set(0, 0, 0);
      for (let i = 0; i < 44; i++) {
        const m = new THREE.Mesh(shardGeo, shardMats[i % shardMats.length]);
        const base = 0.7 + Math.random() * 1.3;
        m.scale.setScalar(base);
        m.position.set((Math.random() - 0.5) * 0.8, (Math.random() - 0.4) * 0.8, (Math.random() - 0.5) * 0.8);
        const dir = m.position.clone().normalize().multiplyScalar(2.5 + Math.random() * 4.5);
        dir.y += 2 + Math.random() * 2; dir.z += 1 + Math.random() * 2;
        scene.add(m);
        shards.push({ mesh: m, v: dir, base, spin: new THREE.Vector3((Math.random() - 0.5) * 14, (Math.random() - 0.5) * 14, 0) });
      }
    },
    reset() {
      exploded = false; tension = 0; remainMs = 1e9; sq = sqv = rz = rzv = ry = ryv = 0;
      for (const s of shards) scene.remove(s.mesh);
      shards.length = 0;
      flashMat.opacity = 0;
      bomb.visible = true;
      bodyMat.emissiveIntensity = 0; decalMat.emissiveIntensity = 0; redLight.intensity = 0;
      for (let i = 0; i < N; i++) life[i] = Math.random();
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      cancelAnimationFrame(raf);
      ro.disconnect();
      disposables.forEach((d) => d.dispose?.());
      renderer.dispose();
      try { renderer.forceContextLoss(); } catch { /* ignore */ }
      canvas.remove();
    },
  };
}
