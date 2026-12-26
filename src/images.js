import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import sharp from 'sharp';
import { SYMBOLS } from './game.js';

const PNG = Object.fromEntries(
  Object.keys(SYMBOLS).map((key) => [key, readFileSync(new URL(`../assets/${key}.png`, import.meta.url))]),
);

const KEYS = Object.keys(PNG);
const TILE = 200;
const GAP = 16;
const WIDTH = 3 * TILE + 4 * GAP;
const HEIGHT = 300; // one whole picture, with a peek of its neighbours above and below
const CENTER = (HEIGHT - TILE) / 2;
const BACKGROUND = [43, 27, 18];
const FRAME_MS = 80;
const STOPS = [16, 23, 30]; // the frame where each reel comes to rest
export const SPIN_MS = STOPS[2] * FRAME_MS;

let tiles; // raw pixels of every picture, decoded once
const loadTiles = () => (tiles ??= Promise.all(KEYS.map((key) => sharp(PNG[key])
  .resize(TILE, TILE)
  .flatten({ background: { r: BACKGROUND[0], g: BACKGROUND[1], b: BACKGROUND[2] } })
  .raw()
  .toBuffer())));

// Draws the machine with each reel `offsets[n]` pictures short of its result.
function drawReels(pictures, dice, offsets) {
  const frame = Buffer.alloc(WIDTH * HEIGHT * 3, Buffer.from(BACKGROUND));
  dice.forEach((key, reel) => {
    const left = GAP + reel * (TILE + GAP);
    const target = KEYS.indexOf(key);
    const offset = offsets[reel];
    for (let k = Math.floor(offset) - 1; k <= Math.ceil(offset) + 1; k++) {
      const picture = pictures[(((target + k) % KEYS.length) + KEYS.length) % KEYS.length];
      const top = Math.round(CENTER + (k - offset) * (TILE + GAP));
      for (let y = Math.max(0, -top); y < Math.min(TILE, HEIGHT - top); y++) {
        picture.copy(frame, ((top + y) * WIDTH + left) * 3, y * TILE * 3, (y + 1) * TILE * 3);
      }
    }
  });
  // Dim the peeking pictures so only the middle row reads as the roll.
  for (let y = 0; y < HEIGHT; y++) {
    if (y >= CENTER && y < CENTER + TILE) continue;
    for (let i = y * WIDTH * 3; i < (y + 1) * WIDTH * 3; i++) frame[i] *= 0.35;
  }
  return frame;
}

// The reels standing still on the roll, as a PNG.
export async function resultImage(dice) {
  const frame = drawReels(await loadTiles(), dice, [0, 0, 0]);
  return sharp(frame, { raw: { width: WIDTH, height: HEIGHT, channels: 3 } }).png({ palette: true }).toBuffer();
}

// The reels spinning and stopping one after another on the roll, as a GIF that plays once.
export async function spinAnimation(dice) {
  const pictures = await loadTiles();
  const frames = Array.from({ length: STOPS[2] + 1 }, (_, f) => drawReels(pictures, dice, STOPS.map(
    (stop, reel) => (12 + reel * 6) * (1 - Math.min(f / stop, 1)) ** 2,
  )));
  return sharp(Buffer.concat(frames), {
    raw: { width: WIDTH, height: HEIGHT * frames.length, channels: 3, pageHeight: HEIGHT },
  })
    .gif({ loop: 1, delay: frames.map(() => FRAME_MS), effort: 4 })
    .toBuffer();
}

// Uploads the pictures as the bot's own emojis so they can sit on buttons and in text.
// The name carries a hash of the file, so a redrawn picture replaces the old upload.
export async function uploadEmojis(application, icons) {
  const existing = await application.emojis.fetch();
  for (const [key, png] of Object.entries(PNG)) {
    const name = `kk_${key}_${createHash('sha1').update(png).digest('hex').slice(0, 8)}`;
    const emoji = existing.find((e) => e.name === name) ?? await application.emojis.create({ attachment: png, name });
    icons[key] = emoji.toString();
    for (const old of existing.values()) {
      if (old.name.startsWith(`kk_${key}_`) && old.name !== name) await application.emojis.delete(old.id);
    }
  }
}
