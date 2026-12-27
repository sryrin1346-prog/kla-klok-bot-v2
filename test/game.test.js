import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { payout, rollDice, rollFor } from '../src/game.js';
import { openStore } from '../src/store.js';
import { createBot, commands, TABLE_MS } from '../src/bot.js';
import { uploadEmojis } from '../src/images.js';
import { leaderboardImage, plainName } from '../src/leaderboard.js';

test('pays 1x, 2x, 3x plus the stake', () => {
  assert.equal(payout('fish', 10, ['crab', 'crab', 'crab']), 0);
  assert.equal(payout('fish', 10, ['fish', 'crab', 'crab']), 20);
  assert.equal(payout('fish', 10, ['fish', 'fish', 'crab']), 30);
  assert.equal(payout('fish', 10, ['fish', 'fish', 'fish']), 40);
  assert.equal(rollDice().length, 3);
  assert.equal(commands.length, 14);
});

function fake(user, extra) {
  const sent = [];
  const send = async (m) => void sent.push(JSON.parse(JSON.stringify(m)));
  return {
    sent, id: 'r1', guildId: 'g', channelId: 'c', user: { id: user, username: user },
    reply: send, update: send, editReply: send, showModal: send, deferUpdate: async () => {},
    isModalSubmit: () => false,
    inGuild: () => true,
    isChatInputCommand: () => !!extra.commandName,
    isButton: () => !!extra.customId && !extra.fields,
    ...extra,
  };
}

const flush = () => new Promise((r) => setTimeout(r, 50));
const bet = async (bot, user, symbol, amount, round = 'r1') => {
  const i = fake(user, {
    customId: `kk:${round}:bet:${symbol}`,
    ...(amount === undefined ? {} : { isModalSubmit: () => true, fields: { getTextInputValue: () => amount } }),
  });
  await bot.handle(i);
  return i.sent[0];
};

test('one table: several players bet, then the dice roll when the time is up', async () => {
  const store = openStore(':memory:');
  let rolled = 0;
  const bot = createBot(store, { tableMs: 200, spinMs: 0, fairRoll: () => (rolled++, ['tiger', 'tiger', 'crab']) });
  const open = fake('a', { commandName: 'klaklok' });
  await bot.handle(open);
  assert.equal(open.sent[0].components[0].components.filter((c) => c.type === 1).length, 2);
  assert.equal(open.sent[0].files[0].name, 'table.png');

  assert.equal((await bet(bot, 'b', 'crab')).custom_id, 'kk:r1:bet:crab'); // asks for the amount
  assert.match((await bet(bot, 'b', 'crab', '-5')).embeds[0].description, /លេខគត់/);
  assert.match((await bet(bot, 'b', 'crab', '5000')).embeds[0].description, /មិនគ្រប់/);
  await bet(bot, 'a', 'tiger', ' 100 ');
  await bet(bot, 'a', 'tiger', '50'); // adds to the same bet
  await bet(bot, 'b', 'crab', '200');
  await bet(bot, 'b', 'fish', '100');
  assert.match(JSON.stringify(open.sent.at(-1).components), /<@a>.*150.*<@b>.*200.*100/);

  const second = fake('b', { commandName: 'klaklok', id: 'r2' });
  await bot.handle(second);
  assert.match(second.sent[0].embeds[0].description, /មានតុ/);

  while (open.sent.at(-1).files?.[0]?.name !== 'dice.png') await flush(); // drawing the dice takes a moment
  assert.equal(rolled, 1);
  assert.equal(store.balance('a'), 1300);
  assert.equal(store.balance('b'), 1100); // crab wins 200, fish loses 100
  assert.equal(open.sent.at(-1).files[0].name, 'dice.png');
  assert.match((await bet(bot, 'a', 'tiger')).embeds[0].description, /បិទ/);
  bot.shutdown();
});

test('a table with no bets just closes, and the default timer is 15 seconds', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  assert.equal(TABLE_MS, 15_000);
  const bot = createBot(openStore(':memory:'));
  const open = fake('a', { commandName: 'klaklok' });
  await bot.handle(open);
  t.mock.timers.tick(15_000);
  await new Promise((r) => setImmediate(r));
  await new Promise((r) => setImmediate(r));
  assert.match(JSON.stringify(open.sent.at(-1)), /គ្មានអ្នកចាក់/);
});

test('the bot owner can reset everyone', async () => {
  const store = openStore(':memory:');
  const bot = createBot(store, { isOwner: (id) => id === 'boss' });
  store.addCoins('rich', 5000);
  await bot.handle(fake('boss', { commandName: 'resetmoney', id: 'x2' }));
  await bot.handle(fake('boss', { customId: 'kkr:x2' }));
  assert.equal(store.balance('rich'), 1000);
});

test('only _hty3 and 15.vna can reset everyone, after confirming', async () => {
  const store = openStore(':memory:');
  const bot = createBot(store);
  store.addCoins('rich', 5000);
  store.deposit('rich', 3000);
  await bot.handle(fake('a', { commandName: 'klaklok' }));
  await bet(bot, 'rich', 'fish', '500');

  const refused = fake('admin', { commandName: 'resetmoney', memberPermissions: { has: () => true } });
  await bot.handle(refused);
  assert.match(refused.sent[0].embeds[0].description, /គ្មានសិទ្ធិ/);

  const ask = fake('15.vna', { commandName: 'resetmoney', id: 'x1' });
  await bot.handle(ask);
  assert.equal(store.bank('rich'), 3000); // nothing happens until confirmed
  const press = async (user) => {
    const i = fake(user, { customId: 'kkr:x1' });
    await bot.handle(i);
    return JSON.stringify(i.sent[0]);
  };
  assert.match(await press('_hty3'), /មិនមែន/);
  await press('15.vna');
  await flush();
  assert.deepEqual([store.balance('rich'), store.bank('rich'), store.refundAll()], [1000, 0, 0]);
  assert.match(await press('15.vna'), /ផុតកំណត់/);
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

test('only the bot owner, _hty3 and 15.vna can add coins', async () => {
  const store = openStore(':memory:');
  const bot = createBot(store, { isOwner: (id) => id === 'boss' });
  const add = async (user, amount = 250) => {
    const i = fake(user, {
      commandName: 'addmoney',
      memberPermissions: { has: () => true }, // a server administrator gets no special treatment
      options: { getUser: () => ({ id: 'p' }), getInteger: () => amount },
    });
    await bot.handle(i);
    return i.sent[0].embeds[0].description;
  };
  assert.match(await add('administrator'), /គ្មានសិទ្ធិ/);
  assert.equal(store.balance('p'), 1000);
  assert.match(await add('_hty3'), /1,250/);
  assert.match(await add('15.vna'), /1,500/);
  assert.match(await add('_hty3', Number.MAX_SAFE_INTEGER), /ច្រើនបំផុត/);
  assert.match(await add('boss'), /1,750/);
});

test('k text commands', async () => {
  const store = openStore(':memory:');
  const bot = createBot(store, { spinMs: 0, roll: () => ['tiger', 'crab', 'fish'], tableMs: 100 });
  const say = async (content, { user = 'host' } = {}) => {
    const sent = [];
    await bot.handleMessage({
      content, id: 'm1', guildId: 'g', channelId: 'c', author: { id: user, username: user },
      inGuild: () => true,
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
  assert.match(await say('KBAL'), /1,000.*ឈ្នះ.*ចាញ់/);
  assert.match(await say('kdaily'), /\+500/);
  assert.match(await say('kdaily'), /ត្រឡប់មកវិញ/);
  assert.match(await say('khelp'), /attachment:\/\/help\.png/);
  assert.match(await say('ktop'), /attachment:\/\/top\.png/);
  assert.match(await say('kadd <@42> 500'), /គ្មានសិទ្ធិ/);
  assert.match(await say('kadd <@42> 500', { user: '_hty3' }), /1,500/);
  assert.match(await say('kadd 500', { user: '_hty3' }), /kadd @player/);
  assert.match(await say('kjak abc'), /kjak 100/);

  assert.match(await say('kjak #100'), /table\.png/);
  const before = store.balance('host');
  await bot.handle(fake('host', { customId: 'kk:m1:bet:tiger' })); // no pop-up, the amount is already set
  assert.equal(store.balance('host'), before - 100);
  await new Promise((r) => setTimeout(r, 1000));
  assert.equal(store.balance('host'), before + 100);
  bot.shutdown();
});

test('leaderboard picture draws names the fonts can show', async () => {
  assert.equal(plainName('ᵀ³ᶻᶻʸ 🪐'), 'T3zzy');
  assert.equal(plainName('សុខា'), 'សុខា');
  assert.equal(plainName('🔥🔥'), 'អ្នកលេង');
  const png = await leaderboardImage([{ name: '<a&b>', balance: 5 }]);
  assert.equal(png.subarray(1, 4).toString(), 'PNG');
});

test('per-server coins become one global balance', () => {
  const path = join(mkdtempSync(join(tmpdir(), 'kk-')), 'old.db');
  const old = new DatabaseSync(path);
  old.exec(`CREATE TABLE players (guild TEXT NOT NULL, user TEXT NOT NULL, balance INTEGER NOT NULL,
    last_daily INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (guild, user));
    CREATE TABLE bets (round TEXT, guild TEXT, user TEXT, symbol TEXT, amount INTEGER);
    INSERT INTO players (guild, user, balance) VALUES ('g1', 'u', 700), ('g2', 'u', 900), ('g1', 'v', 50);
    INSERT INTO bets VALUES ('r', 'g1', 'u', 'fish', 300);`);
  old.close();
  openStore(path).close();
  const store = openStore(path); // a second start must not convert again
  assert.deepEqual(store.totals('u'), { balance: 1000, won: 0, lost: 0 });
  assert.equal(store.balance('v'), 50);
});

function chat(bot, user) {
  const sent = [];
  const message = {
    reply: async (p) => { sent.push(JSON.stringify(p)); return message; },
    edit: async (p) => { sent.push(JSON.stringify(p)); },
  };
  const say = async (content) => {
    await bot.handleMessage({
      content, id: 'm9', guildId: 'g', channelId: 'c', author: { id: user, username: user },
      inGuild: () => true,
      mentions: { users: new Map([['42', { id: '42' }], [user, { id: user }]]) },
      reply: message.reply,
    });
  };
  return { say, sent };
}

test('players give each other coins', async () => {
  const store = openStore(':memory:');
  const a = chat(createBot(store), '7');
  await a.say('kgive <@42> 300');
  assert.equal(store.balance('7'), 700);
  assert.equal(store.balance('42'), 1300);
  await a.say('kgive <@42> 5000');
  assert.match(a.sent.at(-1), /មិនគ្រប់/);
  await a.say('kgive <@7> 10');
  assert.match(a.sent.at(-1), /ខ្លួនឯង/);
  assert.equal(store.balance('7'), 700);
});

test('giveaway: the prize is held, then paid to a joiner or returned', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const store = openStore(':memory:');
  const bot = createBot(store, { pick: (list) => list[0] });
  const host = chat(bot, 'host');
  const join = async (user) => {
    const i = fake(user, { customId: 'kkg:give-m9' });
    await bot.handle(i);
    return JSON.stringify(i.sent[0]);
  };
  const flush = () => new Promise((r) => setImmediate(r));

  await host.say('kgiveaway 400 2');
  assert.equal(store.balance('host'), 600);
  assert.match(await join('host'), /ខ្លួនឯង/);
  assert.match(await join('a'), /អ្នកចូលរួម៖ \*\*1/);
  assert.match(await join('a'), /បានចូលរួមហើយ/);
  t.mock.timers.tick(120_000);
  await flush();
  assert.equal(store.balance('a'), 1400);
  assert.equal(store.balance('host'), 600);
  assert.match(host.sent.at(-1), /អ្នកឈ្នះ \*\*400/);
  assert.match(await join('b'), /ចប់ហើយ/);

  await host.say('kgiveaway 100');
  t.mock.timers.tick(5 * 60_000);
  await flush();
  assert.equal(store.balance('host'), 600);

  await host.say('kgiveaway 100');
  bot.shutdown(); // a restart returns the held prize
  assert.equal(store.balance('host'), 600);
});

test('rejects overdraft, refunds on shutdown, daily once a day', async () => {
  const store = openStore(':memory:');
  assert.equal(store.placeBet('r', 'u', 'fish', 1001), false);
  assert.equal(store.placeBet('r', 'u', 'fish', 50), true);
  createBot(store).shutdown();
  assert.equal(store.balance('u'), 1000);
  const now = Date.now();
  assert.equal(store.daily('u', now).balance, 1500);
  assert.equal(store.daily('u', now + 1000).claimed, false);
});

test('bank: deposit and withdraw with k commands, counted on the leaderboard', async () => {
  const store = openStore(':memory:');
  const a = chat(createBot(store), '7');
  await a.say('kdep 600');
  assert.deepEqual([store.balance('7'), store.bank('7')], [400, 600]);
  await a.say('kdep 500');
  assert.match(a.sent.at(-1), /មិនគ្រប់/);
  await a.say('kwithdraw 100');
  assert.deepEqual([store.balance('7'), store.bank('7')], [500, 500]);
  await a.say('kwith 501');
  assert.match(a.sent.at(-1), /មិនគ្រប់/);
  await a.say('kbal');
  assert.match(a.sent.at(-1), /ធនាគារ.*500.*សរុប.*1,000/);
  assert.equal(store.leaderboard()[0].balance, 1000);
  const before = a.sent.length;
  await a.say('kwith you later');
  assert.equal(a.sent.length, before);
});

test('your symbol shows 45% of the time', () => {
  let wins = 0;
  for (let n = 0; n < 100_000; n++) wins += rollFor('crab').includes('crab');
  assert.ok(Math.abs(wins / 100_000 - 0.45) < 0.01);
});

test('fishing, blessing and stealing', async () => {
  const store = openStore(':memory:');
  const now = 1_000_000_000;
  const lowest = () => 0; // an old boot, 10% loot, never caught
  const highest = (n) => n - 1; // treasure, 30% loot, caught

  assert.equal(store.fish('u', now, highest).amount, 2000);
  assert.equal(store.fish('u', now + 1000).ok, false);
  assert.equal(store.bless('u', now).ok, true);
  assert.equal(store.bless('u', now + 1000).ok, false);
  assert.equal(store.fish('u', now + 60_000, highest).amount, 4000);
  assert.equal(store.blessed('u', now + 600_000), false);

  assert.equal(store.steal('t', 'stranger', now).status, 'poorVictim');
  store.balance('v');
  assert.deepEqual(store.steal('t', 'v', now, lowest), { status: 'stole', amount: 100, balance: 1100 });
  assert.equal(store.steal('t', 'v', now + 1000).status, 'wait');
  assert.deepEqual(store.steal('t', 'v', now + 600_000, highest), { status: 'caught', amount: 270, balance: 830 });
  assert.equal(store.balance('v'), 1170);
  store.deposit('v', 1100);
  assert.equal(store.steal('t', 'v', now + 1_200_000).status, 'poorVictim');

  const a = chat(createBot(store), '7');
  for (const [say, reply] of [['kfishing', /ស្ទូចបាន/], ['kbless', /ទទួលពរ/], ['ksteal <@42>', /តិចជាង/],
    ['ksteal <@7>', /ខ្លួនឯង/], ['ksteal', /ksteal @player/]]) {
    await a.say(say);
    assert.match(a.sent.at(-1), reply);
  }
});
