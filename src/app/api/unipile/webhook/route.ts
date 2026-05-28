import { NextRequest, NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { connectedMailbox } from "@/db/schema";
import { getAccount, registerMailWebhook } from "@/lib/unipile";
import { backfillMailbox } from "@/lib/email-sync";

// Unipile POSTs here after a hosted-auth flow completes.
// Shape: { status: "CREATION_SUCCESS" | "RECONNECTED" | "CREDENTIALS" | ..., account_id, name }
//   - `name` is the value we passed when creating the link (our better-auth user id)
//   - `account_id` is the Unipile-side handle for the connected mailbox
// Must return 200 within 30s or Unipile retries up to 5 times — do the heavy
// work (backfill, webhook register) in the background.

export async function POST(req: NextRequest) {
  const payload = (await req.json().catch(() => null)) as {
    status?: string;
    account_id?: string;
    name?: string;
  } | null;

  console.log("[unipile/webhook] account event", payload);

  if (!payload?.account_id || !payload?.name) {
    return NextResponse.json({ error: "invalid payload" }, { status: 400 });
  }

  // 1) Fetch account details so we can label the mailbox.
  let provider = "UNKNOWN";
  let emailAddress: string | null = null;
  try {
    const acct = await getAccount(payload.account_id);
    provider = acct.type ?? "UNKNOWN";
    emailAddress =
      acct.connection_params?.mail?.email ??
      acct.connection_params?.mail?.username ??
      acct.name ??
      null;
  } catch (err) {
    console.warn("[unipile/webhook] getAccount failed", err);
  }

  // 2) Upsert the mailbox row.
  const [mailbox] = await db
    .insert(connectedMailbox)
    .values({
      userId: payload.name,
      unipileAccountId: payload.account_id,
      provider,
      emailAddress,
      status: payload.status ?? "CONNECTED",
    })
    .onConflictDoUpdate({
      target: connectedMailbox.unipileAccountId,
      set: {
        provider,
        emailAddress,
        status: payload.status ?? "CONNECTED",
        updatedAt: new Date(),
      },
    })
    .returning();

  // 3) Kick off background work without blocking the webhook ack.
  if (payload.status === "CREATION_SUCCESS") {
    runBackfillAndRegisterWebhook(mailbox.id, payload.account_id).catch((err) =>
      console.error("[unipile/webhook] background work failed", err),
    );
  }

  return NextResponse.json({ ok: true });
}

async function runBackfillAndRegisterWebhook(
  mailboxId: string,
  unipileAccountId: string,
) {
  // Backfill recent emails into Postgres.
  try {
    const n = await backfillMailbox({
      mailboxId,
      unipileAccountId,
      pages: 2,
      pageSize: 50,
    });
    console.log(`[unipile/webhook] backfilled ${n} emails for ${unipileAccountId}`);
  } catch (err) {
    console.error("[unipile/webhook] backfill failed", err);
  }

  // Register a Unipile webhook for new emails on this account.
  const publicBaseUrl = process.env.UNIPILE_PUBLIC_URL;
  if (!publicBaseUrl) {
    console.warn(
      "[unipile/webhook] UNIPILE_PUBLIC_URL not set — skipping mail-webhook register",
    );
    return;
  }
  try {
    const wh = await registerMailWebhook({
      publicBaseUrl,
      accountId: unipileAccountId,
    });
    await db
      .update(connectedMailbox)
      .set({ mailWebhookId: wh.id })
      .where(eq(connectedMailbox.id, mailboxId));
    console.log(`[unipile/webhook] registered mail webhook ${wh.id}`);
  } catch (err) {
    console.error("[unipile/webhook] register mail webhook failed", err);
  }
}

export async function GET() {
  return NextResponse.json({ ok: true, hint: "POST here from Unipile" });
}
