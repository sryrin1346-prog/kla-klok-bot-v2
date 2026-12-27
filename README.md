# Kla Klok Discord bot

The Cambodian three-dice game, played with free coins.

The bot speaks Khmer. One table per channel: whoever opens it, everyone can bet on it for 15 seconds, then the three dice roll.

Commands: `/klaklok` (open a table), `/balance`, `/daily`, `/leaderboard`, `/rules`, `/give` (send your coins to a player), `/giveaway` (a random joiner wins a prize from your coins), `/deposit`, `/withdraw` (your bank), `/fish`, `/steal`, `/bless`, and `/addmoney` and `/resetmoney` (the bot owner and the Discord users `_hty3` and `15.vna`). Coins are the same in every server.

Text commands: `kjak` (or `kjak 100` to bet 100 on each symbol you tap), `kbal`, `kgive @player 500`, `kgiveaway 500 10` (prize, minutes), `kadd @player 500` and `kreset` (the same people), `kdep 500`, `kwith 500`, `kfish`, `ksteal @player`, `kbless`, `kdaily`, `ktop`, `krules`, `khelp` (a picture of all commands).
They need **Message Content Intent** switched on under **Bot** in the Discord Developer Portal.

## Setup
1. Create an application at https://discord.com/developers/applications, open **Bot**, and copy the token.
2. Set `DISCORD_TOKEN` (`BOT_TOKEN` also works).
3. `npm start`, then open the invite link printed in the log.

When every bet is on one symbol, it shows 45% of the time (`WIN_PERCENT` in `src/game.js`). With bets on different symbols the dice are fair.

`/resetmoney` asks for confirmation, then gives every player 1,000 in the wallet, empties banks and win/loss totals, and cancels open tables and giveaways.

Data is SQLite in `./data`, or on the Railway volume if one is attached. Run one instance only.

`npm test` runs the tests.
