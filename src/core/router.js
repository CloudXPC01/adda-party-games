// Hash router: #/path/parts?query. Screens are functions (root, params) -> cleanup?
import { clear } from './dom.js';

const routes = [];
let cleanup = null;
let root = null;
let guard = null;

export function route(pattern, screen) {
  const keys = [];
  const re = new RegExp('^' + pattern.replace(/:[^/]+/g, (m) => { keys.push(m.slice(1)); return '([^/]+)'; }) + '/?$');
  routes.push({ re, keys, screen });
}

export function go(path, { replace = false } = {}) {
  const target = '#' + path;
  if (replace) history.replaceState(null, '', target);
  else if (location.hash !== target) { location.hash = target; return; }
  render();
}

/** Screens know their parent, so "back" is explicit navigation (works the same after a reload). */
export function back(parent = '/') { go(parent); }

/** A screen can block navigation (e.g. "Leave the game?") */
export function setLeaveGuard(fn) { guard = fn; }

export function current() {
  const raw = location.hash.slice(1) || '/';
  const [path, qs] = raw.split('?');
  return { path, query: Object.fromEntries(new URLSearchParams(qs || '')) };
}

let rendering = false;
let lastHash = location.hash;
async function render() {
  if (rendering) return;
  if (guard) {
    const g = guard;
    rendering = true;
    const ok = await g();
    rendering = false;
    if (!ok) { history.replaceState(null, '', lastHash || '#/'); return; }
    guard = null;
  }
  lastHash = location.hash;
  const { path, query } = current();
  for (const r of routes) {
    const m = path.match(r.re);
    if (!m) continue;
    const params = Object.fromEntries(r.keys.map((k, i) => [k, decodeURIComponent(m[i + 1])]));
    try { cleanup?.(); } catch (e) { console.warn(e); }
    cleanup = null;
    clear(root);
    window.scrollTo(0, 0);
    const out = await r.screen(root, params, query);
    cleanup = typeof out === 'function' ? out : null;
    return;
  }
  go('/', { replace: true });
}

export function start(el) {
  root = el;
  window.addEventListener('hashchange', render);
  render();
}
