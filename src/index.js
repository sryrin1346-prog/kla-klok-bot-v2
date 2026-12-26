import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { Client, Events, GatewayIntentBits } from 'discord.js';
import { commands, createBot } from './bot.js';
import { openStore } from './store.js';

const token = process.env.DISCORD_TOKEN || process.env.BOT_TOKEN;
if (!token) {
  console.error('Missing DISCORD_TOKEN. Add your bot token as an environment variable.');
  process.exit(1);
}

// Railway sets RAILWAY_VOLUME_MOUNT_PATH when a volume is attached, so balances survive redeploys.
const dataDir = process.env.RAILWAY_VOLUME_MOUNT_PATH || 'data';
mkdirSync(dataDir, { recursive: true });
const store = openStore(join(dataDir, 'klaklok.db'));
store.refundAll(); // bets left over from a crash

const bot = createBot(store);
const client = new Client({ intents: [GatewayIntentBits.Guilds] });

client.once(Events.ClientReady, async (c) => {
  await c.application.commands.set(commands);
  console.log(`Logged in as ${c.user.tag}. Invite: https://discord.com/oauth2/authorize?client_id=${c.user.id}&scope=bot+applications.commands`);
});
client.on(Events.InteractionCreate, (i) => bot.handle(i).catch((err) => console.error('Interaction failed', err)));
client.on(Events.Error, (err) => console.error(err));

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.once(signal, async () => {
    bot.shutdown();
    await client.destroy();
    store.close();
    process.exit(0);
  });
}

await client.login(token);
