// Mafia Narrator, own phones. The host's phone runs online-engine.js; every phone renders the public view plus its
// own private view (role card, Mafia partners, night target list, detective answers).
// Narration (speechSynthesis) plays on the host phone only.
import { ROLES, winnerText } from './engine.js';
import { onlineEngine } from './online-engine.js';
import './style.css';
import './online.css';

const ROLE_COLOR = { mafia: 'pink', doctor: 'sky', detective: 'lilac', jester: 'tang', villager: 'paper' };
const WIN_COLOR = { town: 'lime', mafia: 'pink', jester: 'tang' };

export function mountOnline(root, ctx) {
  const { h, ui, sound, haptic, store } = ctx;
  const meId = ctx.me;
  const now = () => ctx.room.now();

  let live = true;
  let pub = null;
  let mine = null;
  let cur = null;
  let stopHost = null;
  let doneHandled = false;
  let sel = null;            // my unsent selection (night target / vote target)
  let sentPick = null;       // optimistic: what I sent this night
  let sentVote = false;
  let lastSecs = -1;
  const offs = [];
  const timeouts = new Set();
  const later = (fn, ms) => { const t = setTimeout(() => { timeouts.delete(t); if (live) fn(); }, ms); timeouts.add(t); return t; };

  // ---------- narrator voice (host phone only) ----------
  const canSpeak = () => {
    try { return typeof window !== 'undefined' && 'speechSynthesis' in window && typeof window.SpeechSynthesisUtterance === 'function'; } catch { return false; }
  };
  let voiceOn = ctx.isHost && !!store.get('voice', false) && canSpeak();
  function say(text) {
    if (!ctx.isHost || !voiceOn || !canSpeak()) return;
    try {
      window.speechSynthesis.cancel();
      const u = new window.SpeechSynthesisUtterance(text);
      u.rate = 0.9; u.pitch = 0.8; u.volume = 1;
      window.speechSynthesis.speak(u);
    } catch { /* the text is on screen anyway */ }
  }
  function stopSpeech() { try { if (canSpeak()) window.speechSynthesis.cancel(); } catch { /* ignore */ } }
  let voiceBtn = null;
  if (ctx.isHost) {
    voiceBtn = ui.roundButton('sound', () => {
      if (!canSpeak()) { ui.toast('This phone has no spoken voice'); return; }
      voiceOn = !voiceOn;
      store.set('voice', voiceOn);
      paintVoice();
      if (voiceOn) say('The narrator is awake.'); else stopSpeech();
    }, { label: 'Narrator voice', color: 'white' });
    voiceBtn.classList.add('mf-voice');
    const paintVoice = () => {
      voiceBtn.classList.toggle('mf-off', !voiceOn);
      voiceBtn.setAttribute('aria-pressed', voiceOn ? 'true' : 'false');
      voiceBtn.setAttribute('aria-label', voiceOn ? 'Narrator voice on' : 'Narrator voice off');
    };
    paintVoice();
  }

  // ---------- plumbing ----------
  root.classList.add('mf-root');
  const body = h('div.stage.mfo');
  const bar = ctx.topbar('Mafia', { sub: 'Online', right: voiceBtn });
  root.append(bar, body);
  const setSub = (t) => { const s = bar.querySelector('small'); if (s && s.textContent !== t) s.textContent = t; };

  const players = () => (pub && pub.players) || [];
  const byId = (id) => players().find((p) => p.id === id) || null;
  const nameOf = (id) => byId(id)?.name || 'Someone';
  const inGame = () => !!byId(meId);
  const imAlive = () => !!byId(meId)?.alive;
  const myRole = () => (mine && mine.role) || null;
  const act = (type, payload) => ctx.room.send(type, payload || null);
  const chipOf = (p, size = 32) => ui.playerChip(p, size);
  const center = (...kids) => h('div.mf-center', ...kids);

  function startHost() {
    stopHost = ctx.runHost(onlineEngine, { options: { ...ctx.options, hostId: meId } });
  }
  if (ctx.players.length < 5) {
    body.append(center(
      h('div.stk.c-tang.stk--slap.mfo-big', { style: { '--r': '-1.5deg' } }, h('div.print', 'Need 5 players'), h('p.mf-note', 'Mafia needs at least 5 people in the room. Ask more friends to join, then start again.')),
      ui.button('Done', () => ctx.exit(), { color: 'white', block: true })));
    return () => { live = false; root.classList.remove('mf-root'); };
  }
  if (ctx.isHost) startHost();
  offs.push(ctx.room.onState((p) => { pub = p || null; update(); }));
  offs.push(ctx.room.onPriv((m) => { mine = m || null; update(); }));
  const loop = setInterval(() => { if (live) cur?.tick?.(); }, 200);

  // ---------- screen switching ----------
  function keyNow() {
    if (!pub) return 'wait';
    if (!inGame()) return 'watch';
    if (!mine) return 'wait';
    const a = imAlive() ? 1 : 0;
    switch (pub.phase) {
      case 'roles': return 'roles';
      case 'night': return `n${pub.night}:${a}:${mine.role}:${mine.targets ? 't' : '-'}`;
      case 'dawn': return `d${pub.night}`;
      case 'day': return `y${pub.night}:${a}`;
      case 'vote': return `v${pub.night}:${a}`;
      case 'result': return `r${pub.night}`;
      default: return 'over';
    }
  }

  function update() {
    if (!live) return;
    const key = keyNow();
    if (!cur || cur.key !== key) {
      cur?.destroy?.();
      if (key !== 'over') doneHandled = false;
      sel = null; lastSecs = -1;
      if (key[0] === 'n' || key[0] === 'v') { sentPick = null; sentVote = false; }
      cur = build(key);
      body.replaceChildren(cur.el);
      root.classList.toggle('mf-night', !!pub && inGame() && pub.phase === 'night');
      setSub(subFor());
      cur.enter?.();
    }
    cur.patch?.();
  }

  function subFor() {
    if (!pub) return 'Online';
    if (!inGame()) return 'Watching';
    return { roles: 'Roles', night: `Night ${pub.night}`, dawn: `Dawn ${pub.night}`, day: `Day ${pub.night}`, vote: `Vote ${pub.night}`, result: `Result ${pub.night}`, over: 'Game over' }[pub.phase] || 'Online';
  }

  function build(key) {
    if (key === 'wait') return { key, el: center(h('div.stk.c-tang.stk--slap', { style: { '--r': '-2deg' } }, h('span.print', 'Dealing the roles…'))) };
    if (key === 'watch') return buildWatch();
    if (key === 'roles') return buildRoles();
    if (key === 'over') return buildOver();
    switch (key[0]) {
      case 'n': return buildNight();
      case 'd': return buildDawn();
      case 'y': return buildDay();
      case 'v': return buildVote();
      default: return buildResult();
    }
  }

  // ---------- bits ----------
  function roleBlurbBits(role) {
    const r = ROLES[role];
    const mates = (mine && mine.mates) || [];
    return [
      h('div.label', 'You are'),
      h('div.print.mf-role', r.name),
      h('p.mf-blurb', r.blurb),
      role === 'mafia'
        ? (mates.length
          ? h('div', h('div.label', mates.length > 1 ? 'Your partners' : 'Your partner'), h('div.marker.mf-friends', mates.map((m) => m.name).join(', ')))
          : h('p.mf-note', 'You are the only Mafia. Good luck.'))
        : null,
    ];
  }

  /** Press and hold to see; release hides. Works with touch, mouse and keyboard. */
  function holdable(el, onChange) {
    let on = false;
    const set = (v) => { if (on === v) return; on = v; onChange(v); };
    const down = (e) => { if (e.button != null && e.button > 0) return; e.preventDefault?.(); try { el.setPointerCapture?.(e.pointerId); } catch { /* ignore */ } set(true); };
    const up = () => set(false);
    el.addEventListener('pointerdown', down);
    for (const t of ['pointerup', 'pointercancel', 'pointerleave', 'lostpointercapture']) el.addEventListener(t, up);
    el.addEventListener('contextmenu', (e) => e.preventDefault());
    el.addEventListener('keydown', (e) => { if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); set(true); } });
    el.addEventListener('keyup', (e) => { if (e.key === ' ' || e.key === 'Enter') set(false); });
    el.addEventListener('blur', up);
    const vis = () => { if (document.visibilityState !== 'visible') set(false); };
    document.addEventListener('visibilitychange', vis);
    return () => document.removeEventListener('visibilitychange', vis);
  }

  function peekCard() {
    const role = myRole();
    const cover = h('div.mfo-cover', h('div.print.mfo-cover__t', 'Hold to see your role'), h('small', 'Let go and it hides again'));
    const face = h('div.mfo-face', roleBlurbBits(role));
    const card = h('div.stk.c-white.mfo-peek', {
      role: 'button', tabindex: '0', 'aria-label': 'Press and hold to see your role', style: { '--r': '-1deg' },
    }, cover, face);
    const off = holdable(card, (v) => {
      card.classList.toggle('mfo-on', v);
      for (const c of Object.values(ROLE_COLOR)) card.classList.remove(`c-${c}`);
      card.classList.toggle('c-white', !v);
      if (v) { card.classList.add(`c-${ROLE_COLOR[role]}`); sound.play('flip', { volume: 0.5 }); haptic('select'); }
    });
    return { el: card, off };
  }

  /** Small hold-to-peek button for the phases after the deal. */
  function peekBar() {
    const role = myRole();
    if (!role) return null;
    const mates = ((mine && mine.mates) || []).map((m) => m.name).join(', ');
    const label = h('span.marker', 'Hold to peek at my role');
    const btn = h('div.stk.c-white.mfo-peekbar', { role: 'button', tabindex: '0', 'aria-label': 'Press and hold to see your role', style: { '--r': '0deg' } }, label);
    const off = holdable(btn, (v) => {
      for (const c of Object.values(ROLE_COLOR)) btn.classList.remove(`c-${c}`);
      btn.classList.toggle('c-white', !v);
      if (v) btn.classList.add(`c-${ROLE_COLOR[role]}`);
      label.textContent = v ? `${ROLES[role].name}${role === 'mafia' && mates ? `, with ${mates}` : ''}` : 'Hold to peek at my role';
    });
    btn._off = off;
    return btn;
  }
  const peekOffs = new Set();
  function withPeek() { const b = peekBar(); if (b) peekOffs.add(b._off); return b; }

  function nameGrid(list, onPick) {
    const btns = new Map();
    const grid = h('div.mf-grid', list.map((p, i) => {
      const tag = h('span.mfo-tag');
      const b = h('button.stk.press.c-white.mf-pick', {
        type: 'button', 'aria-pressed': 'false', 'data-id': p.id,
        style: { '--r': `${(i % 3) - 1}deg` }, onclick: () => onPick(p),
      }, chipOf(p, 36), h('span.mfo-pname', h('span.marker', p.name), tag));
      btns.set(p.id, { b, tag });
      return b;
    }));
    return { grid, btns };
  }

  const chips = (list) => h('div.mf-chips', list.map((p) =>
    h('span.stk.c-white.mf-chip', { class: p.alive ? '' : 'mf-dead', style: { '--r': '0deg' } }, chipOf(p, 28), h('span.marker', p.id === meId ? `${p.name} (you)` : p.name))));

  function timerBox(big = true) {
    const el = h(`div.stk.c-white.print.mf-timer${big ? '' : '.mfo-timer--sm'}`, { role: 'timer', 'aria-live': 'off' }, '');
    return {
      el,
      /** returns whole seconds left (or null) and paints it */
      paint(endsAt) {
        if (!endsAt) { el.textContent = '--:--'; return null; }
        const left = Math.max(0, endsAt - now());
        const s = Math.ceil(left / 1000);
        const t = ui.fmtTime(s);
        if (el.textContent !== t) el.textContent = t;
        el.classList.toggle('mf-hot', s <= 10);
        return s;
      },
    };
  }
  function countdownSound(s, active) {
    if (s == null || !active) return;
    if (s >= 1 && s <= 5 && s !== lastSecs) { lastSecs = s; sound.play('tick', { volume: 0.6 }); haptic('tick'); }
  }

  const hostBtn = (label, type, opts = {}) => (ctx.isHost
    ? ui.button(label, () => act(type), { color: 'sun', size: opts.size || 'xl', block: true, sfx: 'sticker' })
    : null);

  // ---------- watching (joined after the start) ----------
  function buildWatch() {
    const note = h('p.mf-note', '');
    const el = center(
      h('div.stk.c-sky.stk--slap.mfo-big', { style: { '--r': '1deg' } }, h('div.print', 'Game in progress'),
        h('p.mf-note', 'You joined after the roles were dealt. You can watch the next game from the start.'), note),
      ui.button('Leave', () => ctx.exit(), { color: 'white', block: true }));
    return {
      key: 'watch', el,
      patch() {
        if (!pub) return;
        const a = players().filter((p) => p.alive).length;
        note.textContent = pub.phase === 'over' ? 'This game is over.' : `${a} players still in.`;
      },
    };
  }

  // ---------- roles ----------
  function buildRoles() {
    const pk = peekCard();
    const status = h('p.mf-line.on-kraft', '');
    const readyBtn = ui.button("I'm ready", () => { sentReady(); }, { color: 'sun', size: 'xl', block: true, sfx: 'sticker' });
    let sent = false;
    function sentReady() { if (sent || (mine && mine.ready)) return; sent = true; act('ready'); patch(); }
    const forceBtn = ctx.isHost ? ui.button('Start anyway', () => act('next'), { color: 'white', block: true }) : null;
    function patch() {
      const ready = (pub && pub.ready) || [];
      const isReady = sent || !!(mine && mine.ready);
      readyBtn.disabled = isReady;
      readyBtn.querySelector('span').textContent = isReady ? 'Ready. Waiting for the others' : "I'm ready";
      const total = players().length;
      status.textContent = `${ready.length} of ${total} ready`;
      if (forceBtn) forceBtn.hidden = ready.length >= total;
    }
    return {
      key: 'roles',
      el: h('div.mfo-col',
        h('div.marker.on-kraft.mf-banner', 'Your secret role'),
        h('p.mf-line.on-kraft', 'Keep it secret. Press and hold the card to look.'),
        center(pk.el),
        status, readyBtn, forceBtn),
      patch,
      enter() { sound.play('deal', { volume: 0.6 }); say('Welcome to Mafia. Look at your own phone to learn your role. Tell nobody.'); },
      destroy() { pk.off(); },
    };
  }

  // ---------- night ----------
  function buildNight() {
    const role = myRole();
    const alive = imAlive();
    const tm = timerBox(false);
    const head = h('div.marker.on-kraft.mf-banner', '');
    const note = h('p.mf-line', '');
    const status = h('p.mf-note.mfo-status', '');
    let grid = null; let btns = null; let lockBtn = null; let resultBox = null;
    const kids = [];

    const targets = (mine && mine.targets) || [];
    const power = alive && mine && mine.targets && ['mafia', 'doctor', 'detective'].includes(role);

    if (power) {
      const list = targets.map((id) => byId(id)).filter(Boolean);
      const isMafia = role === 'mafia';
      const g = nameGrid(list, (p) => {
        if (isMafia) {
          if ((sentPick || mine.pick) === p.id) return;
          sentPick = p.id; sel = p.id;
          sound.play('tap', { volume: 0.5, vary: true }); haptic('select');
          act('pick', { target: p.id }); patch();
        } else {
          if (mine.pick || sentPick) return;
          sel = p.id;
          sound.play('tap', { volume: 0.5, vary: true }); haptic('select');
          patch();
        }
      });
      grid = g.grid; btns = g.btns;
      head.textContent = { mafia: 'Choose tonight\'s victim', doctor: 'Who do you protect?', detective: 'Who do you check?' }[role];
      note.textContent = { mafia: 'Talk by tapping: your partners see your pick. Agree on one name.', doctor: 'Protect one person. Yourself is allowed.', detective: 'Pick one person. You learn if they are Mafia.' }[role];
      if (!isMafia) {
        lockBtn = ui.button(role === 'doctor' ? 'Protect them' : 'Check them', () => {
          if (!sel || mine.pick || sentPick) return;
          sentPick = sel; sound.play('sticker', { volume: 0.7 }); haptic('success');
          act('pick', { target: sel }); patch();
        }, { color: 'sun', size: 'xl', block: true, disabled: true, sfx: null });
      }
      if (role === 'detective') resultBox = h('div.mfo-result');
      kids.push(head, note, h('div.mf-scroll', grid), resultBox, status, lockBtn);
    } else if (!alive) {
      head.textContent = 'You are out';
      note.textContent = 'Stay quiet and watch. You cannot act or talk about the game.';
      kids.push(center(h('div.mf-moon'), head, note));
    } else {
      head.textContent = 'Night falls';
      note.textContent = 'Close your eyes and stay quiet. You have no power tonight. Do not look at anyone else\'s screen.';
      kids.push(center(h('div.mf-moon'), head, note));
    }

    function patch() {
      if (!pub || pub.phase !== 'night') return;
      if (!power) {
        status.textContent = '';
        return;
      }
      const isMafia = role === 'mafia';
      const picked = (isMafia ? (sentPick || (mine && mine.pick)) : ((mine && mine.pick) || sentPick)) || null;
      const team = (mine && mine.teamPicks) || {};
      for (const [id, { b, tag }] of btns) {
        const mineSel = isMafia ? picked === id : (picked ? picked === id : sel === id);
        b.setAttribute('aria-pressed', mineSel ? 'true' : 'false');
        b.disabled = !isMafia && !!picked;
        if (isMafia) {
          const who = Object.entries(team).filter(([, t]) => t === id).map(([m]) => nameOf(m).split(' ')[0]);
          const txt = (picked === id ? ['you'] : []).concat(who).join(', ');
          if (tag.textContent !== txt) tag.textContent = txt;
        }
      }
      if (lockBtn) {
        lockBtn.disabled = !sel || !!picked;
        lockBtn.querySelector('span').textContent = picked ? 'Locked in' : (role === 'doctor' ? 'Protect them' : 'Check them');
      }
      if (isMafia) {
        const partners = ((mine && mine.mates) || []).filter((m) => m.alive);
        const vals = Object.values(team);
        status.textContent = !picked ? 'Tap a name to suggest your victim.'
          : !partners.length ? 'Locked in. Waiting for the night to end.'
            : (vals.length === partners.length && vals.every((t) => t === picked)) ? 'Agreed! The night will end.'
              : 'Waiting for your partner(s) to agree on the same name. You can change your pick.';
      } else if (picked) {
        status.textContent = 'Locked in. Wait for morning.';
      } else status.textContent = sel ? `Selected: ${nameOf(sel)}` : '';
      if (role === 'detective' && resultBox) {
        const c = ((mine && mine.checks) || []).find((x) => x.night === pub.night);
        if (c) {
          const t = byId(c.id);
          const key = `${c.id}:${c.mafia}`;
          if (resultBox.dataset.k !== key) {
            resultBox.dataset.k = key;
            resultBox.replaceChildren(h('div.stk.mf-card.stk--slap', { class: c.mafia ? 'c-pink' : 'c-lime', style: { '--r': '1deg' } },
              h('div.label', `${t ? t.name : 'They'} is`), h('div.print.mf-big', c.mafia ? 'Mafia' : 'Not Mafia')));
            sound.play(c.mafia ? 'wrong' : 'correct', { volume: 0.7 }); haptic(c.mafia ? 'heavy' : 'success');
          }
        }
      }
    }

    return {
      key: keyNow(),
      el: h('div.mfo-col', h('div.mfo-timewrap', tm.el), ...kids),
      patch,
      enter() {
        sound.play('whoosh', { volume: 0.6 });
        say(pub.night === 1 ? 'Night falls. Everyone close your eyes. Those with a power, look at your phone.' : 'Night falls again. Everyone close your eyes.');
      },
      tick() {
        if (!pub || pub.phase !== 'night') return;
        const s = tm.paint(pub.endsAt);
        const acted = !!((mine && mine.pick) || sentPick);
        countdownSound(s, power && !acted);
      },
      destroy() { /* nothing to free */ },
    };
  }

  // ---------- dawn ----------
  function buildDawn() {
    const d = pub.dawn || {};
    const lost = d.killedId ? byId(d.killedId) : null;
    let card;
    let line;
    let snd;
    if (lost) {
      card = h('div.stk.c-pink.mf-card.stk--slap', { style: { '--r': '-1.5deg' } },
        h('div.label', 'In the night, we lost'), h('div.marker.mf-big', lost.id === meId ? `${lost.name} (you)` : lost.name),
        h('p.mf-note', lost.id === meId ? 'You are out. You can still watch and listen, but stay quiet.' : 'They are out of the game. Their role stays secret until the end.'));
      line = `In the night, we lost ${lost.name}.`; snd = 'boom';
    } else if (d.saved) {
      card = h('div.stk.c-lime.mf-card.stk--slap', { style: { '--r': '1deg' } },
        h('div.label', 'A close call'), h('div.print.mf-big', 'Someone was saved'), h('p.mf-note', 'The Mafia struck, but the Doctor got there first. Nobody is lost.'));
      line = 'The Mafia struck, but the Doctor saved their target. Nobody was lost.'; snd = 'correct';
    } else {
      card = h('div.paper.mf-card.stk--slap', h('div.label', 'A quiet night'), h('div.print.mf-big', 'Nobody was lost'));
      line = 'A quiet night. Nobody was lost.'; snd = 'pop';
    }
    const next = h('span.label.on-kraft.mfo-next', '');
    return {
      key: keyNow(),
      el: h('div.mfo-col',
        center(h('div.mf-sun'), h('div.marker.on-kraft.mf-msg', 'The sun comes up…'), card),
        withPeek(), next, hostBtn('Start the day', 'next')),
      enter() { sound.play('whoosh', { volume: 0.5, rate: 1.2 }); later(() => { sound.play(snd, { volume: 0.8 }); haptic(lost ? 'boom' : 'success'); }, 700); say(`Morning comes. Everyone open your eyes. ${line}`); },
      tick() { if (pub?.phase === 'dawn' && pub.nextAt) { const s = Math.max(0, Math.ceil((pub.nextAt - now()) / 1000)); const t = `Day starts in ${s}s`; if (next.textContent !== t) next.textContent = t; } },
      destroy() { peekOffs.forEach((f) => f()); peekOffs.clear(); },
    };
  }

  // ---------- day ----------
  function buildDay() {
    const tm = timerBox(true);
    const out = players().filter((p) => !p.alive);
    const clues = myRole() === 'detective' ? ((mine && mine.checks) || []) : [];
    return {
      key: keyNow(),
      el: h('div.mfo-col',
        ui.tape('Talk it out', { size: 'var(--t-md)' }),
        tm.el,
        h('div.mf-scroll',
          imAlive() ? null : h('p.mf-note.on-kraft', 'You are out. Watch quietly.'),
          h('span.label.on-kraft', 'Still in the game'),
          chips(players().filter((p) => p.alive)),
          h('p.mf-note.on-kraft', 'Who acted strange last night? Who is too quiet? Accuse, defend, bluff. Talk out loud, in person.'),
          out.length ? [h('span.label.on-kraft', 'Out'), chips(out)] : null,
          clues.length ? [h('span.label.on-kraft', 'Your clues'), h('div.paper.mfo-clues', clues.map((c) => h('p.mf-note', `Night ${c.night}: ${nameOf(c.id)} is ${c.mafia ? 'Mafia' : 'not Mafia'}`)))] : null),
        withPeek(),
        hostBtn('Move to the vote', 'next')),
      enter() { sound.play('flip', { volume: 0.4 }); say('Everyone, discuss. Who is the Mafia? You have a little time.'); },
      tick() {
        if (!pub || pub.phase !== 'day') return;
        const s = tm.paint(pub.endsAt);
        countdownSound(s, true);
      },
      destroy() { peekOffs.forEach((f) => f()); peekOffs.clear(); },
    };
  }

  // ---------- vote ----------
  function buildVote() {
    const alive = imAlive();
    const tm = timerBox(true);
    const status = h('p.mf-note.on-kraft.mfo-status', '');
    const votedBox = h('div.mfo-voted');
    let grid = null; let btns = null; let castBtn = null; let skipBtn = null;
    const kids = [];
    if (alive) {
      const list = players().filter((p) => p.alive && p.id !== meId);
      const g = nameGrid(list, (p) => {
        if (mine.voted || sentVote) return;
        sel = p.id; sound.play('tap', { volume: 0.5, vary: true }); haptic('select'); patch();
      });
      grid = g.grid; btns = g.btns;
      castBtn = ui.button('Cast my vote', () => {
        if (!sel || mine.voted || sentVote) return;
        sentVote = true; sound.play('sticker', { volume: 0.7 }); haptic('success'); act('vote', { target: sel }); patch();
      }, { color: 'sun', size: 'xl', block: true, disabled: true, sfx: null });
      skipBtn = ui.button('Skip, vote for nobody', () => {
        if (mine.voted || sentVote) return;
        sentVote = true; sel = null; sound.play('tap', { volume: 0.6 }); act('vote', { target: null }); patch();
      }, { color: 'white', block: true, sfx: null });
      kids.push(h('div.mf-scroll', grid), skipBtn, castBtn);
    } else {
      kids.push(h('div.mf-scroll', h('p.mf-note.on-kraft', 'You are out. You cannot vote, but you can watch.'), votedBox));
    }
    function patch() {
      if (!pub || pub.phase !== 'vote') return;
      const done = !!(mine && mine.voted) || sentVote;
      const mineTarget = (mine && mine.vote) || sel;
      if (alive) {
        for (const [id, { b }] of btns) {
          b.setAttribute('aria-pressed', mineTarget === id ? 'true' : 'false');
          b.disabled = done;
        }
        castBtn.disabled = !sel || done;
        skipBtn.disabled = done;
        castBtn.querySelector('span').textContent = done ? 'Vote locked in' : 'Cast my vote';
      }
      const voted = pub.voted || [];
      const total = players().filter((p) => p.alive).length;
      status.textContent = alive
        ? (done ? `Locked in. ${voted.length} of ${total} have voted.` : sel ? `Selected: ${nameOf(sel)}` : `${voted.length} of ${total} have voted.`)
        : `${voted.length} of ${total} have voted.`;
      if (!alive) votedBox.replaceChildren(chips(players().filter((p) => p.alive && voted.includes(p.id))));
    }
    return {
      key: keyNow(),
      el: h('div.mfo-col', ui.tape('Time to vote', { size: 'var(--t-md)' }), tm.el, status, ...kids, withPeek(), hostBtn('Close the vote', 'next', { size: '' })),
      patch,
      enter() { sound.play('flip', { volume: 0.4 }); say('Time to vote. Pick who goes.'); },
      tick() {
        if (!pub || pub.phase !== 'vote') return;
        const s = tm.paint(pub.endsAt);
        countdownSound(s, alive && !((mine && mine.voted) || sentVote));
      },
      destroy() { peekOffs.forEach((f) => f()); peekOffs.clear(); },
    };
  }

  // ---------- result ----------
  function resultCard(r) {
    const out = r.out ? byId(r.out) : null;
    if (out) {
      return { snd: 'boom', line: `The town has spoken. ${out.name} is out.`, card: h('div.stk.c-pink.mf-card.stk--slap', { style: { '--r': '-1.5deg' } },
        h('div.label', 'The town voted out'), h('div.marker.mf-big', out.id === meId ? `${out.name} (you)` : out.name), h('p.mf-note', 'Their role stays secret until the end.')) };
    }
    return { snd: 'wrong', line: r.tie ? 'A tie. Nobody is voted out.' : 'Nobody is voted out.', card: h('div.paper.mf-card.stk--slap', h('div.label', r.tie ? 'A tie' : 'No decision'), h('div.print.mf-big', 'Nobody goes')) };
  }
  function tallyRows(r) {
    return Object.entries(r.tally || {}).sort((a, b) => b[1] - a[1]).map(([id, c]) =>
      h('div.mf-trow', byId(id) ? chipOf(byId(id), 28) : null, h('span.marker', nameOf(id)), h('span.pill', `${c} vote${c > 1 ? 's' : ''}`)));
  }
  function buildResult() {
    const r = pub.result || {};
    const rc = resultCard(r);
    const rows = tallyRows(r);
    const next = h('span.label.on-kraft.mfo-next', '');
    return {
      key: keyNow(),
      el: h('div.mfo-col',
        h('div.mf-scroll', rc.card, rows.length ? [h('span.label.on-kraft', 'Votes'), h('div.mf-actions', rows)] : null),
        withPeek(), next, hostBtn('Night falls', 'next')),
      enter() { later(() => { sound.play(rc.snd, { volume: 0.8 }); haptic(r.out ? 'boom' : 'fail'); }, 250); say(rc.line); },
      tick() { if (pub?.phase === 'result' && pub.nextAt) { const s = Math.max(0, Math.ceil((pub.nextAt - now()) / 1000)); const t = `Night falls in ${s}s`; if (next.textContent !== t) next.textContent = t; } },
      destroy() { peekOffs.forEach((f) => f()); peekOffs.clear(); },
    };
  }

  // ---------- over ----------
  function buildOver() {
    const d = pub;
    const w = d.winner;
    const roles = d.roles || {};
    const winners = d.winners || [];
    const last = d.last || {};
    let lastLine = '';
    if (last.kind === 'vote') lastLine = last.out ? `${nameOf(last.out)} was voted out, and that ends it.` : '';
    else if (last.killedId) lastLine = `${nameOf(last.killedId)} was lost in the night, and that ends it.`;
    const rows = players().map((p, i) => {
      const role = roles[p.id] || 'villager';
      return h('div.stk.mf-row.stk--slap', { class: `c-${ROLE_COLOR[role]}${p.alive ? '' : ' mf-dead'}`, style: { '--r': '0deg', animationDelay: `${500 + i * 130}ms` } },
        chipOf(p, 28), h('span.marker', p.id === meId ? `${p.name} (you)` : p.name), h('span.pill', ROLES[role].short));
    });
    const again = ctx.isHost
      ? ui.button('Play again', restart, { color: 'sun', size: 'xl', block: true, sfx: 'sticker' })
      : ui.button('Waiting for host', null, { color: 'sun', size: 'xl', block: true, disabled: true, sfx: null });
    const names = winners.map((id) => nameOf(id));
    return {
      key: 'over',
      el: h('div.mfo-col',
        h('div.mf-scroll',
          h('div.stk.mf-head.stk--slap', { class: `c-${WIN_COLOR[w] || 'sun'}`, style: { '--r': '-1.5deg' } },
            h('div.print.mf-headline', winnerText(w)),
            h('p', w === 'town' ? 'Every Mafia was found.' : w === 'mafia' ? 'The Mafia now match the town.' : 'The vote went exactly the way the Jester wanted.'),
            lastLine ? h('p', lastLine) : null,
            names.length && w !== 'town' ? h('p', `Winner${names.length > 1 ? 's' : ''}: ${names.join(', ')}`) : null),
          h('span.label.on-kraft', 'Who was who'),
          h('div.mf-rows', rows)),
        again,
        ui.button('Done', () => ctx.exit(), { color: 'white', block: true })),
      enter() {
        if (doneHandled) return;
        doneHandled = true;
        sound.play('flip', { volume: 0.6 });
        if (winners.includes(meId)) later(() => ctx.celebrate({ count: w === 'mafia' ? 50 : 100 }), 250);
        else sound.play('pop', { volume: 0.5 });
        say(`${winnerText(w)}. Here is who was who.`);
      },
    };
  }

  function restart() {
    if (!ctx.isHost) return;
    stopHost?.();
    doneHandled = false; sel = null; sentPick = null; sentVote = false;
    startHost();
  }

  return () => {
    live = false;
    clearInterval(loop);
    timeouts.forEach(clearTimeout); timeouts.clear();
    stopSpeech();
    stopHost?.();
    offs.forEach((o) => { try { o?.(); } catch { /* ignore */ } });
    cur?.destroy?.();
    peekOffs.forEach((f) => f()); peekOffs.clear();
    root.classList.remove('mf-root', 'mf-night');
  };
}
