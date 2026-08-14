import "server-only";

import { createHash } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import {
  ACCESS_COOKIE,
  REFRESH_COOKIE,
  clearAuthCookies,
  setAuthCookies,
} from "@/lib/auth";
import { isCrossSiteMutation } from "@/lib/request-origin";
import { SuccessfulSingleFlight } from "@/lib/successful-single-flight";

const API_PREFIX = "/api/v1";

function backendUrl(path: string) {
  const baseUrl = process.env.FASTAPI_BASE_URL;
  if (!baseUrl) {
    throw new Error("FASTAPI_BASE_URL is not configured");
  }
  return `${baseUrl.replace(/\/$/, "")}${API_PREFIX}${path}`;
}

export async function callBackend(
  path: string,
  init: RequestInit = {},
  accessToken?: string,
) {
  const headers = new Headers(init.headers);
  headers.set("accept", "application/json");
  if (init.body && !headers.has("content-type")) {
    headers.set("content-type", "application/json");
  }
  if (accessToken) headers.set("authorization", `Bearer ${accessToken}`);

  return fetch(backendUrl(path), { ...init, headers, cache: "no-store" });
}

type TokenPair = {
  access_token: string;
  refresh_token: string;
  token_type?: string;
};

const REFRESH_RESULT_REUSE_MS = 10_000;
const refreshGlobal = globalThis as typeof globalThis & {
  __gfaAdminRefreshSingleFlight?: SuccessfulSingleFlight<TokenPair>;
};
const refreshSingleFlight = (refreshGlobal.__gfaAdminRefreshSingleFlight ??=
  new SuccessfulSingleFlight<TokenPair>(REFRESH_RESULT_REUSE_MS));

function isTokenPair(value: unknown): value is TokenPair {
  if (!value || typeof value !== "object") return false;
  const candidate = value as Partial<TokenPair>;
  return (
    typeof candidate.access_token === "string" &&
    candidate.access_token.length > 0 &&
    typeof candidate.refresh_token === "string" &&
    candidate.refresh_token.length > 0
  );
}

function refreshKey(refreshToken: string) {
  return createHash("sha256").update(refreshToken).digest("base64url");
}

async function refreshTokens(refreshToken: string) {
  return refreshSingleFlight.run(refreshKey(refreshToken), async () => {
    const refreshResponse = await callBackend("/auth/refresh", {
      method: "POST",
      body: JSON.stringify({ refresh_token: refreshToken }),
    });

    if (!refreshResponse.ok) return undefined;
    const tokens: unknown = await refreshResponse.json();
    return isTokenPair(tokens) ? tokens : undefined;
  });
}

async function safeBody(response: Response) {
  const contentType = response.headers.get("content-type") ?? "";
  if (contentType.includes("application/json")) return response.json();
  const message = await response.text();
  return message ? { detail: message } : {};
}

export function rejectCrossSite(request: NextRequest) {
  return isCrossSiteMutation(
    request,
    process.env.TRUST_PROXY_HEADERS === "true",
  );
}

export async function proxyAdminRequest(
  request: NextRequest,
  path: string,
  init: RequestInit,
) {
  const accessToken = request.cookies.get(ACCESS_COOKIE)?.value;
  const refreshToken = request.cookies.get(REFRESH_COOKIE)?.value;

  if (!accessToken && !refreshToken) {
    return NextResponse.json(
      { detail: "Authentication required" },
      { status: 401 },
    );
  }

  let upstream = await callBackend(path, init, accessToken);
  let newTokens: TokenPair | undefined;

  if (upstream.status === 401 && refreshToken) {
    newTokens = await refreshTokens(refreshToken);
    if (newTokens) {
      upstream = await callBackend(path, init, newTokens.access_token);
    }
  }

  const response = NextResponse.json(await safeBody(upstream), {
    status: upstream.status,
  });
  if (newTokens)
    setAuthCookies(response, newTokens.access_token, newTokens.refresh_token);
  if (upstream.status === 401 || upstream.status === 403)
    clearAuthCookies(response);
  return response;
}
