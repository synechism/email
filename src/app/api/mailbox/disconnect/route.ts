import { NextRequest, NextResponse } from "next/server";
import { headers } from "next/headers";
import { eq, and } from "drizzle-orm";
import { auth } from "@/lib/auth";
import { db } from "@/db";
import { connectedMailbox } from "@/db/schema";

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

  // Remove from our DB only — does NOT delete from Unipile. That's intentional
  // for the POC: we want the user to be able to "disconnect" locally and
  // reconnect later. To fully revoke at Unipile, hit DELETE /api/v1/accounts/{id}.
  await db
    .delete(connectedMailbox)
    .where(
      and(
        eq(connectedMailbox.unipileAccountId, accountId),
        eq(connectedMailbox.userId, session.user.id),
      ),
    );

  return NextResponse.json({ ok: true });
}
