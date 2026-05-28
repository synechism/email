import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { eq, desc, sql, inArray } from "drizzle-orm";
import { auth } from "@/lib/auth";
import { db } from "@/db";
import { connectedMailbox, email } from "@/db/schema";
import { DashboardClient } from "./_client";

export const dynamic = "force-dynamic";

export default async function Dashboard({
  searchParams,
}: {
  searchParams: Promise<{ connected?: string }>;
}) {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session?.user) redirect("/");

  const mailboxRows = await db
    .select()
    .from(connectedMailbox)
    .where(eq(connectedMailbox.userId, session.user.id))
    .orderBy(desc(connectedMailbox.createdAt));

  const counts = mailboxRows.length
    ? await db
        .select({
          mailboxId: email.mailboxId,
          c: sql<number>`COUNT(*)::int`,
        })
        .from(email)
        .where(
          inArray(
            email.mailboxId,
            mailboxRows.map((m) => m.id),
          ),
        )
        .groupBy(email.mailboxId)
    : [];
  const countByMailbox = new Map(counts.map((r) => [r.mailboxId, r.c]));

  const mailboxes = mailboxRows.map((m) => ({
    ...m,
    emailCount: countByMailbox.get(m.id) ?? 0,
  }));

  const sp = await searchParams;
  const flash =
    sp.connected === "1"
      ? "Mailbox connected. Initial backfill is running in the background — emails will appear below within a few seconds."
      : sp.connected === "0"
        ? "Connection failed or was cancelled."
        : null;

  return (
    <DashboardClient
      user={{
        id: session.user.id,
        email: session.user.email,
        name: session.user.name,
      }}
      mailboxes={mailboxes.map((m) => ({
        id: m.id,
        unipileAccountId: m.unipileAccountId,
        provider: m.provider,
        emailAddress: m.emailAddress,
        status: m.status,
        emailCount: m.emailCount,
        backfillAt: m.backfillAt?.toISOString() ?? null,
        mailWebhookId: m.mailWebhookId,
        createdAt: m.createdAt.toISOString(),
      }))}
      flash={flash}
    />
  );
}
