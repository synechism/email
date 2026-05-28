# Deploying to a Linux VM

This guide is written so a Claude Code instance on the VM (or a human at the keyboard) can stand the app up from a fresh checkout. The end state: the app is reachable at `http://<VM_IP>:3000`, runs under PM2 in cluster mode with 2 workers, and webhooks from Unipile reach it via a cloudflared tunnel.

> **For Claude running this on the VM:** treat every "PAUSE — needs human" line as a stop point. Don't fabricate secrets, IPs, or URLs — ask the user.

## 0. Prerequisites on the VM

Check each, install if missing.

```bash
node --version            # need v20+
npm --version
docker --version
docker compose version    # note: "docker compose" (v2), not "docker-compose"
git --version
pm2 --version             # if missing: `sudo npm install -g pm2`  (or use `npx pm2` everywhere)
cloudflared --version     # https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/downloads/
openssl version           # used to generate secrets
```

On Ubuntu: `apt install -y nodejs npm docker.io docker-compose-v2 git openssl` then `npm i -g pm2`. cloudflared has a `.deb` installer at the Cloudflare URL above.

## 1. Clone the repo

```bash
git clone <github-url> mailbox-poc
cd mailbox-poc
npm ci
```

## 2. Boot Postgres

The included `docker-compose.yml` brings up Postgres 16 on `localhost:5432` with a named volume so data survives container restarts.

```bash
docker compose up -d postgres
until docker exec email_postgres pg_isready -U postgres >/dev/null 2>&1; do sleep 1; done
echo "postgres ready"
```

## 3. Configure `.env.local`

**PAUSE — needs human:** you need the Unipile API key + DSN from Tom (or from `.env.local` on the local Mac if you already have them there). The values below are *placeholders*; everything in `<…>` must be filled in.

Find the VM's external IP that users will hit. If the VM is behind a load balancer or a public hostname, use that instead.

```bash
VM_IP=<the IP or hostname users will reach this VM at, e.g. 203.0.113.42 or vm.internal.example.com>
```

Create `.env.local`. Secrets are generated fresh per deploy.

```bash
cat > .env.local <<EOF
# Postgres in the Docker compose service
DATABASE_URL=postgres://postgres:postgres@localhost:5432/email

# better-auth — must be stable across PM2 restarts so session cookies stay valid
BETTER_AUTH_SECRET=$(openssl rand -hex 32)
BETTER_AUTH_URL=http://${VM_IP}:3000

# Where the app lives (used for OAuth redirect URLs the browser hits)
NEXT_PUBLIC_APP_URL=http://${VM_IP}:3000

# Unipile — same values used locally
UNIPILE_API_KEY=<paste from Tom>
UNIPILE_DSN=https://api44.unipile.com:17407

# Filled in at step 5 after cloudflared prints its tunnel URL
UNIPILE_PUBLIC_URL=

# Shared bearer for the agent / cron path; save this somewhere safe
AGENT_SHARED_SECRET=$(openssl rand -hex 32)
EOF

echo "Generated AGENT_SHARED_SECRET (save this, you'll need it to call /api/agent/sync-all):"
grep AGENT_SHARED_SECRET .env.local
```

## 4. Apply the schema

```bash
npm run db:push
```

If it prompts about destructive changes, double-check before answering — this should be a fresh DB so it'll just create tables.

## 5. Bring up the cloudflared tunnel

Start cloudflared **alone first** so we can read its URL and write it back to `.env.local` before Next.js starts.

```bash
pm2 start ecosystem.config.cjs --only cloudflared
sleep 3
pm2 logs cloudflared --lines 50 --nostream | grep -oE 'https://[a-z0-9-]+\.trycloudflare\.com' | head -1
```

Copy that URL. Then:

```bash
TUNNEL_URL=<paste the https://*.trycloudflare.com URL>
# write it into .env.local
sed -i "s|^UNIPILE_PUBLIC_URL=.*|UNIPILE_PUBLIC_URL=${TUNNEL_URL}|" .env.local
grep UNIPILE_PUBLIC_URL .env.local   # sanity check
```

## 6. Build for production

```bash
npm run build
```

Expect "Compiled successfully" plus a routes table at the end. ~30s on a small VM.

## 7. Start the Next.js app under PM2 (cluster, 2 instances)

```bash
pm2 start ecosystem.config.cjs --only mailbox-poc
pm2 status
```

You should see two `mailbox-poc` rows (id 0 and 1) both `online` plus the `cloudflared` row. Logs:

```bash
pm2 logs mailbox-poc --lines 20 --nostream
```

Look for `Ready in NNNms` on both workers.

## 8. Verify

From the VM:

```bash
curl -s -o /dev/null -w 'local: HTTP %{http_code}\n' http://localhost:3000
curl -s -o /dev/null -w 'tunnel: HTTP %{http_code}\n' "$TUNNEL_URL"
```

From another machine (your laptop):

```bash
curl -s -o /dev/null -w '%{http_code}\n' http://<VM_IP>:3000
```

All three should be `200`. If the laptop one fails:
- Check VM firewall (`sudo ufw status` then `sudo ufw allow 3000/tcp`).
- Check cloud-provider security group / inbound rules.
- Confirm `next start` is bound to `0.0.0.0`: `ss -tlnp | grep 3000` should show `0.0.0.0:3000`, not `127.0.0.1:3000`.

Open `http://<VM_IP>:3000` in a browser. Sign up, click Connect Gmail. Watch `pm2 logs mailbox-poc` — you should see `[unipile/webhook] account event` and `[unipile/webhook] backfilled N emails`.

Finally test the agent path:

```bash
curl -X POST -H "Authorization: Bearer $(grep AGENT_SHARED_SECRET .env.local | cut -d= -f2)" \
  http://localhost:3000/api/agent/sync-all
```

Should return `{ "results": [{ "count": N, ... }] }`.

## 9. Survive reboots

```bash
pm2 startup           # follow the printed instructions (it'll print a sudo command for you)
pm2 save              # snapshots the current process list
```

After reboot, PM2 brings both apps back up automatically.

## Daily ops cheat sheet

```bash
pm2 status                          # quick health
pm2 logs mailbox-poc                # tail app logs
pm2 logs cloudflared                # tail tunnel logs
pm2 restart mailbox-poc             # restart all workers (rolling)
pm2 reload mailbox-poc              # zero-downtime reload across cluster
pm2 stop mailbox-poc                # stop without removing
pm2 delete mailbox-poc              # stop + remove from PM2's list
pm2 monit                           # live CPU/mem per worker
```

## If the cloudflared tunnel URL rotates

Quick tunnels rotate on every restart. Existing connected mailboxes have webhooks registered at the **old** URL, so real-time delivery will silently stop. To recover:

```bash
# 1. read the new URL
pm2 logs cloudflared --lines 30 --nostream | grep -oE 'https://[a-z0-9-]+\.trycloudflare\.com' | head -1
# 2. write it to .env.local
sed -i "s|^UNIPILE_PUBLIC_URL=.*|UNIPILE_PUBLIC_URL=https://NEW.trycloudflare.com|" .env.local
# 3. restart so Next.js picks it up
pm2 restart mailbox-poc
# 4. reconnect each mailbox in the UI, OR re-register webhooks via the script (TODO if this becomes routine)
```

For sustained operation, swap the quick tunnel for a named cloudflared tunnel (free, requires a Cloudflare account + a DNS record). Then the URL stays put across restarts.

## Common gotchas

- **`pm2 start` from the wrong cwd** — the ecosystem file sets `cwd: __dirname`, but PM2 must be invoked from the repo root. Always `cd mailbox-poc` first.
- **`next start` says "Could not find a production build"** — you skipped step 6 (`npm run build`).
- **Cookies don't stick / sign-in fails immediately** — `BETTER_AUTH_URL` doesn't match the actual origin the browser is hitting. If users go to `http://203.0.113.42:3000` but `BETTER_AUTH_URL=http://localhost:3000`, the cookie domain mismatches.
- **`pm2 logs` shows ECONNREFUSED to Postgres** — the Docker container died. `docker compose up -d postgres` and `pm2 restart mailbox-poc`.
- **Two workers, weird state** — better-auth and our schema are stateless on the app side (sessions live in Postgres), so cluster mode is safe. If anything looks odd, `pm2 reload mailbox-poc` does a zero-downtime restart.
