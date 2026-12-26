import {
  ActionRowBuilder, ButtonBuilder, ButtonStyle, ContainerBuilder, EmbedBuilder, InteractionContextType, LabelBuilder,
  MessageFlags, ModalBuilder, PermissionFlagsBits, SlashCommandBuilder, TextInputBuilder, TextInputStyle,
} from 'discord.js';
import { fileURLToPath } from 'node:url';
import { SYMBOLS, rollDice } from './game.js';
import { SPIN_MS, resultImage, spinAnimation } from './images.js';
import { leaderboardImage } from './leaderboard.js';
import { parsePrefix } from './prefix.js';
import { DAILY_AMOUNT } from './store.js';

const MAX_GRANT = 1_000_000;
// Redraw with `node scripts/draw.mjs` when the commands change.
const HELP_IMAGE = fileURLToPath(new URL('../assets/help.png', import.meta.url));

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

const coins = (n) => n.toLocaleString('en-US');
const QUOTES = [
  'Every sunrise deals a fresh hand. Play it with courage.',
  'The tiger does not rush. Patience wins more than luck.',
  'A small seed grows a great gourd. Start where you are.',
  'The rooster crows again no matter how dark the night was.',
  'Even against the current, the fish keeps swimming. So can you.',
  'Fortune visits those who keep showing up.',
  'Yesterday\'s roll is gone. Today is yours.',
];
const inspire = () => QUOTES[Math.floor(Math.random() * QUOTES.length)];
// A private reply holding one classic embed.
const privateEmbed = (embed) => ({ embeds: [embed], flags: MessageFlags.Ephemeral });

// A card is Discord's "container": it looks like an embed but can hold buttons and pictures.
const card = () => new ContainerBuilder().setAccentColor(0xe0a526);
const text = (content) => (t) => t.setContent(content);
const picture = (name) => (gallery) => gallery.addItems((item) => item.setURL(`attachment://${name}`));
// Mentions inside cards would ping people, so they are switched off.
const cards = (containers, files = []) => ({
  components: containers, files, flags: MessageFlags.IsComponentsV2, allowedMentions: { parse: [] },
});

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
  // Uploaded picture if there is one, otherwise the plain emoji.
  const icon = (key) => icons[key] ?? SYMBOLS[key].emoji;

  function table(round) {
    const byUser = new Map();
    for (const b of store.bets(round.id)) {
      byUser.set(b.user, [...(byUser.get(b.user) ?? []), `${icon(b.symbol)} ${b.amount}`]);
    }
    const lines = [...byUser].map(([user, bets]) => `<@${user}>: ${bets.join('  ')}`);
    const id = (...parts) => ['kk', round.id, ...parts].join(':');
    const keys = Object.keys(SYMBOLS);
    const row = (...items) => new ActionRowBuilder().addComponents(items);
    const symbolRow = (slice) => row(...slice.map((k) => button(id('bet', k), SYMBOLS[k].name, ButtonStyle.Primary).setEmoji(icon(k))));
    const container = card()
      .addTextDisplayComponents(text(
        '### Kla Klok ខ្លាឃ្លោក\n' +
        `Place your bets. Dice roll <t:${Math.ceil(round.endsAt / 1000)}:R>.\n\n` +
        (fit(lines) || '*No bets yet.*') +
        (round.stake ? `\n\n<@${round.host}>, each of your taps bets **${round.stake}**.` : ''),
      ))
      .addSeparatorComponents((s) => s)
      .addActionRowComponents(
        symbolRow(keys.slice(0, 3)),
        symbolRow(keys.slice(3)),
        row(button(id('clear'), 'Clear my bets'), button(id('roll'), 'Roll now', ButtonStyle.Success)),
      )
      .addTextDisplayComponents(text('-# Tap a symbol and type how much you want to bet.'));
    return cards([container]);
  }

  // The box that pops up after tapping a symbol.
  function betForm(round, symbol, balance) {
    return new ModalBuilder()
      .setCustomId(`kk:${round.id}:bet:${symbol}`)
      .setTitle(`Bet on ${SYMBOLS[symbol].name}`)
      .addLabelComponents(
        new LabelBuilder()
          .setLabel('How much do you want to bet?')
          .setDescription(`You have ${balance} coins.`)
          .setTextInputComponent(
            new TextInputBuilder().setCustomId('amount').setStyle(TextInputStyle.Short)
              .setPlaceholder('For example 100').setMaxLength(12).setRequired(true),
          ),
      );
  }

  async function finish(round) {
    if (rounds.get(round.channelId) !== round) return;
    rounds.delete(round.channelId);
    clearTimeout(round.timer);
    try {
      // Settle before any network call, so a Discord error can't strand coins.
      const dice = roll();
      const results = store.settle(round.id, dice);
      const show = (containers, files) => round.command.editReply(cards(containers, files));
      const reels = async (draw, name) => ({ attachment: await draw(dice), name });

      // If the animation fails, the result below still goes out.
      try {
        await show(
          [card().addTextDisplayComponents(text('### Spinning…')).addMediaGalleryComponents(picture('spin.gif'))],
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
      // The winnings sit under the roll.
      await show(
        [card()
          .addTextDisplayComponents(text(`### ${dice.map((d) => SYMBOLS[d].name).join(' · ')}`))
          .addMediaGalleryComponents(picture('dice.png'))
          .addSeparatorComponents((s) => s)
          .addTextDisplayComponents(text(fit(lines) || 'Nobody bet this round.'))],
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
        const round = { id: i.id, channelId, host: user.id, command: i, stake: i.stake, endsAt: Date.now() + bettingMs };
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
      case 'balance': {
        const { balance, won, lost } = store.totals(guild, user.id);
        const net = won - lost;
        return i.reply(privateEmbed(new EmbedBuilder()
          .setTitle('💰 Your balance')
          .setColor(net < 0 ? 0xd9443a : 0xe0a526)
          .setDescription(`<@${user.id}>, you have **${coins(balance)}** coins.`)
          .addFields(
            { name: '📈 Won', value: `+${coins(won)}`, inline: true },
            { name: '📉 Lost', value: `-${coins(lost)}`, inline: true },
            { name: 'Overall', value: `${net > 0 ? '+' : ''}${coins(net)}`, inline: true },
          )));
      }
      case 'daily': {
        const r = store.daily(guild, user.id);
        const embed = new EmbedBuilder().setColor(r.claimed ? 0x3ba55d : 0xe0a526);
        embed.setDescription(r.claimed
          ? `*“${inspire()}”*\n\n<@${user.id}>, **+${coins(DAILY_AMOUNT)}** coins are yours.\nBalance: **${coins(r.balance)}**`
          : `*“Good things come to those who wait.”*\n\nYou already claimed today. Come back <t:${Math.ceil(r.nextAt / 1000)}:R>.`);
        return i.reply(privateEmbed(embed.setTitle(r.claimed ? '🌅 A new day, a new chance' : '⏳ Your next reward is on its way')));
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
        const top = store.leaderboard(guild);
        if (!top.length) return i.reply({ content: 'No players yet.' });
        // Looking up names can take longer than the 3 seconds Discord allows for a first answer.
        await i.deferReply?.();
        const players = await Promise.all(top.map(async ({ user: id, balance }) => {
          const member = await i.guild?.members.fetch(id).catch(() => null);
          return { name: member?.displayName ?? 'Left the server', balance };
        }));
        return i.editReply(cards(
          [card().addMediaGalleryComponents(picture('top.png'))],
          [{ attachment: await leaderboardImage(players), name: 'top.png' }],
        ));
      }
      case 'help':
        return i.reply(cards(
          [card().addMediaGalleryComponents(picture('help.png'))],
          [{ attachment: HELP_IMAGE, name: 'help.png' }],
        ));
      case 'rules':
        return i.reply(ephemeral(
          `**Kla Klok** uses 3 dice with six symbols: ${Object.keys(SYMBOLS).map((k) => `${icon(k)} ${SYMBOLS[k].name}`).join(', ')}.\n` +
          'Bet on any symbols. If your symbol shows on 1, 2 or 3 dice, you get your bet back plus 1×, 2× or 3× it. ' +
          'If it does not show, you lose that bet. Coins are for fun only and have no money value.',
        ));
    }
  }

  const openRound = (i, roundId) => {
    const round = rounds.get(i.channelId);
    return round?.id === roundId ? round : undefined;
  };
  const closed = ephemeral('Betting is closed for that table.');

  async function onBet(i) {
    const [prefix, roundId, , symbol] = i.customId.split(':');
    if (prefix !== 'kk') return;
    // The table may have rolled while the player was typing.
    const round = openRound(i, roundId);
    if (!round) return i.reply(closed);
    const typed = i.fields.getTextInputValue('amount').replace(/[\s,]/g, '');
    const amount = Number(typed);
    if (!/^\d+$/.test(typed) || amount < 1) return i.reply(ephemeral('Type a whole number of coins, like 100.'));
    if (!store.placeBet(round.id, i.guildId, i.user.id, symbol, amount)) {
      return i.reply(ephemeral(
        `Not enough coins. You have ${store.balance(i.guildId, i.user.id)}. Bet less or try /daily.`,
      ));
    }
    return i.update(table(round));
  }

  // Makes a `k...` message look like a slash command, so both run the same code.
  function fromMessage(message, { name, player, amount }) {
    let sent;
    const reply = async ({ flags = 0, ...payload }) => {
      sent = await message.reply({
        ...payload,
        flags: flags & ~MessageFlags.Ephemeral,
        allowedMentions: { parse: [], repliedUser: false },
      });
    };
    return {
      commandName: name,
      stake: name === 'klaklok' ? amount : undefined,
      id: message.id,
      guildId: message.guildId,
      guild: message.guild,
      channelId: message.channelId,
      user: message.author,
      memberPermissions: message.member?.permissions,
      options: { getUser: () => message.mentions.users.get(player), getInteger: () => amount },
      // Text messages can't be private, so "only you" replies are sent as normal replies.
      reply,
      // There is nothing to defer for a text message: the first edit is the reply.
      editReply: (payload) => (sent ? sent.edit(payload) : reply(payload)),
    };
  }

  async function onMessage(message) {
    if (!message.inGuild() || message.author.bot || message.webhookId) return;
    const command = parsePrefix(message.content);
    if (!command) return;
    const i = fromMessage(message, command);
    if (command.usage) return i.reply(ephemeral(command.usage));
    if (command.name === 'addmoney') {
      if (command.amount > MAX_GRANT) return i.reply(ephemeral(`You can add up to ${MAX_GRANT} coins at a time.`));
      if (!i.options.getUser()) return i.reply(ephemeral('I could not find that player.'));
    }
    return onCommand(i);
  }

  async function onButton(i) {
    const [prefix, roundId, action, value] = i.customId.split(':');
    if (prefix !== 'kk') return;
    const round = openRound(i, roundId);
    if (!round) return i.reply(closed);

    if (action === 'bet') {
      // Whoever opened the table with `kjak 100` bets that amount without the pop-up.
      if (!round.stake || i.user.id !== round.host) {
        return i.showModal(betForm(round, value, store.balance(i.guildId, i.user.id)));
      }
      if (!store.placeBet(round.id, i.guildId, i.user.id, value, round.stake)) {
        return i.reply(ephemeral(
          `Not enough coins to bet ${round.stake}. You have ${store.balance(i.guildId, i.user.id)}.`,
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
    handleMessage: onMessage,
    async handle(i) {
      if (!i.inGuild()) return;
      if (i.isChatInputCommand()) return onCommand(i);
      if (i.isButton()) return onButton(i);
      if (i.isModalSubmit()) return onBet(i);
    },
    // Cancels open tables and returns the coins.
    shutdown() {
      for (const round of rounds.values()) clearTimeout(round.timer);
      rounds.clear();
      store.refundAll();
    },
  };
}
