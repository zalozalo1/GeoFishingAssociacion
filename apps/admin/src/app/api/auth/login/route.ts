import { NextRequest, NextResponse } from "next/server";
import { setAuthCookies } from "@/lib/auth";
import { callBackend, rejectCrossSite } from "@/lib/backend";

type LoginResponse = {
  access_token: string;
  refresh_token: string;
};

type CurrentUser = { role?: string; is_admin?: boolean };

export async function POST(request: NextRequest) {
  if (rejectCrossSite(request)) {
    return NextResponse.json(
      { detail: "Cross-site request rejected" },
      { status: 403 },
    );
  }

  let credentials: unknown;
  try {
    credentials = await request.json();
  } catch {
    return NextResponse.json(
      { detail: "Invalid request body" },
      { status: 400 },
    );
  }

  const login = await callBackend("/auth/login", {
    method: "POST",
    body: JSON.stringify(credentials),
  });

  if (!login.ok) {
    return NextResponse.json(
      await login.json().catch(() => ({ detail: "Login failed" })),
      {
        status: login.status,
      },
    );
  }

  const tokens = (await login.json()) as LoginResponse;
  const me = await callBackend("/auth/me", {}, tokens.access_token);
  const currentUser = me.ok ? ((await me.json()) as CurrentUser) : null;

  if (
    !currentUser ||
    (currentUser.role !== "admin" && currentUser.is_admin !== true)
  ) {
    return NextResponse.json(
      { detail: "Administrator access is required" },
      { status: 403 },
    );
  }

  const response = NextResponse.json({ authenticated: true });
  setAuthCookies(response, tokens.access_token, tokens.refresh_token);
  return response;
}
