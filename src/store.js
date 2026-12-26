import { DatabaseSync } from 'node:sqlite';
import { payout } from './game.js';

export const START_BALANCE = 1000;
export const DAILY_AMOUNT = 500;
const DAY_MS = 24 * 60 * 60 * 1000;

export function openStore(path) {
  const db = new DatabaseSync(path);
  db.exec(`
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS players (
      guild TEXT NOT NULL, user TEXT NOT NULL,
      balance INTEGER NOT NULL CHECK (balance >= 0),
      last_daily INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (guild, user)
    );
    CREATE TABLE IF NOT EXISTS bets (
      round TEXT NOT NULL, guild TEXT NOT NULL, user TEXT NOT NULL,
      symbol TEXT NOT NULL, amount INTEGER NOT NULL,
      PRIMARY KEY (round, user, symbol)
    );
  `);

  // Added after the first release: existing databases get the columns here.
  const columns = db.prepare('PRAGMA table_info(players)').all().map((c) => c.name);
  for (const column of ['won', 'lost']) {
    if (!columns.includes(column)) db.exec(`ALTER TABLE players ADD COLUMN ${column} INTEGER NOT NULL DEFAULT 0`);
  }

  const tx = (fn) => {
    db.exec('BEGIN IMMEDIATE');
    try {
      const result = fn();
      db.exec('COMMIT');
      return result;
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
  };

  const player = (guild, user) => {
    db.prepare('INSERT OR IGNORE INTO players (guild, user, balance) VALUES (?, ?, ?)').run(guild, user, START_BALANCE);
    return db.prepare('SELECT balance, last_daily FROM players WHERE guild = ? AND user = ?').get(guild, user);
  };
  const credit = (guild, user, amount) =>
    db.prepare('UPDATE players SET balance = balance + ? WHERE guild = ? AND user = ?').run(amount, guild, user);

  const refund = (where, ...args) =>
    tx(() => {
      const rows = db.prepare(`DELETE FROM bets ${where} RETURNING *`).all(...args);
      for (const b of rows) credit(b.guild, b.user, b.amount);
      return rows.reduce((sum, b) => sum + b.amount, 0);
    });

  return {
    balance: (guild, user) => player(guild, user).balance,

    addCoins: (guild, user, amount) =>
      tx(() => {
        player(guild, user);
        credit(guild, user, amount);
        return player(guild, user).balance;
      }),

    totals: (guild, user) => {
      player(guild, user);
      return db.prepare('SELECT balance, won, lost FROM players WHERE guild = ? AND user = ?').get(guild, user);
    },

    // Takes the coins immediately. Returns false if the player can't afford it.
    placeBet: (round, guild, user, symbol, amount) =>
      tx(() => {
        if (player(guild, user).balance < amount) return false;
        credit(guild, user, -amount);
        db.prepare(
          `INSERT INTO bets (round, guild, user, symbol, amount) VALUES (?, ?, ?, ?, ?)
           ON CONFLICT (round, user, symbol) DO UPDATE SET amount = amount + excluded.amount`,
        ).run(round, guild, user, symbol, amount);
        return true;
      }),

    bets: (round) => db.prepare('SELECT user, symbol, amount FROM bets WHERE round = ? ORDER BY rowid').all(round),

    // Pays out a round once. Returns each player's stake, winnings and new balance.
    settle: (round, dice) =>
      tx(() => {
        const rows = db.prepare('DELETE FROM bets WHERE round = ? RETURNING *').all(round);
        const results = new Map();
        for (const b of rows) {
          const r = results.get(b.user) ?? { user: b.user, guild: b.guild, staked: 0, returned: 0 };
          r.staked += b.amount;
          r.returned += payout(b.symbol, b.amount, dice);
          results.set(b.user, r);
        }
        return [...results.values()].map((r) => {
          credit(r.guild, r.user, r.returned);
          // Totals count each round's overall result, the same figure the roll shows.
          const net = r.returned - r.staked;
          db.prepare('UPDATE players SET won = won + ?, lost = lost + ? WHERE guild = ? AND user = ?')
            .run(Math.max(net, 0), Math.max(-net, 0), r.guild, r.user);
          return { ...r, net: r.returned - r.staked, balance: player(r.guild, r.user).balance };
        });
      }),

    clearBets: (round, user) => refund('WHERE round = ? AND user = ?', round, user),
    refundRound: (round) => refund('WHERE round = ?', round),
    refundAll: () => refund(''),

    daily: (guild, user, now = Date.now()) =>
      tx(() => {
        const { last_daily: last } = player(guild, user);
        if (now - last < DAY_MS) return { claimed: false, nextAt: last + DAY_MS };
        credit(guild, user, DAILY_AMOUNT);
        db.prepare('UPDATE players SET last_daily = ? WHERE guild = ? AND user = ?').run(now, guild, user);
        return { claimed: true, balance: player(guild, user).balance };
      }),

    leaderboard: (guild) =>
      db.prepare('SELECT user, balance FROM players WHERE guild = ? ORDER BY balance DESC LIMIT 10').all(guild),

    close: () => db.close(),
  };
}
