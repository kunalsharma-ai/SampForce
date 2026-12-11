# Setting up SampForce on your own server

This guide installs SampForce on **one Ubuntu server** (22.04 or 24.04 LTS; Debian 12 works the same way) with
Docker Compose. It takes about 30 minutes, most of it waiting for the first build.

If you run Kubernetes instead, use the Helm chart in `infrastructure/helm/dealflow` and follow
[docs/DEPLOYMENT.md](../docs/DEPLOYMENT.md). Everything below is for the single-server setup.

SampForce was called DealFlow before November 2026. A few technical names keep the old spelling because changing
them would break an existing install: the Docker Compose project (it names the data volumes) and the Helm chart.
Since the move to MongoDB (November 2026) the database is `sampforce` and its users are `sampforce_app`,
`sampforce_admin` and `sampforce_backup`. An install that ran on PostgreSQL cannot be upgraded in place: there is no
tool that copies PostgreSQL data into MongoDB, so a new install starts with an empty database.
An install set up under the old name in `/opt/dealflow` keeps working where it is, and
its `dealflow.env` is renamed to `sampforce.env` the first time any script in `deploy/scripts` runs.

## What gets installed

```
Internet ──443/80──▶ Caddy (TLS, automatic Let's Encrypt certificate)
                       ├── /api/v1/*  ──▶ api     (NestJS, port 4000)
                       └── everything ──▶ web     (Next.js, port 3000)
                     worker  (background jobs: email, workflows, webhooks, AI runs)
                     mongo 7.0 (one-member replica set, data in a Docker volume)
                     migrate (creates collections and indexes on every start, then exits)
```

Only Caddy is reachable from outside (ports 80 and 443). MongoDB, the API, the worker and the web server listen
on Docker's internal network only. All app containers run as a non-root user with a read-only filesystem and no
Linux capabilities.

| File in `deploy/` | What it is |
|---|---|
| `docker-compose.prod.yml` | The whole stack |
| `Caddyfile` | Reverse proxy and HTTPS |
| `.env.example` | Domain, passwords and keys. `scripts/generate-secrets.sh` turns it into `.env` (and writes `mongo/keyfile`) |
| `sampforce.env.example` | Every optional application setting, with its default. Becomes `sampforce.env` |
| `mongo/init-sampforce.js`, `mongo/start.sh`, `mongo/healthcheck.sh` | Create the database users on first start, start MongoDB as a replica set with a key file, and start the set |
| `scripts/generate-secrets.sh` | Creates `.env` with random passwords and keys |
| `scripts/create-operator.sh` | Creates an operator-console (super admin) login, or resets its password |
| `scripts/operators.sh` | Lists operator logins; disables, re-enables or changes the role of one |
| `scripts/console-key.sh` | Prints a one-time server key: set up the Console's first Super Admin, or reset a password without email, on the sign-in page |
| `scripts/backup.sh`, `scripts/restore.sh` | Database backup, restore and switch-over |
| `scripts/update.sh` | Backup, pull new code, rebuild, set up the database, restart |
| `scripts/rebuild.sh` | Pull, then rebuild and restart safely on any server: one image at a time, swap added if memory is short, works with your own compose file too |
| `scripts/smoke-test.sh` | Checks the running install from the outside |

## 1. The server

**Size.** 4 vCPU, 8 GB RAM, 40 GB SSD is comfortable for a few hundred users. 2 vCPU and 4 GB RAM runs it, but
building each image needs 2 to 3 GB of memory on top of what is already running. `scripts/install.sh`,
`scripts/update.sh` and `scripts/rebuild.sh` build one image at a time and add swap on their own when memory + swap
is under 6 GB (step 2 shows how to add it by hand).

**You need before you start:**

- A server with a public IP address and SSH access as a user with `sudo`.
- A domain name, for example `crm.yourcompany.com`. Create a DNS **A record** pointing it at the server's IP
  (and an AAAA record if the server has IPv6). Check with `dig +short crm.yourcompany.com`.
- Ports 80 and 443 open to the internet in your cloud provider's firewall or security group. Caddy needs port 80
  to obtain the certificate.
- An email address for Let's Encrypt certificate notices.

## 2. Prepare Ubuntu

```bash
sudo apt-get update && sudo apt-get -y upgrade
sudo apt-get install -y ca-certificates curl git openssl unattended-upgrades ufw
sudo dpkg-reconfigure -plow unattended-upgrades     # automatic security updates (answer Yes)

# Firewall: SSH, HTTP, HTTPS only.
sudo ufw allow OpenSSH
sudo ufw allow 80/tcp
sudo ufw allow 443/tcp
sudo ufw allow 443/udp
sudo ufw --force enable
```

Only if the server has less than 8 GB of RAM, add swap:

```bash
sudo fallocate -l 4G /swapfile && sudo chmod 600 /swapfile
sudo mkswap /swapfile && sudo swapon /swapfile
echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab
```

## 3. Install Docker

Docker's own packages (not the `docker.io` package from Ubuntu, which lacks the Compose plugin):

```bash
sudo install -m 0755 -d /etc/apt/keyrings
sudo curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] \
  https://download.docker.com/linux/ubuntu $(. /etc/os-release && echo "$VERSION_CODENAME") stable" \
  | sudo tee /etc/apt/sources.list.d/docker.list > /dev/null
sudo apt-get update
sudo apt-get install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
sudo usermod -aG docker "$USER"     # then log out and back in, so docker works without sudo
docker compose version              # should print v2.20 or newer
```

On Debian, replace `ubuntu` with `debian` in both URLs.

## 4. Get the code onto the server

Either clone the repository (if it has been made private, use a GitHub deploy key or a personal access token with read access):

```bash
sudo mkdir -p /opt/sampforce && sudo chown "$USER" /opt/sampforce
git clone https://github.com/kunalsharma-ai/sampledge_dealflow.git /opt/sampforce
```

or copy the release zip from your computer and unpack it:

```bash
scp sampforce-selfhost.zip you@your-server:/tmp/
ssh you@your-server 'sudo mkdir -p /opt/sampforce && sudo chown "$USER" /opt/sampforce && cd /opt/sampforce && unzip -q /tmp/sampforce-selfhost.zip'
```

Everything below runs in `/opt/sampforce/deploy`.

## 5. Configure

**Shortcut:** `scripts/install.sh crm.yourcompany.com you@yourcompany.com "Your Name"` does steps 5 to 8 in one go
(generates the secrets, builds, starts, runs the smoke test and creates your super admin login). The steps below
are what it runs, for when you want to do them one by one.

```bash
cd /opt/sampforce/deploy
scripts/generate-secrets.sh crm.yourcompany.com you@yourcompany.com
```

This writes `.env` with the domain and the database passwords, all random, and `sampforce.env` (optional limits,
all defaults). Nobody types a secret. Save `.env` and `mongo/keyfile` in your password manager.

**What lives where (ADR 0059):**

| Where | What | Why |
|---|---|---|
| `.env` | Database passwords, `DOMAIN`, `ACME_EMAIL` | The database passwords are needed to reach the database at all. Caddy needs `DOMAIN` for the certificate before the app starts |
| The database | Every API key and integration setting (Anthropic, SMTP, Stripe, Razorpay, Google, Microsoft, DocuSign, Apollo, Hunter, Deepgram, Zapier), plan and checkout settings, `ENCRYPTION_KEY` and the session signing secrets | API keys are entered in the operator console in step 8 and encrypted with `ENCRYPTION_KEY`. The API creates `ENCRYPTION_KEY` and the signing secrets on its first start |

Because the encryption key is kept in the database next to what it encrypts, **a database backup can open every
stored API key**. Keep backup files as private as the keys themselves (encrypted storage, limited access). In
return, a backup restores on any server without a separate key.

Do not put API keys in any file. A production server ignores them there: on an older install, a key still found in
`sampforce.env` is copied into the database once at start-up, then ignored, and the console shows it as copied
from the server's settings file. You can then delete it from the file.

## 6. Build and start

```bash
scripts/rebuild.sh --no-pull
```

This builds the images one at a time (adding swap first if the server is short of memory), starts everything, waits
until every container is healthy and runs the smoke test. The first build takes 10 to 30 minutes.

Avoid `docker compose -f docker-compose.prod.yml up -d --build` on a server with less than 8 GB of RAM: it builds
the API and the web app at the same time, and together they run out of memory (`JavaScript heap out of memory`,
`Killed` or `SIGABRT` in the build log). On the first start:

1. MongoDB 7.0 starts as a one-member replica set (transactions need one) and creates three users on the `sampforce`
   database: `sampforce_app` (what the API and worker use: it can read and write documents but not drop or change indexes), `sampforce_admin` (creates
   indexes) and `sampforce_backup` (MongoDB's backup role).
2. `migrate` creates the collections, the indexes and the plan catalogue, and exits. It runs again on every `up`;
   with nothing new to do it finishes in a few seconds.
3. The API, worker and web app start. Caddy waits for the web app to be healthy, then requests the certificate.

Follow progress with `docker compose -f docker-compose.prod.yml ps` and
`docker compose -f docker-compose.prod.yml logs -f`. Containers restart on their own after a reboot.

There is no demo data in production: the demo seed refuses to run with `NODE_ENV=production`. Your first workspace
is created by signing up (step 8).

## 7. Check it works

```bash
scripts/smoke-test.sh
```

It checks the HTTP to HTTPS redirect, the web app, the login and pricing pages, that the API reaches the
database, that metrics are not public, and that every container reports healthy. Workspace isolation is enforced
by SampForce's own database client, so there is no separate database check to run.

## 8. First logins

1. **Operator console (your team).** Create your Super Admin in the browser, like a WordPress install: open
   `https://crm.yourcompany.com/operator/login`. While the Console has no Super Admin the page shows **Set up the
   Console**: username, name, email and password. Then it shows eight **recovery codes**: download or copy them. You
   are signed in, and the setup screen closes for good. Do this straight after installing: until then whoever opens the
   page first would become Super Admin. (To limit that, set `CONSOLE_OPEN_SETUP_HOURS` in sampforce.env: after that many
   hours, setup also asks for a key from `scripts/console-key.sh`.)

   Then invite your team from **Operators** (each person gets a link and picks their own password). Add a second
   Super Admin so you are never locked out.

   **Forgot password.** On the sign-in page choose **Forgot your password?** and enter your username, one recovery code
   and a new password. New codes: **Account & security** > **Password recovery codes**. With email (SMTP) set up you can
   also get a link that works once, for 60 minutes; another Super Admin can send one from **Operators**. Last resort,
   with neither: run `scripts/console-key.sh` and choose **use a server key**. A reset signs out every open session;
   two-step verification is still asked for. `create-operator.sh` still works too.

   `scripts/operators.sh list` shows every login; `scripts/operators.sh disable <email>` signs someone out at once,
   `enable` brings them back and `role <email> ADMIN|SUPPORT` changes a role. The last active ADMIN cannot be
   disabled or demoted.
2. **Integrations.** In the console open **Providers**. Every integration is set up there: open **How to set up …**
   on a provider for the steps, a link to its console and the redirect or webhook URLs to copy into it, then
   **Add keys** and **Test connection**. Keys apply within 10 seconds, no restart. Add SMTP first so password-reset
   emails work. Online payments, price ids, the AI model and the pricing page are under **Plans and online
   checkout** and **Anthropic**. For Stripe, Razorpay and DocuSign the card also shows when a signed webhook
   has arrived. The bottom of the page lists the few settings that stay in the `.env` file, and why.
3. **Bank details.** Console **Settings**: the payment instructions printed on offline invoices.
4. **First workspace.** Open `https://crm.yourcompany.com/signup` and create your company's workspace. Turn on
   two-step verification under your account, sign out and back in.

## 9. Backups

```bash
scripts/backup.sh
```

writes `backups/sampforce-<time>.archive.gz` (a compressed `mongodump`) with a `.sha256` checksum and a `.json` manifest, and deletes backups older
than `BACKUP_KEEP_DAYS` (14). It runs while SampForce is in use.

**Every day at 02:30** (crontab -e as your user):

```
30 2 * * * /opt/sampforce/deploy/scripts/backup.sh >> /opt/sampforce/deploy/backups/backup.log 2>&1
```

**Copy backups off the server.** A backup on the same disk does not survive losing the server. For example to
another machine with rsync, or to S3/Backblaze/Google Drive with [rclone](https://rclone.org):

```
45 2 * * * rsync -a /opt/sampforce/deploy/backups/ backup-user@backup-host:/srv/sampforce-backups/
```

Keep `.env` and `mongo/keyfile` in your password manager. The backups themselves contain the encryption key for every
stored API key (ADR 0059), so copy them only to storage that is private and encrypted.

**Restore.** Test this once after installing, and record the time it takes:

```bash
scripts/restore.sh backups/sampforce-20261102T023000Z.archive.gz            # restores into a new database and verifies it
scripts/restore.sh backups/sampforce-20261102T023000Z.archive.gz --switch   # same, then makes it the live database
```

The first form leaves the live database alone. `--switch` asks you to type `SWITCH`, stops the app for a few
seconds, sets `SAMPFORCE_DB` in `.env` to the restored database (`sampforce_restore_<time>`) and starts the app
on it. MongoDB cannot rename a database, so the old live database is kept under its own name, not deleted; the
script prints the command to drop it once you are sure. Anything entered after the backup was taken is no longer
live (it is still in the old database).
To restore onto a new server: do steps 1 to 6 with the **same `.env`** (copied from your password manager), copy
the backup into `deploy/backups/`, then run the `--switch` form. See also
[docs/runbooks/database-restore.md](../docs/runbooks/database-restore.md).

This is a nightly logical backup: at worst you lose the day's changes since the last one. If you need
point-in-time recovery, use a managed MongoDB with continuous backups (such as Atlas) and point the app at it
(ask for that variant).

## 10. Updating

```bash
scripts/update.sh              # git checkout: backup, git pull, rebuild, migrate, restart, smoke test
scripts/update.sh --no-pull    # after unpacking a new release zip over /opt/sampforce
scripts/rebuild.sh             # the same without the backup; also for a server started from its own compose file
```

Both find the compose file SampForce is running from, even one of your own with another project name, and rebuild
and restart those containers. To pick the file by hand: `SAMPFORCE_COMPOSE_FILE=/path/to/compose.yml scripts/rebuild.sh`.

Database set-up runs before the new API starts. If it fails, `up` stops and the running containers keep serving; read
`docker compose -f docker-compose.prod.yml logs migrate`.

## 11. Day to day

| Task | Command (in `/opt/sampforce/deploy`) |
|---|---|
| Status | `docker compose -f docker-compose.prod.yml ps` |
| Logs | `docker compose -f docker-compose.prod.yml logs -f --tail=100 api worker` |
| Restart one service | `docker compose -f docker-compose.prod.yml restart api` |
| Apply a changed `sampforce.env` | `docker compose -f docker-compose.prod.yml up -d` |
| Stop everything | `docker compose -f docker-compose.prod.yml down` (data volumes are kept) |
| Database shell | `docker compose -f docker-compose.prod.yml exec mongo bash -c 'mongosh -u root -p "$MONGO_INITDB_ROOT_PASSWORD" --authenticationDatabase admin'`, then `use sampforce` |
| Disk use | `docker system df` and `du -sh backups` |

Logs are capped at 50 MB per container. Never run `docker compose down -v`: `-v` deletes the database volume.

**Rotating `ENCRYPTION_KEY`**: `scripts/rotate-encryption-key.sh`. It stores a new key in the database, re-seals
every stored secret with it, restarts the API and the worker, and forgets the old key. Nobody is signed out.
**Rotating the session signing secrets**: `scripts/rotate-signing-secrets.sh` (everyone's session refreshes once;
operators sign in again).

**Changing a database password**: the users are created once, from `.env` on the first start, so editing `.env`
alone breaks the connection. Change both:

```bash
docker compose -f docker-compose.prod.yml exec mongo bash -c 'mongosh -u root -p "$MONGO_INITDB_ROOT_PASSWORD" --authenticationDatabase admin --quiet --eval "db.getSiblingDB(\"admin\").changeUserPassword(\"sampforce_app\", \"new-hex-password\")"'
# set SAMPFORCE_APP_PASSWORD=new-hex-password in .env, then:
docker compose -f docker-compose.prod.yml up -d
```

The users live in the `admin` database. The same works for `sampforce_admin` and `sampforce_backup`.

Use letters and digits only (for example `openssl rand -hex 32`), because the password goes into a URL.

### Memory and CPU

What uses memory on a running server, measured with the same load replayed for 25 minutes (December 2026):

| Container | Typical | Why |
|---|---|---|
| `mongo` | up to `MONGO_CACHE_GB` + about 0.3 GB | MongoDB keeps recently read data in its cache and does not give it back. Without a cap the cache grows to half the server's memory minus 1 GB, which looks like a leak. Capped at 1 GB by default |
| `api`, `worker` | 300 to 450 MB each | The image uses the jemalloc memory allocator. Before, each process kept 400 to 500 MB of memory it had already freed and climbed to 750 to 850 MB |
| Chromium inside `api` or `worker` | about 600 MB while it runs | Company auto-fill opens JavaScript sites in it; it closes after a minute without work |
| `web`, `caddy` | 100 to 300 MB | |

The caps are set in `.env` (see `.env.example`): `MONGO_CACHE_GB`, `MONGO_MEMORY_LIMIT`, `API_MEMORY_LIMIT`,
`WORKER_MEMORY_LIMIT`, `WEB_MEMORY_LIMIT`, `NODE_HEAP_MB`, `WEB_NODE_HEAP_MB`. The defaults suit 8 GB or more. On a
4 GB server use `MONGO_CACHE_GB=0.5`, `MONGO_MEMORY_LIMIT=1g`, `API_MEMORY_LIMIT=1g`, `WORKER_MEMORY_LIMIT=1g`.
A container that reaches its limit is restarted by Docker (`docker compose ps` shows the restart). Raise the limit
of a container that keeps restarting, or give the server more memory.

Check: `docker stats --no-stream`. A container's memory that keeps rising for days after these caps is worth a
report, with `docker stats` taken a day apart.

CPU when nobody is using SampForce is small: the worker checks its queues every 2 seconds while there is work and
slows to every 10 seconds when there is none (`WORKER_IDLE_POLL_MS` in `sampforce.env`), and MongoDB's health check
runs every 30 seconds.

## 12. Troubleshooting

| Symptom | Likely cause and fix |
|---|---|
| Browser shows a certificate error, Caddy logs `challenge failed` | DNS does not point at this server yet, or port 80 is blocked by the cloud firewall. Fix it; Caddy retries on its own |
| `api` keeps restarting, logs `Invalid API environment configuration` | A value in `sampforce.env` is malformed or empty. Comment the line out instead of leaving `KEY=` |
| `migrate` exited with an error | `docker compose -f docker-compose.prod.yml logs migrate`. The previous version keeps serving |
| A container keeps restarting and `docker inspect <name> --format '{{.State.OOMKilled}}'` says `true` | It reached its memory limit. Raise that container's limit in `.env` (Memory, section 11) and run `docker compose -f docker-compose.prod.yml up -d` |
| Build stops with `Killed`, `JavaScript heap out of memory` or `SIGABRT`, often after `Checking validity of types` | Two causes, both handled by `scripts/rebuild.sh`. (1) The code on the server is older than the build fix (the web build log shows `pnpm --filter @dealflow/web... build` instead of `build:image`): `git pull`. (2) Images built at the same time with `up -d --build` on a small server: build one at a time with `scripts/rebuild.sh`, which also adds swap |
| "Too many redirects", or sign-in goes straight back to the login page | A proxy in front of SampForce sends plain HTTP on to Caddy (which redirects to HTTPS, forever), or does not pass `X-Forwarded-Proto: https`, so the secure sign-in cookies are dropped. With your own nginx, follow "Behind your own nginx" below; with Cloudflare, set SSL/TLS to **Full (strict)**, never Flexible. Then clear the site's cookies in the browser once |
| `413 Request Entity Too Large` when sending an email with attachments or importing a file | Your own nginx allows 1 MB by default: `client_max_body_size 110m;` (already in `nginx/sampforce.conf`) |
| `Authentication failed` in the api, worker or migrate logs | `.env` was regenerated after the first start. Restore the original `.env`, or change the user's password (above) |
| `mongo` stays unhealthy, logs mention the key file | `mongo/keyfile` is missing or was changed. Restore it with `.env`; `scripts/generate-secrets.sh` writes it only once |
| Password-reset emails do not arrive | Add SMTP in the operator console under Providers and press Test connection |
| A connection test says `ENETUNREACH` or `no IPv6 route` | Docker gives containers no IPv6 by default, so an address like `http://[2406:…]:11434/v1` cannot be reached from SampForce even though it works from your laptop. Use the server's IPv4 address or a host name with an IPv4 record, or start SampForce with IPv6: `docker compose -f docker-compose.prod.yml -f docker-compose.ipv6.yml up -d` (Docker 27 or newer, and the server itself must have IPv6) |
| A connection test says `ECONNREFUSED` for Ollama | Ollama listens only on 127.0.0.1 unless told otherwise. On the Ollama machine: `sudo systemctl edit ollama`, add `[Service]` and `Environment="OLLAMA_HOST=0.0.0.0:11434"`, then `sudo systemctl restart ollama`. Keep port 11434 closed to the internet and open only to the SampForce server |
| Ollama runs on the SampForce server itself | Enter `http://host.docker.internal:11434/v1` (not `localhost`, which inside a container is the container). Ollama must listen on 0.0.0.0 as above, and `sudo ufw allow from 172.16.0.0/12 to any port 11434` lets the containers in |
| A workspace's own AI or email server says "is a private or internal address" | Workspace admins can add their own AI server or SMTP server under Integrations > Your own servers. Private addresses (10.x, 192.168.x, a LAN IPv6 range, localhost) work only after you approve them in the operator console > Providers > Workspace servers, for example `192.168.1.20` or `2406:b400::/32` |
| The email test says `ETIMEDOUT` or `Greeting never received` | The cloud provider blocks outgoing email ports on new servers (common for 25, often 465 and 587 too). Check from the server: `nc -vz smtp.yourprovider.com 587`. Ask the provider to unblock it, or use port 2525 if your email service offers it |
| Team chat says "Live (compatibility mode)" | Chat works, but a gateway in front of SampForce (your own nginx, for example) does not pass WebSockets on, so the browser checks for news with held requests instead. To get the faster WebSocket, add these lines to the nginx `location` that serves SampForce (both `/api/` and `/` if you split them): `proxy_http_version 1.1;`, `proxy_set_header Upgrade $http_upgrade;`, `proxy_set_header Connection $connection_upgrade;`, `proxy_read_timeout 3600s;`, and once in the `http` block `map $http_upgrade $connection_upgrade { default upgrade; '' close; }`. Then `nginx -s reload`. The bundled Caddy needs nothing |
| Team chat stays on "Connecting…" | The gateway refuses or rewrites requests to `/api/v1/chat/`. Check that the site's address (with `https://`) is in `WEB_ORIGINS`: chat refuses pages from any other address |

## Behind your own nginx

Use this only when nginx (or another proxy) on the server already owns ports 80 and 443. Otherwise the bundled Caddy
does everything, including the certificate.

1. Add `COMPOSE_EXTRA_FILE=docker-compose.behind-nginx.yml` to `deploy/.env`. Every script then turns Caddy off
   and publishes the API on `127.0.0.1:4000` and the web app on `127.0.0.1:3000`, reachable from this server only.
2. Copy `nginx/sampforce.conf` to `/etc/nginx/sites-available/`, replace `crm.example.com`, get a certificate
   (`sudo certbot --nginx -d crm.example.com`), enable the site and `sudo nginx -t && sudo systemctl reload nginx`.
3. `scripts/rebuild.sh --no-pull` (or `docker compose -f docker-compose.prod.yml -f docker-compose.behind-nginx.yml up -d`).

The file explains each setting. The ones that matter most: `X-Forwarded-Proto https` (without it sign-in loops),
the WebSocket `Upgrade` headers (live chat), `client_max_body_size 110m` (attachments and 100 MB documents) and never pointing nginx at
Caddy's port 80 (a redirect loop).

## 13. What has and has not been tested

Last full run 6 December 2026, in a sandbox, from this folder:

- `scripts/install.sh` on empty volumes: images built one at a time, every container healthy (SearXNG included),
  smoke test passed, super admin created; then in a browser through Caddy over HTTPS: sign-up, sign-in and sign-out,
  ten main pages, creating a company, team chat live over its WebSocket, and the operator console;
- `scripts/update.sh --no-pull`: backup written, images rebuilt, API, worker and web restarted on the new images,
  data kept, smoke test passed;
- behind nginx (`docker-compose.behind-nginx.yml` + `nginx/sampforce.conf`): the same browser checks, live chat,
  and a 5 MB request passing the size limit;
- `scripts/rebuild.sh` on a server started from its own compose file (project `sampforce`, an nginx container
  `samp-force` in front): it found that file, rebuilt and restarted those containers, and reloaded nginx;
- swap being added when memory + swap is short, and the stop with clear steps when the code is older than the fix.

Earlier runs (10 November 2026, installed from `sampforce-selfhost.zip` as a non-root user) also covered:

- a fresh start from empty volumes, with every container healthy under the hardened settings;
- HTTPS through Caddy (with a local certificate, because a sandbox cannot get a Let's Encrypt one) and the HTTP to
  HTTPS redirect;
- sign-up, companies, contacts, leads, deals (create, move, edit, delete), tasks, activities, search, a report,
  the dashboard and the insights views;
- operator creation and console sign-in, and saving a provider key in the console (it still opened after a restore);
- a backup as a non-root user, and a restore with `--switch` (data and logins came back as of the backup; later
  data stayed in the old database);
- the password change above, and that `sampforce_app` cannot drop indexes, collections or the database;
- a full `down` / `up` keeping all data.

Not tested: a real Let's Encrypt certificate, a real Ubuntu VM, the `apt-get` step inside the images (the
sandbox cannot reach Debian mirrors, so the images were built there without it) and building on a real 4 GB server (the build's memory was measured at about 2.5 GB per image). Treat your first install as the acceptance test and run
`scripts/smoke-test.sh` and a restore drill on it.
