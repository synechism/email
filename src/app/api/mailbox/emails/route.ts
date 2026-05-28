import { NextRequest, NextResponse } from "next/server";
import { headers } from "next/headers";
import { eq, and, desc } from "drizzle-orm";
import { auth } from "@/lib/auth";
import { db } from "@/db";
import { connectedMailbox, email } from "@/db/schema";

// Reads from OUR Postgres, not from Unipile. This is what the AI agent will
// read (just via a different code path, without a user session).

export async function GET(req: NextRequest) {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session?.user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const accountId = req.nextUrl.searchParams.get("account_id");
  if (!accountId) {
    return NextResponse.json({ error: "account_id required" }, { status: 400 });
  }

  const [mailbox] = await db
    .select()
    .from(connectedMailbox)
    .where(
      and(
        eq(connectedMailbox.unipileAccountId, accountId),
        eq(connectedMailbox.userId, session.user.id),
      ),
    )
    .limit(1);

  if (!mailbox) {
    return NextResponse.json({ error: "not your mailbox" }, { status: 403 });
  }

  const rows = await db
    .select({
      id: email.id,
      subject: email.subject,
      fromName: email.fromName,
      fromEmail: email.fromEmail,
      date: email.date,
      bodyPlain: email.bodyPlain,
      role: email.role,
      hasAttachments: email.hasAttachments,
    })
    .from(email)
    .where(eq(email.mailboxId, mailbox.id))
    .orderBy(desc(email.date))
    .limit(25);

  return NextResponse.json({
    mailboxId: mailbox.id,
    count: rows.length,
    items: rows,
  });
}
