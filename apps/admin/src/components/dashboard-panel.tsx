"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowRight,
  CirclePause,
  Clock3,
  RefreshCw,
  ShieldCheck,
  UserCheck,
  Users,
} from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import type { DashboardStats } from "@/lib/types";

const cards = [
  { key: "total_users", label: "Total users", icon: Users, tone: "blue" },
  {
    key: "pending_users",
    label: "Awaiting review",
    icon: Clock3,
    tone: "amber",
  },
  {
    key: "active_users",
    label: "Active members",
    icon: UserCheck,
    tone: "green",
  },
  {
    key: "suspended_users",
    label: "Suspended",
    icon: CirclePause,
    tone: "red",
  },
] as const;

export function DashboardPanel() {
  const router = useRouter();
  const [stats, setStats] = useState<DashboardStats | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const response = await fetch("/api/admin/stats");
      const body = await response.json();
      if (response.status === 401 || response.status === 403) {
        router.replace("/login");
        return;
      }
      if (!response.ok)
        throw new Error(body.detail ?? "Could not load dashboard totals");
      setStats(body as DashboardStats);
    } catch (reason) {
      setError(
        reason instanceof Error
          ? reason.message
          : "Could not load dashboard totals",
      );
    } finally {
      setLoading(false);
    }
  }, [router]);

  useEffect(() => {
    // Synchronize the view with server-owned account state on first render.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);

  return (
    <div className="page-stack">
      <div className="page-heading">
        <div>
          <p className="eyebrow">Overview</p>
          <h1>Dashboard</h1>
          <p>Member access at a glance.</p>
        </div>
        <span className="date-chip">GeoFishing HQ</span>
      </div>
      {error ? (
        <div className="alert alert--error">
          <span>{error}</span>
          <button onClick={load}>
            <RefreshCw size={16} />
            Retry
          </button>
        </div>
      ) : null}
      <section className="stat-grid" aria-label="User statistics">
        {cards.map(({ key, label, icon: Icon, tone }) => (
          <article className="stat-card" key={key}>
            <div className={`stat-icon stat-icon--${tone}`}>
              <Icon size={21} />
            </div>
            <p>{label}</p>
            <strong>
              {loading ? (
                <span className="skeleton skeleton--number" />
              ) : (
                (stats?.[key] ?? 0)
              )}
            </strong>
          </article>
        ))}
      </section>
      <section className="review-card">
        <div className="review-art">
          <ShieldCheck size={32} />
        </div>
        <div>
          <p className="eyebrow">Action needed</p>
          <h2>Registration review</h2>
          <p>
            {loading
              ? "Checking the queue..."
              : `${stats?.pending_users ?? 0} ${stats?.pending_users === 1 ? "person is" : "people are"} waiting for a decision.`}
          </p>
        </div>
        <Link className="button button--primary" href="/pending-registrations">
          Open queue <ArrowRight size={17} />
        </Link>
      </section>
      <section className="principle-card">
        <div>
          <h2>Access stays server-verified</h2>
          <p>
            Every action in this dashboard is re-authorized by the FastAPI
            service. Interface controls are convenient, but they are not the
            security boundary.
          </p>
        </div>
        <ShieldCheck size={26} />
      </section>
    </div>
  );
}
