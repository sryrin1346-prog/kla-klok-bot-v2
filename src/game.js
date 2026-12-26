import { randomInt } from 'node:crypto';

export const SYMBOLS = {
  tiger: { emoji: '🐯', name: 'Tiger', khmer: 'ខ្លា' },
  gourd: { emoji: '🍐', name: 'Gourd', khmer: 'ឃ្លោក' },
  rooster: { emoji: '🐓', name: 'Rooster', khmer: 'មាន់' },
  shrimp: { emoji: '🦐', name: 'Shrimp', khmer: 'បង្គង' },
  crab: { emoji: '🦀', name: 'Crab', khmer: 'ក្ដាម' },
  fish: { emoji: '🐟', name: 'Fish', khmer: 'ត្រី' },
};

const KEYS = Object.keys(SYMBOLS);

export function rollDice(random = randomInt) {
  return [0, 1, 2].map(() => KEYS[random(KEYS.length)]);
}

// Coins handed back for one bet: the stake plus 1x, 2x or 3x for that many matching dice.
export function payout(symbol, amount, dice) {
  const matches = dice.filter((d) => d === symbol).length;
  return matches ? amount * (matches + 1) : 0;
}
