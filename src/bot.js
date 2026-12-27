import {
  ActionRowBuilder, ButtonBuilder, ButtonStyle, ContainerBuilder, EmbedBuilder, InteractionContextType, LabelBuilder,
  MessageFlags, ModalBuilder, SlashCommandBuilder, TextInputBuilder, TextInputStyle,
} from 'discord.js';
import { randomInt } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { SYMBOLS, WIN_PERCENT, rollDice, rollFor } from './game.js';
import { SPIN_MS, resultImage, spinAnimation } from './images.js';
import { leaderboardImage } from './leaderboard.js';
import { parsePrefix } from './prefix.js';
import {
  BLESSED_STEAL_PERCENT, BLESS_MS, BLESS_WAIT_MS, DAILY_AMOUNT, MAX_COINS, START_BALANCE, STEAL_MINIMUM, STEAL_PERCENT,
} from './store.js';

const GIVEAWAY_MINUTES = 5;
const MAX_GIVEAWAY_MINUTES = 1440;
// Redraw with `node scripts/draw.mjs` when the commands change.
const HELP_IMAGE = fileURLToPath(new URL('../assets/help.png', import.meta.url));
// The betting mat: the six symbols, laid out like the buttons under it.
const TABLE_IMAGE = readFileSync(new URL('../assets/table.png', import.meta.url));
export const TABLE_MS = 15_000;
// These Discord usernames and the bot owner may add or reset money.
export const MONEY_ADMINS = ['_hty3', '15.vna'];
const LISTED_PLAYERS = 20; // keeps a busy table inside Discord's text limit

export const commands = [
  ['klaklok', 'បើកតុខ្លាឃ្លោក ឲ្យគ្រប់គ្នាចាក់'],
  ['balance', 'មើលលុយរបស់អ្នក'],
  ['daily', `ទទួលលុយឥតគិតថ្លៃ ${DAILY_AMOUNT} រៀងរាល់ ២៤ ម៉ោង`],
  ['leaderboard', 'អ្នកលេងដែលមានលុយច្រើនជាងគេ'],
  ['rules', 'របៀបលេងខ្លាឃ្លោក'],
  ['fish', 'ស្ទូចត្រីរកលុយ ម្ដងក្នុងមួយនាទី'],
  ['bless', 'សុំពរ៖ ស្ទូចត្រី និងលួចបានល្អជាងមុន'],
  ['resetmoney', 'អ្នកគ្រប់គ្រងលុយ៖ កំណត់លុយគ្រប់គ្នាឡើងវិញ'],
].map(([name, description]) =>
  new SlashCommandBuilder().setName(name).setDescription(description)
    .setContexts(InteractionContextType.Guild).toJSON(),
);

const playerOption = (description) => (o) => o.setName('player').setDescription(description).setRequired(true);
const amountOption = (description = 'ចំនួនលុយ') => (o) =>
  o.setName('amount').setDescription(description).setMinValue(1).setRequired(true);

commands.push(
  new SlashCommandBuilder().setName('addmoney').setDescription('អ្នកគ្រប់គ្រងលុយ៖ បន្ថែមលុយឲ្យអ្នកលេង')
    .setContexts(InteractionContextType.Guild)
    .addUserOption(playerOption('អ្នកទទួលលុយ'))
    .addIntegerOption(amountOption())
    .toJSON(),
  new SlashCommandBuilder().setName('give').setDescription('ចែកលុយរបស់អ្នកឲ្យអ្នកលេងផ្សេង')
    .setContexts(InteractionContextType.Guild)
    .addUserOption(playerOption('អ្នកទទួលលុយ'))
    .addIntegerOption(amountOption())
    .toJSON(),
  new SlashCommandBuilder().setName('giveaway').setDescription('ចែករង្វាន់ពីលុយរបស់អ្នក ដល់អ្នកចូលរួមម្នាក់ដោយចៃដន្យ')
    .setContexts(InteractionContextType.Guild)
    .addIntegerOption(amountOption('រង្វាន់ ដកពីលុយរបស់អ្នក'))
    .addIntegerOption((o) => o.setName('minutes').setDescription(`រយៈពេលចូលរួម ជានាទី (ធម្មតា ${GIVEAWAY_MINUTES})`)
      .setMinValue(1).setMaxValue(MAX_GIVEAWAY_MINUTES))
    .toJSON(),
  new SlashCommandBuilder().setName('steal').setDescription('សាកលួចលុយពីកាបូបអ្នកលេងផ្សេង')
    .setContexts(InteractionContextType.Guild)
    .addUserOption(playerOption('អ្នកដែលត្រូវលួច'))
    .toJSON(),
  ...[['deposit', 'ដាក់លុយចូលធនាគារ'], ['withdraw', 'ដកលុយពីធនាគារ']].map(([name, description]) =>
    new SlashCommandBuilder().setName(name).setDescription(description)
      .setContexts(InteractionContextType.Guild)
      .addIntegerOption(amountOption())
      .toJSON()),
);

const button = (id, text, style = ButtonStyle.Secondary) =>
  new ButtonBuilder().setCustomId(id).setLabel(text).setStyle(style);

const coins = (n) => n.toLocaleString('en-US');
const QUOTES = [
  'ថ្ងៃថ្មី សំណាងថ្មី។ ចូរលេងដោយក្លាហាន។',
  'ខ្លាមិនប្រញាប់ទេ។ ការអត់ធ្មត់ឈ្នះជាងសំណាង។',
  'គ្រាប់ពូជតូច ដុះជាផ្លែឃ្លោកធំ។ ចាប់ផ្ដើមពីកន្លែងដែលអ្នកនៅ។',
  'មាន់នៅតែរងាវ ទោះយប់ងងឹតប៉ុណ្ណាក៏ដោយ។',
  'ទោះហែលបញ្ច្រាសទឹក ត្រីនៅតែហែលទៅមុខ។ អ្នកក៏ធ្វើបាន។',
  'សំណាងតែងរកអ្នកដែលមិនបោះបង់។',
  'គ្រាប់ឡុកឡាក់ម្សិលមិញកន្លងផុតហើយ។ ថ្ងៃនេះជារបស់អ្នក។',
];
const inspire = () => QUOTES[Math.floor(Math.random() * QUOTES.length)];
// A private reply holding one classic embed.
const privateEmbed = (embed) => ({ embeds: [embed], flags: MessageFlags.Ephemeral });
const GOLD = 0xe0a526;
const GREEN = 0x3ba55d;
const RED = 0xd9443a;
const note = (description, color = GOLD) => new EmbedBuilder().setColor(color).setDescription(description);
// A refusal or hint only the player sees.
const ephemeral = (description) => privateEmbed(note(description, RED));

// A card is Discord's "container": it looks like an embed but can hold buttons and pictures.
const card = () => new ContainerBuilder().setAccentColor(0xe0a526);
const text = (content) => (t) => t.setContent(content);
const picture = (name) => (gallery) => gallery.addItems((item) => item.setURL(`attachment://${name}`));
// Mentions inside cards would ping people, so they are switched off.
const cards = (containers, files = []) => ({
  components: containers, files, flags: MessageFlags.IsComponentsV2, allowedMentions: { parse: [] },
});

export function createBot(store, {
  tableMs = TABLE_MS, spinMs = SPIN_MS + 1_000, roll = rollFor, fairRoll = rollDice, icons = {}, isOwner = () => false,
  pick = (list) => list[randomInt(list.length)],
} = {}) {
  const rounds = new Map(); // round id -> table open for bets
  const resets = new Map(); // id -> who asked to reset, waiting for them to confirm
  const giveaways = new Map(); // id -> running giveaway
  // Uploaded picture if there is one, otherwise the plain emoji.
  const icon = (key) => icons[key] ?? SYMBOLS[key].emoji;
  const label = (key) => `${icon(key)} ${SYMBOLS[key].khmer}`;
  const isMoneyAdmin = (user) => MONEY_ADMINS.includes(user.username) || isOwner(user.id);
  const notEnough = (user) => ephemeral(`លុយមិនគ្រប់ទេ។ អ្នកមាន ${coins(store.balance(user))}។`);

  // One line for each player, listing what they put on the table.
  function betList(round) {
    const lines = [...round.bets].map(([user, bets]) =>
      `<@${user}>៖ ${[...bets].map(([symbol, amount]) => `${label(symbol)} **${coins(amount)}**`).join(' · ')}`);
    const hidden = lines.length - LISTED_PLAYERS;
    return lines.length
      ? lines.slice(0, LISTED_PLAYERS).join('\n') + (hidden > 0 ? `\n… និងអ្នកលេង ${hidden} នាក់ទៀត` : '')
      : '-# មិនទាន់មានអ្នកចាក់ទេ';
  }

  function table(round) {
    const keys = Object.keys(SYMBOLS);
    const row = (slice) => new ActionRowBuilder().addComponents(slice.map(
      (k) => button(`kk:${round.id}:bet:${k}`, SYMBOLS[k].khmer, ButtonStyle.Primary).setEmoji(icon(k)),
    ));
    const container = card()
      .addTextDisplayComponents(text(
        '### 🎲 តុខ្លាឃ្លោក\n' +
        `<@${round.host}> បានបើកតុ។ គ្រប់គ្នាអាចចាក់បាន!\n⏳ បិទការចាក់ <t:${Math.ceil(round.endsAt / 1000)}:R>`,
      ))
      .addMediaGalleryComponents(picture('table.png'))
      .addActionRowComponents(row(keys.slice(0, 3)), row(keys.slice(3)))
      .addSeparatorComponents((s) => s)
      .addTextDisplayComponents(text(betList(round)));
    return { ...cards([container], [{ attachment: TABLE_IMAGE, name: 'table.png' }]), attachments: [] };
  }

  // Edits to one table go out one after another, so a late bet can't overwrite the dice.
  function show(round, payload) {
    const sent = round.queue.then(() => round.command.editReply(payload));
    round.queue = sent.catch(() => {});
    return sent;
  }

  const closedCard = (message) => ({ ...cards([card().addTextDisplayComponents(text(message))]), attachments: [] });

  // The box that pops up after tapping a symbol.
  function betForm(round, symbol, balance) {
    return new ModalBuilder()
      .setCustomId(`kk:${round.id}:bet:${symbol}`)
      .setTitle(`ចាក់លើ ${SYMBOLS[symbol].khmer}`)
      .addLabelComponents(
        new LabelBuilder()
          .setLabel('តើអ្នកចង់ចាក់ប៉ុន្មាន?')
          .setDescription(`អ្នកមាន ${balance}។`)
          .setTextInputComponent(
            new TextInputBuilder().setCustomId('amount').setStyle(TextInputStyle.Short)
              .setPlaceholder('ឧទាហរណ៍ 100').setMaxLength(21).setRequired(true),
          ),
      );
  }

  // Takes the bet and adds it to the table. The dice roll when the timer ends.
  async function play(i, round, symbol, amount) {
    if (!store.placeBet(round.id, i.user.id, symbol, amount)) return i.reply(notEnough(i.user.id));
    const bets = round.bets.get(i.user.id) ?? new Map();
    round.bets.set(i.user.id, bets.set(symbol, (bets.get(symbol) ?? 0) + amount));
    await i.deferUpdate().catch(console.error);
    // The timer may have run out while Discord was answering.
    if (rounds.has(round.id)) await show(round, table(round)).catch(console.error);
  }

  // Closes betting, rolls the dice and pays everyone.
  async function spin(round) {
    if (!rounds.delete(round.id)) return;
    clearTimeout(round.timer);
    try {
      if (!round.bets.size) return await show(round, closedCard('តុបានបិទ គ្មានអ្នកចាក់ទេ។'));
      // Settle before any network call, so a Discord error can't strand coins.
      // With everyone on one symbol the dice are weighted; otherwise they are fair.
      const symbols = [...new Set([...round.bets.values()].flatMap((b) => [...b.keys()]))];
      const dice = symbols.length === 1 ? roll(symbols[0]) : fairRoll();
      const results = store.settle(round.id, dice);
      const reels = async (draw, name) => ({ attachment: await draw(dice), name });
      const update = async (containers, files) => show(round, { ...cards(containers, files), attachments: [] });

      // If the animation fails, the result below still goes out.
      try {
        await update(
          [card().addTextDisplayComponents(text('### កំពុងក្រឡុក…')).addMediaGalleryComponents(picture('spin.gif'))],
          [await reels(spinAnimation, 'spin.gif')],
        );
        await new Promise((r) => setTimeout(r, spinMs));
      } catch (err) {
        console.error(err);
      }

      const players = new Map(); // user -> their total for the round
      for (const r of results) {
        players.set(r.user, { net: r.net + (players.get(r.user)?.net ?? 0), balance: r.balance });
      }
      const lines = [...players].map(([user, { net, balance }]) => {
        const outcome = net > 0 ? `ឈ្នះ **${coins(net)}** 🎉` : net < 0 ? `ចាញ់ **${coins(-net)}**` : 'រួចខ្លួន';
        return `<@${user}> ${outcome} (នៅសល់ ${coins(balance)})`;
      });
      const hidden = lines.length - LISTED_PLAYERS;
      // The winnings sit under the roll.
      await update(
        [card()
          .addTextDisplayComponents(text(`### ${dice.map((d) => SYMBOLS[d].khmer).join(' · ')}`))
          .addMediaGalleryComponents(picture('dice.png'))
          .addSeparatorComponents((s) => s)
          .addTextDisplayComponents(text(
            lines.slice(0, LISTED_PLAYERS).join('\n') + (hidden > 0 ? `\n… និងអ្នកលេង ${hidden} នាក់ទៀត` : ''),
          ))],
        [await reels(resultImage, 'dice.png')],
      );
    } catch (err) {
      console.error('Round failed', err);
      store.refundRound(round.id); // does nothing once the round is settled
    }
  }

  // Cancels every open table and giveaway. The caller decides what happens to the held coins.
  function cancelAll() {
    const open = [...rounds.values()];
    const running = [...giveaways.values()];
    for (const g of [...open, ...running]) clearTimeout(g.timer);
    rounds.clear();
    giveaways.clear();
    return { open, running };
  }

  async function onReset(i) {
    const id = i.customId.slice('kkr:'.length);
    if (!isMoneyAdmin(i.user) || resets.get(id) !== i.user.id) {
      return i.reply(ephemeral('ប៊ូតុងនេះមិនមែនសម្រាប់អ្នកទេ ឬផុតកំណត់ហើយ។'));
    }
    resets.delete(id);
    const { open, running } = cancelAll();
    const players = store.reset();
    await i.update({
      embeds: [note(`<@${i.user.id}> បានកំណត់លុយអ្នកលេង **${players}** នាក់ឡើងវិញ។ ` +
        `ម្នាក់ៗមាន **${coins(START_BALANCE)}** ក្នុងកាបូប ហើយធនាគារទទេ។`, GREEN)],
      components: [], allowedMentions: { parse: [] },
    });
    for (const round of open) await show(round, closedCard('តុត្រូវបានបោះបង់ ព្រោះលុយត្រូវបានកំណត់ឡើងវិញ។')).catch(console.error);
    for (const g of running) await g.message?.edit(giveawayCard(g, 'ការចែករង្វាន់ត្រូវបានបោះបង់ ព្រោះលុយត្រូវបានកំណត់ឡើងវិញ។')).catch(console.error);
  }

  function giveawayCard(g, result) {
    const container = card().addTextDisplayComponents(text(
      `### 🎉 ចែករង្វាន់៖ ${coins(g.prize)}\nពី <@${g.host}>\n\n` +
      (result ?? `ចុច **ចូលរួម** ដើម្បីចូលឈ្មោះ។ ប្រកាសអ្នកឈ្នះ <t:${Math.ceil(g.endsAt / 1000)}:R>។\n` +
        `អ្នកចូលរួម៖ **${g.entrants.size}**`),
    ));
    if (!result) {
      container.addActionRowComponents(new ActionRowBuilder().addComponents(
        button(`kkg:${g.id}`, 'ចូលរួម', ButtonStyle.Success).setEmoji('🎉'),
      ));
    }
    return cards([container]);
  }

  async function startGiveaway(i) {
    const { user, channelId } = i;
    const prize = i.options.getInteger('amount', true);
    const minutes = i.options.getInteger('minutes') ?? GIVEAWAY_MINUTES;
    if (minutes > MAX_GIVEAWAY_MINUTES) return i.reply(ephemeral(`ការចែករង្វាន់មានរយៈពេលយូរបំផុត ${MAX_GIVEAWAY_MINUTES} នាទី។`));
    if ([...giveaways.values()].some((g) => g.host === user.id && g.channelId === channelId)) {
      return i.reply(ephemeral('អ្នកមានការចែករង្វាន់មួយកំពុងដំណើរការនៅទីនេះហើយ។'));
    }
    const id = `give-${i.id}`;
    // The prize is held like a bet, so a restart hands it back.
    if (!store.placeBet(id, user.id, 'giveaway', prize)) {
      return i.reply(notEnough(user.id));
    }
    const g = { id, host: user.id, channelId, prize, endsAt: Date.now() + minutes * 60_000, entrants: new Set() };
    giveaways.set(id, g);
    try {
      await i.reply(giveawayCard(g));
      // Edit through the message itself: a slash command's own reply stops being editable after 15 minutes.
      g.message = await i.fetchReply();
    } catch (err) {
      giveaways.delete(id);
      store.refundRound(id);
      throw err;
    }
    g.timer = setTimeout(() => draw(g).catch(console.error), minutes * 60_000);
  }

  async function draw(g) {
    if (!giveaways.delete(g.id)) return;
    clearTimeout(g.timer);
    const winner = g.entrants.size ? pick([...g.entrants]) : undefined;
    // Pay before any network call.
    if (winner) store.awardPrize(g.id, winner);
    else store.refundRound(g.id);
    const result = winner
      ? `🏆 <@${winner}> ឈ្នះ **${coins(g.prize)}**!\nអ្នកចូលរួម៖ **${g.entrants.size}**`
      : 'គ្មានអ្នកចូលរួម លុយត្រូវបានប្រគល់ឲ្យម្ចាស់វិញ។';
    await g.message.edit(giveawayCard(g, result)).catch(console.error);
    if (winner) {
      await g.message.reply({
        content: `<@${winner}>`, // only plain text pings; mentions inside an embed don't
        embeds: [note(`🎉 <@${winner}> អ្នកឈ្នះ **${coins(g.prize)}** ពី <@${g.host}>។`, GREEN)],
        allowedMentions: { users: [winner] },
      }).catch(console.error);
    }
  }

  async function onJoin(i) {
    const g = giveaways.get(i.customId.slice('kkg:'.length));
    if (!g) return i.reply(ephemeral('ការចែករង្វាន់នេះចប់ហើយ។'));
    if (g.host === i.user.id) return i.reply(ephemeral('អ្នកមិនអាចចូលរួមការចែករង្វាន់របស់ខ្លួនឯងទេ។'));
    if (g.entrants.has(i.user.id)) return i.reply(ephemeral('អ្នកបានចូលរួមហើយ។ សូមសំណាងល្អ។'));
    g.entrants.add(i.user.id);
    return i.update(giveawayCard(g));
  }

  async function onCommand(i) {
    const { channelId, user } = i;
    switch (i.commandName) {
      case 'klaklok': {
        // One table per channel, shared by everyone in it.
        const open = [...rounds.values()].find((r) => r.channelId === channelId);
        if (open) {
          if (!i.stake) return i.reply(ephemeral('មានតុបើកនៅទីនេះហើយ។ ចុចរូបនៅលើតុនោះដើម្បីចាក់។'));
          open.stakes.set(user.id, i.stake);
          return i.reply(ephemeral(`ចុចរូបនៅលើតុ ដើម្បីចាក់ **${coins(i.stake)}**។`));
        }
        const round = {
          id: i.id, channelId, host: user.id, command: i, endsAt: Date.now() + tableMs,
          bets: new Map(), stakes: new Map(i.stake ? [[user.id, i.stake]] : []), queue: Promise.resolve(),
        };
        rounds.set(round.id, round);
        try {
          // Queued like every edit, so a fast bet waits for the table to exist.
          const posted = i.reply(table(round));
          round.queue = posted.catch(() => {});
          await posted;
        } catch (err) {
          rounds.delete(round.id);
          store.refundRound(round.id);
          throw err;
        }
        round.timer = setTimeout(() => spin(round).catch(console.error), Math.max(0, round.endsAt - Date.now()));
        return;
      }
      case 'balance': {
        const { balance, won, lost } = store.totals(user.id);
        const bank = store.bank(user.id);
        const net = won - lost;
        return i.reply(privateEmbed(new EmbedBuilder()
          .setTitle('💰 លុយរបស់អ្នក')
          .setColor(net < 0 ? 0xd9443a : 0xe0a526)
          .setDescription(`<@${user.id}> នេះជាលុយរបស់អ្នក។`)
          .addFields(
            { name: '👛 កាបូប', value: coins(balance), inline: true },
            { name: '🏦 ធនាគារ', value: coins(bank), inline: true },
            { name: 'សរុប', value: coins(balance + bank), inline: true },
            { name: '📈 ឈ្នះ', value: `+${coins(won)}`, inline: true },
            { name: '📉 ចាញ់', value: `-${coins(lost)}`, inline: true },
            { name: 'លទ្ធផលរួម', value: `${net > 0 ? '+' : ''}${coins(net)}`, inline: true },
          )));
      }
      case 'daily': {
        const r = store.daily(user.id);
        const embed = new EmbedBuilder().setColor(r.claimed ? 0x3ba55d : 0xe0a526);
        embed.setDescription(r.claimed
          ? `*“${inspire()}”*\n\n<@${user.id}> អ្នកទទួលបាន **+${coins(DAILY_AMOUNT)}**។\nសមតុល្យ៖ **${coins(r.balance)}**`
          : `*“អ្នកចេះរង់ចាំ តែងបានរបស់ល្អ។”*\n\nថ្ងៃនេះអ្នកបានទទួលហើយ។ ត្រឡប់មកវិញ <t:${Math.ceil(r.nextAt / 1000)}:R>។`);
        return i.reply(privateEmbed(embed.setTitle(r.claimed ? '🌅 ថ្ងៃថ្មី ឱកាសថ្មី' : '⏳ រង្វាន់បន្ទាប់កំពុងមក')));
      }
      case 'resetmoney': {
        if (!isMoneyAdmin(user)) return i.reply(ephemeral('អ្នកគ្មានសិទ្ធិកំណត់លុយឡើងវិញទេ។'));
        resets.set(i.id, user.id);
        return i.reply({
          embeds: [note('⚠️ លុយក្នុងកាបូប និងធនាគាររបស់**គ្រប់គ្នា** នឹងត្រូវកំណត់ឡើងវិញ។ មិនអាចត្រឡប់វិញបានទេ។', RED)],
          components: [new ActionRowBuilder().addComponents(button(`kkr:${i.id}`, 'បញ្ជាក់ការកំណត់ឡើងវិញ', ButtonStyle.Danger))],
          flags: MessageFlags.Ephemeral,
        });
      }
      case 'addmoney': {
        if (!isMoneyAdmin(user)) return i.reply(ephemeral('អ្នកគ្មានសិទ្ធិបន្ថែមលុយទេ។'));
        const player = i.options.getUser('player', true);
        if (player.bot) return i.reply(ephemeral('Bot មិនអាចមានលុយបានទេ។'));
        const amount = i.options.getInteger('amount', true);
        if (amount > MAX_COINS - store.balance(player.id) - store.bank(player.id)) {
          return i.reply(ephemeral(`អ្នកលេងម្នាក់មានលុយបានច្រើនបំផុត ${coins(MAX_COINS)}។`));
        }
        const balance = store.addCoins(player.id, amount);
        return i.reply({
          embeds: [note(`<@${user.id}> បានបន្ថែម **${coins(amount)}** ឲ្យ <@${player.id}>។\nសមតុល្យ៖ **${coins(balance)}**`, GREEN)
            .setTitle('💵 បានបន្ថែមលុយ')],
          allowedMentions: { parse: [] },
        });
      }
      case 'deposit':
      case 'withdraw': {
        const deposit = i.commandName === 'deposit';
        const amount = i.options.getInteger('amount', true);
        if (!store[i.commandName](user.id, amount)) {
          return i.reply(ephemeral(deposit
            ? `លុយមិនគ្រប់ទេ។ កាបូបរបស់អ្នកមាន ${coins(store.balance(user.id))}។`
            : `លុយមិនគ្រប់ទេ។ ធនាគាររបស់អ្នកមាន ${coins(store.bank(user.id))}។`));
        }
        return i.reply(privateEmbed(note(
          `<@${user.id}> បាន${deposit ? 'ដាក់' : 'ដក'} **${coins(amount)}**។`, GREEN,
        ).setTitle(deposit ? '🏦 បានដាក់ប្រាក់' : '👛 បានដកប្រាក់').addFields(
          { name: '👛 កាបូប', value: coins(store.balance(user.id)), inline: true },
          { name: '🏦 ធនាគារ', value: coins(store.bank(user.id)), inline: true },
        )));
      }
      case 'fish': {
        const r = store.fish(user.id);
        if (!r.ok) return i.reply(ephemeral(`ត្រីកំពុងលាក់ខ្លួន។ ស្ទូចម្ដងទៀត <t:${Math.ceil(r.nextAt / 1000)}:R>។`));
        return i.reply({
          embeds: [note(
            `<@${user.id}> ស្ទូចបាន ${r.name} តម្លៃ **${coins(r.amount)}**។` +
            `${r.blessed ? '\n✨ ពរជ័យធ្វើឲ្យបានទ្វេដង។' : ''}\nកាបូប៖ **${coins(r.balance)}**`,
            r.amount ? GREEN : GOLD,
          ).setTitle('🎣 ស្ទូចត្រី')],
          allowedMentions: { parse: [] },
        });
      }
      case 'bless': {
        const r = store.bless(user.id);
        if (!r.ok) return i.reply(ephemeral(`អ្នកអាចសុំពរម្ដងទៀត <t:${Math.ceil(r.nextAt / 1000)}:R>។`));
        return i.reply(privateEmbed(note(
          `រយៈពេល ${BLESS_MS / 60_000} នាទី (ដល់ <t:${Math.ceil(r.until / 1000)}:t>) ការស្ទូចត្រីបានលុយទ្វេដង ` +
          `ហើយការលួចជោគជ័យ ${BLESSED_STEAL_PERCENT}% ជំនួសឲ្យ ${STEAL_PERCENT}%។`,
        ).setTitle('✨ អ្នកបានទទួលពរ')));
      }
      case 'steal': {
        const player = i.options.getUser('player', true);
        if (player.bot) return i.reply(ephemeral('Bot មិនអាចមានលុយបានទេ។'));
        if (player.id === user.id) return i.reply(ephemeral('អ្នកមិនអាចលួចខ្លួនឯងបានទេ។'));
        const r = store.steal(user.id, player.id);
        if (r.status === 'poorVictim') {
          return i.reply(ephemeral(`<@${player.id}> មានលុយក្នុងកាបូបតិចជាង ${STEAL_MINIMUM}។`));
        }
        if (r.status === 'poorThief') {
          return i.reply(ephemeral(`អ្នកត្រូវមានយ៉ាងតិច ${STEAL_MINIMUM} ក្នុងកាបូប ទើបអាចលួចបាន។`));
        }
        if (r.status === 'wait') {
          return i.reply(ephemeral(`សូមពួនសិន។ អ្នកអាចលួចម្ដងទៀត <t:${Math.ceil(r.nextAt / 1000)}:R>។`));
        }
        const stole = r.status === 'stole';
        return i.reply({
          embeds: [note(
            (stole
              ? `<@${user.id}> លួចបាន **${coins(r.amount)}** ពី <@${player.id}>។`
              : `<@${user.id}> ត្រូវគេចាប់បាន ហើយសង <@${player.id}> **${coins(r.amount)}**។`) +
            `\nកាបូប៖ **${coins(r.balance)}**`,
            stole ? GREEN : RED,
          ).setTitle(stole ? '🥷 លួចបានសម្រេច' : '🚨 ត្រូវគេចាប់')],
          allowedMentions: { parse: [] },
        });
      }
      case 'give': {
        const player = i.options.getUser('player', true);
        if (player.bot) return i.reply(ephemeral('Bot មិនអាចមានលុយបានទេ។'));
        if (player.id === user.id) return i.reply(ephemeral('អ្នកមិនអាចចែកលុយឲ្យខ្លួនឯងបានទេ។'));
        const amount = i.options.getInteger('amount', true);
        if (!store.transfer(user.id, player.id, amount)) {
          return i.reply(notEnough(user.id));
        }
        return i.reply({
          embeds: [new EmbedBuilder().setTitle('🎁 បានផ្ញើលុយ').setColor(0x3ba55d)
            .setDescription(`<@${user.id}> បានផ្ញើ **${coins(amount)}** ឲ្យ <@${player.id}>។`)],
          allowedMentions: { parse: [] },
        });
      }
      case 'giveaway':
        return startGiveaway(i);
      case 'leaderboard': {
        const top = store.leaderboard();
        if (!top.length) return i.reply({ embeds: [note('មិនទាន់មានអ្នកលេងទេ។')] });
        // Looking up names can take longer than the 3 seconds Discord allows for a first answer.
        await i.deferReply?.();
        const players = await Promise.all(top.map(async ({ user: id, balance }) => {
          const member = await i.guild?.members.fetch(id).catch(() => null);
          // Players from other servers aren't members here, so fall back to their account name.
          const account = member ? null : await i.client?.users.fetch(id).catch(() => null);
          return { name: member?.displayName ?? account?.displayName ?? 'អ្នកលេង', balance };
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
        return i.reply(privateEmbed(note(
          `**ខ្លាឃ្លោក** ប្រើគ្រាប់ឡុកឡាក់ ៣ គ្រាប់ មានរូប ៦៖ ${Object.keys(SYMBOLS).map(label).join(', ')}។\n` +
          `ពេលមាននរណាម្នាក់បើកតុ គ្រប់គ្នាមានពេល ${tableMs / 1000} វិនាទីដើម្បីចាក់ ហើយអាចចាក់ច្រើនរូបបាន។ ` +
          'បើរូបរបស់អ្នកចេញ ១ ២ ឬ ៣ គ្រាប់ អ្នកបានលុយដើមវិញ បូកនឹង ១ ២ ឬ ៣ ដងនៃលុយចាក់។ ' +
          'បើមិនចេញ អ្នកចាញ់លុយចាក់នោះ។ ' +
          `បើគ្រប់គ្នាចាក់រូបតែមួយ រូបនោះចេញ ${WIN_PERCENT}% ។ បើចាក់រូបផ្សេងគ្នា គ្រាប់ឡុកឡាក់ក្រឡុកដោយស្មើភាព។\n` +
          `រកលុយបន្ថែមដោយស្ទូចត្រី និងលួច។ លុយក្នុងធនាគារមិនអាចលួចបានទេ។ ពរជ័យ (រៀងរាល់ ${BLESS_WAIT_MS / 3_600_000} ម៉ោង) ជួយទាំងពីរ។\n` +
          'លុយក្នុងហ្គេមសម្រាប់កម្សាន្តតែប៉ុណ្ណោះ គ្មានតម្លៃជាប្រាក់ពិតទេ។',
        )));
    }
  }

  const tableClosed = () => ephemeral('តុនេះបិទហើយ។ វាយ kjak ឬ /klaklok ដើម្បីបើកតុថ្មី។');

  async function onBet(i) {
    const [prefix, roundId, , symbol] = i.customId.split(':');
    if (prefix !== 'kk') return;
    // The table may have closed while the player was typing.
    const round = rounds.get(roundId);
    if (!round) return i.reply(tableClosed());
    const typed = i.fields.getTextInputValue('amount').replace(/[\s,]/g, '');
    const amount = Number(typed);
    if (!/^\d+$/.test(typed) || !Number.isSafeInteger(amount) || amount < 1) {
      return i.reply(ephemeral('សូមវាយចំនួនលុយជាលេខគត់ ដូចជា 100។'));
    }
    return play(i, round, symbol, amount);
  }

  // Makes a `k...` message look like a slash command, so both run the same code.
  function fromMessage(message, { name, player, amount, minutes }) {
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
      client: message.client,
      channelId: message.channelId,
      user: message.author,
      options: { getUser: () => message.mentions.users.get(player), getInteger: (option) => (option === 'minutes' ? minutes : amount) },
      // Text messages can't be private, so "only you" replies are sent as normal replies.
      reply,
      fetchReply: async () => sent,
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
    if (command.player) {
      if (!i.options.getUser()) return i.reply(ephemeral('រកអ្នកលេងនោះមិនឃើញទេ។'));
    }
    return onCommand(i);
  }

  async function onButton(i) {
    const [prefix, roundId, action, symbol] = i.customId.split(':');
    if (prefix !== 'kk' || action !== 'bet') return;
    const round = rounds.get(roundId);
    if (!round) return i.reply(tableClosed());
    // `kjak 100` already says how much, so no pop-up.
    const stake = round.stakes.get(i.user.id);
    if (stake) return play(i, round, symbol, stake);
    return i.showModal(betForm(round, symbol, store.balance(i.user.id)));
  }

  return {
    handleMessage: onMessage,
    async handle(i) {
      if (!i.inGuild()) return;
      if (i.isChatInputCommand()) return onCommand(i);
      if (i.isButton()) {
        if (i.customId.startsWith('kkr:')) return onReset(i);
        return i.customId.startsWith('kkg:') ? onJoin(i) : onButton(i);
      }
      if (i.isModalSubmit()) return onBet(i);
    },
    // Cancels open tables and giveaways, and returns the coins.
    shutdown() {
      cancelAll();
      store.refundAll();
    },
  };
}
