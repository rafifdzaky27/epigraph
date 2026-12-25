# Decisions that settle conflicts between the source documents

These win over the design specification and the research notes when they disagree.

## Interface

| Topic                          | Decision                                                                                                                                                                                                      |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Breakpoints                    | Phone: width below 768 or height below 500. Medium: 768 to 1023, side navigation and one column. Wide: from 1024, list and detail. Laptop sizes from 1360. Viewport only, never device detection              |
| Window controls on iPad        | No control in the top left 80 x 44 px from 768 up                                                                                                                                                             |
| Icons                          | Phosphor, `@phosphor-icons/react`, imported by file path. Bold for navigation, fill for the active tab, regular elsewhere                                                                                     |
| Font                           | Hanken Grotesk only, self-hosted from `@fontsource-variable/hanken-grotesk`                                                                                                                                   |
| Colours                        | Only through `--color-*` tokens. Palettes: default and cover, set on `<html>` from the book record. Dark only                                                                                                 |
| Background                     | The server makes one tiny blurred picture per book, at most 4 KB, stored in the book row. No shader and no live blur of a large area. `backdrop-filter` only on the glass elements named in the specification |
| Containers                     | Content is not wrapped in cards                                                                                                                                                                               |
| Skipped chapter                | Shows `Chapter {n}` only, because its title is unread                                                                                                                                                         |
| Scope line on Ask              | Without gaps: `Answers use {first} to {last}`. With gaps: `Answers use the {n} chapters you have ticked`                                                                                                      |
| Spoiler question               | `Keep hidden` is the filled button, receives focus first and answers Escape. `Show` is outlined                                                                                                               |
| Hidden picture                 | The browser receives only a blurred copy until the reader confirms                                                                                                                                            |
| Flows without a drawing        | Follow `wide.md` section 8 and `phone-rest.md` section 12, built from existing components                                                                                                                     |
| New book without a chosen hero | The whole cover, uncropped, over its own blur                                                                                                                                                                 |

## Runtime

| Topic          | Decision                                                                                                                                                           |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Server address | `0.0.0.0:8080` in the container, `127.0.0.1` in development mode                                                                                                   |
| Health         | `GET /healthz` returns `{"version":"<GIT_SHA>"}` after the database is open and migrated. It never calls the AI or the internet                                    |
| Paths          | `DATA_DIR` holds `epigraph.db` and `files/`. `CLAUDE_CONFIG_DIR` holds the login. Nothing else is written except `/tmp`                                            |
| Files          | Named by SHA-256, written as `.tmp`, synced, renamed, then recorded. Never changed afterwards. Unreferenced files are kept for 24 hours                            |
| Pictures       | `GET /img/<file id>`, private and immutable, only for visible pictures                                                                                             |
| Sign in again  | `GET /auth/renew?next=<local path>`                                                                                                                                |
| API calls      | `X-Requested-With: XMLHttpRequest` and `redirect: "manual"`. A 401 or an opaque redirect means the session ended                                                   |
| Token check    | A missing or invalid Access token gets 403, never 401                                                                                                              |
| Long work      | `202` with a job id. The event stream sends a heartbeat every 20 seconds and only says that something changed                                                      |
| Migrations     | Only add. A rollback runs the previous version on the newer schema                                                                                                 |
| Shutdown       | Finish or requeue within 30 seconds of SIGTERM                                                                                                                     |
| Service worker | `vite-plugin-pwa` in `injectManifest` mode with `registerType: "prompt"` and `onNeedReload` handled. It never touches `/api/`, `/auth/`, `/cdn-cgi/` or `/kosync/` |
| Access settings | `AUTH_MODE=access`, `PUBLIC_URL`, `ACCESS_TEAM_DOMAIN`, `ACCESS_AUDIENCE` for the app and `ACCESS_SYNC_AUDIENCE` for the sync application |
| Settings files on the server | In `/opt/epigraph`, mode 0600, never overwritten by a deploy: `access.env` (the Access settings above), `workers-ai.env` (`CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_AI_TOKEN`), `tunnel.env` (`TUNNEL_TOKEN`), `searxng.env` |
| Data on the server | `/srv/epigraph/data` and `/srv/epigraph/claude`, owned by user 10001 |
