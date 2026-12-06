// The home logo as a real 3D vinyl sticker: tap it and it peels up from the corner
// (a page-curl in the vertex shader), then slaps back down. Tilting the phone (Android)
// or moving the mouse sweeps a gloss highlight across the vinyl.
// Falls back silently to the plain DOM logo if WebGL is unavailable.
import { play } from './sound.js';
import { haptic } from './haptics.js';

export async function mountLogo(el) {
  if (!el || !el.isConnected) return () => {};
  let THREE;
  try { THREE = await import('three'); } catch { return () => {}; }
  try { await document.fonts.load('400 40px "Dela Gothic One"'); } catch { /* ignore */ }
  if (!el.isConnected) return () => {};

  // untransformed size: the canvas lives inside the (CSS-rotated) logo, so it inherits the tilt
  const W = el.offsetWidth, H = el.offsetHeight;
  const bw = parseFloat(getComputedStyle(el).borderLeftWidth) || 0;
  if (!W || !H) return () => {};
  const PAD = Math.round(Math.max(W, H) * 0.55); // room for the curl to lift off the board
  const dpr = Math.min(2, window.devicePixelRatio || 1);

  const canvas = document.createElement('canvas');
  Object.assign(canvas.style, {
    position: 'absolute', left: `${-PAD - bw}px`, top: `${-PAD - bw}px`,
    width: `${W + PAD * 2}px`, height: `${H + PAD * 2}px`, pointerEvents: 'none', zIndex: '3',
    maxWidth: 'none', maxHeight: 'none', // the global img/canvas max-width reset would squash it

  });

  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true, powerPreference: 'low-power' });
  } catch { return () => {}; }
  renderer.setPixelRatio(dpr);
  renderer.setSize(W + PAD * 2, H + PAD * 2, false);

  // --- the sticker artwork, drawn from the real DOM logo's look ---
  const cs = getComputedStyle(el);
  const art = document.createElement('canvas');
  art.width = Math.round(W * dpr * 1.5); art.height = Math.round(H * dpr * 1.5);
  const g = art.getContext('2d');
  const k = art.width / W;
  const border = 4 * k, radius = 16 * k;
  g.fillStyle = '#ffffff';
  g.beginPath(); g.roundRect(0, 0, art.width, art.height, radius); g.fill();
  g.fillStyle = cs.backgroundColor || '#ff4fa3';
  g.beginPath(); g.roundRect(border, border, art.width - border * 2, art.height - border * 2, radius - border); g.fill();
  g.fillStyle = '#141414';
  g.font = `400 ${parseFloat(cs.fontSize) * k}px "Dela Gothic One", "Arial Black", sans-serif`;
  g.textAlign = 'center'; g.textBaseline = 'middle';
  if ('letterSpacing' in g) g.letterSpacing = `${0.02 * parseFloat(cs.fontSize) * k}px`;
  g.fillText(el.textContent.trim(), art.width / 2, art.height / 2 + 1 * k);
  const tex = new THREE.CanvasTexture(art);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;

  const scene = new THREE.Scene();
  const camera = new THREE.OrthographicCamera(-(W / 2 + PAD), W / 2 + PAD, H / 2 + PAD, -(H / 2 + PAD), -2000, 2000);
  camera.position.z = 1000;

  const uniforms = {
    map: { value: tex },
    uPeel: { value: 0 },
    uSize: { value: new THREE.Vector2(W, H) },
    uTilt: { value: new THREE.Vector2(0, 0) },
  };
  const geo = new THREE.PlaneGeometry(W, H, 48, 16);
  const mat = new THREE.ShaderMaterial({
    uniforms, transparent: true, side: THREE.DoubleSide,
    vertexShader: `
      uniform float uPeel; uniform vec2 uSize;
      varying vec2 vUv; varying float vShade; varying float vLift;
      void main(){
        vUv = uv;
        vec3 p = position;
        // peel direction: from bottom-right corner towards top-left
        vec2 dir = normalize(vec2(-1.0, 0.55));
        vec2 corner = vec2(uSize.x * 0.5, -uSize.y * 0.5);
        float travel = uPeel * (length(uSize) * 0.85);
        // signed distance past the fold line (positive = part being peeled)
        float d = travel - dot(p.xy - corner, dir);
        float R = 22.0;
        vShade = 1.0; vLift = 0.0;
        if (d > 0.0) {
          float a = d / R;
          vec2 foldPoint = p.xy + dir * d;          // where this vertex meets the fold line
          if (a < 3.14159) {
            p.xy = foldPoint - dir * (R * sin(a));
            p.z = R * (1.0 - cos(a));
          } else {
            p.xy = foldPoint + dir * (d - 3.14159 * R);
            p.z = 2.0 * R;
          }
          vShade = 0.65 + 0.35 * cos(a);
          vLift = clamp(a / 3.14159, 0.0, 1.0);
        }
        gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
      }`,
    fragmentShader: `
      uniform sampler2D map; uniform vec2 uTilt;
      varying vec2 vUv; varying float vShade; varying float vLift;
      void main(){
        vec4 t = texture2D(map, vUv);
        if (t.a < 0.5) discard;
        vec3 col = gl_FrontFacing ? t.rgb : vec3(0.95, 0.92, 0.86); // backing paper
        // vinyl gloss: a soft diagonal band that slides with tilt
        float band = vUv.x * 0.8 + vUv.y * 0.6 + uTilt.x * 0.6 - uTilt.y * 0.4;
        float gloss = smoothstep(0.82, 0.9, fract(band)) * (1.0 - smoothstep(0.9, 0.98, fract(band)));
        col = col * vShade + gloss * 0.22 * (gl_FrontFacing ? 1.0 : 0.3);
        gl_FragColor = vec4(col, 1.0);
        #include <colorspace_fragment>
      }`,
  });
  const mesh = new THREE.Mesh(geo, mat);

  // contact shadow under the sticker (moves as it lifts)
  const shadowGeo = new THREE.PlaneGeometry(W * 1.02, H * 1.06);
  const shadowMat = new THREE.MeshBasicMaterial({ color: 0x3c230a, transparent: true, opacity: 0.32 });
  const shadow = new THREE.Mesh(shadowGeo, shadowMat);
  shadow.position.set(0, -4, -5);
  scene.add(shadow, mesh);

  el.style.position = 'relative';
  el.append(canvas);
  const render = () => renderer.render(scene, camera);
  render();
  // hide the flat logo's own paint now that the 3D one is in place
  el.style.background = 'transparent'; el.style.borderColor = 'transparent'; el.style.boxShadow = 'none'; el.style.color = 'transparent';
  el.style.animation = 'none';

  // --- interaction ---
  let raf = 0, anim = null;
  const ease = (x) => 1 - Math.pow(1 - x, 3);
  const tick = (now) => {
    raf = 0;
    if (anim) {
      const t = Math.min(1, (now - anim.t0) / anim.dur);
      uniforms.uPeel.value = anim.from + (anim.to - anim.from) * (anim.to > anim.from ? ease(t) : t * t * (3 - 2 * t));
      shadowMat.opacity = 0.32 * (1 - uniforms.uPeel.value * 0.6);
      if (t >= 1) { const done = anim.done; anim = null; done?.(); }
    }
    render();
    if (anim) raf = requestAnimationFrame(tick);
  };
  const animate = (to, dur, done) => {
    anim = { from: uniforms.uPeel.value, to, dur, t0: performance.now(), done };
    if (!raf) raf = requestAnimationFrame(tick);
  };
  let busy = false;
  const onTap = () => {
    if (busy) return; busy = true;
    play('peel', { volume: 0.7 }); haptic('tap');
    animate(0.62, 520, () => setTimeout(() => {
      animate(0, 260, () => { play('sticker', { volume: 0.8 }); haptic('heavy'); busy = false; });
    }, 380));
  };
  el.addEventListener('click', onTap);
  el.style.cursor = 'pointer';
  el.setAttribute('role', 'button');
  el.setAttribute('aria-label', 'Adda logo, tap to peel');

  const setTilt = (x, y) => {
    uniforms.uTilt.value.set(x, y);
    if (!raf) raf = requestAnimationFrame(tick);
  };
  const onOrient = (e) => { if (e.gamma == null) return; setTilt(Math.max(-1, Math.min(1, e.gamma / 35)), Math.max(-1, Math.min(1, (e.beta - 45) / 35))); };
  const onMove = (e) => setTilt((e.clientX / window.innerWidth) * 2 - 1, (e.clientY / window.innerHeight) * 2 - 1);
  const coarse = matchMedia('(pointer: coarse)').matches;
  // Android fires deviceorientation without a prompt; iOS needs permission, so it just stays still there.
  if (coarse) window.addEventListener('deviceorientation', onOrient);
  else window.addEventListener('pointermove', onMove);

  return () => {
    cancelAnimationFrame(raf);
    el.removeEventListener('click', onTap);
    window.removeEventListener('deviceorientation', onOrient);
    window.removeEventListener('pointermove', onMove);
    geo.dispose(); mat.dispose(); tex.dispose(); shadowGeo.dispose(); shadowMat.dispose();
    renderer.dispose(); renderer.forceContextLoss?.();
    canvas.remove();
  };
}
