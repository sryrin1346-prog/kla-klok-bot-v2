import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

// Fonts ship with the bot, because the server it runs on may have none.
const font = (file) => fileURLToPath(new URL(`../assets/fonts/${file}`, import.meta.url));
const LATIN = { font: 'Noto Sans Bold', fontfile: font('NotoSans-Bold.ttf') };
const KHMER = { font: 'Noto Sans Khmer Bold', fontfile: font('NotoSansKhmer-Bold.ttf') };
const MEDALS = ['#e0a526', '#b9c2cc', '#cd7f42'];
const INK = '#2b1b12';
const CREAM = '#fdf0cf';

// Turns fancy lettering (𝕮, ᵀ³) into plain letters and drops what the fonts can't draw, such as emoji.
export function plainName(name) {
  const plain = name.normalize('NFKC')
    .replace(/[^\p{Script=Latin}\p{Script=Cyrillic}\p{Script=Greek}\p{Script=Khmer}\p{M}\p{N}\p{P} +=<>|~^$\u200b]/gu, '')
    .replace(/\s+/g, ' ')
    .trim();
  const letters = [...plain];
  return letters.length > 20 ? `${letters.slice(0, 19).join('')}…` : plain || 'Player';
}

const escape = (s) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

// One line of text as a picture, placed by its left edge, right edge or middle.
async function text(value, { size, color, x, y, align = 'left' }) {
  const face = /\p{Script=Khmer}/u.test(value) ? KHMER : LATIN;
  const { data, info } = await sharp({
    text: { ...face, text: `<span foreground="${color}">${escape(value)}</span>`, rgba: true, dpi: size * 6 },
  }).png().toBuffer({ resolveWithObject: true });
  const shift = { left: 0, center: info.width / 2, right: info.width }[align];
  return { input: data, left: Math.round(x - shift), top: Math.round(y - info.height / 2) };
}

// players: [{ name, balance }], richest first. Resolves to a PNG.
export async function leaderboardImage(players) {
  const height = 130 + players.length * 76 + 16;
  const boxes = players.map((_, n) => {
    const y = 120 + n * 76;
    const medal = MEDALS[n];
    return `<rect x="24" y="${y}" width="752" height="66" rx="14" fill="${CREAM}" ${medal ? `stroke="${medal}" stroke-width="5"` : ''}/>
      <circle cx="66" cy="${y + 33}" r="23" fill="${medal ?? '#6b5445'}"/>`;
  }).join('');
  const background = `<svg xmlns="http://www.w3.org/2000/svg" width="800" height="${height}">
    <rect width="800" height="${height}" rx="24" fill="${INK}"/>${boxes}</svg>`;

  const words = [
    text('Richest players', { size: 30, color: '#e0a526', x: 400, y: 48, align: 'center' }),
    text('Kla Klok ខ្លាឃ្លោក', { size: 18, color: CREAM, x: 400, y: 94, align: 'center' }),
    ...players.flatMap(({ name, balance }, n) => {
      const y = 153 + n * 76;
      return [
        text(String(n + 1), { size: 19, color: MEDALS[n] ? INK : CREAM, x: 66, y, align: 'center' }),
        text(plainName(name), { size: 21, color: INK, x: 108, y }),
        text(balance.toLocaleString('en-US'), { size: 21, color: '#8a5a10', x: 750, y, align: 'right' }),
      ];
    }),
  ];
  return sharp(Buffer.from(background)).composite(await Promise.all(words)).png({ palette: true }).toBuffer();
}
