"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import { signOut } from "@/lib/auth-client";

type Mailbox = {
  id: string;
  unipileAccountId: string;
  provider: string;
  emailAddress: string | null;
  status: string;
  emailCount: number;
  backfillAt: string | null;
  mailWebhookId: string | null;
  createdAt: string;
};

type DbEmail = {
  id: string;
  subject: string | null;
  fromName: string | null;
  fromEmail: string | null;
  date: string | null;
  bodyPlain: string | null;
  role: string | null;
  hasAttachments: boolean;
};

export function DashboardClient({
  user,
  mailboxes,
  flash,
}: {
  user: { id: string; email: string; name: string };
  mailboxes: Mailbox[];
  flash: string | null;
}) {
  const router = useRouter();
  const [, startTransition] = useTransition();
  const [busy, setBusy] = useState<string | null>(null);
  const [emails, setEmails] = useState<
    Record<string, DbEmail[] | { error: string }>
  >({});
  const [error, setError] = useState<string | null>(null);

  // Live auto-refresh: every 5s, re-pull any open email panels and ask
  // the server component to re-render (so counts/timestamps stay fresh).
  // Uses a ref to avoid recreating the interval whenever `emails` changes.
  const emailsRef = useRef(emails);
  useEffect(() => {
    emailsRef.current = emails;
  }, [emails]);

  useEffect(() => {
    if (mailboxes.length === 0) return;
    const interval = setInterval(async () => {
      const openIds = Object.keys(emailsRef.current).filter(
        (id) => !("error" in (emailsRef.current[id] ?? {})),
      );
      for (const id of openIds) {
        try {
          const res = await fetch(
            `/api/mailbox/emails?account_id=${encodeURIComponent(id)}`,
          );
          if (!res.ok) continue;
          const data = await res.json();
          setEmails((e) => ({ ...e, [id]: data.items ?? [] }));
        } catch {
          // swallow transient errors; next tick will retry
        }
      }
      startTransition(() => router.refresh());
    }, 5000);
    return () => clearInterval(interval);
  }, [mailboxes.length, router]);

  async function connect(provider: "GOOGLE" | "OUTLOOK") {
    setBusy(provider);
    setError(null);
    try {
      const res = await fetch("/api/mailbox/connect", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ provider }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Failed to start connect flow");
      window.location.href = data.url;
    } catch (err) {
      setError(err instanceof Error ? err.message : "unknown");
      setBusy(null);
    }
  }

  async function disconnect(accountId: string) {
    setBusy(accountId);
    try {
      await fetch("/api/mailbox/disconnect", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ accountId }),
      });
      startTransition(() => router.refresh());
    } finally {
      setBusy(null);
    }
  }

  async function loadEmails(accountId: string) {
    setBusy(`emails:${accountId}`);
    try {
      const res = await fetch(
        `/api/mailbox/emails?account_id=${encodeURIComponent(accountId)}`,
      );
      const data = await res.json();
      if (!res.ok) {
        setEmails((e) => ({
          ...e,
          [accountId]: { error: data.error ?? "Failed to fetch emails" },
        }));
      } else {
        setEmails((e) => ({ ...e, [accountId]: data.items ?? [] }));
      }
    } finally {
      setBusy(null);
    }
  }

  async function resync(accountId: string) {
    setBusy(`sync:${accountId}`);
    try {
      const res = await fetch("/api/mailbox/sync", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ accountId }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? "Sync failed");
      } else {
        // Auto-load fresh results & refresh server data
        await loadEmails(accountId);
        startTransition(() => router.refresh());
      }
    } finally {
      setBusy(null);
    }
  }

  async function handleSignOut() {
    await signOut();
    router.push("/");
    router.refresh();
  }

  return (
    <div className="flex flex-1 flex-col bg-zinc-50 dark:bg-black">
      <header className="border-b border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950">
        <div className="mx-auto flex max-w-3xl items-center justify-between px-6 py-4">
          <div>
            <h1 className="text-lg font-semibold tracking-tight text-zinc-900 dark:text-zinc-50">
              Mailbox POC
            </h1>
            <p className="text-xs text-zinc-500">Signed in as {user.email}</p>
          </div>
          <button
            onClick={handleSignOut}
            className="rounded-md border border-zinc-300 dark:border-zinc-700 px-3 py-1.5 text-sm hover:bg-zinc-100 dark:hover:bg-zinc-900"
          >
            Sign out
          </button>
        </div>
      </header>

      <main className="mx-auto w-full max-w-3xl flex-1 px-6 py-8">
        {flash && (
          <div className="mb-4 rounded-md bg-blue-50 dark:bg-blue-950/30 px-3 py-2 text-sm text-blue-700 dark:text-blue-300">
            {flash}
          </div>
        )}
        {error && (
          <div className="mb-4 rounded-md bg-red-50 dark:bg-red-950/30 px-3 py-2 text-sm text-red-700 dark:text-red-300">
            {error}
          </div>
        )}

        <section className="mb-8">
          <h2 className="mb-3 text-sm font-medium text-zinc-700 dark:text-zinc-300">
            Connect a mailbox
          </h2>
          <div className="flex gap-3">
            <button
              onClick={() => connect("GOOGLE")}
              disabled={busy !== null}
              className="rounded-md bg-zinc-900 dark:bg-zinc-100 px-4 py-2 text-sm font-medium text-white dark:text-zinc-900 hover:bg-zinc-800 dark:hover:bg-white disabled:opacity-50"
            >
              {busy === "GOOGLE" ? "Opening..." : "Connect Gmail"}
            </button>
            <button
              onClick={() => connect("OUTLOOK")}
              disabled={busy !== null}
              className="rounded-md border border-zinc-300 dark:border-zinc-700 px-4 py-2 text-sm font-medium hover:bg-zinc-100 dark:hover:bg-zinc-900 disabled:opacity-50"
            >
              {busy === "OUTLOOK" ? "Opening..." : "Connect Outlook"}
            </button>
          </div>
        </section>

        <section>
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-sm font-medium text-zinc-700 dark:text-zinc-300">
              Connected mailboxes ({mailboxes.length})
            </h2>
            {mailboxes.length > 0 && (
              <span className="inline-flex items-center gap-1.5 text-[10px] uppercase tracking-wide text-zinc-500">
                <span className="relative flex h-2 w-2">
                  <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-75"></span>
                  <span className="relative inline-flex h-2 w-2 rounded-full bg-emerald-500"></span>
                </span>
                live · refreshes every 5s
              </span>
            )}
          </div>
          {mailboxes.length === 0 ? (
            <div className="rounded-lg border border-dashed border-zinc-300 dark:border-zinc-700 px-6 py-10 text-center text-sm text-zinc-500">
              No mailboxes connected yet. Click a button above to authorize one.
            </div>
          ) : (
            <ul className="space-y-3">
              {mailboxes.map((m) => {
                const loaded = emails[m.unipileAccountId];
                return (
                  <li
                    key={m.id}
                    className="rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 p-4"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="font-medium text-zinc-900 dark:text-zinc-50">
                          {m.emailAddress ?? "(email pending)"}
                        </div>
                        <div className="mt-0.5 text-xs text-zinc-500">
                          {m.provider} · status {m.status} ·{" "}
                          <span className="font-medium text-zinc-700 dark:text-zinc-300">
                            {m.emailCount} synced
                          </span>
                          {m.backfillAt
                            ? ` · backfilled ${new Date(m.backfillAt).toLocaleTimeString()}`
                            : " · backfill pending"}
                          {m.mailWebhookId ? " · webhook ✓" : " · no webhook"}
                        </div>
                        <div className="mt-0.5 font-mono text-[10px] text-zinc-400 break-all">
                          {m.unipileAccountId}
                        </div>
                      </div>
                      <div className="flex shrink-0 flex-wrap gap-2 justify-end">
                        <button
                          onClick={() => loadEmails(m.unipileAccountId)}
                          disabled={busy !== null}
                          className="rounded-md border border-zinc-300 dark:border-zinc-700 px-3 py-1.5 text-xs hover:bg-zinc-100 dark:hover:bg-zinc-900 disabled:opacity-50"
                        >
                          {busy === `emails:${m.unipileAccountId}`
                            ? "Loading..."
                            : "Show emails"}
                        </button>
                        <button
                          onClick={() => resync(m.unipileAccountId)}
                          disabled={busy !== null}
                          className="rounded-md border border-zinc-300 dark:border-zinc-700 px-3 py-1.5 text-xs hover:bg-zinc-100 dark:hover:bg-zinc-900 disabled:opacity-50"
                        >
                          {busy === `sync:${m.unipileAccountId}`
                            ? "Syncing..."
                            : "Resync"}
                        </button>
                        <button
                          onClick={() => disconnect(m.unipileAccountId)}
                          disabled={busy !== null}
                          className="rounded-md border border-red-300 dark:border-red-900 px-3 py-1.5 text-xs text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30 disabled:opacity-50"
                        >
                          Remove
                        </button>
                      </div>
                    </div>

                    {loaded && (
                      <div className="mt-4 border-t border-zinc-200 dark:border-zinc-800 pt-3">
                        {"error" in loaded ? (
                          <div className="text-xs text-red-600 dark:text-red-400">
                            {loaded.error}
                          </div>
                        ) : loaded.length === 0 ? (
                          <div className="text-xs text-zinc-500">
                            No messages in Postgres yet. Try Resync.
                          </div>
                        ) : (
                          <ul className="space-y-3">
                            {loaded.map((mail) => (
                              <li
                                key={mail.id}
                                className="rounded-md bg-zinc-50 dark:bg-zinc-900/50 p-3"
                              >
                                <div className="flex items-baseline justify-between gap-3">
                                  <div className="min-w-0 flex-1">
                                    <div className="truncate text-sm font-medium text-zinc-900 dark:text-zinc-50">
                                      {mail.subject || "(no subject)"}
                                    </div>
                                    <div className="mt-0.5 truncate text-xs text-zinc-500">
                                      {mail.fromName ??
                                        mail.fromEmail ??
                                        "unknown sender"}
                                      {mail.fromName && mail.fromEmail
                                        ? ` <${mail.fromEmail}>`
                                        : ""}
                                    </div>
                                  </div>
                                  <div className="shrink-0 text-[10px] text-zinc-400">
                                    {mail.date
                                      ? new Date(mail.date).toLocaleString()
                                      : "—"}
                                  </div>
                                </div>
                                {mail.bodyPlain && (
                                  <div className="mt-2 line-clamp-2 text-xs text-zinc-600 dark:text-zinc-400">
                                    {mail.bodyPlain.slice(0, 240)}
                                  </div>
                                )}
                              </li>
                            ))}
                          </ul>
                        )}
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        <section className="mt-12 space-y-3 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-100 dark:bg-zinc-900 p-4 text-xs text-zinc-600 dark:text-zinc-400">
          <div className="font-medium text-zinc-700 dark:text-zinc-300">
            How this proves the de-risks
          </div>
          <ul className="space-y-1 list-disc pl-4">
            <li>
              <span className="font-medium">Tokens live at Unipile.</span> We
              only store <code className="font-mono">account_id</code> in
              Postgres. Sign-out doesn&apos;t lose the connection.
            </li>
            <li>
              <span className="font-medium">
                Emails are synced into our DB.
              </span>{" "}
              The AI agent reads from Postgres — it never needs the user
              online or signed in.
            </li>
            <li>
              <span className="font-medium">Agent path:</span>{" "}
              <code className="font-mono">
                curl -X POST -H &apos;Authorization: Bearer
                $AGENT_SHARED_SECRET&apos; localhost:3000/api/agent/sync-all
              </code>{" "}
              backfills every mailbox without a session cookie.
            </li>
          </ul>
        </section>
      </main>
    </div>
  );
}
