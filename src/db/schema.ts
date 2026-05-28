import {
  pgTable,
  text,
  timestamp,
  boolean,
  uniqueIndex,
  index,
  jsonb,
} from "drizzle-orm/pg-core";

// ---- better-auth tables (shape matches @better-auth/cli generate output) ----

export const user = pgTable("user", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  email: text("email").notNull().unique(),
  emailVerified: boolean("email_verified").notNull().default(false),
  image: text("image"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

export const session = pgTable("session", {
  id: text("id").primaryKey(),
  expiresAt: timestamp("expires_at").notNull(),
  token: text("token").notNull().unique(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
  ipAddress: text("ip_address"),
  userAgent: text("user_agent"),
  userId: text("user_id")
    .notNull()
    .references(() => user.id, { onDelete: "cascade" }),
});

export const account = pgTable("account", {
  id: text("id").primaryKey(),
  accountId: text("account_id").notNull(),
  providerId: text("provider_id").notNull(),
  userId: text("user_id")
    .notNull()
    .references(() => user.id, { onDelete: "cascade" }),
  accessToken: text("access_token"),
  refreshToken: text("refresh_token"),
  idToken: text("id_token"),
  accessTokenExpiresAt: timestamp("access_token_expires_at"),
  refreshTokenExpiresAt: timestamp("refresh_token_expires_at"),
  scope: text("scope"),
  password: text("password"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

export const verification = pgTable("verification", {
  id: text("id").primaryKey(),
  identifier: text("identifier").notNull(),
  value: text("value").notNull(),
  expiresAt: timestamp("expires_at").notNull(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

// ---- our own table: links a better-auth user to a Unipile-managed mailbox ----
// The Unipile account_id is the durable handle. OAuth tokens live at Unipile;
// we never see them, so sign-out/sign-in just re-looks-up account_id here.

export const connectedMailbox = pgTable(
  "connected_mailbox",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    unipileAccountId: text("unipile_account_id").notNull(),
    provider: text("provider").notNull(),
    emailAddress: text("email_address"),
    status: text("status").notNull().default("CONNECTED"),
    backfillAt: timestamp("backfill_at"),
    mailWebhookId: text("mail_webhook_id"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (t) => [uniqueIndex("connected_mailbox_account_idx").on(t.unipileAccountId)],
);

// ---- The table our AI agent reads from. One row per email. ----
// Keyed by Unipile email id so re-syncs and webhook deliveries are idempotent.

export const email = pgTable(
  "email",
  {
    id: text("id").primaryKey(), // = Unipile email id (lets us dedupe across webhook+backfill)
    mailboxId: text("mailbox_id")
      .notNull()
      .references(() => connectedMailbox.id, { onDelete: "cascade" }),
    unipileAccountId: text("unipile_account_id").notNull(),
    threadId: text("thread_id"),
    messageId: text("message_id"),
    subject: text("subject"),
    fromName: text("from_name"),
    fromEmail: text("from_email"),
    toAttendees: jsonb("to_attendees"),
    ccAttendees: jsonb("cc_attendees"),
    bodyPlain: text("body_plain"),
    bodyHtml: text("body_html"),
    role: text("role"),
    folders: jsonb("folders"),
    hasAttachments: boolean("has_attachments").notNull().default(false),
    date: timestamp("date", { withTimezone: true }),
    raw: jsonb("raw").notNull(),
    syncedAt: timestamp("synced_at").notNull().defaultNow(),
  },
  (t) => [
    index("email_mailbox_idx").on(t.mailboxId, t.date),
    index("email_account_idx").on(t.unipileAccountId, t.date),
  ],
);
