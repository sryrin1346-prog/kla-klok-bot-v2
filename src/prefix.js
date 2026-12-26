// Text commands such as `kbal` and `kjak 100`. The slash commands work alongside them.
const NAMES = { bal: 'balance', jak: 'klaklok', add: 'addmoney', daily: 'daily', top: 'leaderboard', rules: 'rules', help: 'help', give: 'give', giveaway: 'giveaway' };
const COMMAND = /^k(bal|jak|add|daily|top|rules|help|giveaway|give)(?![a-z])(.*)$/is;
const AMOUNT = /^#?(\d{1,12})$/;

export const USAGE = {
  klaklok: 'Use `kjak` or `kjak 100` (your bet per tap).',
  addmoney: 'Use `kadd @player 500`.',
  give: 'Use `kgive @player 500`.',
  giveaway: 'Use `kgiveaway 500` or `kgiveaway 500 10` (prize, then minutes).',
};

// Returns null for ordinary chat, { name, ...args } for a command, or { usage } if the arguments are wrong.
export function parsePrefix(content) {
  const match = COMMAND.exec(content.trim());
  if (!match) return null;
  const name = NAMES[match[1].toLowerCase()];
  const args = match[2].trim().split(/\s+/).filter(Boolean);

  if (name === 'klaklok') {
    if (args.length === 0) return { name };
    const amount = Number(AMOUNT.exec(args[0])?.[1]);
    return args.length === 1 && amount > 0 ? { name, amount } : { usage: USAGE[name] };
  }
  if (name === 'giveaway') {
    const amount = Number(AMOUNT.exec(args[0] ?? '')?.[1]);
    const minutes = args[1] === undefined ? undefined : Number(/^(\d{1,4})m?$/i.exec(args[1])?.[1]);
    const valid = args.length <= 2 && amount > 0 && (minutes === undefined || minutes > 0);
    return valid ? { name, amount, minutes } : { usage: USAGE[name] };
  }
  if (name === 'addmoney' || name === 'give') {
    const player = /^<@!?(\d+)>$/.exec(args[0] ?? '')?.[1];
    const amount = Number(AMOUNT.exec(args[1] ?? '')?.[1]);
    return args.length === 2 && player && amount > 0 ? { name, player, amount } : { usage: USAGE[name] };
  }
  // The others take nothing, so a longer sentence is just chat.
  return args.length ? null : { name };
}
