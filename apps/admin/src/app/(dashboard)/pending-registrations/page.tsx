import type { Metadata } from "next";
import { UsersPanel } from "@/components/users-panel";

export const metadata: Metadata = { title: "Pending registrations" };

export default function PendingRegistrationsPage() {
  return <UsersPanel pendingOnly />;
}
