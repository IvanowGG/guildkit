# Changelog

All notable changes to this project are documented in this file.
The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [1.0.0] - 2026-12-01

### Added

- Moderation: `/warn`, `/timeout`, `/untimeout`, `/kick`, `/ban`, `/unban` with permission and role-hierarchy checks for both the moderator and the bot, DM notifications and per-server numbered cases stored in SQLite.
- `/warnings list|clear` (clearing keeps the audit history) and `/modlog set|disable` with colour-coded case embeds.
- Welcome cards rendered with `@napi-rs/canvas`: avatar (or initial), username, server, member count on a configurable gradient; `/welcome setup|test|disable` and a message template with `{user}`, `{username}`, `{server}`, `{count}`.
- Role panels with toggle buttons and reaction roles: `/roles panel create|list|delete`, `/roles add button|reaction`, `/roles remove`.
- Button polls with up to 5 options, live counts, end time, one vote per user (move or withdraw), "End poll" for the creator or moderators, auto-close restored after restarts.
- Persistent reminders: `/remind set|list|cancel`, re-armed on restart, overdue ones delivered right away.
- `npm run setup` (interactive `.env` writer that prints the invite URL), `npm run register` with `--dry-run` and `--global`, `REGISTER_COMMANDS_ON_START`, `npm run card:preview`.
- Environment validation that reports every problem at once; friendly errors for disallowed intents and invalid tokens; graceful `SIGTERM`/`SIGINT` shutdown.
- SQLite via the built-in `node:sqlite` module with versioned migrations.
- Multi-stage Docker image, `docker-compose.yml` with a data volume, Pterodactyl egg.
- CI (lint, typecheck, tests, build on Linux and Windows, Docker build) and a release workflow publishing archives to GitHub Releases and images to GHCR.

[Unreleased]: https://github.com/IvanowGG/guildkit/compare/v1.0.0...HEAD
[1.0.0]: https://github.com/IvanowGG/guildkit/releases/tag/v1.0.0
