"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  Fish,
  MapPinned,
  LayoutDashboard,
  LogOut,
  Menu,
  MessageSquareWarning,
  UserRoundCheck,
  Users,
  X,
} from "lucide-react";
import { useState } from "react";

const links = [
  { href: "/dashboard", label: "Dashboard", icon: LayoutDashboard },
  {
    href: "/pending-registrations",
    label: "Pending registrations",
    icon: UserRoundCheck,
  },
  { href: "/users", label: "Users", icon: Users },
  {
    href: "/chat-reports",
    label: "Chat reports",
    icon: MessageSquareWarning,
  },
  { href: "/spots", label: "Fishing spots", icon: MapPinned },
];

export function AdminShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);

  async function logout() {
    setLoggingOut(true);
    await fetch("/api/auth/logout", { method: "POST" }).catch(() => undefined);
    router.replace("/login");
    router.refresh();
  }

  return (
    <div className="admin-layout">
      <header className="mobile-header">
        <Link className="brand" href="/dashboard">
          <span className="brand-mark">
            <Fish size={20} />
          </span>
          <span>GeoFishing</span>
        </Link>
        <button
          className="icon-button"
          onClick={() => setOpen(!open)}
          aria-label="Toggle menu"
        >
          {open ? <X /> : <Menu />}
        </button>
      </header>
      <aside className={`sidebar ${open ? "sidebar--open" : ""}`}>
        <Link
          className="brand"
          href="/dashboard"
          onClick={() => setOpen(false)}
        >
          <span className="brand-mark">
            <Fish size={20} />
          </span>
          <span>
            <strong>GeoFishing</strong>
            <small>Association admin</small>
          </span>
        </Link>
        <nav aria-label="Administration">
          {links.map(({ href, label, icon: Icon }) => (
            <Link
              key={href}
              href={href}
              onClick={() => setOpen(false)}
              className={
                pathname === href ? "nav-link nav-link--active" : "nav-link"
              }
            >
              <Icon size={19} aria-hidden="true" />
              {label}
            </Link>
          ))}
        </nav>
        <div className="sidebar-footer">
          <div className="admin-avatar">A</div>
          <div className="admin-label">
            <strong>Administrator</strong>
            <small>Secure session</small>
          </div>
          <button
            className="icon-button"
            onClick={logout}
            disabled={loggingOut}
            title="Sign out"
            aria-label="Sign out"
          >
            <LogOut size={18} />
          </button>
        </div>
      </aside>
      {open ? (
        <button
          className="backdrop"
          onClick={() => setOpen(false)}
          aria-label="Close menu"
        />
      ) : null}
      <main className="main-content">{children}</main>
    </div>
  );
}
