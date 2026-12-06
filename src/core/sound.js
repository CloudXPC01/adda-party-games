// Real recorded SFX from /sfx/<name>.mp3, played through Web Audio.
// iOS needs the AudioContext resumed inside a user gesture: unlock() runs on first tap.
import { settings } from './store.js';

let ctx = null;
let master = null;
const buffers = new Map();
const loading = new Map();
const missing = new Set();

function ac() {
  if (!ctx) {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    ctx = new AC();
    master = ctx.createGain();
    master.gain.value = settings().volume ?? 0.8;
    master.connect(ctx.destination);
  }
  return ctx;
}

export function unlock() {
  const c = ac();
  if (!c) return;
  if (c.state === 'suspended') c.resume().catch(() => {});
  // iOS: play a silent buffer once inside the gesture
  try {
    const b = c.createBuffer(1, 1, 22050);
    const s = c.createBufferSource();
    s.buffer = b; s.connect(c.destination); s.start(0);
  } catch { /* ignore */ }
}

async function get(name) {
  if (buffers.has(name)) return buffers.get(name);
  if (missing.has(name)) return null;
  if (!loading.has(name)) {
    loading.set(name, (async () => {
      try {
        const res = await fetch(`${import.meta.env.BASE_URL}sfx/${name}.mp3`);
        if (!res.ok) throw new Error('missing');
        const arr = await res.arrayBuffer();
        const c = ac();
        if (!c) return null;
        const buf = await new Promise((ok, bad) => c.decodeAudioData(arr, ok, bad));
        buffers.set(name, buf);
        return buf;
      } catch {
        missing.add(name);
        return null;
      }
    })());
  }
  return loading.get(name);
}

export function preload(names) { names.forEach((n) => get(n)); }

/**
 * play('pop', { volume: 0.6, rate: 1.1, loop: false }) -> { stop() }
 * Never throws; silently does nothing when sound is off or the file is missing.
 */
export function play(name, opts = {}) {
  const handle = { stop() { handle._stopped = true; handle._src?.stop?.(); } };
  if (!settings().sound) return handle;
  const c = ac();
  if (!c) return handle;
  if (c.state === 'suspended') c.resume().catch(() => {});
  get(name).then((buf) => {
    if (!buf || handle._stopped) return;
    const src = c.createBufferSource();
    src.buffer = buf;
    src.loop = !!opts.loop;
    src.playbackRate.value = opts.rate ?? (opts.vary ? 0.94 + Math.random() * 0.12 : 1);
    const g = c.createGain();
    g.gain.value = opts.volume ?? 1;
    src.connect(g).connect(master);
    src.start(0);
    handle._src = src;
  });
  return handle;
}

export function setVolume(v) { if (master) master.gain.value = v; }

export const sound = { play, preload, unlock, setVolume };
