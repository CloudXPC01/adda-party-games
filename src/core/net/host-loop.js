// Host-authoritative game loop for own-phone games.
//
// The host's phone runs the rules. Everyone (host included) sends actions with room.send().
// The host reduces them into the full state, then writes:
//   - publicView(state)            -> rooms/CODE/state  (everyone sees)
//   - privateView(state, playerId) -> rooms/CODE/priv/ID (only that player reads it)
//
// Usage inside a game's mount():
//   if (ctx.room.isHost) stopHost = runHost(ctx.room, engine, { players, options });
//   ctx.room.onState(renderPublic); ctx.room.onPriv(renderMine);
//   button.onclick = () => ctx.room.send('play', { cardId })
//
// engine = {
//   init(players, options)            -> full state
//   reduce(state, action)             -> new full state (action = {from, type, payload, at}); must not mutate
//   publicView(state)                 -> JSON
//   privateView(state, playerId)      -> JSON or null
//   tick?(state, now)                 -> new state or same (called every 250ms, for timers/bots)
// }
export function runHost(room, engine, { players, options } = {}) {
  let state = engine.init(players, options || {});
  const lastPriv = new Map();
  let lastPub = '';

  const publish = () => {
    const pub = engine.publicView(state);
    const s = JSON.stringify(pub ?? null);
    if (s !== lastPub) { lastPub = s; room.setState(pub ?? null); }
    for (const p of players) {
      const v = engine.privateView ? engine.privateView(state, p.id) : null;
      const ps = JSON.stringify(v ?? null);
      if (lastPriv.get(p.id) !== ps) { lastPriv.set(p.id, ps); room.setPriv(p.id, v ?? null); }
    }
  };

  publish();
  const off = room.onAction((a) => {
    try {
      const next = engine.reduce(state, a);
      if (next && next !== state) { state = next; publish(); }
    } catch (e) {
      console.warn('[host] action rejected', a, e);
    }
  });
  let timer = null;
  if (engine.tick) {
    timer = setInterval(() => {
      const next = engine.tick(state, room.now());
      if (next && next !== state) { state = next; publish(); }
    }, 250);
  }
  return () => { off?.(); if (timer) clearInterval(timer); };
}
