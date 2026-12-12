import { useCallback, useEffect, useMemo, useState } from "react";
import type { Draft } from "../../src/core/types";
import { backend, type DocumentInfo, type Health } from "./api";
import { dict, EXAMPLES, type Lang } from "./i18n";
import { DraftCard } from "./components/DraftCard";
import { SourcesPanel } from "./components/SourcesPanel";
import { ReviewQueueView } from "./components/ReviewQueueView";
import { DocumentsView } from "./components/DocumentsView";

type Tab = "ask" | "review" | "docs";

export function App() {
  const [lang, setLang] = useState<Lang>(() => (localStorage.getItem("quellenklar.lang") as Lang) ?? "de");
  const t = dict[lang];
  const [tab, setTab] = useState<Tab>("ask");
  const [health, setHealth] = useState<Health>();
  const [docs, setDocs] = useState<DocumentInfo[]>([]);
  const [drafts, setDrafts] = useState<Draft[]>([]);
  const [current, setCurrent] = useState<Draft>();
  const [question, setQuestion] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [activeCitation, setActiveCitation] = useState<number>();
  const [reviewer, setReviewer] = useState(() => localStorage.getItem("quellenklar.reviewer") ?? "");

  useEffect(() => localStorage.setItem("quellenklar.lang", lang), [lang]);
  useEffect(() => localStorage.setItem("quellenklar.reviewer", reviewer), [reviewer]);

  const refresh = useCallback(async () => {
    const [h, d, q] = await Promise.all([backend.health(), backend.documents(), backend.drafts()]);
    setHealth(h);
    setDocs(d);
    setDrafts(q);
  }, []);

  useEffect(() => {
    refresh().catch((e: Error) => setError(e.message));
  }, [refresh]);

  const submit = async (q = question) => {
    if (q.trim().length < 3) return;
    setQuestion(q);
    setBusy(true);
    setError(undefined);
    setActiveCitation(undefined);
    try {
      const draft = await backend.ask(q.trim());
      setCurrent(draft);
      setTab("ask");
      await refresh();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const onUpdated = async (d: Draft) => {
    setCurrent(d);
    await refresh();
  };

  const pendingCount = useMemo(() => drafts.filter((d) => d.status === "pending").length, [drafts]);
  const modeLabel = health?.staticDemo ? t.modeDemo : health?.mode === "claude" ? `${t.modeClaude} · ${health.model}` : t.modeOffline;

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <div className="logo" aria-hidden>
            <span />
            <span />
            <span />
          </div>
          <div>
            <h1>Quellenklar</h1>
            <p>{t.tagline}</p>
          </div>
        </div>
        <nav className="tabs" role="tablist">
          {(["ask", "review", "docs"] as Tab[]).map((id) => (
            <button key={id} role="tab" aria-selected={tab === id} className={tab === id ? "active" : ""} onClick={() => setTab(id)}>
              {id === "ask" ? t.tabAsk : id === "review" ? t.tabReview : t.tabDocs}
              {id === "review" && pendingCount > 0 && <span className="count">{pendingCount}</span>}
            </button>
          ))}
        </nav>
        <div className="meta">
          {health && (
            <span className={`mode ${health.mode}`} title={health.embeddings ? `Embeddings: ${health.embeddings}` : "Hybrid lexical search"}>
              {modeLabel}
            </span>
          )}
          <button className="lang" onClick={() => setLang(lang === "de" ? "en" : "de")} aria-label="Sprache wechseln / switch language">
            {lang === "de" ? "EN" : "DE"}
          </button>
        </div>
      </header>

      {error && <div className="error" role="alert">{error}</div>}

      {tab === "ask" && (
        <main className="workspace">
          <section className="left">
            <form
              className="ask"
              onSubmit={(e) => {
                e.preventDefault();
                void submit();
              }}
            >
              <textarea
                value={question}
                onChange={(e) => setQuestion(e.target.value)}
                placeholder={t.askPlaceholder}
                rows={2}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey) {
                    e.preventDefault();
                    void submit();
                  }
                }}
              />
              <button type="submit" className="primary" disabled={busy || question.trim().length < 3}>
                {busy ? t.thinking : t.askButton}
              </button>
            </form>
            <div className="examples">
              <span>{t.examples}:</span>
              {EXAMPLES.map((ex) => (
                <button key={ex} className="chip" onClick={() => void submit(ex)} disabled={busy}>
                  {ex}
                </button>
              ))}
            </div>
            {current && (
              <DraftCard
                t={t}
                draft={current}
                reviewer={reviewer}
                setReviewer={setReviewer}
                activeCitation={activeCitation}
                onCitation={setActiveCitation}
                onUpdated={onUpdated}
                setError={setError}
              />
            )}
          </section>
          <aside className="right">
            <SourcesPanel t={t} draft={current} active={activeCitation} onSelect={setActiveCitation} />
          </aside>
        </main>
      )}

      {tab === "review" && (
        <ReviewQueueView
          t={t}
          drafts={drafts}
          onOpen={(d) => {
            setCurrent(d);
            setActiveCitation(undefined);
            setTab("ask");
          }}
        />
      )}

      {tab === "docs" && <DocumentsView t={t} docs={docs} uploads={Boolean(health?.uploads)} onUploaded={refresh} setError={setError} />}

      <footer>{t.footer}</footer>
    </div>
  );
}
