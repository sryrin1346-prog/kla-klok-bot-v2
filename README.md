# Kla Klok Discord bot

The Cambodian three-dice game, played with free coins.

Commands: `/klaklok` (open a table), `/balance`, `/daily`, `/leaderboard`, `/rules`, and `/addmoney` (server admins only).

Text commands: `kjak` (or `kjak 100` to bet 100 per tap), `kbal`, `kadd @player 500` (admins), `kdaily`, `ktop`, `krules`, `khelp` (a picture of all commands).
They need **Message Content Intent** switched on under **Bot** in the Discord Developer Portal.

## Setup
1. Create an application at https://discord.com/developers/applications, open **Bot**, and copy the token.
2. Set `DISCORD_TOKEN` (`BOT_TOKEN` also works).
3. `npm start`, then open the invite link printed in the log.

Data is SQLite in `./data`, or on the Railway volume if one is attached. Run one instance only.

`npm test` runs the tests.
