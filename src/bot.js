import {
  ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder,
  InteractionContextType, MessageFlags, PermissionFlagsBits, SlashCommandBuilder,
} from 'discord.js';
import { SYMBOLS, rollDice } from './game.js';
import { SPIN_MS, resultImage, spinAnimation } from './images.js';
import { DAILY_AMOUNT } from './store.js';

const CHIPS = [10, 50, 100, 500];
const MAX_GRANT = 1_000_000;

export const commands = [
  ['klaklok', 'Open a Kla Klok table in this channel'],
  ['balance', 'See how many coins you have'],
  ['daily', `Claim ${DAILY_AMOUNT} free coins every 24 hours`],
  ['leaderboard', 'Richest players in this server'],
  ['rules', 'How to play Kla Klok'],
].map(([name, description]) =>
  new SlashCommandBuilder().setName(name).setDescription(description)
    .setContexts(InteractionContextType.Guild).toJSON(),
);

commands.push(
  new SlashCommandBuilder().setName('addmoney').setDescription('Admin only: give coins to a player')
    .setContexts(InteractionContextType.Guild)
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
    .addUserOption((o) => o.setName('player').setDescription('Who gets the coins').setRequired(true))
    .addIntegerOption((o) => o.setName('amount').setDescription('How many coins')
      .setMinValue(1).setMaxValue(MAX_GRANT).setRequired(true))
    .toJSON(),
);

const button = (id, text, style = ButtonStyle.Secondary) =>
  new ButtonBuilder().setCustomId(id).setLabel(text).setStyle(style);
const ephemeral = (content) => ({ content, flags: MessageFlags.Ephemeral });

function fit(lines, max = 3500) {
  let out = '';
  for (const [i, line] of lines.entries()) {
    if (out.length + line.length > max) return `${out}…and ${lines.length - i} more`;
    out += `${line}\n`;
  }
  return out;
}

export function createBot(store, { bettingMs = 30_000, spinMs = SPIN_MS + 1_000, roll = rollDice, icons = {} } = {}) {
  const rounds = new Map(); // channelId -> open round
  const chips = new Map(); // guild:user -> selected chip
  // Uploaded picture if there is one, otherwise the plain emoji.
  const icon = (key) => icons[key] ?? SYMBOLS[key].emoji;
  const chipOf = (i) => chips.get(`${i.guildId}:${i.user.id}`) ?? CHIPS[0];

  function table(round) {
    const byUser = new Map();
    for (const b of store.bets(round.id)) {
      byUser.set(b.user, [...(byUser.get(b.user) ?? []), `${icon(b.symbol)} ${b.amount}`]);
    }
    const lines = [...byUser].map(([user, bets]) => `<@${user}>: ${bets.join('  ')}`);
    const embed = new EmbedBuilder()
      .setTitle('Kla Klok ខ្លាឃ្លោក')
      .setColor(0xe0a526)
      .setDescription(
        `Place your bets. Dice roll <t:${Math.ceil(round.endsAt / 1000)}:R>.\n\n` +
        (fit(lines) || '*No bets yet.*'),
      )
      .setFooter({ text: 'Pick a chip (default 10), then tap symbols. Each tap bets one chip.' });

    const id = (...parts) => ['kk', round.id, ...parts].join(':');
    const keys = Object.keys(SYMBOLS);
    const row = (...items) => new ActionRowBuilder().addComponents(items);
    const symbolRow = (slice) => row(...slice.map((k) => button(id('bet', k), SYMBOLS[k].name, ButtonStyle.Primary).setEmoji(icon(k))));
    return {
      embeds: [embed],
      components: [
        symbolRow(keys.slice(0, 3)),
        symbolRow(keys.slice(3)),
        row(...CHIPS.map((c) => button(id('chip', c), `Chip ${c}`))),
        row(button(id('clear'), 'Clear my bets'), button(id('roll'), 'Roll now', ButtonStyle.Success)),
      ],
    };
  }

  async function finish(round) {
    if (rounds.get(round.channelId) !== round) return;
    rounds.delete(round.channelId);
    clearTimeout(round.timer);
    try {
      // Settle before any network call, so a Discord error can't strand coins.
      const dice = roll();
      const results = store.settle(round.id, dice);
      const show = (embeds, files = []) => round.command.editReply({ embeds, components: [], files });
      const card = (title) => new EmbedBuilder().setTitle(title).setColor(0xe0a526);
      const reels = async (draw, name) => ({ attachment: await draw(dice), name });

      // If the animation fails, the result below still goes out.
      try {
        await show(
          [card('Spinning…').setImage('attachment://spin.gif')],
          [await reels(spinAnimation, 'spin.gif')],
        );
        await new Promise((r) => setTimeout(r, spinMs));
      } catch (err) {
        console.error(err);
      }

      const outcome = (net) =>
        net > 0 ? `won **${net}** coins` : net < 0 ? `lost **${-net}** coins` : 'broke even';
      const lines = results
        .sort((a, b) => b.net - a.net)
        .map((r) => `<@${r.user}> ${outcome(r.net)} (balance ${r.balance})`);
      // A second card, so the winnings sit under the roll.
      await show(
        [
          card(dice.map((d) => SYMBOLS[d].name).join(' · ')).setImage('attachment://dice.png'),
          new EmbedBuilder().setColor(0xe0a526).setDescription(fit(lines) || 'Nobody bet this round.'),
        ],
        [await reels(resultImage, 'dice.png')],
      );
    } catch (err) {
      console.error('Round failed', err);
      store.refundRound(round.id);
    }
  }

  async function onCommand(i) {
    const { guildId: guild, channelId, user } = i;
    switch (i.commandName) {
      case 'klaklok': {
        if (rounds.has(channelId)) return i.reply(ephemeral('A table is already open in this channel.'));
        const round = { id: i.id, channelId, host: user.id, command: i, endsAt: Date.now() + bettingMs };
        rounds.set(channelId, round);
        try {
          await i.reply(table(round));
        } catch (err) {
          rounds.delete(channelId);
          throw err;
        }
        round.timer = setTimeout(() => finish(round), bettingMs);
        return;
      }
      case 'balance':
        return i.reply(ephemeral(`You have **${store.balance(guild, user.id)}** coins.`));
      case 'daily': {
        const r = store.daily(guild, user.id);
        return i.reply(ephemeral(r.claimed
          ? `You claimed ${DAILY_AMOUNT} coins. Balance: **${r.balance}**.`
          : `Already claimed. Come back <t:${Math.ceil(r.nextAt / 1000)}:R>.`));
      }
      case 'addmoney': {
        // Discord hides the command from non-admins, but server settings can override that.
        if (!i.memberPermissions?.has(PermissionFlagsBits.Administrator)) {
          return i.reply(ephemeral('Only server admins can add coins.'));
        }
        const player = i.options.getUser('player', true);
        if (player.bot) return i.reply(ephemeral('Bots cannot hold coins.'));
        const amount = i.options.getInteger('amount', true);
        const balance = store.addCoins(guild, player.id, amount);
        return i.reply({
          content: `<@${user.id}> gave <@${player.id}> **${amount}** coins. Balance: **${balance}**.`,
          allowedMentions: { parse: [] },
        });
      }
      case 'leaderboard': {
        const lines = store.leaderboard(guild).map((p, n) => `${n + 1}. <@${p.user}>: ${p.balance}`);
        return i.reply({ content: lines.join('\n') || 'No players yet.', allowedMentions: { parse: [] } });
      }
      case 'rules':
        return i.reply(ephemeral(
          `**Kla Klok** uses 3 dice with six symbols: ${Object.keys(SYMBOLS).map((k) => `${icon(k)} ${SYMBOLS[k].name}`).join(', ')}.\n` +
          'Bet on any symbols. If your symbol shows on 1, 2 or 3 dice, you get your bet back plus 1×, 2× or 3× it. ' +
          'If it does not show, you lose that bet. Coins are for fun only and have no money value.',
        ));
    }
  }

  async function onButton(i) {
    const [prefix, roundId, action, value] = i.customId.split(':');
    if (prefix !== 'kk') return;
    const round = rounds.get(i.channelId);
    if (!round || round.id !== roundId) return i.reply(ephemeral('Betting is closed for that table.'));

    if (action === 'chip') {
      chips.set(`${i.guildId}:${i.user.id}`, Number(value));
      return i.reply(ephemeral(`Your chip is now **${value}**. Balance: ${store.balance(i.guildId, i.user.id)}.`));
    }
    if (action === 'bet') {
      if (!store.placeBet(round.id, i.guildId, i.user.id, value, chipOf(i))) {
        return i.reply(ephemeral(
          `Not enough coins for a ${chipOf(i)} chip. You have ${store.balance(i.guildId, i.user.id)}. Try a smaller chip or /daily.`,
        ));
      }
      return i.update(table(round));
    }
    if (action === 'clear') {
      store.clearBets(round.id, i.user.id);
      return i.update(table(round));
    }
    if (action === 'roll') {
      if (i.user.id !== round.host) return i.reply(ephemeral('Only the person who opened the table can roll early.'));
      await i.deferUpdate();
      return finish(round);
    }
  }

  return {
    async handle(i) {
      if (!i.inGuild()) return;
      if (i.isChatInputCommand()) return onCommand(i);
      if (i.isButton()) return onButton(i);
    },
    // Cancels open tables and returns the coins.
    shutdown() {
      for (const round of rounds.values()) clearTimeout(round.timer);
      rounds.clear();
      store.refundAll();
    },
  };
}
