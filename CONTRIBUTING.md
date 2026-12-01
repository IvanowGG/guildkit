# Contributing to guildkit

Thanks for helping out! Bug reports, feature ideas and pull requests are all welcome.

## Getting started

```bash
git clone https://github.com/IvanowGG/guildkit.git && cd guildkit
npm ci
npm test
```

You need Node.js 24+. You do **not** need a Discord token to work on guildkit: the whole test suite runs against fake interactions and an in-memory database. To try changes against a real server, create a test application (see the README), put its credentials in `.env` together with `DISCORD_GUILD_ID` of a test server, then `npm run build && npm run register && npm run dev`.

## Before opening a pull request

```bash
npm run lint
npm run typecheck
npm test
```

All three must pass; CI runs them on Linux and Windows.

- **Tests:** new behaviour needs a test. Use the fakes in `test/helpers.ts` (`makeCommandInteraction`, `makeMember`, `makeGuild`, ...) instead of mocking discord.js modules.
- **Keep rules out of handlers:** put decisions (permissions, validation, voting rules) in plain functions or repositories and keep command handlers thin.
- **Database changes:** append a new entry to `MIGRATIONS` in `src/db/database.ts`. Never edit a migration that has been released.
- **Commands:** after changing command definitions, check `npm run register -- --dry-run` and keep within Discord's limits (the registry test enforces the main ones).

## Commit messages

We use [Conventional Commits](https://www.conventionalcommits.org/): `feat(polls): ...`, `fix(roles): ...`, `docs: ...`, `test: ...`, `chore: ...`.

## Reporting bugs

Please include your Node version, how you run the bot (Node, Docker, Pterodactyl), the relevant log lines (set `LOG_LEVEL=debug`) and the steps to reproduce. **Never paste your bot token.** If you did by accident, reset it in the Developer Portal right away.
