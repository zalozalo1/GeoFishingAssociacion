import { NextRequest } from "next/server";
import { proxyAdminRequest } from "@/lib/backend";

export async function GET(request: NextRequest) {
  return proxyAdminRequest(request, "/admin/stats", { method: "GET" });
}
