// Sticker burst: a three.js celebration of die-cut stickers tumbling through 3D space.
// Lazy: three.js is only loaded the first time someone wins something.
import { play } from './sound.js';
import { haptic } from './haptics.js';

const COLORS = ['#ff4fa3', '#ffd23f', '#7fd1ff', '#b8f06a', '#ff8a3d', '#c4b1ff', '#4fe0b5', '#2f5bff'];
let busy = false;

function stickerAtlas() {
  // 4 shapes in a 2x2 atlas: white die-cut border (r=0) + fill mask (g=1)
  const S = 128;
  const c = document.createElement('canvas');
  c.width = c.height = S * 2;
  const g = c.getContext('2d');
  const shapes = [
    (x, y, inset) => { g.beginPath(); g.roundRect(x + inset, y + inset + 18, S - inset * 2, S - inset * 2 - 36, 22 - inset / 2); },
    (x, y, inset) => { g.beginPath(); g.arc(x + S / 2, y + S / 2, S / 2 - inset - 4, 0, Math.PI * 2); },
    (x, y, inset) => { // star
      g.beginPath();
      const cx = x + S / 2, cy = y + S / 2, R = S / 2 - inset - 4, r = R * 0.5;
      for (let i = 0; i < 10; i++) { const a = -Math.PI / 2 + (i * Math.PI) / 5; const rr = i % 2 ? r : R; g.lineTo(cx + Math.cos(a) * rr, cy + Math.sin(a) * rr); }
      g.closePath();
    },
    (x, y, inset) => { g.beginPath(); g.roundRect(x + inset + 26, y + inset + 4, S - inset * 2 - 52, S - inset * 2 - 8, 40); },
  ];
  shapes.forEach((fn, i) => {
    const x = (i % 2) * S, y = Math.floor(i / 2) * S;
    g.lineJoin = 'round';
    g.fillStyle = 'rgb(255,0,0)'; fn(x, y, 0); g.fill();         // border region: r=1,g=0
    g.fillStyle = 'rgb(255,255,0)'; fn(x, y, 9); g.fill();       // fill region: g=1
  });
  return c;
}

export async function celebrate({ count = 140, sfx = true } = {}) {
  if (busy) return;
  if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) { if (sfx) play('win'); return; }
  busy = true;
  if (sfx) play('win', { volume: 0.9 });
  haptic('success');
  let THREE;
  try { THREE = await import('three'); } catch { busy = false; return; }

  const W = window.innerWidth, H = window.innerHeight;
  const canvas = document.createElement('canvas');
  Object.assign(canvas.style, { position: 'fixed', inset: '0', width: '100%', height: '100%', zIndex: '90', pointerEvents: 'none' });
  document.body.append(canvas);

  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true });
  } catch { canvas.remove(); busy = false; return; }
  renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
  renderer.setSize(W, H, false);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(50, W / H, 0.1, 100);
  camera.position.set(0, 0, 14);
  const halfH = Math.tan((50 * Math.PI) / 360) * 14;
  const halfW = halfH * (W / H);

  const tex = new THREE.CanvasTexture(stickerAtlas());
  tex.colorSpace = THREE.SRGBColorSpace;
  const geo = new THREE.PlaneGeometry(0.9, 0.9);
  const shapeAttr = new Float32Array(count);
  for (let i = 0; i < count; i++) shapeAttr[i] = Math.floor(Math.random() * 4);
  geo.setAttribute('shape', new THREE.InstancedBufferAttribute(shapeAttr, 1));

  const mat = new THREE.ShaderMaterial({
    transparent: true,
    side: THREE.DoubleSide,
    depthWrite: false,
    uniforms: { map: { value: tex } },
    vertexShader: `
      attribute float shape;
      varying vec2 vUv; varying vec3 vCol; varying float vFace;
      void main(){
        float sx = mod(shape, 2.0); float sy = floor(shape / 2.0);
        vUv = vec2((uv.x + sx) * 0.5, (uv.y + (1.0 - sy)) * 0.5);
        vCol = instanceColor;
        vec4 wp = modelMatrix * instanceMatrix * vec4(position, 1.0);
        vec3 n = normalize(mat3(modelMatrix * instanceMatrix) * vec3(0.0, 0.0, 1.0));
        vFace = dot(n, normalize(cameraPosition - wp.xyz));
        gl_Position = projectionMatrix * viewMatrix * wp;
      }`,
    fragmentShader: `
      uniform sampler2D map; varying vec2 vUv; varying vec3 vCol; varying float vFace;
      void main(){
        vec4 t = texture2D(map, vUv);
        if (t.a < 0.5) discard;
        vec3 front = mix(vec3(1.0), vCol, t.g);
        vec3 back = vec3(0.93, 0.9, 0.84);             // sticker backing paper
        vec3 col = vFace > 0.0 ? front : back;
        float shade = 0.72 + 0.28 * abs(vFace);        // tumble shading
        gl_FragColor = vec4(col * shade, 1.0);
        #include <colorspace_fragment>
      }`,
  });
  const mesh = new THREE.InstancedMesh(geo, mat, count);
  scene.add(mesh);

  const color = new THREE.Color();
  const parts = [];
  for (let i = 0; i < count; i++) {
    color.set(COLORS[i % COLORS.length]);
    mesh.setColorAt(i, color);
    const fromLeft = i % 2 === 0;
    parts.push({
      p: new THREE.Vector3(fromLeft ? -halfW - 0.5 : halfW + 0.5, -halfH * 0.55 + Math.random() * 2, Math.random() * 3 - 1.5),
      v: new THREE.Vector3((fromLeft ? 1 : -1) * (5 + Math.random() * 7), 9 + Math.random() * 9, Math.random() * 4 - 2),
      r: new THREE.Euler(Math.random() * 6, Math.random() * 6, Math.random() * 6),
      w: new THREE.Vector3(Math.random() * 10 - 5, Math.random() * 10 - 5, Math.random() * 8 - 4),
      s: 0.6 + Math.random() * 0.8,
      delay: Math.random() * 0.25,
    });
  }
  mesh.instanceColor.needsUpdate = true;

  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const sc = new THREE.Vector3();
  let last = performance.now();
  let t = 0;
  const DURATION = 3.4;

  await new Promise((resolve) => {
    const frame = (now) => {
      const dt = Math.min(0.033, (now - last) / 1000); last = now; t += dt;
      for (let i = 0; i < count; i++) {
        const o = parts[i];
        if (t > o.delay) {
          o.v.y -= 18 * dt;                    // gravity
          o.v.multiplyScalar(1 - 1.4 * dt);    // air drag: stickers float like paper
          o.v.x += Math.sin(t * 3 + i) * 2.5 * dt; // flutter
          o.p.addScaledVector(o.v, dt);
          o.r.x += o.w.x * dt; o.r.y += o.w.y * dt; o.r.z += o.w.z * dt;
        }
        q.setFromEuler(o.r);
        const fade = t > DURATION - 0.6 ? Math.max(0, (DURATION - t) / 0.6) : 1;
        sc.setScalar(o.s * fade * (t > o.delay ? 1 : 0));
        m.compose(o.p, q, sc);
        mesh.setMatrixAt(i, m);
      }
      mesh.instanceMatrix.needsUpdate = true;
      renderer.render(scene, camera);
      if (t < DURATION) requestAnimationFrame(frame); else resolve();
    };
    requestAnimationFrame(frame);
  });

  geo.dispose(); mat.dispose(); tex.dispose(); renderer.dispose();
  renderer.forceContextLoss?.();
  canvas.remove();
  busy = false;
}
