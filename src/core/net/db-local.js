// Local test transport: a tiny realtime JSON tree shared between browser tabs on ONE device
// (BroadcastChannel + localStorage). Same API as db-firebase.js, so rooms can be tested
// without any server: open the app in two tabs and join the same code.
import { uid as rid } from '../dom.js';

const KEY = 'adda:localdb';
const chan = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('adda-localdb') : null;
let tree = read();
const listeners = new Set(); // {path, cb, kind, seen}

function read() { try { return JSON.parse(localStorage.getItem(KEY) || '{}'); } catch { return {}; } }
function write() { try { localStorage.setItem(KEY, JSON.stringify(tree)); } catch { /* ignore */ } }

const parts = (p) => p.split('/').filter(Boolean);
function getAt(t, path) { let n = t; for (const k of parts(path)) { if (n == null || typeof n !== 'object') return null; n = n[k]; } return n === undefined ? null : n; }
function setAt(t, path, v) {
  const ks = parts(path);
  if (!ks.length) return v;
  let n = t;
  for (let i = 0; i < ks.length - 1; i++) { if (n[ks[i]] == null || typeof n[ks[i]] !== 'object') n[ks[i]] = {}; n = n[ks[i]]; }
  if (v === null || v === undefined) delete n[ks[ks.length - 1]]; else n[ks[ks.length - 1]] = clone(v);
  return t;
}
const clone = (v) => (v == null ? v : JSON.parse(JSON.stringify(v)));

function notify() {
  for (const l of listeners) {
    const v = getAt(tree, l.path);
    if (l.kind === 'value') {
      const s = JSON.stringify(v);
      if (s !== l.last) { l.last = s; l.cb(clone(v)); }
    } else if (l.kind === 'child') {
      const obj = v && typeof v === 'object' ? v : {};
      for (const k of Object.keys(obj).sort()) if (!l.seen.has(k)) { l.seen.add(k); l.cb(k, clone(obj[k])); }
      for (const k of [...l.seen]) if (!(k in obj)) l.seen.delete(k);
    }
  }
}

function commit() {
  write();
  chan?.postMessage('changed');
  queueMicrotask(notify);
}

chan && (chan.onmessage = () => { tree = read(); notify(); });
window.addEventListener('storage', (e) => { if (e.key === KEY) { tree = read(); notify(); } });

let myUid = null;
try { myUid = sessionStorage.getItem('adda:localuid'); } catch { /* ignore */ }
if (!myUid) { myUid = 'L' + rid(9); try { sessionStorage.setItem('adda:localuid', myUid); } catch { /* ignore */ } }

const disconnectOps = [];
window.addEventListener('pagehide', () => {
  tree = read();
  for (const op of disconnectOps) tree = setAt(tree, op.path, op.value);
  write(); chan?.postMessage('changed');
});

export const localDb = {
  kind: 'local',
  async ready() { return myUid; },
  get uid() { return myUid; },
  now: () => Date.now(),
  ref(path) {
    return {
      path,
      async get() { tree = read(); return clone(getAt(tree, path)); },
      async set(v) { tree = read(); tree = setAt(tree, path, v); commit(); },
      async update(patch) {
        tree = read();
        for (const [k, v] of Object.entries(patch)) tree = setAt(tree, `${path}/${k}`, v);
        commit();
      },
      async remove() { tree = read(); tree = setAt(tree, path, null); commit(); },
      async push(v) {
        const key = Date.now().toString(36).padStart(9, '0') + rid(4);
        tree = read(); tree = setAt(tree, `${path}/${key}`, v); commit();
        return key;
      },
      on(cb) {
        const l = { path, cb, kind: 'value', last: undefined };
        listeners.add(l);
        queueMicrotask(() => { tree = read(); const v = getAt(tree, path); l.last = JSON.stringify(v); cb(clone(v)); });
        return () => listeners.delete(l);
      },
      onChild(cb) {
        const l = { path, cb, kind: 'child', seen: new Set() };
        listeners.add(l);
        queueMicrotask(() => { tree = read(); notify(); });
        return () => listeners.delete(l);
      },
      onDisconnectSet(v) { disconnectOps.push({ path, value: v }); },
      onDisconnectRemove() { disconnectOps.push({ path, value: null }); },
    };
  },
};
