import { test } from 'node:test';
import assert from 'node:assert/strict';
import { payout, rollDice } from '../src/game.js';
import { openStore } from '../src/store.js';
import { createBot, commands } from '../src/bot.js';
import { uploadEmojis } from '../src/images.js';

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
    reply: send, update: send, editReply: send, deferUpdate: async () => {},
    inGuild: () => true,
    isChatInputCommand: () => !!extra.commandName,
    isButton: () => !!extra.customId,
    ...extra,
  };
}

test('a full round: bet, roll, pay out', async () => {
  const store = openStore(':memory:');
  const bot = createBot(store, { spinMs: 0, roll: () => ['tiger', 'tiger', 'crab'] });
  const open = fake('host', { commandName: 'klaklok' });
  await bot.handle(open);
  assert.equal(open.sent[0].components.length, 4);

  const press = async (user, action) => {
    const i = fake(user, { customId: `kk:r1:${action}` });
    await bot.handle(i);
    return i.sent[0];
  };
  await press('a', 'chip:100');
  await press('a', 'bet:tiger');
  await press('a', 'bet:fish');
  await press('b', 'bet:crab');
  assert.equal(store.balance('g', 'a'), 800);
  assert.match((await press('a', 'roll')).content, /Only the person/);
  await press('host', 'roll');

  assert.equal(store.balance('g', 'a'), 1100); // tiger x2: +200, fish: -100
  assert.equal(store.balance('g', 'b'), 1010);
  assert.equal(open.sent.at(-2).files[0].name, 'spin.gif');
  assert.match(open.sent.at(-1).embeds[1].description, /<@a> won \*\*100\*\* coins/);
  assert.match(open.sent.at(-1).embeds[1].description, /<@b> won \*\*10\*\* coins/);
  assert.equal(open.sent.at(-1).embeds[0].image.url, 'attachment://dice.png');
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
  assert.match(open.sent[0].components[0].components[0].emoji.name, /^kk_tiger_/);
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
