// Renders public/icons/icon.svg to the PNG sizes the PWA manifest and iOS need.
import { Resvg } from '@resvg/resvg-js';
import { readFileSync, writeFileSync } from 'node:fs';
const svg = readFileSync('public/icons/icon.svg', 'utf8');
const out = (size, file, pad = 0) => {
  let s = svg;
  if (pad) s = svg.replace('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">',
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${-pad} ${-pad} ${512 + pad * 2} ${512 + pad * 2}"><rect x="${-pad}" y="${-pad}" width="${512 + pad * 2}" height="${512 + pad * 2}" fill="#c49a6c"/>`);
  const png = new Resvg(s, { fitTo: { mode: 'width', value: size } }).render().asPng();
  writeFileSync(`public/icons/${file}`, png);
  console.log(file, png.length);
};
out(192, 'icon-192.png');
out(512, 'icon-512.png');
out(512, 'icon-maskable-512.png', 60);
out(180, 'apple-touch-icon.png');
