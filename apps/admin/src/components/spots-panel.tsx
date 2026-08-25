"use client";

import {
  Check,
  GitMerge,
  LoaderCircle,
  MapPinned,
  Pencil,
  RefreshCw,
  Search,
  X,
} from "lucide-react";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import type {
  AdminSpot,
  AdminSpotListResponse,
  ApiErrorBody,
} from "@/lib/types";

type EditDraft = Pick<AdminSpot, "name" | "latitude" | "longitude">;

export function SpotsPanel() {
  const router = useRouter();
  const [spots, setSpots] = useState<AdminSpot[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [search, setSearch] = useState("");
  const [includeMerged, setIncludeMerged] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [mergingId, setMergingId] = useState<string | null>(null);
  const [mergeTargetId, setMergeTargetId] = useState("");
  const [draft, setDraft] = useState<EditDraft | null>(null);
  const [working, setWorking] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    const params = new URLSearchParams({
      limit: "200",
      offset: "0",
      include_merged: String(includeMerged),
    });
    if (search.trim()) params.set("search", search.trim());
    try {
      const response = await fetch(`/api/admin/spots?${params}`);
      const body: unknown = await response.json();
      if (response.status === 401 || response.status === 403) {
        router.replace("/login");
        return;
      }
      if (!response.ok) {
        throw new Error((body as ApiErrorBody).detail ?? "Could not load fishing spots");
      }
      const data = body as AdminSpotListResponse;
      setSpots(data.items);
      setTotal(data.total);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not load fishing spots");
    } finally {
      setLoading(false);
    }
  }, [includeMerged, router, search]);

  useEffect(() => {
    const timer = window.setTimeout(() => void load(), 250);
    return () => window.clearTimeout(timer);
  }, [load]);

  function beginEdit(spot: AdminSpot) {
    setMergingId(null);
    setEditingId(spot.id);
    setDraft({ name: spot.name, latitude: spot.latitude, longitude: spot.longitude });
    setError("");
    setNotice("");
  }

  function cancelModes() {
    setEditingId(null);
    setMergingId(null);
    setMergeTargetId("");
    setDraft(null);
  }

  async function save(spot: AdminSpot) {
    if (!draft?.name.trim()) {
      setError("Spot name is required.");
      return;
    }
    if (!Number.isFinite(draft.latitude) || draft.latitude < -90 || draft.latitude > 90
      || !Number.isFinite(draft.longitude) || draft.longitude < -180 || draft.longitude > 180) {
      setError("Coordinates are outside valid latitude/longitude ranges.");
      return;
    }
    setWorking(true);
    setError("");
    setNotice("");
    try {
      const response = await fetch(`/api/admin/spots/${encodeURIComponent(spot.id)}`, {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ ...draft, name: draft.name.trim(), version: spot.version }),
      });
      const body: unknown = await response.json().catch(() => ({}));
      if (response.status === 401 || response.status === 403) {
        router.replace("/login");
        return;
      }
      if (!response.ok) {
        throw new Error((body as ApiErrorBody).detail ?? "Could not update fishing spot");
      }
      setNotice(`${draft.name.trim()} was updated. Trip snapshots were not changed.`);
      cancelModes();
      await load();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not update fishing spot");
    } finally {
      setWorking(false);
    }
  }

  async function merge(source: AdminSpot) {
    const target = spots.find((spot) => spot.id === mergeTargetId && !spot.merged_into_id);
    if (!target) {
      setError("Choose an active target spot from this list.");
      return;
    }
    if (!window.confirm(
      `Merge “${source.name}” into “${target.name}”? Trips will point to the target; their saved names and coordinates will remain unchanged.`,
    )) return;

    setWorking(true);
    setError("");
    setNotice("");
    try {
      const response = await fetch(
        `/api/admin/spots/${encodeURIComponent(source.id)}/merge`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            target_id: target.id,
            source_version: source.version,
            target_version: target.version,
          }),
        },
      );
      const body = await response.json().catch(() => ({}));
      if (response.status === 401 || response.status === 403) {
        router.replace("/login");
        return;
      }
      if (!response.ok) {
        throw new Error((body as ApiErrorBody).detail ?? "Could not merge fishing spots");
      }
      const moved = Number((body as { moved_trip_count?: number }).moved_trip_count ?? 0);
      setNotice(`Merged ${source.name} into ${target.name}; ${moved} trip${moved === 1 ? "" : "s"} relinked.`);
      cancelModes();
      await load();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not merge fishing spots");
    } finally {
      setWorking(false);
    }
  }

  return <div className="page-stack">
    <div className="page-heading">
      <div>
        <p className="eyebrow">Canonical locations</p>
        <h1>Fishing spots</h1>
        <p>Rename, move, or merge shared access points without rewriting trip history.</p>
      </div>
      <span className="count-chip">{total} {total === 1 ? "spot" : "spots"}</span>
    </div>

    <section className="table-card">
      <div className="table-tools">
        <label className="search-field">
          <Search size={18} />
          <span className="sr-only">Search fishing spots</span>
          <input
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Search spot name"
            value={search}
          />
        </label>
        <label className="toggle-field">
          <input
            checked={includeMerged}
            onChange={(event) => setIncludeMerged(event.target.checked)}
            type="checkbox"
          />
          Include redirects
        </label>
        <button
          aria-label="Refresh spots"
          className="icon-button icon-button--bordered"
          onClick={() => void load()}
        >
          <RefreshCw size={17} />
        </button>
      </div>

      {error ? <div className="alert alert--error"><span>{error}</span></div> : null}
      {notice ? <div className="alert alert--success" role="status">{notice}</div> : null}

      {loading ? <div className="table-state">
        <LoaderCircle className="spin" />
        <p>Loading fishing spots...</p>
      </div> : spots.length === 0 ? <div className="table-state">
        <div className="empty-icon"><MapPinned /></div>
        <h2>No fishing spots found</h2>
        <p>Try a different search.</p>
      </div> : <div className="table-scroll">
        <table>
          <thead><tr>
            <th>Spot</th><th>Coordinates</th><th>Trips</th><th>Status</th>
            <th><span className="sr-only">Actions</span></th>
          </tr></thead>
          <tbody>{spots.map((spot) => {
            const editing = editingId === spot.id && draft;
            const merging = mergingId === spot.id;
            const merged = Boolean(spot.merged_into_id);
            return <tr key={spot.id}>
              <td>
                {editing ? <input
                  aria-label="Spot name"
                  className="table-input table-input--name"
                  maxLength={200}
                  onChange={(event) => setDraft({ ...draft, name: event.target.value })}
                  value={draft.name}
                /> : <div className="spot-cell">
                  <strong>{spot.name}</strong>
                  <small>Version {spot.version}</small>
                </div>}
              </td>
              <td>{editing ? <div className="coordinate-inputs">
                <input
                  aria-label="Latitude"
                  className="table-input"
                  onChange={(event) => setDraft({ ...draft, latitude: Number(event.target.value) })}
                  step="any"
                  type="number"
                  value={draft.latitude}
                />
                <input
                  aria-label="Longitude"
                  className="table-input"
                  onChange={(event) => setDraft({ ...draft, longitude: Number(event.target.value) })}
                  step="any"
                  type="number"
                  value={draft.longitude}
                />
              </div> : <span>{spot.latitude.toFixed(5)}, {spot.longitude.toFixed(5)}</span>}</td>
              <td>{spot.trip_count}</td>
              <td>{merged
                ? <span className="status status--rejected"><i />Redirect</span>
                : <span className="status status--active"><i />Active</span>}</td>
              <td>
                {editing ? <div className="row-actions">
                  <button className="action action--approve" disabled={working} onClick={() => void save(spot)}>
                    {working ? <LoaderCircle className="spin" size={15} /> : <Check size={15} />} Save
                  </button>
                  <button className="action" disabled={working} onClick={cancelModes}><X size={15} /> Cancel</button>
                </div> : merging ? <div className="merge-controls">
                  <select
                    aria-label="Merge target"
                    onChange={(event) => setMergeTargetId(event.target.value)}
                    value={mergeTargetId}
                  >
                    <option value="">Choose target...</option>
                    {spots.filter((candidate) => candidate.id !== spot.id && !candidate.merged_into_id)
                      .map((candidate) => <option key={candidate.id} value={candidate.id}>
                        {candidate.name} ({candidate.trip_count})
                      </option>)}
                  </select>
                  <button className="action action--suspend" disabled={working} onClick={() => void merge(spot)}>
                    {working ? <LoaderCircle className="spin" size={15} /> : <GitMerge size={15} />} Merge
                  </button>
                  <button aria-label="Cancel merge" className="icon-button" onClick={cancelModes}><X size={16} /></button>
                </div> : <div className="row-actions">
                  {!merged ? <>
                    <button className="action" onClick={() => beginEdit(spot)}><Pencil size={14} /> Edit</button>
                    <button className="action action--suspend" onClick={() => {
                      setEditingId(null);
                      setMergingId(spot.id);
                      setMergeTargetId("");
                    }}><GitMerge size={14} /> Merge</button>
                  </> : null}
                </div>}
              </td>
            </tr>;
          })}</tbody>
        </table>
      </div>}
    </section>
  </div>;
}
