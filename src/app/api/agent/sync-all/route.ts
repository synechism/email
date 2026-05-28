import { NextRequest, NextResponse } from "next/server";
import { backfillAllMailboxes } from "@/lib/email-sync";

// Agent / cron endpoint.
// Demonstrates de-risk question (3): the agent can read mail without any user
// session — only our app's UNIPILE_API_KEY + account_id (stored in DB) are needed.
// Protect with a shared secret so it isn't world-callable.

export async function POST(req: NextRequest) {
  const secret = process.env.AGENT_SHARED_SECRET;
  if (!secret) {
    return NextResponse.json(
      {
        error:
          "AGENT_SHARED_SECRET is not set. Add it to .env.local and pass it via Authorization: Bearer <secret>",
      },
      { status: 500 },
    );
  }
  const auth = req.headers.get("authorization") ?? "";
  if (auth !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const results = await backfillAllMailboxes(25);
  return NextResponse.json({ results });
}

export async function GET(req: NextRequest) {
  return POST(req);
}
