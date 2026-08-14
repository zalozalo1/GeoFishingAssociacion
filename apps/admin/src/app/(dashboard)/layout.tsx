import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { ACCESS_COOKIE, REFRESH_COOKIE } from "@/lib/auth";
import { AdminShell } from "@/components/admin-shell";

export default async function DashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const store = await cookies();
  if (!store.has(ACCESS_COOKIE) && !store.has(REFRESH_COOKIE))
    redirect("/login");
  return <AdminShell>{children}</AdminShell>;
}
