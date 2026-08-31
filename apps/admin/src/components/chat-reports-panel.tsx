"use client";

import {
  CheckCircle2,
  LoaderCircle,
  MessageSquareWarning,
  RefreshCw,
  ShieldAlert,
} from "lucide-react";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  CHAT_REPORT_CATEGORIES,
  CHAT_REPORT_STATUSES,
  chatReportLabel,
  visibleChatReportContext,
} from "@/lib/chat-reports";
import type {
  AdminChatReportAction,
  AdminChatReportAttachmentEvidence,
  AdminChatReportDetail,
  AdminChatReportListResponse,
  AdminChatReportSummary,
  ApiErrorBody,
  ChatReportCategory,
  ChatReportStatus,
} from "@/lib/types";

const dateTimeFormatter = new Intl.DateTimeFormat("en", {
  dateStyle: "medium",
  timeStyle: "short",
});

const actionLabels: Record<AdminChatReportAction, string> = {
  dismiss: "Dismiss report",
  redact: "Redact message",
  suspend: "Suspend member",
};

function formatDateTime(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : dateTimeFormatter.format(date);
}

function errorMessage(body: unknown, fallback: string) {
  if (!body || typeof body !== "object") return fallback;
  const error = body as ApiErrorBody;
  return typeof error.detail === "string"
    ? error.detail
    : typeof error.message === "string"
      ? error.message
      : fallback;
}

function attachmentSize(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.ceil(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function AttachmentEvidence({
  attachments,
}: {
  attachments: AdminChatReportAttachmentEvidence[];
}) {
  if (!attachments.length) return null;
  return (
    <ul className="evidence-attachments" aria-label="Captured attachments">
      {attachments.map((attachment) => (
        <li key={attachment.id}>
          <strong>{attachment.kind}</strong>
          <span>{attachment.file_name}</span>
          <small>
            {attachment.content_type} · {attachmentSize(attachment.byte_size)}
          </small>
        </li>
      ))}
    </ul>
  );
}

function ReportStatus({ status }: { status: ChatReportStatus }) {
  return (
    <span className={`status report-status report-status--${status}`}>
      <i />
      {chatReportLabel(status)}
    </span>
  );
}

export function ChatReportsPanel() {
  const router = useRouter();
  const requestSequence = useRef(0);
  const [reports, setReports] = useState<AdminChatReportSummary[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<AdminChatReportDetail | null>(null);
  const [status, setStatus] = useState<ChatReportStatus | "">("pending");
  const [category, setCategory] = useState<ChatReportCategory | "">("");
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [detailLoading, setDetailLoading] = useState(false);
  const [queueError, setQueueError] = useState("");
  const [detailError, setDetailError] = useState("");
  const [notice, setNotice] = useState("");
  const [working, setWorking] = useState<AdminChatReportAction | null>(null);

  const selectedSummary = useMemo(
    () => reports.find((report) => report.id === selectedId) ?? null,
    [reports, selectedId],
  );

  const loadReports = useCallback(
    async (cursor?: string) => {
      const append = Boolean(cursor);
      const requestId = ++requestSequence.current;
      if (append) setLoadingMore(true);
      else setLoading(true);
      setQueueError("");

      const params = new URLSearchParams({ limit: "25" });
      if (status) params.set("status", status);
      if (category) params.set("category", category);
      if (cursor) params.set("cursor", cursor);

      try {
        const response = await fetch(`/api/admin/chat-reports?${params}`);
        const body: unknown = await response.json().catch(() => ({}));
        if (response.status === 401 || response.status === 403) {
          router.replace("/login");
          return;
        }
        if (!response.ok) {
          throw new Error(errorMessage(body, "Could not load chat reports"));
        }
        if (requestId !== requestSequence.current) return;

        const page = body as AdminChatReportListResponse;
        if (append) {
          setReports((current) => {
            const known = new Set(current.map((report) => report.id));
            return [
              ...current,
              ...page.items.filter((report) => !known.has(report.id)),
            ];
          });
        } else {
          setReports(page.items);
          setSelectedId(page.items[0]?.id ?? null);
          setDetail(null);
        }
        setNextCursor(page.next_cursor);
      } catch (reason) {
        if (requestId !== requestSequence.current) return;
        setQueueError(
          reason instanceof Error
            ? reason.message
            : "Could not load chat reports",
        );
        if (!append) {
          setReports([]);
          setSelectedId(null);
          setDetail(null);
        }
      } finally {
        if (requestId === requestSequence.current) {
          setLoading(false);
          setLoadingMore(false);
        }
      }
    },
    [category, router, status],
  );

  useEffect(() => {
    const timer = window.setTimeout(() => void loadReports(), 0);
    return () => window.clearTimeout(timer);
  }, [loadReports]);

  useEffect(() => {
    if (!selectedId) return;

    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      setDetailLoading(true);
      setDetailError("");
      setDetail(null);

      void (async () => {
        try {
          const response = await fetch(
            `/api/admin/chat-reports/${encodeURIComponent(selectedId)}`,
            { signal: controller.signal },
          );
          const body: unknown = await response.json().catch(() => ({}));
          if (response.status === 401 || response.status === 403) {
            router.replace("/login");
            return;
          }
          if (!response.ok) {
            throw new Error(errorMessage(body, "Could not load this report"));
          }
          setDetail(body as AdminChatReportDetail);
        } catch (reason) {
          if (controller.signal.aborted) return;
          setDetailError(
            reason instanceof Error
              ? reason.message
              : "Could not load this report",
          );
        } finally {
          if (!controller.signal.aborted) setDetailLoading(false);
        }
      })();
    }, 0);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [router, selectedId]);

  async function resolveReport(action: AdminChatReportAction) {
    if (!detail) return;
    if (
      action === "redact" &&
      !window.confirm(
        "Redact the reported message? Members will no longer be able to read it. This cannot be undone.",
      )
    ) {
      return;
    }
    if (
      action === "suspend" &&
      !window.confirm(
        `Suspend ${detail.reported_member.name}'s account and revoke their active sessions?`,
      )
    ) {
      return;
    }

    setWorking(action);
    setDetailError("");
    setNotice("");
    try {
      const response = await fetch(
        `/api/admin/chat-reports/${encodeURIComponent(detail.id)}/${action}`,
        { method: "POST" },
      );
      const body: unknown = await response.json().catch(() => ({}));
      if (response.status === 401 || response.status === 403) {
        router.replace("/login");
        return;
      }
      if (!response.ok) {
        throw new Error(
          errorMessage(body, `Could not ${action} this chat report`),
        );
      }
      setNotice(
        action === "dismiss"
          ? "The report was dismissed."
          : action === "redact"
            ? "The reported message was redacted."
            : `${detail.reported_member.name}'s account was suspended.`,
      );
      setSelectedId(null);
      setDetail(null);
      await loadReports();
    } catch (reason) {
      setDetailError(
        reason instanceof Error
          ? reason.message
          : `Could not ${action} this chat report`,
      );
    } finally {
      setWorking(null);
    }
  }

  const contextMessages = detail
    ? visibleChatReportContext(detail.surrounding_context)
    : [];

  return (
    <div className="page-stack">
      <div className="page-heading">
        <div>
          <p className="eyebrow">Trust and safety</p>
          <h1>Chat reports</h1>
          <p>
            Review member reports using only the evidence attached to each case.
          </p>
        </div>
        <span className="count-chip">
          {reports.length} {reports.length === 1 ? "report" : "reports"} loaded
        </span>
      </div>

      {notice ? (
        <div className="alert alert--success" role="status">
          <span>{notice}</span>
          <button type="button" onClick={() => setNotice("")}>
            Dismiss
          </button>
        </div>
      ) : null}

      <div className="reports-workspace">
        <section className="report-queue" aria-labelledby="report-queue-title">
          <div className="report-queue__header">
            <div>
              <p className="eyebrow">Moderation queue</p>
              <h2 id="report-queue-title">
                {status === "pending" ? "Pending review" : "Reports"}
              </h2>
            </div>
            <button
              type="button"
              className="icon-button icon-button--bordered"
              onClick={() => void loadReports()}
              disabled={loading || loadingMore}
              aria-label="Refresh chat reports"
            >
              <RefreshCw size={17} className={loading ? "spin" : undefined} />
            </button>
          </div>

          <div className="report-filters">
            <label>
              <span>Status</span>
              <select
                value={status}
                onChange={(event) =>
                  setStatus(event.target.value as ChatReportStatus | "")
                }
              >
                <option value="">All statuses</option>
                {CHAT_REPORT_STATUSES.map((value) => (
                  <option key={value} value={value}>
                    {chatReportLabel(value)}
                  </option>
                ))}
              </select>
            </label>
            <label>
              <span>Category</span>
              <select
                value={category}
                onChange={(event) =>
                  setCategory(event.target.value as ChatReportCategory | "")
                }
              >
                <option value="">All categories</option>
                {CHAT_REPORT_CATEGORIES.map((value) => (
                  <option key={value} value={value}>
                    {chatReportLabel(value)}
                  </option>
                ))}
              </select>
            </label>
          </div>

          {queueError ? (
            <div className="alert alert--error">
              <span>{queueError}</span>
              <button type="button" onClick={() => void loadReports()}>
                Retry
              </button>
            </div>
          ) : null}

          {loading ? (
            <div className="report-queue__state" role="status">
              <LoaderCircle className="spin" />
              <p>Loading reports...</p>
            </div>
          ) : reports.length === 0 ? (
            <div className="report-queue__state">
              <span className="empty-icon">
                <CheckCircle2 />
              </span>
              <h2>
                {status === "pending"
                  ? "The queue is clear"
                  : "No reports found"}
              </h2>
              <p>No chat reports match these filters.</p>
            </div>
          ) : (
            <>
              <ul className="report-list">
                {reports.map((report) => (
                  <li key={report.id}>
                    <button
                      type="button"
                      className={
                        selectedId === report.id
                          ? "report-list-item report-list-item--selected"
                          : "report-list-item"
                      }
                      onClick={() => setSelectedId(report.id)}
                      aria-current={
                        selectedId === report.id ? "true" : undefined
                      }
                    >
                      <span className="report-list-item__topline">
                        <strong>{chatReportLabel(report.category)}</strong>
                        <ReportStatus status={report.status} />
                      </span>
                      <span className="report-list-item__people">
                        {report.reporter.name} reported{" "}
                        {report.reported_member.name}
                      </span>
                      <span className="report-list-item__meta">
                        {chatReportLabel(report.chat.kind)} chat
                        <time dateTime={report.created_at}>
                          {formatDateTime(report.created_at)}
                        </time>
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
              {nextCursor ? (
                <div className="report-load-more">
                  <button
                    type="button"
                    className="button report-secondary-button"
                    onClick={() => void loadReports(nextCursor)}
                    disabled={loadingMore}
                  >
                    {loadingMore ? (
                      <LoaderCircle className="spin" size={16} />
                    ) : null}
                    Load more
                  </button>
                </div>
              ) : null}
            </>
          )}
        </section>

        <section
          className="report-detail"
          aria-labelledby="report-detail-title"
        >
          {detailLoading ? (
            <div className="report-detail__state" role="status">
              <LoaderCircle className="spin" />
              <p>Loading report evidence...</p>
            </div>
          ) : detailError && !detail ? (
            <div className="report-detail__state">
              <ShieldAlert />
              <h2 id="report-detail-title">Could not open report</h2>
              <p>{detailError}</p>
              {selectedId ? (
                <button
                  type="button"
                  className="button report-secondary-button"
                  onClick={() => {
                    const retryId = selectedId;
                    setSelectedId(null);
                    window.setTimeout(() => setSelectedId(retryId), 0);
                  }}
                >
                  Retry
                </button>
              ) : null}
            </div>
          ) : detail ? (
            <div className="report-detail__content">
              <header className="report-detail__header">
                <div>
                  <p className="eyebrow">Report evidence</p>
                  <h2 id="report-detail-title">
                    {chatReportLabel(detail.category)}
                  </h2>
                </div>
                <ReportStatus status={detail.status} />
              </header>

              {detailError ? (
                <div className="alert alert--error" role="alert">
                  {detailError}
                </div>
              ) : null}

              <dl className="report-facts">
                <div>
                  <dt>Reporter</dt>
                  <dd>{detail.reporter.name}</dd>
                </div>
                <div>
                  <dt>Reported member</dt>
                  <dd>{detail.reported_member.name}</dd>
                </div>
                <div>
                  <dt>Chat</dt>
                  <dd>
                    {detail.chat.name ? `${detail.chat.name} · ` : ""}
                    {chatReportLabel(detail.chat.kind)}
                  </dd>
                </div>
                <div>
                  <dt>Reported</dt>
                  <dd>
                    <time dateTime={detail.created_at}>
                      {formatDateTime(detail.created_at)}
                    </time>
                  </dd>
                </div>
              </dl>

              {detail.details ? (
                <section className="report-section">
                  <h3>Reporter’s note</h3>
                  <p className="report-note">{detail.details}</p>
                </section>
              ) : null}

              <section
                className="report-section"
                aria-labelledby="reported-message-title"
              >
                <div className="report-section__heading">
                  <div>
                    <h3 id="reported-message-title">Reported message</h3>
                    <p>Captured when the report was created.</p>
                  </div>
                  <time dateTime={detail.reported_message.captured_at}>
                    Captured{" "}
                    {formatDateTime(detail.reported_message.captured_at)}
                  </time>
                </div>
                <article className="evidence-message evidence-message--reported">
                  <header>
                    <strong>{detail.reported_message.author.name}</strong>
                    <time dateTime={detail.reported_message.created_at}>
                      {formatDateTime(detail.reported_message.created_at)}
                    </time>
                  </header>
                  <p>
                    {detail.reported_message.content ??
                      "No text content was captured for this message."}
                  </p>
                  <AttachmentEvidence
                    attachments={detail.reported_message.attachments ?? []}
                  />
                </article>
              </section>

              {contextMessages.length > 0 ? (
                <section
                  className="report-section"
                  aria-labelledby="report-context-title"
                >
                  <div className="report-section__heading">
                    <div>
                      <h3 id="report-context-title">
                        Limited surrounding context
                      </h3>
                      <p>
                        Only the bounded context supplied with this report is
                        shown.
                      </p>
                    </div>
                  </div>
                  <div className="evidence-context">
                    {contextMessages.map((message) => (
                      <article
                        className="evidence-message"
                        key={message.message_id}
                      >
                        <header>
                          <span>
                            <strong>{message.author.name}</strong>
                            <small>{chatReportLabel(message.relation)}</small>
                          </span>
                          <time dateTime={message.created_at}>
                            {formatDateTime(message.created_at)}
                          </time>
                        </header>
                        <p>
                          {message.content ?? "No text content was captured."}
                        </p>
                        <AttachmentEvidence
                          attachments={message.attachments ?? []}
                        />
                      </article>
                    ))}
                  </div>
                </section>
              ) : null}

              {detail.resolution ? (
                <section
                  className="report-resolution"
                  aria-labelledby="resolution-title"
                >
                  <h3 id="resolution-title">Resolution</h3>
                  <dl>
                    <div>
                      <dt>Action</dt>
                      <dd>{chatReportLabel(detail.resolution.action)}</dd>
                    </div>
                    <div>
                      <dt>Resolved</dt>
                      <dd>
                        <time dateTime={detail.resolution.resolved_at}>
                          {formatDateTime(detail.resolution.resolved_at)}
                        </time>
                      </dd>
                    </div>
                    {detail.resolution.moderator ? (
                      <div>
                        <dt>Moderator</dt>
                        <dd>{detail.resolution.moderator.name}</dd>
                      </div>
                    ) : null}
                  </dl>
                </section>
              ) : null}

              <footer className="report-detail__footer">
                <p id="report-evidence-boundary">
                  Review only this report’s supplied evidence. Full
                  conversations are intentionally unavailable here.
                </p>
                {detail.status === "pending" ? (
                  <div
                    className="report-actions"
                    aria-describedby="report-evidence-boundary"
                  >
                    {(["dismiss", "redact", "suspend"] as const).map(
                      (action) => (
                        <button
                          type="button"
                          key={action}
                          className={`button report-action report-action--${action}`}
                          disabled={working !== null}
                          onClick={() => void resolveReport(action)}
                        >
                          {working === action ? (
                            <LoaderCircle className="spin" size={16} />
                          ) : null}
                          {actionLabels[action]}
                        </button>
                      ),
                    )}
                  </div>
                ) : null}
              </footer>
            </div>
          ) : (
            <div className="report-detail__state">
              <span className="empty-icon">
                <MessageSquareWarning />
              </span>
              <h2 id="report-detail-title">
                {selectedSummary
                  ? "Open the report evidence"
                  : "Select a report"}
              </h2>
              <p>
                {selectedSummary
                  ? "The evidence for this report is ready to review."
                  : "Choose a queue item to review its captured evidence."}
              </p>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
