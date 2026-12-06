// CSS fallback bomb when WebGL or three.js is unavailable. Same interface as bomb3d.js.
const COLORS = ['#ff4fa3', '#ffd23f', '#7fd1ff', '#b8f06a', '#ff8a3d', '#c4b1ff', '#ffffff'];

export function createCssBomb(container) {
  const el = document.createElement('div');
  el.className = 'pb-css';
  el.innerHTML = '<div class="pb-css__fuse"></div><div class="pb-css__cap"></div><div class="pb-css__body"><span class="print">!</span></div><div class="pb-css__spark"></div>';
  container.append(el);
  let exploded = false;
  const bodyEl = el.querySelector('.pb-css__body');
  return {
    canvas: el,
    pass() {
      if (exploded) return;
      el.animate([{ transform: 'scale(1,1) rotate(0)' }, { transform: 'scale(1.12,.84) rotate(-4deg)' }, { transform: 'scale(.95,1.06) rotate(3deg)' }, { transform: 'scale(1,1) rotate(0)' }], { duration: 380, easing: 'ease-out' });
    },
    setTension(t, remaining) {
      el.style.setProperty('--glow', String(t ** 3 * 0.4 + (remaining < 4000 ? 0.6 : 0)));
      el.classList.toggle('pb-css--danger', remaining < 4000);
    },
    explode() {
      if (exploded) return;
      exploded = true;
      el.classList.add('pb-css--gone');
      for (let i = 0; i < 26; i++) {
        const s = document.createElement('i');
        s.className = 'pb-css__shard';
        s.style.background = COLORS[i % COLORS.length];
        container.append(s);
        const a = Math.random() * Math.PI * 2, d = 90 + Math.random() * 130;
        s.animate([{ transform: 'translate(0,0) rotate(0) scale(1)', opacity: 1 }, { transform: `translate(${Math.cos(a) * d}px, ${Math.sin(a) * d + 60}px) rotate(${Math.random() * 540}deg) scale(.3)`, opacity: 0 }], { duration: 1100, easing: 'cubic-bezier(.2,.8,.3,1)', fill: 'forwards' }).onfinish = () => s.remove();
      }
    },
    reset() { exploded = false; el.classList.remove('pb-css--gone', 'pb-css--danger'); el.style.setProperty('--glow', '0'); },
    dispose() { el.remove(); container.querySelectorAll('.pb-css__shard').forEach((n) => n.remove()); },
  };
}
