import { NextRequest, NextResponse } from "next/server";
import { headers } from "next/headers";
import { eq, and } from "drizzle-orm";
import { auth } from "@/lib/auth";
import { db } from "@/db";
import { connectedMailbox } from "@/db/schema";
import { backfillMailbox } from "@/lib/email-sync";

export async function POST(req: NextRequest) {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session?.user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { accountId } = (await req.json().catch(() => ({}))) as {
    accountId?: string;
  };
  if (!accountId) {
    return NextResponse.json({ error: "accountId required" }, { status: 400 });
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

  try {
    const n = await backfillMailbox({
      mailboxId: mailbox.id,
      unipileAccountId: accountId,
      pages: 2,
      pageSize: 50,
    });
    return NextResponse.json({ ok: true, synced: n });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "unknown" },
      { status: 500 },
    );
  }
}
