// Server-only: pulls emails from Unipile and upserts them into Postgres.
// This is what the AI agent path uses — there is no user-session requirement.

import { eq } from "drizzle-orm";
import { db } from "@/db";
import { connectedMailbox, email } from "@/db/schema";
import { listEmails, type UnipileEmail } from "@/lib/unipile";

function pickEmail(addr?: UnipileEmail["from_attendee"]): string | null {
  if (!addr) return null;
  return addr.identifier_type === "EMAIL_ADDRESS"
    ? (addr.identifier ?? null)
    : (addr.identifier ?? null);
}

function rowFromUnipile(
  e: UnipileEmail,
  mailboxId: string,
): typeof email.$inferInsert {
  return {
    id: e.id,
    mailboxId,
    unipileAccountId: e.account_id,
    threadId: e.thread_id ?? null,
    messageId: e.message_id ?? null,
    subject: e.subject ?? null,
    fromName: e.from_attendee?.display_name ?? null,
    fromEmail: pickEmail(e.from_attendee),
    toAttendees: e.to_attendees ?? null,
    ccAttendees: e.cc_attendees ?? null,
    bodyPlain: e.body_plain ?? null,
    bodyHtml: e.body ?? null,
    role: e.role ?? null,
    folders: e.folders ?? null,
    hasAttachments: Boolean(e.has_attachments),
    date: e.date ? new Date(e.date) : null,
    raw: e as unknown as Record<string, unknown>,
  };
}

export async function upsertEmail(e: UnipileEmail, mailboxId: string) {
  const row = rowFromUnipile(e, mailboxId);
  await db
    .insert(email)
    .values(row)
    .onConflictDoUpdate({
      target: email.id,
      set: {
        subject: row.subject,
        fromName: row.fromName,
        fromEmail: row.fromEmail,
        toAttendees: row.toAttendees,
        ccAttendees: row.ccAttendees,
        bodyPlain: row.bodyPlain,
        bodyHtml: row.bodyHtml,
        role: row.role,
        folders: row.folders,
        hasAttachments: row.hasAttachments,
        date: row.date,
        raw: row.raw,
      },
    });
}

/** Backfill recent emails for one mailbox. Returns number of rows upserted. */
export async function backfillMailbox(opts: {
  mailboxId: string;
  unipileAccountId: string;
  pages?: number; // how many pages of `pageSize` to walk back
  pageSize?: number;
}) {
  const pages = opts.pages ?? 2;
  const pageSize = opts.pageSize ?? 50;
  let cursor: string | undefined;
  let upserted = 0;
  for (let i = 0; i < pages; i++) {
    const list = await listEmails(opts.unipileAccountId, {
      limit: pageSize,
      cursor,
    });
    for (const item of list.items) {
      await upsertEmail(item, opts.mailboxId);
      upserted++;
    }
    if (!list.cursor) break;
    cursor = list.cursor;
  }
  await db
    .update(connectedMailbox)
    .set({ backfillAt: new Date() })
    .where(eq(connectedMailbox.id, opts.mailboxId));
  return upserted;
}

/** For agent / cron use: backfill every mailbox we know about. */
export async function backfillAllMailboxes(pageSize = 25) {
  const rows = await db.select().from(connectedMailbox);
  const results: Array<{ mailboxId: string; account: string; count: number; error?: string }> = [];
  for (const m of rows) {
    try {
      const n = await backfillMailbox({
        mailboxId: m.id,
        unipileAccountId: m.unipileAccountId,
        pages: 1,
        pageSize,
      });
      results.push({ mailboxId: m.id, account: m.unipileAccountId, count: n });
    } catch (err) {
      results.push({
        mailboxId: m.id,
        account: m.unipileAccountId,
        count: 0,
        error: err instanceof Error ? err.message : "unknown",
      });
    }
  }
  return results;
}
