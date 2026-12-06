// Rooms: friends join with a 4-letter code, each on their own phone.
//
// Data layout (same in Firebase and local test mode):
//   rooms/{CODE}/meta      { host, status: 'lobby'|'playing', game, options, created, round }
//   rooms/{CODE}/players   { [uid]: { name, color, joined, online } }
//   rooms/{CODE}/state     public game state, written only by the host
//   rooms/{CODE}/priv/{uid} private state for one player (their hand, role, word)
//   rooms/{CODE}/actions   queue: players push { from, type, payload, at }; host consumes
//
// Games never touch paths directly: they use the Room object below (see host-loop.js).
import { firebaseConfig } from './firebase-config.js';
import { localDb } from './db-local.js';
import { load, save, remove as forget } from '../store.js';

const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ';
let netP = null;

export const onlineConfigured = () => !!firebaseConfig;

/** Dev only: `?localdb` in the URL makes this tab use the between-tabs test transport (one identity per tab). */
function forceLocal() {
  if (!import.meta.env.DEV || typeof location === 'undefined') return false;
  try {
    if (new URLSearchParams(location.search).has('localdb')) sessionStorage.setItem('adda:forcelocal', '1');
    return sessionStorage.getItem('adda:forcelocal') === '1';
  } catch { return false; }
}

export function net() {
  if (!netP) {
    netP = (async () => {
      if (firebaseConfig && !forceLocal()) {
        const { createFirebaseDb } = await import('./db-firebase.js');
        const db = createFirebaseDb(firebaseConfig);
        await db.ready();
        return db;
      }
      await localDb.ready();
      return localDb;
    })();
  }
  return netP;
}

function makeCode() {
  let s = '';
  const r = crypto.getRandomValues(new Uint8Array(4));
  for (const x of r) s += CODE_ALPHABET[x % CODE_ALPHABET.length];
  return s;
}
export const normalizeCode = (c) => String(c || '').toUpperCase().replace(/[^A-Z]/g, '').slice(0, 4);

export async function createRoom(profile) {
  const db = await net();
  let code;
  for (let i = 0; i < 8; i++) {
    code = makeCode();
    const exists = await db.ref(`rooms/${code}/meta`).get();
    if (!exists) break;
  }
  const now = db.now();
  await db.ref(`rooms/${code}`).set({
    meta: { host: db.uid, status: 'lobby', game: null, options: null, created: now, round: 0 },
    players: { [db.uid]: { name: profile.name, color: profile.color, joined: now, online: true } },
  });
  return openRoom(code);
}

export async function joinRoom(rawCode, profile) {
  const code = normalizeCode(rawCode);
  if (code.length !== 4) throw new Error('Room codes are 4 letters.');
  const db = await net();
  const meta = await db.ref(`rooms/${code}/meta`).get();
  if (!meta) throw new Error(`No room called ${code}. Check the code with your host.`);
  const players = (await db.ref(`rooms/${code}/players`).get()) || {};
  if (!players[db.uid] && Object.keys(players).length >= 12) throw new Error('That room is full (12 players).');
  await db.ref(`rooms/${code}/players/${db.uid}`).set({ name: profile.name, color: profile.color, joined: players[db.uid]?.joined || db.now(), online: true });
  return openRoom(code);
}

let current = null;
export const currentRoom = () => current;
export const lastRoomCode = () => load('lastRoom', null);

/** Returns a Room handle. Listeners are cleaned up by room.leave() or room.detach(). */
export async function openRoom(code) {
  const db = await net();
  if (current && current.code === code) return current;
  current?.detach();
  const base = `rooms/${code}`;
  const subs = [];
  const sub = (unsub) => { subs.push(unsub); return unsub; };
  let meta = (await db.ref(`${base}/meta`).get()) || {};
  let players = (await db.ref(`${base}/players`).get()) || {};

  db.ref(`${base}/players/${db.uid}/online`).set(true);
  db.ref(`${base}/players/${db.uid}/online`).onDisconnectSet(false);

  const room = {
    code,
    me: db.uid,
    db,
    isLocal: db.kind === 'local',
    get meta() { return meta; },
    get isHost() { return meta.host === db.uid; },
    /** Players as an ordered array [{id,name,color,online}] (join order). */
    get players() {
      return Object.entries(players || {}).map(([id, p]) => ({ id, ...p })).sort((a, b) => (a.joined || 0) - (b.joined || 0));
    },
    now: () => db.now(),

    onMeta(cb) { return sub(db.ref(`${base}/meta`).on((v) => { meta = v || {}; cb(meta); })); },
    onPlayers(cb) { return sub(db.ref(`${base}/players`).on((v) => { players = v || {}; cb(room.players); })); },
    onState(cb) { return sub(db.ref(`${base}/state`).on(cb)); },
    onPriv(cb) { return sub(db.ref(`${base}/priv/${db.uid}`).on(cb)); },

    /** Any player: send an action to the host. */
    send(type, payload = null) { return db.ref(`${base}/actions`).push({ from: db.uid, type, payload, at: db.now() }); },

    // ---- host only ----
    setMeta(patch) { return db.ref(`${base}/meta`).update(patch); },
    setState(state) { return db.ref(`${base}/state`).set(state); },
    setPriv(uid, data) { return db.ref(`${base}/priv/${uid}`).set(data); },
    clearGame() { return Promise.all([db.ref(`${base}/state`).remove(), db.ref(`${base}/priv`).remove(), db.ref(`${base}/actions`).remove()]); },
    /** Host: receive every action once, then it is deleted from the queue. */
    onAction(cb) {
      return sub(db.ref(`${base}/actions`).onChild((key, a) => {
        db.ref(`${base}/actions/${key}`).remove();
        if (a) cb(a);
      }));
    },
    /** Any player: take over when the host's phone has gone offline. */
    async claimHost() {
      await db.ref(`${base}/meta/host`).set(db.uid);
      await db.ref(`${base}/meta`).update({ status: 'lobby', game: null }); // lobby first, then wipe the old game
      await room.clearGame();
    },
    get hostOnline() { return players?.[meta.host]?.online !== false && !!players?.[meta.host]; },
    kick(uid) { return db.ref(`${base}/players/${uid}`).remove(); },

    detach() { subs.splice(0).forEach((u) => { try { u(); } catch { /* ignore */ } }); if (current === room) current = null; },
    async leave() {
      room.detach();
      forget('lastRoom');
      await db.ref(`${base}/players/${db.uid}`).remove();
      if (meta.host === db.uid) {
        // hand the room to the next player, or delete it if empty
        const left = Object.entries((await db.ref(`${base}/players`).get()) || {}).sort((a, b) => (a[1].joined || 0) - (b[1].joined || 0));
        if (left.length) await db.ref(`${base}/meta`).update({ host: left[0][0], status: 'lobby', game: null });
        else await db.ref(base).remove();
      }
    },
  };
  // keep local caches fresh even before screens subscribe
  sub(db.ref(`${base}/meta`).on((v) => { meta = v || {}; }));
  sub(db.ref(`${base}/players`).on((v) => { players = v || {}; }));
  current = room;
  save('lastRoom', code);
  return room;
}
