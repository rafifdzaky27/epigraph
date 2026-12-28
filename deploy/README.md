# Running Epigraph

One Ubuntu 24.04 server with Docker and Compose. It needs outbound internet access only: Cloudflare Tunnel brings visitors in, and no port is published.

| Container | Job | Memory limit |
| --- | --- | --- |
| `app` | Web app, API, job worker, Claude Code CLI | 2 GB |
| `searxng` | Picture search, reachable only by `app` | 384 MB |
| `cloudflared` | Tunnel to Cloudflare | 192 MB |

| On the server | Content |
| --- | --- |
| `/opt/epigraph` | Compose file, scripts and settings |
| `/srv/epigraph/data` | Database, books and pictures (volume `data`) |
| `/srv/epigraph/claude` | Claude login of Epigraph (volume `claude`) |
| `/srv/epigraph/codex` | Codex login, when Codex draws (volume `codex`) |
| `/srv/epigraph/backup` | Local backup repository |
| `/etc/epigraph-backup` | Backup settings and password |

In the commands below `SERVER` is the SSH name of the server, used with a key.

## First installation

The login user on the server must be allowed to use Docker and `sudo`.

**1. Prepare the server** (from the repository, on your computer):

```bash
scp -r deploy SERVER:epigraph-setup
ssh -t SERVER 'sudo ./epigraph-setup/setup-server.sh "$USER"'
```

This creates the folders, the backup user (id 10001), empty settings files and the backup, restore-test and watchdog timers. Running it again keeps settings, passwords and data.

**2. Save the backup password** in your password manager. Without it no backup can be read:

```bash
ssh -t SERVER 'sudo cat /etc/epigraph-backup/restic-password'
```

**3. Set up Cloudflare**, in this order:

1. An Access application for the hostname, with an Allow policy for the email address of the reader. Its audience tag is `ACCESS_AUDIENCE`.
2. A second Access application for the path `/kosync/*` of the same hostname, with a **Service Auth** policy for one service token. Its audience tag is `ACCESS_SYNC_AUDIENCE`. The reading app cannot show a login page, but it can send the two headers of the token, `CF-Access-Client-Id` and `CF-Access-Client-Secret`, next to its sync key.
3. A tunnel for Epigraph only, with the hostname routed to `http://app:8080`.

Only when a reading app cannot send headers: give the second application a Bypass policy and leave `ACCESS_SYNC_AUDIENCE` empty. A bypass sends no token, so the server would refuse every sync with that value set. Then the sync key alone protects this path, and the app says so in its log at the start.

**4. Fill in the settings** on the server with an editor. A deploy never overwrites them. `PUBLIC_URL` is the `https://` address of the app. Without it nothing can be saved, so `activate.sh` and the app refuse to start.

| File in `/opt/epigraph` | Values |
| --- | --- |
| `access.env` | `AUTH_MODE=access`, `PUBLIC_URL`, `ACCESS_TEAM_DOMAIN`, `ACCESS_AUDIENCE`, `ACCESS_SYNC_AUDIENCE` |
| `tunnel.env` | `TUNNEL_TOKEN` |
| `workers-ai.env` | `CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_AI_TOKEN` (empty: no picture generation) |
| `searxng.env` | Written by the setup |

**5. Deploy**, then **sign in to Claude** with the account Epigraph should use:

```bash
deploy/deploy.sh SERVER
ssh -t SERVER 'cd /opt/epigraph && docker compose exec app claude auth login'
```

**Pictures by Codex (optional).** With a ChatGPT plan that includes Codex, drawings can come from there instead of Cloudflare. They are better, and people look like the pictures of their cards. Add `PICTURE_ENGINE=codex` to `/opt/epigraph/.env`, run `docker compose up -d` there, and sign in. The command shows an address and a code for the browser:

```bash
ssh -t SERVER 'cd /opt/epigraph && docker compose exec app codex login --device-auth'
```

With the same login Codex can also do what an AI reads and writes. `DRAWING_AI_ENGINE=codex` lets it order drawings and check them, and `AI_ENGINE=codex` lets it write recaps and answers and judge fan art too. The second is not recommended: Codex did not pass the test with fan art, and its texts are not tested for spoilers. `CODEX_TEXT_MODEL` and `CODEX_TEXT_MODEL_LIGHT` change its models. Drawings that nobody waits for leave the rest of the Codex limits to the owner: they stop at 80%, and many at once at half of a session. `CODEX_DRAWS_UNTIL=0.97` opens the limits for them.

**6. Check.** `docker compose ps` in `/opt/epigraph` shows all three containers healthy. Opening the hostname in a private window shows the Cloudflare login and never the app.

## Updating and going back

`deploy/deploy.sh SERVER` needs a clean commit. It builds the image here, sends what differs from the running one with rsync, backs up, starts the new version and waits about 90 seconds for it to answer with its commit. If it does not, the previous version and its Compose file are started again.

Migrations only add, so an older version runs on the newer database. To go back by hand:

```bash
ssh SERVER 'docker images epigraph'
ssh -t SERVER '/opt/epigraph/activate.sh OLD_SHA'
```

Old images are not removed automatically. Look at `df -h /` now and then.

SearXNG and cloudflared versions are pinned in `compose.yml`. The CLI version is `CLAUDE_VERSION` in the `Dockerfile`; after raising it, try one recap.

## Backup and restore

Every night at 03:15 (Asia/Jakarta): a consistent copy of the database is made with `VACUUM INTO`, checked, and stored with all files in an encrypted restic repository. Kept: 7 daily, 4 weekly and 6 monthly snapshots, plus the oldest one while the history is short. Every Sunday the newest snapshot is restored into a temporary folder and compared.

The settings files and the Claude login are **not** backed up. Enter them again on a new server.

```bash
ssh SERVER 'systemctl list-timers "epigraph-*"; journalctl -u epigraph-backup -u epigraph-restore-test -n 20'
```

### A copy away from the server

The local repository is lost with the disk. For a second copy in Google Drive, create an rclone remote of type `drive` with scope `drive.file` and **your own** OAuth client, published (a client left in testing loses its login after a week):

```bash
sudo -u epigraph env RCLONE_CONFIG=/etc/epigraph-backup/rclone.conf rclone config
```

Set `RESTIC_OFFSITE_REPOSITORY=rclone:gdrive:epigraph-backups` in `/etc/epigraph-backup/env`, then create the repository once:

```bash
sudo -u epigraph sh -c 'set -a; . /etc/epigraph-backup/env; restic -r "$RESTIC_OFFSITE_REPOSITORY" init --from-repo "$RESTIC_REPOSITORY" --from-password-file "$RESTIC_PASSWORD_FILE" --copy-chunker-params'
```

### Restoring

This replaces the live data. The old data is moved to `/srv/epigraph/data.before-<time>`; keep it until you have checked the result. Every device loads its data again at the next sync, and what was changed after the backup is gone, except changes that a device has not sent yet.

```bash
cd /opt/epigraph
docker compose stop app
sudo -u epigraph sh -c 'set -a; . /etc/epigraph-backup/env; restic -r "${RESTIC_OFFSITE_REPOSITORY:-$RESTIC_REPOSITORY}" snapshots'
sudo -u epigraph sh -c 'set -a; . /etc/epigraph-backup/env; /opt/epigraph/restore.sh apply SNAPSHOT_ID'
docker compose start app
```

On a new server: **before** `setup-server.sh`, put the saved password into the file (`sudo mkdir -p /etc/epigraph-backup && sudoedit /etc/epigraph-backup/restic-password`). Then run the installation, use the same OAuth client, set the offsite repository and restore. Do not run `init` on the existing offsite repository.

## When something is wrong

| Sign | Look at |
| --- | --- |
| The site does not answer | `docker compose ps`, `docker compose logs --tail 50 cloudflared` |
| The app restarts | `docker compose logs --tail 50 app` |
| "Codex needs a login" in the app | `docker compose exec app codex login --device-auth` |
| "Claude login required" in the app | `docker compose exec app claude auth login` |
| "The nightly backup has not worked" or "The weekly test of the backup did not work" in the app | `journalctl -u epigraph-backup -u epigraph-restore-test -n 40`. After the repair: `sudo systemctl start epigraph-backup` or `sudo systemctl start epigraph-restore-test` |
| "The Claude login ends by" in the app | `docker compose exec app claude auth login` |
| No picture search results | `docker compose logs --tail 50 searxng` |

The app restarts by itself after a crash or reboot. A container that hangs is restarted by the watchdog after three failed checks.

## Tests of these scripts

```bash
deploy/test/backup-test.sh   # backup, restore, rotation, damaged database
deploy/test/setup-test.sh    # server preparation, run twice
```

Both use throwaway containers.

To start the whole stack on a development machine without Cloudflare or Claude, copy the deploy files into an empty folder, create the four settings files there with `AUTH_MODE=dev` in `access.env`, put `AI_ENGINE=fake` and `DATA_ROOT=<folder with data/ and claude/ owned by 10001>` in its `.env`, and run `EPIGRAPH_HOME=<that folder> ALLOW_UNCONFIGURED=1 deploy/activate.sh <image tag>`.
