import { NextRequest } from "next/server";
import { proxyAdminRequest } from "@/lib/backend";

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  const { id } = await context.params;
  return proxyAdminRequest(
    request,
    `/admin/chat-reports/${encodeURIComponent(id)}`,
    { method: "GET" },
  );
}
