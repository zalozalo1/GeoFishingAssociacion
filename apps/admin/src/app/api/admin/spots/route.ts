import { NextRequest } from "next/server";
import { proxyAdminRequest } from "@/lib/backend";

export async function GET(request: NextRequest) {
  const params = new URLSearchParams();
  for (const key of ["search", "include_merged", "limit", "offset"]) {
    const value = request.nextUrl.searchParams.get(key);
    if (value) params.set(key, value);
  }
  const query = params.size ? `?${params.toString()}` : "";
  return proxyAdminRequest(request, `/admin/spots${query}`, { method: "GET" });
}
