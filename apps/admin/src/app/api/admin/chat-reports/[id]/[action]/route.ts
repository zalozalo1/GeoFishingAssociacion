import { NextRequest, NextResponse } from "next/server";
import { proxyAdminRequest, rejectCrossSite } from "@/lib/backend";
import { isAdminChatReportAction } from "@/lib/chat-reports";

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
  if (!isAdminChatReportAction(action)) {
    return NextResponse.json(
      { detail: "Unsupported chat report action" },
      { status: 404 },
    );
  }

  return proxyAdminRequest(
    request,
    `/admin/chat-reports/${encodeURIComponent(id)}/${action}`,
    { method: "POST" },
  );
}
