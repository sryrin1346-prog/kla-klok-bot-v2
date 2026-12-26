import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { payout, rollDice } from '../src/game.js';
import { openStore } from '../src/store.js';
import { createBot, commands } from '../src/bot.js';
import { uploadEmojis } from '../src/images.js';
import { leaderboardImage, plainName } from '../src/leaderboard.js';

test('pays 1x, 2x, 3x plus the stake', () => {
  assert.equal(payout('fish', 10, ['crab', 'crab', 'crab']), 0);
  assert.equal(payout('fish', 10, ['fish', 'crab', 'crab']), 20);
  assert.equal(payout('fish', 10, ['fish', 'fish', 'crab']), 30);
  assert.equal(payout('fish', 10, ['fish', 'fish', 'fish']), 40);
  assert.equal(rollDice().length, 3);
  assert.equal(commands.length, 6);
});

function fake(user, extra) {
  const sent = [];
  const send = async (m) => void sent.push(JSON.parse(JSON.stringify(m)));
  return {
    sent, id: 'r1', guildId: 'g', channelId: 'c', user: { id: user },
    reply: send, update: send, editReply: send, showModal: send, deferUpdate: async () => {},
    isModalSubmit: () => false,
    inGuild: () => true,
    isChatInputCommand: () => !!extra.commandName,
    isButton: () => !!extra.customId && !extra.fields,
    ...extra,
  };
}

test('a full round: bet, roll, pay out', async () => {
  const store = openStore(':memory:');
  const bot = createBot(store, { spinMs: 0, roll: () => ['tiger', 'tiger', 'crab'] });
  const open = fake('host', { commandName: 'klaklok' });
  await bot.handle(open);
  // One card, with the three button rows inside it.
  assert.equal(open.sent[0].components.length, 1);
  assert.equal(open.sent[0].components[0].components.filter((c) => c.type === 1).length, 3);

  const press = async (user, action) => {
    const i = fake(user, { customId: `kk:r1:${action}` });
    await bot.handle(i);
    return i.sent[0];
  };
  const bet = async (user, symbol, amount) => {
    assert.equal((await press(user, `bet:${symbol}`)).custom_id, `kk:r1:bet:${symbol}`);
    const i = fake(user, {
      customId: `kk:r1:bet:${symbol}`,
      isModalSubmit: () => true,
      fields: { getTextInputValue: () => amount },
    });
    await bot.handle(i);
    return i.sent[0];
  };
  assert.match((await bet('a', 'tiger', 'lots')).content, /whole number/);
  assert.match((await bet('a', 'tiger', '-5')).content, /whole number/);
  assert.match((await bet('a', 'tiger', '5000')).content, /Not enough/);
  await bet('a', 'tiger', '100');
  await bet('a', 'fish', ' 100 ');
  await bet('b', 'crab', '10');
  assert.equal(store.balance('g', 'a'), 800);
  assert.match((await press('a', 'roll')).content, /Only the person/);
  await press('host', 'roll');

  assert.equal(store.balance('g', 'a'), 1100); // tiger x2: +200, fish: -100
  assert.equal(store.balance('g', 'b'), 1010);
  assert.deepEqual({ ...store.totals('g', 'a') }, { balance: 1100, won: 100, lost: 0 });
  assert.equal(open.sent.at(-2).files[0].name, 'spin.gif');
  const result = JSON.stringify(open.sent.at(-1).components);
  assert.match(result, /<@a> won \*\*100\*\* coins/);
  assert.match(result, /<@b> won \*\*10\*\* coins/);
  assert.match(result, /attachment:\/\/dice\.png/);
  assert.equal(open.sent.at(-1).files[0].name, 'dice.png');
  assert.match((await press('a', 'bet:tiger')).content, /closed/);
});

test('uploads symbol pictures once and puts them on the buttons', async () => {
  const uploaded = new Map();
  const application = {
    emojis: {
      fetch: async () => uploaded,
      create: async ({ name }) => {
        const id = String(100000000000000000n + BigInt(uploaded.size));
        const emoji = { id, name, toString: () => `<:${name}:${id}>` };
        uploaded.set(id, emoji);
        return emoji;
      },
      delete: async (id) => uploaded.delete(id),
    },
  };
  uploaded.find = (fn) => [...uploaded.values()].find(fn);
  uploaded.set('1', { id: '1', name: 'kk_fish_00000000' });
  const icons = {};
  await uploadEmojis(application, icons);
  await uploadEmojis(application, icons);
  assert.equal(uploaded.size, 6); // the stale fish picture is gone, nothing uploaded twice

  const open = fake('host', { commandName: 'klaklok' });
  const bot = createBot(openStore(':memory:'), { icons });
  await bot.handle(open);
  assert.match(open.sent[0].components[0].components.find((c) => c.type === 1).components[0].emoji.name, /^kk_tiger_/);
  bot.shutdown();
});

test('only admins can add coins', async () => {
  const store = openStore(':memory:');
  const bot = createBot(store);
  const add = async (admin) => {
    const i = fake('a', {
      commandName: 'addmoney',
      memberPermissions: { has: () => admin },
      options: { getUser: () => ({ id: 'p' }), getInteger: () => 250 },
    });
    await bot.handle(i);
    return i.sent[0].content;
  };
  assert.match(await add(false), /Only server admins/);
  assert.equal(store.balance('g', 'p'), 1000);
  assert.match(await add(true), /1250/);
  assert.equal(store.balance('g', 'p'), 1250);
});

test('k text commands', async () => {
  const store = openStore(':memory:');
  const bot = createBot(store);
  const say = async (content, { user = 'host', admin = false } = {}) => {
    const sent = [];
    await bot.handleMessage({
      content, id: 'm1', guildId: 'g', channelId: 'c', author: { id: user },
      inGuild: () => true,
      member: { permissions: { has: () => admin } },
      mentions: { users: new Map([['42', { id: '42' }]]) },
      reply: async (p) => {
        sent.push(JSON.stringify(p));
        return { edit: async () => {} };
      },
    });
    return sent[0];
  };
  assert.equal(await say('kbalance please'), undefined);
  assert.equal(await say('kbal is a nice word'), undefined);
  assert.match(await say('KBAL'), /1,000.*Won.*Lost/);
  assert.match(await say('kdaily'), /500\*\* coins are yours/);
  assert.match(await say('kdaily'), /Come back/);
  assert.match(await say('khelp'), /attachment:\/\/help\.png/);
  assert.match(await say('ktop'), /attachment:\/\/top\.png/);
  assert.match(await say('kadd <@42> 500'), /Only server admins/);
  assert.match(await say('kadd <@42> 500', { admin: true }), /1500/);
  assert.match(await say('kadd 500', { admin: true }), /Use `kadd/);
  assert.match(await say('kjak abc'), /Use `kjak/);

  assert.match(await say('kjak #100'), /each of your taps bets \*\*100\*\*/);
  const tap = fake('host', { customId: 'kk:m1:bet:tiger' });
  await bot.handle(tap);
  assert.equal(store.balance('g', 'host'), 1400); // bet straight away, no pop-up
  const other = fake('a', { customId: 'kk:m1:bet:tiger' });
  await bot.handle(other);
  assert.equal(other.sent[0].custom_id, 'kk:m1:bet:tiger'); // others still type an amount
  bot.shutdown();
});

test('leaderboard picture draws names the fonts can show', async () => {
  assert.equal(plainName('ᵀ³ᶻᶻʸ 🪐'), 'T3zzy');
  assert.equal(plainName('សុខា'), 'សុខា');
  assert.equal(plainName('🔥🔥'), 'Player');
  const png = await leaderboardImage([{ name: '<a&b>', balance: 5 }]);
  assert.equal(png.subarray(1, 4).toString(), 'PNG');
});

test('an existing database gains the win and loss totals', () => {
  const path = join(mkdtempSync(join(tmpdir(), 'kk-')), 'old.db');
  const old = new DatabaseSync(path);
  old.exec(`CREATE TABLE players (guild TEXT NOT NULL, user TEXT NOT NULL, balance INTEGER NOT NULL,
    last_daily INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (guild, user));
    INSERT INTO players (guild, user, balance) VALUES ('g', 'u', 777);`);
  old.close();
  const store = openStore(path);
  assert.deepEqual({ ...store.totals('g', 'u') }, { balance: 777, won: 0, lost: 0 });
  store.placeBet('r', 'g', 'u', 'fish', 77);
  store.settle('r', ['crab', 'crab', 'crab']);
  assert.deepEqual({ ...store.totals('g', 'u') }, { balance: 700, won: 0, lost: 77 });
});

test('rejects overdraft, refunds on clear and shutdown, daily once a day', async () => {
  const store = openStore(':memory:');
  assert.equal(store.placeBet('r', 'g', 'u', 'fish', 1001), false);
  assert.equal(store.placeBet('r', 'g', 'u', 'fish', 1000), true);
  store.clearBets('r', 'u');
  assert.equal(store.balance('g', 'u'), 1000);
  store.placeBet('r', 'g', 'u', 'fish', 50);
  createBot(store).shutdown();
  assert.equal(store.balance('g', 'u'), 1000);
  const now = Date.now();
  assert.equal(store.daily('g', 'u', now).balance, 1500);
  assert.equal(store.daily('g', 'u', now + 1000).claimed, false);
});
