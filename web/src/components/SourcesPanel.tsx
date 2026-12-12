import { useEffect, useRef } from "react";
import type { Citation, Draft } from "../../../src/core/types";
import type { Dict } from "../i18n";

export function SourcesPanel({ t, draft, active, onSelect }: { t: Dict; draft?: Draft; active?: number; onSelect: (n: number) => void }) {
  const refs = useRef<Record<number, HTMLLIElement | null>>({});
  useEffect(() => {
    if (active) refs.current[active]?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }, [active]);

  return (
    <div className="sources">
      <h3>{t.sources}</h3>
      {!draft || draft.citations.length === 0 ? (
        <p className="muted">{draft ? t.noSourcesFound : t.noSources}</p>
      ) : (
        <ol>
          {draft.citations.map((c) => (
            <li key={c.n} ref={(el) => {
              refs.current[c.n] = el;
            }} className={active === c.n ? "active" : ""} onClick={() => onSelect(c.n)}>
              <div className="src-head">
                <span className="num">{c.n}</span>
                <div>
                  <strong>{c.docTitle}</strong>
                  <span className="muted">
                    {c.section}
                    {c.page ? ` · ${t.page} ${c.page}` : ""}
                  </span>
                </div>
              </div>
              <Passage citation={c} />
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

/** Shows the retrieved passage with the cited quote highlighted. */
function Passage({ citation }: { citation: Citation }) {
  const passage = (citation.passage ?? citation.quote).replace(/^#+\s.*$/gm, "").trim();
  const quote = citation.quote.trim();
  const idx = quote ? passage.indexOf(quote) : -1;
  if (idx < 0) return <blockquote>{quote || passage}</blockquote>;
  return (
    <blockquote>
      {passage.slice(Math.max(0, idx - 220), idx).replace(/^\S*\s/, idx > 220 ? "… " : "")}
      <mark>{quote}</mark>
      {passage.slice(idx + quote.length, idx + quote.length + 220)}
      {idx + quote.length + 220 < passage.length ? " …" : ""}
    </blockquote>
  );
}
