// Most Likely To: own phones (secret votes, host runs the engine) or one phone ("Point on 3" or pass-the-phone votes).
import { engine, buildDeck } from './engine.js';
import { PROMPTS } from './data.js';
import './style.css';

export function mount(root, ctx) {
  const { h, ui, sound, haptic, store } = ctx;
  const online = ctx.mode === 'online';
  const meId = online ? ctx.me : null;
  const now = () => (online ? ctx.room.now() : Date.now());
  const heat = Number(ctx.options.heat) || 2;
  const rounds = Number(ctx.options.rounds ?? 10);

  let alive = true;
  let state = null;       // full state (local play only)
  let pub = null;
  let mine = null;
  let localVote = null;   // optimistic vote for the current prompt (online)
  let cur = null;
  let doneHandled = false;
  let stopHost = null;
  let lastTickSec = -1;
  const offs = [];
  const timeouts = new Set();
  const later = (fn, ms) => { const t = setTimeout(() => { timeouts.delete(t); if (alive) fn(); }, ms); timeouts.add(t); return t; };

  const body = h('div.stage.mlt-stage');
  const finishBtn = ui.roundButton('check', finishEarly, { label: 'Finish game', color: 'white' });
  const bar = ctx.topbar('Most Likely To', { sub: online ? 'Online' : 'Pick a style', right: online && !ctx.isHost ? null : finishBtn });
  root.append(bar, body);
  const setSub = (text) => { const t = bar.querySelector('small'); if (t && t.textContent !== text) t.textContent = text; };

  // ---------- plumbing ----------
  function gameOptions() {
    const used = store.get('used', []);
    const custom = (ctx.customCards || []).filter((c) => c.kind === 'prompt' && c.text).map((c) => c.text);
    const deck = buildDeck(PROMPTS, { heat, count: rounds, used, custom });
    store.set('used', [...new Set([...used, ...deck.map((d) => d.id)])].slice(-300));
    return {
      ...ctx.options, heat, rounds, deck, hostId: meId, manual: !online,
      localMode: ctx.options.localMode === 'secret' ? 'secret' : 'point',
      selfVote: ctx.options.selfVote === true,
    };
  }

  function refreshLocal() { pub = engine.publicView(state); mine = null; update(); }
  function startLocal() {
    state = engine.init(ctx.players, gameOptions());
    doneHandled = false; localVote = null;
    cur?.destroy?.(); cur = null;
    refreshLocal();
  }
  function act(type, payload, from) {
    if (online) { ctx.room.send(type, payload); return; }
    const next = engine.reduce(state, { from: from ?? null, type, payload, at: Date.now() });
    if (next !== state) { state = next; refreshLocal(); }
  }
  function startHost() { stopHost = ctx.runHost(engine, { options: gameOptions() }); }

  if (online) {
    if (ctx.isHost) startHost();
    offs.push(ctx.room.onState((p) => { pub = p; update(); }));
    offs.push(ctx.room.onPriv((m) => { mine = m; update(); }));
  } else {
    startLocal();
  }

  const loop = setInterval(() => {
    if (!alive) return;
    if (online && pub && keyNow() !== cur?.key) update(); // phase can change purely by the host's clock
    cur?.tick?.();
  }, 200);

  // ---------- which screen ----------
  function keyNow() {
    if (!pub) return 'wait';
    if (pub.phase === 'vote') return `v${pub.round}:${pub.prompt}`;
    if (pub.phase === 'reveal') return `r${pub.round}`;
    return 'done';
  }

  function update() {
    if (!alive) return;
    const key = keyNow();
    if (!cur || cur.key !== key) {
      cur?.destroy?.();
      if (key[0] === 'v') { localVote = null; lastTickSec = -1; }
      if (key !== 'done') doneHandled = false;
      cur = build(key);
      body.replaceChildren(cur.el);
      if (!pub) setSub(online ? 'Online' : '');
      else if (pub.phase === 'done') setSub('Awards cabinet');
      else setSub(pub.endless ? `Round ${pub.round + 1}` : `Round ${pub.round + 1} of ${pub.total}`);
      cur.enter?.();
    }
    cur.patch?.();
  }

  function build(key) {
    if (key === 'wait') return buildWait();
    if (key[0] === 'v') return online ? buildVoteOnline() : pub.point ? buildPoint() : buildSecret();
    if (key[0] === 'r') return buildReveal();
    return buildDone();
  }

  const inGame = () => !online || !pub || pub.players.some((p) => p.id === meId);

  // ---------- shared bits ----------
  function promptCard(text, level) {
    return h('div.paper.mlt-card.stk--slap',
      h('div.label.mlt-card__lead', 'Who is most likely to'),
      h('p.mlt-card__text', `${text}?`),
      h('div.mlt-heat', { role: 'img', 'aria-label': `Heat level ${level} of 4` },
        [1, 2, 3, 4].map((n) => h('span.mlt-dot', { class: n <= level ? 'mlt-dot--on' : '' }))));
  }

  function tile(p, onPick, { disabled = false } = {}) {
    return h('button.stk.press.mlt-tile.c-white', { type: 'button', disabled, onclick: () => onPick(p) },
      ui.playerChip(p, 38), h('span.mlt-tile__name', p.name));
  }

  async function finishEarly() {
    if (!pub || pub.phase === 'done') return;
    if (await ui.confirm('Finish the game?', 'Go to the awards cabinet now.', { yes: 'Finish' })) act('finish', null, null);
  }

  // ---------- waiting ----------
  function buildWait() {
    return { key: 'wait', el: h('div.mlt-center', h('div.stk.c-cobalt.mlt-wait.stk--slap', { style: { '--r': '-2deg' } }, h('span.print', 'Dealing prompts…'))) };
  }

  // ---------- vote: online ----------
  function buildVoteOnline() {
    const q = pub;
    const fill = h('div.mlt-timer__fill');
    const secs = h('span.mlt-secs.print', '');
    const timer = h('div.mlt-timer', { role: 'progressbar', 'aria-label': 'Time left' }, fill);
    const status = h('p.mlt-status', { 'aria-live': 'polite' });
    const dots = h('div.mlt-who');
    const tiles = q.players.map((p) => tile(p, (pl) => choose(pl.id)));
    const grid = h('div.mlt-grid', tiles);
    const el = h('div.mlt-vote',
      h('div.mlt-meta', h('span.pill', q.endless ? `#${q.round + 1}` : `${q.round + 1} / ${q.total}`), h('span.mlt-gap'), secs),
      timer,
      promptCard(q.prompt, q.level),
      h('div.label.mlt-help', q.selfVote ? 'Vote for anyone, even yourself' : 'Vote for someone else'),
      h('div.mlt-scroll', grid),
      status, dots);

    const myVote = () => (mine && mine.vote) || localVote;
    function choose(id) {
      if (myVote() || !pub || pub.phase !== 'vote' || !inGame()) return;
      if (id === meId && !pub.selfVote) return;
      if (pub.endsAt && now() > pub.endsAt) return;
      localVote = id;
      sound.play('sticker', { volume: 0.6 }); haptic('select');
      act('vote', { target: id });
      patch();
    }
    function patch() {
      const mv = myVote();
      const voted = pub.voted || [];
      tiles.forEach((t, i) => {
        const p = q.players[i];
        t.disabled = !!mv || !inGame() || (p.id === meId && !pub.selfVote);
        t.classList.toggle('mlt-tile--picked', mv === p.id);
        t.classList.toggle('mlt-tile--dim', !!mv && mv !== p.id);
        t.setAttribute('aria-pressed', mv === p.id ? 'true' : 'false');
      });
      status.textContent = !inGame() ? 'You joined late. Watching this round.'
        : mv ? `Vote locked in. Waiting for others (${voted.length}/${pub.players.length})`
          : 'Tap one player. Your vote stays secret.';
      dots.replaceChildren(pub.players.map((p) => h('span.mlt-who__p', { class: voted.includes(p.id) ? 'is-in' : '', title: p.name }, ui.playerChip(p, 28), voted.includes(p.id) ? h('span.mlt-who__tick', '✓') : null)));
    }
    return {
      key: keyNow(), el, patch,
      enter() { sound.play('flip', { volume: 0.6 }); },
      tick() {
        if (!pub || pub.phase !== 'vote') return;
        if (!pub.endsAt) { secs.textContent = ''; fill.style.transform = 'scaleX(1)'; return; }
        const left = pub.endsAt - now();
        fill.style.transform = `scaleX(${Math.max(0, Math.min(1, left / pub.voteMs))})`;
        const s = Math.max(0, Math.ceil(left / 1000));
        secs.textContent = String(s);
        const hot = left <= 8000;
        timer.classList.toggle('mlt-timer--hot', hot);
        secs.classList.toggle('mlt-secs--hot', hot);
        if (hot && s >= 1 && s <= 5 && s !== lastTickSec && !myVote()) { lastTickSec = s; sound.play('tick', { volume: 0.5 }); haptic('tick'); }
      },
    };
  }

  // ---------- vote: one phone, point on 3 ----------
  function buildPoint() {
    const q = pub;
    const area = h('div.mlt-area');
    const sel = new Set();
    let busy = false;
    const dead = { v: false };

    function renderReady() {
      area.replaceChildren(
        h('p.mlt-status', 'Everyone get ready to point at the same time.'),
        ui.button('Point on 3!', async () => {
          if (busy) return; busy = true;
          await ui.countIn(3, { go: 'POINT!' });
          busy = false;
          if (!alive || dead.v) return;
          renderPick();
        }, { color: 'sun', size: 'xl', block: true, sfx: null }),
        h('div.mlt-row',
          ui.button('Swap prompt', () => act('swap'), { color: 'paper', size: 'sm' }),
          ui.button('Skip to winner', () => renderPick(), { color: 'white', size: 'sm' })));
    }
    function renderPick() {
      sel.clear();
      const award = ui.button('Award it', () => {
        if (!sel.size) return;
        act('decide', { winners: [...sel] });
      }, { color: 'sun', size: 'xl', block: true, disabled: true, sfx: 'sticker' });
      const tiles = q.players.map((p) => tile(p, () => {
        if (sel.has(p.id)) sel.delete(p.id); else sel.add(p.id);
        tiles.forEach((t, i) => { const on = sel.has(q.players[i].id); t.classList.toggle('mlt-tile--picked', on); t.setAttribute('aria-pressed', on ? 'true' : 'false'); });
        award.disabled = !sel.size;
        award.querySelector('span').textContent = sel.size > 1 ? `Award ${sel.size} (tie)` : 'Award it';
        sound.play('tap', { volume: 0.5 }); haptic('select');
      }));
      area.replaceChildren(
        h('div.label.mlt-help', 'Who got the most fingers? (tap two or more for a tie)'),
        h('div.mlt-scroll', h('div.mlt-grid', tiles)),
        award,
        ui.button('Nobody', () => act('decide', { winners: [] }), { color: 'white', size: 'sm' }));
    }
    renderReady();
    return {
      key: keyNow(),
      el: h('div.mlt-vote', promptCard(q.prompt, q.level), area),
      destroy() { dead.v = true; },
      enter() { sound.play('flip', { volume: 0.6 }); },
    };
  }

  // ---------- vote: one phone, secret votes ----------
  function buildSecret() {
    const q = pub;
    const area = h('div.mlt-area');
    const token = { dead: false };
    let started = false;

    function renderStart() {
      area.replaceChildren(
        h('p.mlt-status', `${q.players.length} players vote one by one. Nobody sees anyone else's vote.`),
        ui.button('Start voting', () => { if (started) return; started = true; runSecret(); }, { color: 'sun', size: 'xl', block: true, sfx: 'sticker' }),
        ui.button('Swap prompt', () => act('swap'), { color: 'paper', size: 'sm' }));
    }

    function pickFor(p) {
      return new Promise((resolve) => {
        const tiles = q.players.map((o) => tile(o, () => { sound.play('sticker', { volume: 0.6 }); haptic('select'); resolve(o.id); }, { disabled: o.id === p.id && !q.selfVote }));
        area.replaceChildren(
          h('div.mlt-turn', ui.tape(`${p.name}, your vote`, { size: 'clamp(1.2rem, 6vw, 1.6rem)', rotate: -2 })),
          h('div.mlt-scroll', h('div.mlt-grid', tiles)));
      });
    }

    async function runSecret() {
      for (const p of q.players) {
        if (token.dead || !alive) return;
        if (state.votes[p.id]) continue;
        await ui.passPhone(p, { note: 'Cast your secret vote. Everyone else, look away.' });
        if (token.dead || !alive) return;
        const target = await pickFor(p);
        if (token.dead || !alive) return;
        area.replaceChildren(h('p.mlt-status', 'Vote locked. Pass the phone on.'));
        act('vote', { target }, p.id);
      }
    }

    renderStart();
    return {
      key: keyNow(),
      el: h('div.mlt-vote', promptCard(q.prompt, q.level), area),
      destroy() { token.dead = true; },
      enter() { sound.play('flip', { volume: 0.6 }); },
    };
  }

  // ---------- reveal ----------
  function buildReveal() {
    const r = pub.result;
    const byId = Object.fromEntries(pub.players.map((p) => [p.id, p]));
    const winners = (r.winners || []).map((id) => byId[id]).filter(Boolean);
    const last = !pub.endless && pub.round + 1 >= pub.total;
    const showTally = !pub.point;
    const rowsData = pub.players.map((p) => ({ p, n: (r.counts && r.counts[p.id]) || 0 })).sort((a, b) => b.n - a.n);
    const max = Math.max(1, ...rowsData.map((x) => x.n));
    const fills = [];

    const tallyEl = showTally ? h('div.mlt-tally', rowsData.map(({ p, n }) => {
      const win = r.winners.includes(p.id);
      const fill = h('div.mlt-fill', { class: win ? 'mlt-fill--win' : '' });
      fills.push({ fill, pct: n ? Math.max(8, Math.round((n / max) * 100)) : 0 });
      return h('div.mlt-trow', { class: n === 0 ? 'mlt-trow--zero' : '' },
        ui.playerChip(p, 32),
        h('span.mlt-trow__name', p.name),
        h('div.mlt-track', fill),
        h('span.mlt-trow__n.print', String(n)));
    })) : null;

    const names = winners.map((w) => w.name).join(' & ');
    const award = winners.length
      ? h('div.stk.c-sun.mlt-award', { style: { '--r': '-2deg', opacity: '0' } },
        h('div.label', winners.length > 1 ? 'Awards (a tie!)' : 'Award'),
        h('div.marker.mlt-award__who', names),
        h('div.mlt-award__what', `Most likely to ${pub.prompt}`))
      : h('div.stk.c-white.mlt-award', { style: { '--r': '1deg', opacity: '0' } },
        h('div.print', pub.point ? 'Nobody' : 'No votes'), h('div.mlt-award__what', 'No award this round'));

    const nextLabel = h('span.label.mlt-next', '');
    const foot = h('div.mlt-foot');
    const nextText = last ? 'See awards' : 'Next prompt';
    if (!online) foot.append(ui.button(nextText, () => act('next'), { color: 'sun', size: 'xl', block: true, sfx: 'sticker' }));
    else if (ctx.isHost) foot.append(ui.button(nextText, () => act('next'), { color: 'sun', size: 'xl', block: true, sfx: 'sticker' }), nextLabel);
    else foot.append(nextLabel);

    const el = h('div.mlt-revwrap',
      h('div.mlt-scroll.mlt-rev',
        h('div.paper.mlt-card.mlt-card--sm', h('div.label.mlt-card__lead', 'Who is most likely to'), h('p.mlt-card__text', `${pub.prompt}?`)),
        tallyEl, award),
      foot);
    return {
      key: keyNow(), el,
      enter() {
        later(() => fills.forEach(({ fill, pct }) => { fill.style.width = `${pct}%`; }), 80);
        later(() => {
          award.style.opacity = '1';
          award.classList.add('stk--slap');
          if (winners.length) { sound.play('correct', { volume: 0.8 }); haptic('success'); } else { sound.play('buzzer', { volume: 0.4 }); haptic('fail'); }
        }, showTally ? 1100 : 250);
        sound.play('whoosh', { volume: 0.3 });
      },
      tick() {
        if (online && pub?.phase === 'reveal' && pub.nextAt) {
          const s = Math.max(0, Math.ceil((pub.nextAt - now()) / 1000));
          const txt = last ? `Awards in ${s}s` : `Next prompt in ${s}s`;
          if (nextLabel.textContent !== txt) nextLabel.textContent = txt;
        }
      },
    };
  }

  // ---------- final: awards cabinet ----------
  function buildDone() {
    const d = pub;
    const awards = d.awards || {};
    const list = (id) => awards[id] || [];
    const ranked = d.players.slice().sort((a, b) => list(b.id).length - list(a.id).length);
    const top = list(ranked[0]?.id).length;
    const cards = ranked.map((p, i) => {
      const a = list(p.id);
      return h('div.stk.mlt-cab', { class: a.length && a.length === top ? 'c-sun' : 'c-white', style: { '--r': i % 2 ? '0.6deg' : '-0.6deg' } },
        h('div.mlt-cab__head', ui.playerChip(p, 38), h('span.mlt-cab__name', p.name), h('span.pill', `${a.length} ${a.length === 1 ? 'award' : 'awards'}`)),
        a.length
          ? h('ul.mlt-cab__list', a.map((t) => h('li', `Most likely to ${t}`)))
          : h('p.mlt-cab__empty', 'Empty shelf. Suspiciously innocent.'));
    });
    const winners = ranked.filter((p) => top > 0 && list(p.id).length === top);
    const headline = !top ? 'No awards given' : winners.length > 1 ? 'A tie at the top' : `${winners[0].name} owns the night`;
    const again = online
      ? (ctx.isHost
        ? ui.button('Play again', restartOnline, { color: 'sun', size: 'xl', block: true, sfx: 'sticker' })
        : ui.button('Waiting for host', null, { color: 'sun', size: 'xl', block: true, disabled: true, sfx: null }))
      : ui.button('Play again', startLocal, { color: 'sun', size: 'xl', block: true, sfx: 'sticker' });
    const el = h('div.mlt-revwrap',
      h('div.mlt-scroll.mlt-rev',
        ui.tape('Awards cabinet', { size: 'clamp(1.4rem, 7vw, 2rem)', rotate: -2 }),
        h('p.mlt-headline.print', headline),
        h('div.mlt-cabs', cards)),
      h('div.mlt-foot', again, ui.button('Done', () => ctx.exit(), { color: 'white', block: true })));
    return {
      key: 'done', el,
      enter() {
        if (doneHandled) return;
        doneHandled = true;
        if (top > 0) later(() => ctx.celebrate({ count: 100 }), 200);
        else { sound.play('pop', { volume: 0.6 }); haptic('heavy'); }
      },
    };
  }

  function restartOnline() {
    if (!online || !ctx.isHost) return;
    stopHost?.();
    doneHandled = false; localVote = null;
    startHost(); // fresh deck, fresh "vote" state for everyone
  }

  return () => {
    alive = false;
    clearInterval(loop);
    timeouts.forEach(clearTimeout); timeouts.clear();
    stopHost?.();
    offs.forEach((o) => { try { o?.(); } catch { /* ignore */ } });
    cur?.destroy?.();
    document.querySelectorAll('.curtain').forEach((c) => c.remove());
  };
}
