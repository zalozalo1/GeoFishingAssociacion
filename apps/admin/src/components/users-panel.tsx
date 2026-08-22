"use client";

import {
  Search,
  UserRoundCheck,
  UsersRound,
  RefreshCw,
  LoaderCircle,
} from "lucide-react";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { StatusBadge } from "@/components/status-badge";
import type {
  AdminAction,
  AdminUser,
  ApiErrorBody,
  UserListResponse,
  UserStatus,
} from "@/lib/types";

const actionLabels: Record<AdminAction, string> = {
  approve: "Approve",
  reject: "Reject",
  suspend: "Suspend",
  reactivate: "Reactivate",
};

function actionsFor(status: UserStatus): AdminAction[] {
  if (status === "pending") return ["approve", "reject"];
  if (status === "active") return ["suspend"];
  if (status === "suspended") return ["reactivate"];
  return [];
}

function normaliseUsers(
  body: UserListResponse | AdminUser[],
): UserListResponse {
  return Array.isArray(body) ? { items: body, total: body.length } : body;
}

export function UsersPanel({ pendingOnly = false }: { pendingOnly?: boolean }) {
  const router = useRouter();
  const [users, setUsers] = useState<AdminUser[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState<UserStatus | "">(
    pendingOnly ? "pending" : "",
  );
  const [working, setWorking] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    const params = new URLSearchParams({ limit: "100", offset: "0" });
    if (status) params.set("status", status);
    if (search.trim()) params.set("search", search.trim());
    try {
      const response = await fetch(`/api/admin/users?${params}`);
      const body = await response.json();
      if (response.status === 401 || response.status === 403) {
        router.replace("/login");
        return;
      }
      if (!response.ok)
        throw new Error(
          (body as ApiErrorBody).detail ?? "Could not load users",
        );
      const data = normaliseUsers(body as UserListResponse | AdminUser[]);
      setUsers(data.items);
      setTotal(data.total);
    } catch (reason) {
      setError(
        reason instanceof Error ? reason.message : "Could not load users",
      );
    } finally {
      setLoading(false);
    }
  }, [router, search, status]);

  useEffect(() => {
    const timer = window.setTimeout(() => void load(), 250);
    return () => window.clearTimeout(timer);
  }, [load]);

  async function act(user: AdminUser, action: AdminAction) {
    const destructive = action === "reject" || action === "suspend";
    if (
      destructive &&
      !window.confirm(`${actionLabels[action]} ${user.name}'s account?`)
    )
      return;
    setWorking(`${user.id}:${action}`);
    setError("");
    setNotice("");
    try {
      const response = await fetch(
        `/api/admin/users/${encodeURIComponent(user.id)}/${action}`,
        { method: "POST" },
      );
      const body = await response.json().catch(() => ({}));
      if (response.status === 401 || response.status === 403) {
        router.replace("/login");
        return;
      }
      if (!response.ok)
        throw new Error(
          (body as ApiErrorBody).detail ?? `Could not ${action} user`,
        );
      const outcome =
        action === "approve"
          ? "approved"
          : action === "reactivate"
            ? "reactivated"
            : action === "suspend"
              ? "suspended"
              : "rejected";
      const emailed = action === "approve" || action === "reject";
      setNotice(
        `${user.name} was ${outcome}.${emailed ? ` We emailed ${user.email}.` : ""}`,
      );
      await load();
    } catch (reason) {
      setError(
        reason instanceof Error ? reason.message : `Could not ${action} user`,
      );
    } finally {
      setWorking(null);
    }
  }

  return (
    <div className="page-stack">
      <div className="page-heading">
        <div>
          <p className="eyebrow">Member access</p>
          <h1>{pendingOnly ? "Pending registrations" : "Users"}</h1>
          <p>
            {pendingOnly
              ? "Approve or reject people waiting to join."
              : "Search users and manage their account status."}
          </p>
        </div>
        <span className="count-chip">
          {total} {total === 1 ? "record" : "records"}
        </span>
      </div>
      <section className="table-card">
        <div className="table-tools">
          <label className="search-field">
            <Search size={18} />
            <span className="sr-only">Search users</span>
            <input
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Search name or email"
            />
          </label>
          {!pendingOnly ? (
            <select
              value={status}
              onChange={(event) =>
                setStatus(event.target.value as UserStatus | "")
              }
              aria-label="Filter by status"
            >
              <option value="">All statuses</option>
              <option value="pending">Pending</option>
              <option value="active">Active</option>
              <option value="suspended">Suspended</option>
              <option value="rejected">Rejected</option>
            </select>
          ) : null}
          <button
            className="icon-button icon-button--bordered"
            onClick={() => void load()}
            aria-label="Refresh list"
          >
            <RefreshCw size={17} />
          </button>
        </div>
        {error ? (
          <div className="alert alert--error">
            <span>{error}</span>
            <button onClick={() => void load()}>Retry</button>
          </div>
        ) : null}
        {notice ? (
          <div className="alert alert--success" role="status">
            {notice}
          </div>
        ) : null}
        {loading ? (
          <div className="table-state">
            <LoaderCircle className="spin" />
            <p>Loading users...</p>
          </div>
        ) : users.length === 0 ? (
          <div className="table-state">
            <div className="empty-icon">
              {pendingOnly ? <UserRoundCheck /> : <UsersRound />}
            </div>
            <h2>{pendingOnly ? "The queue is clear" : "No users found"}</h2>
            <p>
              {search
                ? "Try a different search."
                : "There are no records matching this view."}
            </p>
          </div>
        ) : (
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>Member</th>
                  <th>Status</th>
                  <th>Joined</th>
                  <th>
                    <span className="sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {users.map((user) => (
                  <tr key={user.id}>
                    <td>
                      <div className="user-cell">
                        <span className="user-avatar">
                          {user.name.slice(0, 1).toUpperCase()}
                        </span>
                        <div>
                          <strong>{user.name}</strong>
                          <small>
                            {user.email}
                            {user.email_verified === false ? (
                              <span className="email-flag" title="This person has not entered the code we emailed them">
                                unconfirmed email
                              </span>
                            ) : null}
                          </small>
                        </div>
                      </div>
                    </td>
                    <td>
                      <StatusBadge status={user.status} />
                    </td>
                    <td>
                      <time dateTime={user.created_at}>
                        {new Intl.DateTimeFormat("en", {
                          dateStyle: "medium",
                        }).format(new Date(user.created_at))}
                      </time>
                    </td>
                    <td>
                      <div className="row-actions">
                        {actionsFor(user.status).map((action) => (
                          <button
                            key={action}
                            disabled={working !== null}
                            className={`action action--${action}`}
                            onClick={() => void act(user, action)}
                          >
                            {working === `${user.id}:${action}` ? (
                              <LoaderCircle className="spin" size={15} />
                            ) : null}
                            {actionLabels[action]}
                          </button>
                        ))}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
