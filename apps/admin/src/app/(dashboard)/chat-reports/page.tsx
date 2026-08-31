import type { Metadata } from "next";
import { ChatReportsPanel } from "@/components/chat-reports-panel";

export const metadata: Metadata = { title: "Chat reports" };

export default function ChatReportsPage() {
  return <ChatReportsPanel />;
}
