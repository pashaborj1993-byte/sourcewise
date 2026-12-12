import { useEffect, useState } from "react";
import type { Draft } from "../../../src/core/types";
import { answerToText } from "../../../src/core/extractive";
import { backend } from "../api";
import type { Dict } from "../i18n";

interface Props {
  t: Dict;
  draft: Draft;
  reviewer: string;
  setReviewer: (v: string) => void;
  activeCitation?: number;
  onCitation: (n: number) => void;
  onUpdated: (d: Draft) => void;
  setError: (e?: string) => void;
}

export function DraftCard({ t, draft, reviewer, setReviewer, activeCitation, onCitation, onUpdated, setError }: Props) {
  const [editing, setEditing] = useState(draft.mode === "abstained");
  const [text, setText] = useState(answerToText(draft));
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState("");
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    setEditing(draft.mode === "abstained" && draft.status === "pending");
    setText(answerToText(draft));
    setRejecting(false);
    setReason("");
  }, [draft.id, draft.status]);

  const act = async (fn: () => Promise<Draft>) => {
    setError(undefined);
    try {
      onUpdated(await fn());
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const pending = draft.status === "pending";
  const statusLabel = draft.status === "pending" ? t.pending : draft.status === "approved" ? t.approved : t.rejected;
  const modeLabel = draft.mode === "claude" ? draft.model ?? "Claude" : draft.mode === "extractive" ? t.modeExtractive : "";

  return (
    <article className={`draft ${draft.status}`}>
      <header>
        <div>
          <span className="eyebrow">{t.draft}</span>
          <h2>{draft.question}</h2>
        </div>
        <span className={`status ${draft.status}`}>{statusLabel}</span>
      </header>

      {draft.mode === "abstained" && <div className="warn">{t.abstained}</div>}
      {draft.reason === "no-citations" && <div className="warn">{t.noCitations}</div>}

      {draft.status === "approved" && draft.finalText ? (
        <div className="final">
          <span className="eyebrow">{t.finalText}</span>
          <p>{draft.finalText}</p>
          <button
            className="ghost"
            onClick={() => {
              void navigator.clipboard.writeText(draft.finalText!);
              setCopied(true);
              setTimeout(() => setCopied(false), 1500);
            }}
          >
            {copied ? t.copied : t.copy}
          </button>
        </div>
      ) : editing ? (
        <textarea className="editor" value={text} onChange={(e) => setText(e.target.value)} rows={6} />
      ) : (
        draft.segments.length > 0 && (
          <p className="answer">
            {draft.segments.map((s, i) => (
              <span key={i}>
                {s.text}
                {s.citations.map((n) => (
                  <button key={n} className={`cite ${activeCitation === n ? "active" : ""}`} onClick={() => onCitation(n)} title={draft.citations[n - 1]?.docTitle}>
                    {n}
                  </button>
                ))}{" "}
              </span>
            ))}
          </p>
        )
      )}

      {modeLabel && <div className="mode-note">{modeLabel}</div>}

      {pending && (
        <div className="review">
          <input value={reviewer} onChange={(e) => setReviewer(e.target.value)} placeholder={t.reviewer} aria-label={t.reviewer} />
          {rejecting ? (
            <>
              <input value={reason} onChange={(e) => setReason(e.target.value)} placeholder={t.rejectReason} aria-label={t.rejectReason} autoFocus />
              <button className="danger" disabled={!reviewer.trim() || !reason.trim()} onClick={() => act(() => backend.reject(draft.id, reviewer, reason))}>
                {t.confirmReject}
              </button>
              <button className="ghost" onClick={() => setRejecting(false)}>
                {t.cancel}
              </button>
            </>
          ) : (
            <>
              {!editing && draft.segments.length > 0 && (
                <button className="ghost" onClick={() => setEditing(true)}>
                  {t.edit}
                </button>
              )}
              <button className="ghost" onClick={() => setRejecting(true)}>
                {t.reject}
              </button>
              <button
                className="primary"
                disabled={!reviewer.trim() || (draft.mode === "abstained" && !text.trim())}
                onClick={() => act(() => backend.approve(draft.id, reviewer, editing ? text : undefined))}
              >
                {t.approve}
              </button>
            </>
          )}
        </div>
      )}

      <details className="audit">
        <summary>{t.audit}</summary>
        <ul>
          {draft.history.map((h, i) => (
            <li key={i}>
              <time>{new Date(h.at).toLocaleString()}</time> · <strong>{h.actor}</strong> {actionLabel(t, h.action)}
              {h.note && h.action === "rejected" ? `: ${h.note}` : ""}
            </li>
          ))}
        </ul>
      </details>
    </article>
  );
}

function actionLabel(t: Dict, a: Draft["history"][number]["action"]) {
  return { created: t.created, edited: t.edited, approved: t.approvedAct, rejected: t.rejectedAct }[a];
}
