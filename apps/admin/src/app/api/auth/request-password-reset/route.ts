import { NextRequest, NextResponse } from "next/server";

import { callBackend, rejectCrossSite } from "@/lib/backend";

export async function POST(request: NextRequest) {
  if (rejectCrossSite(request)) {
    return NextResponse.json(
      { detail: "Cross-site request rejected" },
      { status: 403 },
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ detail: "Invalid request body" }, { status: 400 });
  }
  const upstream = await callBackend("/auth/request-password-reset", {
    method: "POST",
    body: JSON.stringify(body),
  });
  return NextResponse.json(
    await upstream.json().catch(() => ({ detail: "Unable to send a reset code" })),
    { status: upstream.status },
  );
}
