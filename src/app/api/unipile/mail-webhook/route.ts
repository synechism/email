import { NextRequest, NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { connectedMailbox } from "@/db/schema";
import { upsertEmail } from "@/lib/email-sync";
import type { UnipileEmail } from "@/lib/unipile";

// Unipile mail-event webhook. The payload includes a full email object plus
// an "event" field ("mail_received", "mail_sent", "mail_moved"). NOTE: the
// webhook payload uses `email_id` (not `id`) as the key for the email.
//
// We persist incoming mail to Postgres so the AI agent — which never holds
// a user session — can read it from there.

type MailWebhookPayload = Omit<UnipileEmail, "id"> & {
  event?: "mail_received" | "mail_sent" | "mail_moved";
  email_id: string;
  account_id: string;
};

export async function POST(req: NextRequest) {
  const payload = (await req.json().catch(() => null)) as
    | MailWebhookPayload
    | null;

  if (!payload?.email_id || !payload?.account_id) {
    console.warn("[unipile/mail-webhook] invalid payload", payload);
    return NextResponse.json({ error: "invalid payload" }, { status: 400 });
  }

  console.log(
    `[unipile/mail-webhook] ${payload.event ?? "mail_received"} ${payload.email_id} for ${payload.account_id}`,
  );

  // Resolve which mailbox this belongs to in our DB.
  const [mailbox] = await db
    .select()
    .from(connectedMailbox)
    .where(eq(connectedMailbox.unipileAccountId, payload.account_id))
    .limit(1);

  if (!mailbox) {
    // Webhook fired but we don't know this account — probably stale.
    // Return 200 anyway so Unipile doesn't retry forever.
    console.warn(
      `[unipile/mail-webhook] no mailbox for ${payload.account_id}, ignoring`,
    );
    return NextResponse.json({ ok: true, ignored: true });
  }

  try {
    // Map email_id → id so it lines up with the rest of our pipeline.
    const emailObj: UnipileEmail = {
      ...payload,
      id: payload.email_id,
      object: "Email",
    };
    await upsertEmail(emailObj, mailbox.id);
  } catch (err) {
    console.error("[unipile/mail-webhook] upsert failed", err);
    // Return 200 anyway; we logged it. Retrying won't help if our DB is sick.
  }

  return NextResponse.json({ ok: true });
}

export async function GET() {
  return NextResponse.json({ ok: true, hint: "POST here from Unipile" });
}
