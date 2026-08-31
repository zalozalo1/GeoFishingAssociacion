import { NextRequest } from "next/server";
import { proxyAdminRequest } from "@/lib/backend";
import { forwardedChatReportParams } from "@/lib/chat-reports";

export async function GET(request: NextRequest) {
  const params = forwardedChatReportParams(request.nextUrl.searchParams);
  const query = params.size ? `?${params.toString()}` : "";
  return proxyAdminRequest(request, `/admin/chat-reports${query}`, {
    method: "GET",
  });
}
