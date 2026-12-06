// Firebase Realtime Database transport (anonymous sign-in). Same API as db-local.js.
import { initializeApp } from 'firebase/app';
import { getAuth, signInAnonymously, onAuthStateChanged } from 'firebase/auth';
import { getDatabase, ref, get, set, update, remove, push, onValue, onChildAdded, onChildRemoved, onDisconnect } from 'firebase/database';

export function createFirebaseDb(config) {
  const app = initializeApp(config);
  const auth = getAuth(app);
  const db = getDatabase(app);
  let offset = 0;
  onValue(ref(db, '.info/serverTimeOffset'), (s) => { offset = s.val() || 0; });

  let readyP = null;
  const api = {
    kind: 'firebase',
    uid: null,
    ready() {
      if (!readyP) {
        readyP = new Promise((resolve, reject) => {
          const off = onAuthStateChanged(auth, (u) => {
            if (u) { off(); api.uid = u.uid; resolve(u.uid); }
          });
          signInAnonymously(auth).catch((e) => { off(); reject(e); });
        });
      }
      return readyP;
    },
    now: () => Date.now() + offset,
    ref(path) {
      const r = ref(db, path);
      return {
        path,
        async get() { const s = await get(r); return s.exists() ? s.val() : null; },
        set: (v) => set(r, v),
        update: (patch) => update(r, patch),
        remove: () => remove(r),
        async push(v) { const p = push(r); await set(p, v); return p.key; },
        on(cb) { return onValue(r, (s) => cb(s.exists() ? s.val() : null)); },
        onChild(cb) {
          // matches db-local: cb(key, value) once per new child
          return onChildAdded(r, (s) => cb(s.key, s.val()));
        },
        onChildRemoved(cb) { return onChildRemoved(r, (s) => cb(s.key)); },
        onDisconnectSet(v) { onDisconnect(r).set(v); },
        onDisconnectRemove() { onDisconnect(r).remove(); },
      };
    },
  };
  return api;
}
