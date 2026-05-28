// Thin wrapper over the Unipile REST API.
// Docs: https://developer.unipile.com/reference

const DSN = process.env.UNIPILE_DSN!;
const API_KEY = process.env.UNIPILE_API_KEY!;

type UnipileProvider = "GOOGLE" | "OUTLOOK" | "MAIL";

async function unipile<T>(
  path: string,
  init: RequestInit = {},
): Promise<T> {
  const res = await fetch(`${DSN}${path}`, {
    ...init,
    headers: {
      "X-API-KEY": API_KEY,
      accept: "application/json",
      ...(init.body ? { "content-type": "application/json" } : {}),
      ...(init.headers ?? {}),
    },
    cache: "no-store",
  });
  const text = await res.text();
  if (!res.ok) {
    throw new Error(
      `Unipile ${init.method ?? "GET"} ${path} -> ${res.status} ${text}`,
    );
  }
  return text ? (JSON.parse(text) as T) : (undefined as T);
}

// ---------- Hosted auth link (account onboarding) ----------

export type HostedAuthLinkResponse = { object: "HostedAuthURL"; url: string };

export async function createHostedAuthLink(opts: {
  userId: string;
  providers: UnipileProvider[];
  publicBaseUrl: string;
  appBaseUrl: string;
}): Promise<HostedAuthLinkResponse> {
  // Unipile says links expire on daily restart regardless — set a 1-hour ceiling.
  const expiresOn = new Date(Date.now() + 60 * 60 * 1000).toISOString();
  return unipile<HostedAuthLinkResponse>("/api/v1/hosted/accounts/link", {
    method: "POST",
    body: JSON.stringify({
      type: "create",
      providers: opts.providers,
      api_url: DSN,
      expiresOn,
      name: opts.userId,
      notify_url: `${opts.publicBaseUrl}/api/unipile/webhook`,
      success_redirect_url: `${opts.appBaseUrl}/dashboard?connected=1`,
      failure_redirect_url: `${opts.appBaseUrl}/dashboard?connected=0`,
    }),
  });
}

// ---------- Account inspection ----------

export type UnipileAccount = {
  object: "Account";
  id: string;
  type: string;
  name?: string;
  connection_params?: {
    mail?: { username?: string; email?: string };
  };
  sources?: Array<{ id: string; status: string }>;
};

export async function getAccount(accountId: string): Promise<UnipileAccount> {
  return unipile<UnipileAccount>(`/api/v1/accounts/${accountId}`);
}

// ---------- Email listing (used by backfill) ----------

export type UnipileAttendee = {
  display_name?: string;
  identifier?: string;
  identifier_type?: string;
};

export type UnipileEmail = {
  object: "Email";
  id: string;
  account_id: string;
  type?: string;
  date?: string;
  subject?: string;
  body?: string;
  body_plain?: string;
  from_attendee?: UnipileAttendee;
  to_attendees?: UnipileAttendee[];
  cc_attendees?: UnipileAttendee[];
  bcc_attendees?: UnipileAttendee[];
  reply_to_attendees?: UnipileAttendee[];
  has_attachments?: boolean;
  folders?: string[];
  role?: string;
  message_id?: string;
  provider_id?: unknown;
  thread_id?: string;
  is_complete?: boolean;
};

export type UnipileMailList = {
  object: "EmailList";
  items: UnipileEmail[];
  cursor: string | null;
};

export async function listEmails(
  accountId: string,
  opts: { limit?: number; cursor?: string } = {},
): Promise<UnipileMailList> {
  const qs = new URLSearchParams({
    account_id: accountId,
    limit: String(opts.limit ?? 50),
  });
  if (opts.cursor) qs.set("cursor", opts.cursor);
  return unipile<UnipileMailList>(`/api/v1/emails?${qs.toString()}`);
}

// ---------- Webhook registration for "new email" events ----------

// Create-webhook returns `{ object: "WebhookCreated", webhook_id }`.
// List-webhooks returns items with shape `{ object: "Webhook", id, ... }`.
// We only need the id, so normalize on the way out.
type WebhookCreatedResponse = {
  object: "WebhookCreated";
  webhook_id: string;
};

export async function registerMailWebhook(opts: {
  publicBaseUrl: string;
  accountId: string;
}): Promise<{ id: string }> {
  const res = await unipile<WebhookCreatedResponse>("/api/v1/webhooks", {
    method: "POST",
    body: JSON.stringify({
      source: "email",
      events: ["mail_received"],
      request_url: `${opts.publicBaseUrl}/api/unipile/mail-webhook`,
      account_ids: [opts.accountId],
      name: `mailbox-poc-${opts.accountId}`,
    }),
  });
  return { id: res.webhook_id };
}

export async function deleteWebhook(webhookId: string): Promise<void> {
  await unipile(`/api/v1/webhooks/${webhookId}`, { method: "DELETE" });
}
