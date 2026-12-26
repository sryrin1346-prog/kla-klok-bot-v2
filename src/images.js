import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import sharp from 'sharp';
import { SYMBOLS } from './game.js';

const PNG = Object.fromEntries(
  Object.keys(SYMBOLS).map((key) => [key, readFileSync(new URL(`../assets/${key}.png`, import.meta.url))]),
);

// The three rolled dice side by side, as one PNG.
export function diceImage(dice) {
  return sharp({ create: { width: 800, height: 256, channels: 4, background: '#0000' } })
    .composite(dice.map((key, n) => ({ input: PNG[key], left: n * 272, top: 0 })))
    .png()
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
