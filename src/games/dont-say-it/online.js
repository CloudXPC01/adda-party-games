// Don't Say It, own phones. The host's phone runs engine.js; everyone renders the public view.
// The describer sees the card and taps Got it / Skip, the other team sees the same card and polices with Buzz,
// the describer's teammates see only the timer and shout guesses.
import { engine } from './engine.js';
import { PACKS } from './data.js';
import { parseCustom } from './logic.js';
import './style.css';
import './online.css';

const TEAM = [
  { name: 'Team A', color: 'pink' },
  { name: 'Team B', color: 'sky' },
];

export function mountOnline(root, ctx) {
  const { h, ui, sound, haptic, store } = ctx;
  const meId = ctx.me;
  const now = () => ctx.room.now();

  let alive = true;
  let pub = null;
  let mine = null;
  let cur = null;
  let stopHost = null;
  let doneHandled = false;
  let sentN = -1;          // last card number I acted on (stops double taps)
  let seen = { got: 0, buzzes: 0, turn: -1 };
  let wake = null;
  const offs = [];
  const timeouts = new Set();
  const later = (fn, ms) => { const t = setTimeout(() => { timeouts.delete(t); if (alive) fn(); }, ms); timeouts.add(t); return t; };

  const body = h('div.stage.dsi-on');
  const bar = ctx.topbar("Don't Say It", { sub: 'Online' });
  root.append(bar, body);
  const setSub = (text) => { const t = bar.querySelector('small'); if (t && t.textContent !== text) t.textContent = text; };

  // ---------- plumbing ----------
  function gameOptions() {
    const custom = (ctx.customCards || []).filter((c) => c.kind === 'word').map((c) => parseCustom(c.text)).filter(Boolean);
    const used = store.get('used', []);
    return { ...ctx.options, custom, used: Array.isArray(used) ? used : [], hostId: meId };
  }
  const startHost = () => { stopHost = ctx.runHost(engine, { options: gameOptions() }); };
  const act = (type, payload) => ctx.room.send(type, payload || null);
  if (ctx.isHost) startHost();
  offs.push(ctx.room.onState((p) => { pub = p || null; update(); }));
  offs.push(ctx.room.onPriv((m) => { mine = m || null; update(); }));

  const loop = setInterval(() => { if (alive) cur?.tick?.(); }, 200);

  // ---------- helpers ----------
  const byId = (id) => (pub?.pl || []).find((p) => p.id === id) || null;
  const nameOf = (id) => byId(id)?.name || 'Someone';
  const teamIds = (i) => (pub?.teams?.[i] || []);
  const myTeam = () => (pub ? [0, 1].findIndex((i) => teamIds(i).includes(meId)) : -1);
  function myRole() {
    if (!pub || pub.describer == null) return 'watch';
    if (pub.describer === meId) return 'describer';
    const t = myTeam();
    if (t < 0) return 'watch';
    return t === pub.team ? 'guesser' : 'buzzer';
  }

  async function lockWake() {
    try {
      if (navigator.wakeLock && !wake && document.visibilityState === 'visible') {
        wake = await navigator.wakeLock.request('screen');
        wake.addEventListener?.('release', () => { wake = null; });
      }
    } catch { wake = null; }
  }
  function unlockWake() { try { wake?.release?.(); } catch { /* ignore */ } wake = null; }

  function keyNow() {
    if (!pub) return 'wait';
    if (pub.phase === 'lobby') return 'lobby';
    if (pub.phase === 'between') return `b${pub.turn}`;
    if (pub.phase === 'count') return `c${pub.turn}`;
    if (pub.phase === 'play') return `p${pub.turn}:${myRole()}`;
    return 'done';
  }

  function update() {
    if (!alive) return;
    feedback();
    const key = keyNow();
    if (!cur || cur.key !== key) {
      cur?.destroy?.();
      if (key !== 'done') doneHandled = false;
      cur = build(key);
      body.replaceChildren(cur.el);
      if (!pub) setSub('Online');
      else if (pub.phase === 'lobby') setSub(`${(pub.pl || []).length} players`);
      else if (pub.phase === 'done') setSub('Final');
      else setSub(`Round ${pub.round} of ${pub.rounds}`);
      if (pub && (pub.phase === 'count' || pub.phase === 'play')) lockWake(); else unlockWake();
      cur.enter?.();
    }
    cur.patch?.();
  }

  /** Sounds on every phone when the turn score moves, so the whole room hears a point or a slip. */
  function feedback() {
    if (!pub || pub.phase !== 'play') { if (pub && pub.phase !== 'count') seen = { got: 0, buzzes: 0, turn: -1 }; return; }
    if (seen.turn !== pub.turn) { seen = { got: pub.got || 0, buzzes: pub.buzzes || 0, turn: pub.turn }; return; }
    if ((pub.got || 0) > seen.got) { sound.play('correct', { volume: 0.8 }); haptic(myRole() === 'buzzer' ? 'tap' : 'success'); }
    if ((pub.buzzes || 0) > seen.buzzes) {
      sound.play('buzzer', { volume: 0.85 }); haptic(myRole() === 'buzzer' ? 'success' : 'fail');
      const card = body.querySelector('.dsi-card, .dsi-on-guess');
      if (card) { card.classList.remove('dsi-card--buzz'); void card.offsetWidth; card.classList.add('dsi-card--buzz'); }
    }
    seen.got = pub.got || 0; seen.buzzes = pub.buzzes || 0;
  }

  function build(key) {
    if (key === 'wait') return { key, el: h('div.dsi-on-center', h('div.stk.c-tang.stk--slap', { style: { '--r': '-2deg' } }, h('span.print', 'Shuffling the cards…'))) };
    if (key === 'lobby') return buildLobby();
    if (key[0] === 'b') return buildBetween();
    if (key[0] === 'c') return buildCount();
    if (key[0] === 'p') {
      const role = myRole();
      return role === 'describer' || role === 'buzzer' ? buildCard(role) : buildGuess(role);
    }
    return buildDone();
  }

  // ---------- bits ----------
  function teamBox(i) {
    return h(`div.stk.dsi-team.c-${TEAM[i].color}`, { style: { '--r': '0deg' } },
      h('div.print.dsi-team__name', TEAM[i].name),
      h('div.dsi-team__list', teamIds(i).map((id) => {
        const p = byId(id);
        if (!p) return null;
        return h('div.dsi-member', ui.playerChip(p, 32), h('span.dsi-member__name', id === meId ? `${p.name} (you)` : p.name));
      })));
  }
  function scoreboard() {
    return h('div.dsi-board', [0, 1].map((i) => h(`div.stk.dsi-board__tile.c-${TEAM[i].color}`, { style: { '--r': '0deg' }, class: myTeam() === i ? 'dsi-on-mine' : '' },
      h('div.dsi-board__name', myTeam() === i ? `${TEAM[i].name} (you)` : TEAM[i].name),
      h('div.print.dsi-board__pts', String(pub.scores?.[i] || 0)))));
  }
  function summaryList(t) {
    if (!t) return null;
    const res = t.results || [];
    const rows = res.length
      ? res.map((r) => h('div.dsi-sum', { class: `dsi-sum--${r.res}` },
        h('span.print.dsi-sum__mark', r.res === 'got' ? '+1' : r.res === 'buzz' ? '-1' : '0'),
        h('span.dsi-sum__word', r.word)))
      : [h('p.on-kraft', 'No words this turn.')];
    return h('div.dsi-summary',
      h('div.label.on-kraft', `${TEAM[t.team].name}, ${nameOf(t.describer)}: ${t.pts > 0 ? '+' : ''}${t.pts} this turn`),
      h('div.dsi-summary__list', rows));
  }
  function roleLine(role, team) {
    const desc = nameOf(pub.describer);
    if (role === 'describer') return { big: 'You describe', small: `Get ${TEAM[team].name} to say the word. Never say a banned one.` };
    if (role === 'guesser') return { big: 'You guess', small: `${desc} describes. Shout your guesses out loud.` };
    if (role === 'buzzer') return { big: 'You police', small: `You see the card too. Tap Buzz if ${desc} says a banned word.` };
    return { big: `${desc} describes`, small: 'You joined late. Watching this game.' };
  }
  function meta() {
    const packLabel = PACKS.find((p) => p.id === pub.pack)?.label || 'All packs';
    return h('div.dsi-meta',
      h('span.pill', packLabel), h('span.pill', `${pub.time} s turns`), h('span.pill', `${pub.rounds} rounds`),
      h('span.pill', pub.skips === 0 ? 'No skips' : pub.skips >= 99 ? 'Unlimited skips' : `${pub.skips} skips`));
  }

  // ---------- lobby ----------
  function buildLobby() {
    const startBtn = ui.button('Start game', () => act('start'), { color: 'sun', size: 'xl', block: true, sfx: 'pop', disabled: !pub.canStart });
    const el = h('div.scroll.dsi-lineup',
      ui.tape('Pick your sides', { rotate: -2 }),
      h('div.dsi-teams', teamBox(0), teamBox(1)),
      meta(),
      !pub.canStart ? h('p.on-kraft.dsi-on-note', 'Needs at least 4 players in the room.') : null,
      ctx.isHost
        ? [ui.button('Reshuffle teams', () => act('shuffle'), { color: 'sky', block: true, sfx: 'shuffle' }), startBtn]
        : ui.button('Waiting for host', null, { color: 'sun', size: 'xl', block: true, disabled: true, sfx: null }));
    return { key: 'lobby', el };
  }

  // ---------- between turns ----------
  function buildBetween() {
    const role = myRole();
    const r = roleLine(role, pub.team);
    const nextLabel = h('span.label.on-kraft.dsi-on-next', '');
    const canBegin = ctx.isHost || role === 'describer';
    const el = h('div.scroll.dsi-pass',
      h('div.dsi-pass__who',
        h('div.label.on-kraft', 'Next up'),
        ui.playerChip(byId(pub.describer) || { name: '?' }, 72),
        h('div.marker.dsi-pass__name', pub.describer === meId ? 'You!' : nameOf(pub.describer)),
        h(`span.pill.dsi-teamtag.dsi-teamtag--${TEAM[pub.team].color}`, `of ${TEAM[pub.team].name}`),
        h('div.stk.c-sun.dsi-on-role', { style: { '--r': '-1deg' } }, h('span.print', r.big), h('small', r.small))),
      scoreboard(),
      summaryList(pub.last),
      canBegin ? ui.button(pub.describer === meId ? `I'm ready, start ${pub.time} s` : 'Start now', () => act('begin'), { color: 'sun', size: 'xl', block: true, sfx: 'pop' }) : null,
      nextLabel);
    return {
      key: keyNow(), el,
      enter() { if (pub.last) { sound.play('buzzer', { volume: 0.7 }); haptic('heavy'); } },
      tick() {
        if (pub?.phase !== 'between' || !pub.nextAt) return;
        const s = Math.max(0, Math.ceil((pub.nextAt - now()) / 1000));
        const txt = `Starts by itself in ${s}s`;
        if (nextLabel.textContent !== txt) nextLabel.textContent = txt;
      },
    };
  }

  // ---------- 3, 2, 1 ----------
  function buildCount() {
    const role = myRole();
    const r = roleLine(role, pub.team);
    const num = h('div.print.dsi-on-count', '3');
    let last = -1;
    const el = h('div.dsi-on-center',
      h('div.stk.c-sun.dsi-on-role.stk--slap', { style: { '--r': '-2deg' } }, h('span.print', r.big), h('small', r.small)),
      num);
    return {
      key: keyNow(), el,
      tick() {
        if (pub?.phase !== 'count') return;
        const s = Math.max(1, Math.ceil((pub.startedAt - now()) / 1000));
        if (s !== last) {
          last = s; num.textContent = String(s);
          num.animate([{ transform: 'scale(1.5)', opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: 260, easing: 'cubic-bezier(.3,1.5,.5,1)' });
          sound.play('tick', { volume: 0.6 }); haptic('tick');
        }
      },
    };
  }

  // ---------- play: shared timer HUD ----------
  function hud() {
    const time = h('div.print.dsi-time');
    const fill = h('div.dsi-bar__fill');
    const pts = h('div.pill.dsi-pts', '0 pts');
    const el = [
      h('div.dsi-hud',
        h('div.dsi-hud__who', h('span.marker', pub.describer === meId ? 'You' : nameOf(pub.describer)), h('span.dsi-hud__team', TEAM[pub.team].name)),
        time, pts),
      h('div.dsi-bar', fill),
    ];
    let lastSec = -1;
    return {
      el,
      patch() { const p = pub.pts || 0; const t = `${p > 0 ? '+' : ''}${p} pts`; if (pts.textContent !== t) pts.textContent = t; },
      tick(beep) {
        if (pub?.phase !== 'play') return;
        const remain = Math.max(0, pub.endsAt - now());
        const sec = Math.ceil(remain / 1000);
        time.textContent = ui.fmtTime(sec);
        fill.style.transform = `scaleX(${Math.min(1, remain / (pub.time * 1000))})`;
        if (sec !== lastSec) {
          lastSec = sec;
          if (sec <= 5 && sec > 0) {
            fill.classList.add('dsi-bar__fill--low'); time.classList.add('dsi-time--low');
            if (beep) { sound.play('tick', { volume: 0.6 }); haptic('tick'); }
          }
        }
      },
    };
  }

  // ---------- play: describer and buzzers (they see the card) ----------
  function buildCard(role) {
    const top = hud();
    const word = h('div.print.dsi-word');
    const banned = h('div.dsi-banned');
    const card = h('div.paper.dsi-card',
      h('div.label', role === 'describer' ? 'Describe this' : `${nameOf(pub.describer)} is describing`),
      word,
      h('div.label.dsi-card__no', 'Do not say'),
      banned);
    let shownN = -1;
    const fire = (type) => {
      if (!mine || mine.n == null || sentN === mine.n || pub?.phase !== 'play') return;
      if (type === 'skip' && pub.skipsLeft <= 0) return;
      sentN = mine.n;
      if (type === 'skip') { sound.play('whoosh', { volume: 0.6 }); haptic('tap'); }
      act(type, { n: mine.n });
      patch();
    };
    let actions;
    let gotBtn; let skipBtn; let buzzBtn;
    if (role === 'describer') {
      gotBtn = ui.button('Got it', () => fire('got'), { color: 'lime', size: 'xl', block: true, sfx: null });
      skipBtn = ui.button('Skip', () => fire('skip'), { color: 'white', block: true, sfx: null });
      skipBtn.classList.add('dsi-skip');
      actions = h('div.dsi-actions', gotBtn, skipBtn);
    } else {
      buzzBtn = ui.button('Buzz!', () => fire('buzz'), { color: 'pink', size: 'xl', block: true, sub: 'they said a banned word', sfx: null });
      actions = h('div.dsi-actions', buzzBtn, h('p.on-kraft.dsi-on-note', `Your team is up next. Keep ${nameOf(pub.describer)} honest.`));
    }
    function patch() {
      top.patch();
      if (mine && mine.n !== shownN) {
        const animate = shownN !== -1;
        shownN = mine.n;
        const ban = mine.banned || [];
        word.textContent = mine.word;
        word.classList.toggle('dsi-word--long', mine.word.length > 14);
        banned.replaceChildren(...(ban.length
          ? ban.map((b) => h('span.stk.dsi-ban', { style: { '--r': '0deg' } }, b))
          : [h('span.dsi-ban-none', 'No banned words, just play fair')]));
        if (animate) card.animate([{ transform: 'scale(.92) rotate(-2deg)', opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: 240, easing: 'cubic-bezier(.3,1.5,.5,1)' });
      }
      const waiting = !mine || sentN === mine.n;
      if (gotBtn) gotBtn.disabled = waiting;
      if (buzzBtn) buzzBtn.disabled = waiting;
      if (skipBtn) {
        const left = pub.skipsLeft ?? 0;
        skipBtn.replaceChildren(h('span', pub.skips >= 99 ? 'Skip' : `Skip (${left})`));
        skipBtn.disabled = waiting || left <= 0;
      }
    }
    return {
      key: keyNow(), patch,
      el: h('div.stage.dsi-play', ...top.el, card, actions),
      enter() { sound.play('whoosh', { volume: 0.4 }); },
      tick() { top.tick(role === 'describer'); },
    };
  }

  // ---------- play: teammates and late joiners (no card) ----------
  function buildGuess(role) {
    const top = hud();
    const got = h('div.print.dsi-on-got', '0');
    const r = roleLine(role, pub.team);
    const box = h('div.paper.dsi-on-guess',
      h('div.label', r.big),
      h('div.marker.dsi-on-guess__big', role === 'guesser' ? 'Shout it out!' : 'No peeking'),
      h('p.dsi-on-guess__small', r.small),
      h('div.dsi-on-gotrow', h('span.label', 'Words got'), got));
    return {
      key: keyNow(),
      el: h('div.stage.dsi-play', ...top.el, box),
      patch() { top.patch(); got.textContent = String(pub.got || 0); },
      tick() { top.tick(role === 'guesser'); },
    };
  }

  // ---------- results ----------
  function buildDone() {
    const w = pub.winner;
    const best = pub.mvp;
    const bestPlayer = best ? byId(best.id) : null;
    const again = ctx.isHost
      ? ui.button('Play again', restartOnline, { color: 'sun', size: 'xl', block: true, sfx: 'sticker' })
      : ui.button('Waiting for host', null, { color: 'sun', size: 'xl', block: true, disabled: true, sfx: null });
    const el = h('div.scroll.dsi-results',
      ui.tape(w < 0 ? 'Draw!' : `${TEAM[w].name} wins`, { size: 'clamp(1.5rem, 8vw, 2.2rem)', rotate: -2 }),
      scoreboard(),
      summaryList(pub.last),
      bestPlayer ? h('div.stk.c-sun.dsi-mvp', { style: { '--r': '0deg' } },
        ui.playerChip(bestPlayer, 48),
        h('div.dsi-mvp__txt', h('div.label', 'MVP describer'), h('div.marker.dsi-mvp__name', bestPlayer.id === meId ? `${bestPlayer.name} (you)` : bestPlayer.name),
          h('div.dsi-mvp__sub', `${best.pts} pts, ${best.got} words got`))) : null,
      h('div.dsi-teams', teamBox(0), teamBox(1)),
      again,
      ui.button('Done', () => ctx.exit(), { color: 'white', block: true }));
    return {
      key: 'done', el,
      enter() {
        if (doneHandled) return;
        doneHandled = true;
        sound.play('buzzer', { volume: 0.7 });
        if (w >= 0 && myTeam() === w) later(() => ctx.celebrate({ count: 80 }), 400);
        else later(() => sound.play('pop', { volume: 0.5 }), 400);
      },
    };
  }

  function restartOnline() {
    if (!ctx.isHost) return;
    stopHost?.();
    doneHandled = false; sentN = -1;
    startHost();
  }

  return () => {
    alive = false;
    clearInterval(loop);
    timeouts.forEach(clearTimeout); timeouts.clear();
    unlockWake();
    stopHost?.();
    offs.forEach((o) => { try { o?.(); } catch { /* ignore */ } });
    cur?.destroy?.();
  };
}
