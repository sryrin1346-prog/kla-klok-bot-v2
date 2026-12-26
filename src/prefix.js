// Text commands such as `kbal` and `kjak 100`. The slash commands work alongside them.
const NAMES = { bal: 'balance', jak: 'klaklok', add: 'addmoney', daily: 'daily', top: 'leaderboard', rules: 'rules', help: 'help' };
const COMMAND = /^k(bal|jak|add|daily|top|rules|help)(?![a-z])(.*)$/is;
const AMOUNT = /^#?(\d{1,12})$/;

export const USAGE = {
  klaklok: 'Use `kjak` or `kjak 100` (your bet per tap).',
  addmoney: 'Use `kadd @player 500`.',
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
  if (name === 'addmoney') {
    const player = /^<@!?(\d+)>$/.exec(args[0] ?? '')?.[1];
    const amount = Number(AMOUNT.exec(args[1] ?? '')?.[1]);
    return args.length === 2 && player && amount > 0 ? { name, player, amount } : { usage: USAGE[name] };
  }
  // The others take nothing, so a longer sentence is just chat.
  return args.length ? null : { name };
}
