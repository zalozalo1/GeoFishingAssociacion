import { NextRequest, NextResponse } from "next/server";
import { proxyAdminRequest, rejectCrossSite } from "@/lib/backend";
import type { AdminAction } from "@/lib/types";

const actions = new Set<AdminAction>([
  "approve",
  "reject",
  "suspend",
  "reactivate",
]);

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string; action: string }> },
) {
  if (rejectCrossSite(request)) {
    return NextResponse.json(
      { detail: "Cross-site request rejected" },
      { status: 403 },
    );
  }

  const { id, action } = await context.params;
  if (!actions.has(action as AdminAction)) {
    return NextResponse.json(
      { detail: "Unsupported user action" },
      { status: 404 },
    );
  }

  return proxyAdminRequest(
    request,
    `/admin/users/${encodeURIComponent(id)}/${action}`,
    { method: "POST" },
  );
}
