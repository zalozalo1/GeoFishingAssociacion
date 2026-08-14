import type { UserStatus } from "@/lib/types";

export function StatusBadge({ status }: { status: UserStatus }) {
  return (
    <span className={`status status--${status}`}>
      <i />
      {status}
    </span>
  );
}
