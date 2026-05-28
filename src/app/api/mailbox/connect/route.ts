import { NextRequest, NextResponse } from "next/server";
import { headers } from "next/headers";
import { auth } from "@/lib/auth";
import { createHostedAuthLink } from "@/lib/unipile";

export async function POST(req: NextRequest) {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session?.user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { provider } = (await req.json().catch(() => ({}))) as {
    provider?: "GOOGLE" | "OUTLOOK";
  };

  if (provider !== "GOOGLE" && provider !== "OUTLOOK") {
    return NextResponse.json(
      { error: "provider must be 'GOOGLE' or 'OUTLOOK'" },
      { status: 400 },
    );
  }

  const publicBaseUrl = process.env.UNIPILE_PUBLIC_URL;
  if (!publicBaseUrl) {
    return NextResponse.json(
      {
        error:
          "UNIPILE_PUBLIC_URL is not set. Start ngrok (`ngrok http 3000`) and put the https URL in .env.local.",
      },
      { status: 500 },
    );
  }

  const appBaseUrl =
    process.env.NEXT_PUBLIC_APP_URL ?? "http://localhost:3000";

  try {
    const link = await createHostedAuthLink({
      userId: session.user.id,
      providers: [provider],
      publicBaseUrl,
      appBaseUrl,
    });
    return NextResponse.json({ url: link.url });
  } catch (err) {
    console.error("[mailbox/connect] failed", err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "unknown" },
      { status: 500 },
    );
  }
}
