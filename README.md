# Mailbox POC — Unipile + Next.js + better-auth

One-day proof-of-concept built from Tom Zheng's hackathon-day brief and the follow-up engineering memo (2026-05-28). Can we let users authorize their Gmail/Outlook inboxes through Unipile, sync the content into Postgres, and have our AI procurement agent read from the DB — all without owning Google/Microsoft OAuth verification ourselves?

Short answer: yes.

## De-risk verdict

The original brief named two engineering uncertainties. Both resolved empirically, not just on paper.

### (a) Does the Unipile API actually work for accessing user Gmail accounts?
**Yes.** Connected a real Gmail (`abhi.siripurapu1@gmail.com`) end-to-end:

- Hosted OAuth wizard completed in one redirect — no Google Cloud Project required, we used Unipile's default OAuth credentials.
- `GET /api/v1/emails` returned **103 real messages** spanning a week (Venmo, LinkedIn, Forbes, Substack, OpenTable, etc. — actual inbox content with body text).
- `mail_received` webhook delivers full message bodies in real time. Verified by sending fresh test emails ("Testing POC", "One more time", "Work this time?") from another account and watching them land in Postgres within ~2–5 seconds.

Two undocumented response shapes tripped me up (`email_id` vs `id` in webhook payload; `webhook_id` vs `id` in create-webhook response) — both reverse-engineered from live calls and fixed in `src/lib/unipile.ts`. Flagging for production code review but not blockers.

### (b) Can a Next.js app (DB) persist authentication to the mailbox?
**Yes — and it's simpler than I expected, because we don't actually persist tokens.**

The OAuth refresh tokens stay at Unipile. Our Postgres just stores a stable `unipile_account_id` string (~25 chars) per mailbox, linked to our `user.id`. So "persistence" reduces to "do we still have the row after sign-out?" — which is just normal Postgres + better-auth session handling.

Empirically verified:
- Signed up via better-auth (email/password).
- Connected Gmail.
- **Signed out** (session cookie cleared, `connected_mailbox` row untouched).
- **Signed back in** — mailbox still attached, all 103 emails still readable, no re-auth screen.

This is also why the AI agent path works: it queries Postgres directly with no user session — same data, different caller.

## Stack

| Layer | Choice |
|---|---|
| Framework | Next.js 16 (App Router, TypeScript) |
| Database | Postgres 16 (docker-compose) |
| ORM | Drizzle |
| Auth | better-auth (email/password) |
| Mailbox API | Unipile REST API (hosted auth + webhooks) |
| Webhook tunnel (dev) | cloudflared quick tunnel |

---

## Memo questions, answered

### 1. Where does the authorization token live?
**At Unipile. We never see Google/Microsoft OAuth tokens.** After the user finishes the hosted-auth flow, Unipile POSTs `{ status, account_id, name }` to our `notify_url`. We store `account_id` in the `connected_mailbox` table — that's it. Every subsequent Unipile API call uses our app-wide `X-API-KEY` + the per-mailbox `account_id`.

Verified empirically: I signed up, connected Gmail, signed out, signed back in. Mailbox still attached, emails still readable, no re-auth prompt. There are zero columns in our schema that hold OAuth secrets.

### 2. Token expiration and re-authorization frequency
**Unipile auto-refreshes OAuth tokens under the hood.** An account moves to status `CREDENTIALS` when manual reconnect is required — we surface that field on the dashboard. Reconnect is the `type: "reconnect"` variant of the hosted-auth call (same endpoint, with `reconnect_account: <account_id>` instead of `providers`).

**Real expiration risk in this POC is Google's, not Unipile's.** We're using Unipile's default Google OAuth app, which means we're in Google's "testing mode" — Google itself caps refresh tokens at **7 days** and requires manual test-user allowlisting. That's a Google policy, not a Unipile bug, and the fix is going through Google verification (2–8 weeks per Tom's memo). For the POC's de-risk question this is fine; for production it's a planned dependency.

### 3. Can the agent read the mailbox without the user being online?
**Yes. Wired and tested.** `POST /api/agent/sync-all`, authenticated by a shared bearer secret (not a user cookie), iterates `connected_mailbox` and re-pulls from Unipile.

```bash
curl -X POST http://localhost:3000/api/agent/sync-all \
  -H "Authorization: Bearer $AGENT_SHARED_SECRET"
# → { results: [{ account: "...", count: N }, ...] }
```

More importantly: the agent's *normal* path doesn't need to call Unipile at all. It reads from the `email` table in Postgres, which is kept up to date by the webhook handler (real-time) and the cron-style sync endpoint (catch-up). The agent doesn't need a user session, ever.

### 4. Webhook vs polling — how do new emails get into the database?
**Both, by design.**

- **Real-time:** When a mailbox is created, our `/api/unipile/webhook` registers a `mail_received` webhook with Unipile pointing at `/api/unipile/mail-webhook`. Unipile pushes the **full email object** (subject, body HTML, body_plain, attendees, attachments) on every new message. We upsert into `email` keyed by Unipile's `email_id` so webhook + backfill stay idempotent. Verified live: send → ~2–5s → row in Postgres → dashboard updates (the UI polls `/api/mailbox/emails` every 5s while open).
- **Polling:** Initial backfill on connect (see §5) and `POST /api/agent/sync-all` for cron-style catch-up.
- **30-second ack budget:** The account-event handler does the backfill + webhook registration in `runBackfillAndRegisterWebhook()` *after* returning 200, so we never block Unipile's retry timer.

Two undocumented shapes tripped me up and are fixed in code:
- The `mail_received` payload uses `email_id`, not `id`.
- `POST /api/v1/webhooks` returns `{ object: "WebhookCreated", webhook_id }`, not `{ id }`.

### 5. Initial sync of historical emails
**Done.** On `CREATION_SUCCESS` we paginate `GET /api/v1/emails?account_id=…&limit=50` for 2 pages → up to 100 historical messages, then mark `connected_mailbox.backfill_at`. In my run: **103 emails** synced spanning 2026-05-20 → 2026-05-28 (a full week of real inbox).

Configurable in `src/lib/email-sync.ts:backfillMailbox` — bump `pages` for a deeper backfill. We dedupe by `email.id` (= Unipile email id) so re-running is safe.

### 6. Google / Microsoft OAuth stage-gating
**Using Unipile's default OAuth credentials, as Tom suggested.** No Google Cloud Project or Azure App Registration in this repo. Tradeoff acknowledged: 7-day Google refresh-token TTL while in testing mode; verification process (2–8 weeks) needed before production. Not a blocker for the POC's three de-risk questions.

### 7. Microsoft enterprise tenant Admin Consent
**Out of scope for this POC, called out explicitly.** Connect Outlook is wired symmetrically to Connect Gmail and should work for personal Microsoft accounts. Enterprise tenants will hit "Administrator approval required" until either (a) tenant admin grants tenant-wide consent during the OAuth flow, or (b) we become a Verified Microsoft Publisher. Per the memo, we test Gmail first.

---

## What you get when you run it

```
Sign up → Connect Gmail → hosted OAuth → land back on /dashboard
                                                ↓ (within ~5s)
                                  Unipile POSTs CREATION_SUCCESS
                                                ↓
                            backfill 100 emails into Postgres
                            register mail_received webhook
                                                ↓
                          dashboard polls /api/mailbox/emails
                                                ↓
                  Send a new email from any other account
                                                ↓ (within ~5s)
                Unipile POSTs full email to /api/unipile/mail-webhook
                                                ↓
                        upserted into email table
                                                ↓
                    dashboard auto-refreshes, new email appears
```

No user clicks anywhere in the last 4 steps.

## File map

```
src/
  app/
    page.tsx                      sign-in / sign-up landing (redirects if session)
    _components/auth-form.tsx     better-auth email+password form
    dashboard/
      page.tsx                    server component: mailboxes + email counts
      _client.tsx                 connect/disconnect/resync/show emails + 5s auto-refresh
    api/
      auth/[...all]/route.ts      better-auth catch-all
      mailbox/
        connect/route.ts          POST → Unipile hosted link → redirect
        disconnect/route.ts       POST → delete row from connected_mailbox
        emails/route.ts           GET  → reads from Postgres
        sync/route.ts             POST → on-demand backfill for one mailbox
      unipile/
        webhook/route.ts          account-lifecycle callback (CREATION_SUCCESS, etc.)
        mail-webhook/route.ts     mail_received callback (full email body in payload)
      agent/
        sync-all/route.ts         agent-bypass: sync all mailboxes with shared secret
  db/
    index.ts                      drizzle client (pooled, hot-reload safe)
    schema.ts                     user/session/account/verification + connected_mailbox + email
  lib/
    auth.ts                       better-auth config (drizzleAdapter + nextCookies)
    auth-client.ts                client helpers (signIn/signUp/signOut/useSession)
    unipile.ts                    REST wrapper: hosted link, accounts, list emails, webhook register
    email-sync.ts                 upsertEmail, backfillMailbox, backfillAllMailboxes
docker-compose.yml                postgres
drizzle.config.ts                 drizzle-kit config
```

## Run it (local dev)

```bash
# Prereqs: node 20+, Docker, cloudflared (or ngrok with authtoken)

cp .env.example .env.local        # fill in UNIPILE_API_KEY and UNIPILE_DSN
docker compose up -d postgres
npm install
npm run db:push                   # apply schema

npm run dev                       # http://localhost:3000

# In a second terminal, expose the app for Unipile webhooks:
cloudflared tunnel --url http://localhost:3000
# copy the printed https://*.trycloudflare.com into UNIPILE_PUBLIC_URL,
# then restart `npm run dev` so Next.js picks it up.
```

Then sign up at http://localhost:3000, click **Connect Gmail**, complete OAuth, and watch the dashboard.

## Deploy to a VM

See **[DEPLOY.md](./DEPLOY.md)** — step-by-step for `npm run build` + PM2 cluster mode (2 workers) + cloudflared, bound to `0.0.0.0` so the app is reachable at `http://<VM_IP>:3000`. The PM2 config lives in `ecosystem.config.cjs`.

## Manual test checklist

- [ ] Sign up creates a row in `user` and sets a session cookie.
- [ ] **Connect Gmail** redirects to `account.unipile.com/…`.
- [ ] After Google OAuth, you land at `/dashboard?connected=1`.
- [ ] Within ~5s the mailbox row shows `· N synced · backfilled HH:MM · webhook ✓`.
- [ ] Click **Show emails** — recent inbox messages render from Postgres.
- [ ] **Sign out → sign back in.** Mailbox still attached. ✅ de-risk #1, #2.
- [ ] Send yourself a new email from another account. It pops in within ~5s with no clicks. ✅ de-risk #4.
- [ ] **Agent path** from a fresh terminal:
      `curl -X POST -H "Authorization: Bearer dev-agent-secret-change-me" localhost:3000/api/agent/sync-all`
      Returns `{ results: [{ count: N, ... }] }`. ✅ de-risk #3.

## Known sharp edges

- **Google testing-mode 7-day TTL** — Google's limit, not ours. Reconnect flow is implemented in `lib/unipile.ts` but not yet wired into the dashboard as a one-click button.
- **Cloudflared quick-tunnel URL rotates** on every restart. Update `UNIPILE_PUBLIC_URL` and restart `npm run dev`. Existing mailbox webhooks at Unipile keep pointing at the old URL; for sustained dev, use a stable ngrok or named cloudflared tunnel.
- **Outlook enterprise tenants** hit "Administrator approval required". Test personal Gmail first.
- **Webhook registration shape is empirically reverse-engineered** from the live API (docs were ambiguous on the response shape). It's working but worth flagging if the API evolves.

## Out of scope (intentionally)

Production OAuth verification (Google + Microsoft), HTML email rendering, pagination, attachment downloads, send/reply, multi-user search. This is a read-only POC matching the procurement-agent use case.
