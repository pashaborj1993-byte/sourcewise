import { useState } from "react";
import type { Draft, DraftStatus } from "../../../src/core/types";
import type { Dict } from "../i18n";

export function ReviewQueueView({ t, drafts, onOpen }: { t: Dict; drafts: Draft[]; onOpen: (d: Draft) => void }) {
  const [filter, setFilter] = useState<DraftStatus | "all">("pending");
  const shown = drafts.filter((d) => filter === "all" || d.status === filter);
  const label = (s: DraftStatus | "all") => (s === "all" ? t.all : s === "pending" ? t.pending : s === "approved" ? t.approved : t.rejected);
  return (
    <main className="queue">
      <div className="filters">
        {(["pending", "approved", "rejected", "all"] as const).map((s) => (
          <button key={s} className={`chip ${filter === s ? "active" : ""}`} onClick={() => setFilter(s)}>
            {label(s)} ({s === "all" ? drafts.length : drafts.filter((d) => d.status === s).length})
          </button>
        ))}
      </div>
      {shown.length === 0 ? (
        <p className="muted">{t.queueEmpty}</p>
      ) : (
        <ul>
          {shown.map((d) => (
            <li key={d.id} onClick={() => onOpen(d)}>
              <span className={`status ${d.status}`}>{label(d.status)}</span>
              <span className="q">{d.question}</span>
              <span className="muted">
                {d.citations.length} {t.sources.toLowerCase()} · {new Date(d.createdAt).toLocaleString()}
              </span>
            </li>
          ))}
        </ul>
      )}
    </main>
  );
}
