// The glass bottle: a lathe-turned green glass body, a paper label sticker, a crown cap and a soft
// shadow, lying on the (DOM) kraft board and seen from above at a slight angle with an orthographic
// camera, so the board ring of name stickers maps to a simple ellipse (see ringLayout in spin.js).
// Renders only when asked (angle or size changed). Throws if WebGL is unavailable: the caller then
// keeps its CSS/SVG bottle.
import { TAU, TILT } from './spin.js';

const R_BODY = 0.17; // body radius in 3D units; the bottle spans -0.75..0.75 along its length

export async function createBottle3D(host, { onLost } = {}) {
  const THREE = await import('three');
  const { RoomEnvironment } = await import('three/examples/jsm/environments/RoomEnvironment.js');

  const canvas = document.createElement('canvas');
  const renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true, powerPreference: 'low-power' });
  renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
  renderer.setClearColor(0x000000, 0);
  renderer.toneMapping = THREE.NeutralToneMapping;
  canvas.style.cssText = 'width:100%;height:100%;display:block';
  host.append(canvas);

  const geos = [], mats = [], texs = [];
  const track = (list, o) => { list.push(o); return o; };

  const scene = new THREE.Scene();

  // image-based light for the glass reflections
  const room = new RoomEnvironment();
  const pmrem = new THREE.PMREMGenerator(renderer);
  const envRT = pmrem.fromScene(room, 0.04);
  scene.environment = envRT.texture;
  room.dispose?.();
  pmrem.dispose();
  const sun = new THREE.DirectionalLight(0xffffff, 1.3);
  sun.position.set(-1.5, 4, 1.2);
  scene.add(sun);

  // orthographic camera tilted TILT from straight down, looking at the bottle's axis height
  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 50);
  const D = 10;
  camera.position.set(0, R_BODY + D * Math.cos(TILT), D * Math.sin(TILT));
  camera.lookAt(0, R_BODY, 0);

  // --- glass body (lathe along the length, neck towards -z) ---
  const prof = [
    [0, -0.75], [0.09, -0.745], [0.15, -0.72], [R_BODY, -0.67], [R_BODY, -0.1], [0.166, 0.05],
    [0.135, 0.2], [0.09, 0.31], [0.056, 0.4], [0.05, 0.47], [0.05, 0.66], [0.057, 0.7], [0.064, 0.725], [0.04, 0.75],
  ].map(([r, y]) => new THREE.Vector2(r, y));
  const pts = new THREE.SplineCurve(prof).getPoints(90).map((p) => new THREE.Vector2(Math.max(0, p.x), p.y));
  const glassGeo = track(geos, new THREE.LatheGeometry(pts, 40));
  glassGeo.rotateX(-Math.PI / 2); // length axis y -> -z (neck at -z)
  const glassBack = track(mats, new THREE.MeshPhysicalMaterial({
    color: 0x0d4f27, roughness: 0.2, metalness: 0, transparent: true, opacity: 0.92, side: THREE.BackSide, depthWrite: false, envMapIntensity: 0.5,
  }));
  const glassFront = track(mats, new THREE.MeshPhysicalMaterial({
    color: 0x35b862, roughness: 0.07, metalness: 0, ior: 1.5, clearcoat: 1, clearcoatRoughness: 0.04,
    transparent: true, opacity: 0.66, side: THREE.FrontSide, depthWrite: false, envMapIntensity: 1.5,
  }));
  const back = new THREE.Mesh(glassGeo, glassBack); back.renderOrder = 1;
  const front = new THREE.Mesh(glassGeo, glassFront); front.renderOrder = 2;

  // --- paper label sticker wrapped over the top of the body ---
  const lc = document.createElement('canvas'); lc.width = lc.height = 256;
  const g = lc.getContext('2d');
  g.translate(256, 256); g.rotate(Math.PI); // the lathe maps this canvas mirrored and upside down; undo it
  g.fillStyle = '#fffdf8'; g.fillRect(0, 0, 256, 256);
  g.fillStyle = '#ff4fa3'; g.fillRect(0, 92, 256, 78);
  g.fillStyle = '#ffd23f'; g.beginPath(); g.arc(128, 46, 24, 0, TAU); g.fill();
  g.lineWidth = 6; g.strokeStyle = '#141414'; g.stroke();
  g.fillStyle = '#141414'; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.font = '400 62px "Dela Gothic One","Arial Black",sans-serif'; g.fillText('ADDA', 128, 133);
  g.font = '400 30px "Dela Gothic One","Arial Black",sans-serif'; g.fillText('SPIN ME', 128, 214);
  const labelTex = track(texs, new THREE.CanvasTexture(lc));
  labelTex.colorSpace = THREE.SRGBColorSpace;
  labelTex.anisotropy = 4;
  const labelGeo = track(geos, new THREE.CylinderGeometry(R_BODY + 0.004, R_BODY + 0.004, 0.36, 24, 1, true, Math.PI - 1.05, 2.1));
  labelGeo.rotateX(Math.PI / 2); // cylinder y -> z; the arc centred on theta=PI faces up
  const labelMat = track(mats, new THREE.MeshStandardMaterial({ map: labelTex, roughness: 0.65, metalness: 0, side: THREE.DoubleSide }));
  const label = new THREE.Mesh(labelGeo, labelMat);
  label.position.z = 0.2;

  // --- crown cap ---
  const capGeo = track(geos, new THREE.CylinderGeometry(0.07, 0.064, 0.05, 24));
  capGeo.rotateX(Math.PI / 2);
  const capMat = track(mats, new THREE.MeshStandardMaterial({ color: 0xff4fa3, roughness: 0.35, metalness: 0.45 }));
  const cap = new THREE.Mesh(capGeo, capMat);
  cap.position.z = -0.745;

  const bottle = new THREE.Group();
  bottle.add(back, label, front, cap);
  bottle.position.y = R_BODY;
  scene.add(bottle);

  // --- soft contact shadow on the board (a blurred plane, rotates with the bottle) ---
  const sc = document.createElement('canvas'); sc.width = 64; sc.height = 256;
  const sg = sc.getContext('2d');
  const blob = (cx, cy, rx, ry, a) => {
    sg.save(); sg.translate(cx, cy); sg.scale(1, ry / rx);
    const gr = sg.createRadialGradient(0, 0, 0, 0, 0, rx);
    gr.addColorStop(0, `rgba(58,32,8,${a})`); gr.addColorStop(0.55, `rgba(58,32,8,${a * 0.6})`); gr.addColorStop(1, 'rgba(58,32,8,0)');
    sg.fillStyle = gr; sg.beginPath(); sg.arc(0, 0, rx, 0, TAU); sg.fill(); sg.restore();
  };
  blob(32, 171, 30, 72, 0.6); // body
  blob(32, 68, 11, 46, 0.45); // neck
  const shadowTex = track(texs, new THREE.CanvasTexture(sc));
  shadowTex.colorSpace = THREE.SRGBColorSpace;
  const shadowGeo = track(geos, new THREE.PlaneGeometry(0.7, 1.9));
  shadowGeo.rotateX(-Math.PI / 2); // plane y -> -z, so the top of the canvas (neck) is at -z
  const shadowMat = track(mats, new THREE.MeshBasicMaterial({ map: shadowTex, transparent: true, depthWrite: false, toneMapped: false, opacity: 0.85 }));
  const shadow = new THREE.Mesh(shadowGeo, shadowMat);
  shadow.position.set(0.07, 0.004, 0.06);
  shadow.renderOrder = 0;
  scene.add(shadow);

  const render = () => renderer.render(scene, camera);

  const onContextLost = (e) => { e.preventDefault(); onLost?.(); };
  canvas.addEventListener('webglcontextlost', onContextLost);

  return {
    resize(W, H, ppu) {
      renderer.setSize(W, H, false);
      camera.left = -W / 2 / ppu; camera.right = W / 2 / ppu;
      camera.top = H / 2 / ppu; camera.bottom = -H / 2 / ppu;
      camera.updateProjectionMatrix();
      render();
    },
    setAngle(a) {
      bottle.rotation.y = -a; // angle is clockwise from the top; the neck starts at -z
      shadow.rotation.y = -a;
      render();
    },
    dispose() {
      canvas.removeEventListener('webglcontextlost', onContextLost);
      geos.forEach((o) => o.dispose());
      mats.forEach((o) => o.dispose());
      texs.forEach((o) => o.dispose());
      envRT.dispose();
      renderer.dispose();
      renderer.forceContextLoss?.();
      canvas.remove();
    },
  };
}
