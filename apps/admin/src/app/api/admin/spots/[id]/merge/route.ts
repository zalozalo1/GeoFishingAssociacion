import { NextRequest, NextResponse } from "next/server";
import { proxyAdminRequest, rejectCrossSite } from "@/lib/backend";

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  if (rejectCrossSite(request)) {
    return NextResponse.json(
      { detail: "Cross-site request rejected" },
      { status: 403 },
    );
  }
  const { id } = await context.params;
  return proxyAdminRequest(
    request,
    `/admin/spots/${encodeURIComponent(id)}/merge`,
    { method: "POST", body: await request.text() },
  );
}
