import { h } from '../core/dom.js';
import { topbar, button, confirm, toast, paper } from '../core/ui.js';
import { settings, setSetting } from '../core/store.js';
import { setVolume, play } from '../core/sound.js';
import { haptic } from '../core/haptics.js';
import { onlineConfigured } from '../core/net/room.js';
import { go } from '../core/router.js';

let deferredInstall = null;
window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); deferredInstall = e; });

const isIOS = () => /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const isStandalone = () => window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;

function toggleRow(title, sub, key, after) {
  const btn = h('button.toggle', { type: 'button', role: 'switch', 'aria-label': title });
  const sync = () => btn.setAttribute('aria-checked', settings()[key] ? 'true' : 'false');
  btn.addEventListener('click', () => { setSetting(key, !settings()[key]); sync(); after?.(settings()[key]); });
  sync();
  return h('div.setting-row', h('div', h('b', title), h('span', sub)), btn);
}

export function settingsScreen(root) {
  const installBox = h('div');
  const drawInstall = () => {
    if (isStandalone()) { installBox.replaceChildren(h('p', 'Installed. Adda opens from your home screen and works offline.')); return; }
    if (deferredInstall) {
      installBox.replaceChildren(button('Install Adda', async () => { deferredInstall.prompt(); await deferredInstall.userChoice; deferredInstall = null; drawInstall(); }, { color: 'sun', block: true }));
      return;
    }
    installBox.replaceChildren(h('p', isIOS()
      ? 'iPhone: open this page in Safari, tap the Share button, then “Add to Home Screen”.'
      : 'Android: open the browser menu (⋮) and tap “Install app” or “Add to Home screen”.'));
  };
  drawInstall();

  root.append(h('section.screen',
    topbar({ title: 'Settings', onBack: () => go('/') }),
    h('div.scroll',
      paper(h('div', { style: { display: 'flex', flexDirection: 'column', gap: '6px' } },
        toggleRow('Sound', 'Real recorded effects', 'sound', (on) => { if (on) play('pop'); }),
        toggleRow('Vibration', 'Android only. iPhones don’t allow it in browsers.', 'haptics', (on) => { if (on) haptic('success'); }),
        h('div.setting-row', h('div', h('b', 'Volume')),
          h('input', { type: 'range', min: 0, max: 1, step: 0.05, value: settings().volume, 'aria-label': 'Volume', style: { width: '140px', accentColor: '#141414' },
            onchange: (e) => { setSetting('volume', +e.target.value); setVolume(+e.target.value); play('pop'); } })))),
      paper(h('div', { style: { display: 'flex', flexDirection: 'column', gap: '10px' } },
        h('h2.print', { style: { fontSize: 'var(--t-lg)' } }, 'Put Adda on your home screen'),
        installBox)),
      paper(h('div', { style: { display: 'flex', flexDirection: 'column', gap: '8px' } },
        h('h2.print', { style: { fontSize: 'var(--t-lg)' } }, 'Online rooms'),
        h('p', onlineConfigured() ? 'On. Friends can join your rooms from anywhere.' : 'Test mode: rooms only connect tabs on this device. Follow docs/SETUP-ONLINE.md to switch on real online play.'))),
      paper(h('div', { style: { display: 'flex', flexDirection: 'column', gap: '10px' } },
        h('h2.print', { style: { fontSize: 'var(--t-lg)' } }, 'Start fresh'),
        h('p', 'Deletes saved players, custom cards, scores and settings on this phone.'),
        button('Delete everything', async () => {
          if (!(await confirm('Delete everything on this phone?', 'Players, your cards, best scores and settings. This can’t be undone.', { yes: 'Delete', danger: true }))) return;
          try { Object.keys(localStorage).filter((k) => k.startsWith('adda:')).forEach((k) => localStorage.removeItem(k)); } catch { /* ignore */ }
          toast('All cleared'); setTimeout(() => location.replace(location.pathname), 600);
        }, { color: 'pink', block: true }))),
      h('p.marker.on-kraft', { style: { textAlign: 'center', fontSize: 'var(--t-md)' } }, `Adda v${__APP_VERSION__} · no ads, no tracking`),
    )));
}
