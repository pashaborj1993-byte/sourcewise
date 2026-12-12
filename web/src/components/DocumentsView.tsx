import { useState } from "react";
import { backend, type DocumentInfo } from "../api";
import type { Dict } from "../i18n";

export function DocumentsView(props: { t: Dict; docs: DocumentInfo[]; uploads: boolean; onUploaded: () => Promise<void>; setError: (e?: string) => void }) {
  const { t, docs, uploads } = props;
  const [busy, setBusy] = useState(false);
  return (
    <main className="docs">
      <ul>
        {docs.map((d) => (
          <li key={d.id}>
            <strong>{d.title}</strong>
            <span className="muted">
              {d.source} · {d.chunks} {t.chunks}
            </span>
          </li>
        ))}
      </ul>
      {uploads && backend.upload ? (
        <label className="upload">
          {busy ? "…" : t.upload}
          <input
            type="file"
            accept=".md,.txt,.pdf,.markdown"
            disabled={busy}
            onChange={async (e) => {
              const file = e.target.files?.[0];
              if (!file) return;
              setBusy(true);
              props.setError(undefined);
              try {
                await backend.upload!(file);
                await props.onUploaded();
              } catch (err) {
                props.setError((err as Error).message);
              } finally {
                setBusy(false);
                e.target.value = "";
              }
            }}
          />
        </label>
      ) : (
        <p className="muted">{t.uploadDisabled}</p>
      )}
    </main>
  );
}
