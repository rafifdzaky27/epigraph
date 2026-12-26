# Epigraph

A private companion for reading novels. It explains only what the reader has already read.

## Development

Needs Node 22.22 or newer.

```bash
npm ci
npm run dev        # server on 127.0.0.1:8080, web app on http://127.0.0.1:5173
```

Without settings the server signs in one local user and uses a fake AI engine. `apps/server/.env.example` lists the settings.

| Command | What it does |
| --- | --- |
| `npm run typecheck`, `npm run lint`, `npm test` | Checks |
| `npm run build`, `npm start` | Production build and start |
| `npm run e2e` | Browser tests on the built app. Needs `npm run build` before, and `npx playwright install chromium` once |

## Documents

- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md): the contract every module is built against
- [docs/DECISIONS.md](docs/DECISIONS.md): what wins when documents disagree
- [docs/MODULES.md](docs/MODULES.md): where each part lives
- [docs/AI-COMPARISON.md](docs/AI-COMPARISON.md): what the AI services cost, how good they are, and the planned packages
- [deploy/README.md](deploy/README.md): installing, updating, backup and restore

## Never in this repository

Book files or text, covers, pictures, secrets and addresses of a private network.
