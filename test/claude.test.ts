import type Anthropic from "@anthropic-ai/sdk";
import { describe, expect, it, vi } from "vitest";
import { claudeGenerator } from "../src/server/claude";
import type { RetrievalHit } from "../src/core/types";

const hit = (id: string, text: string): RetrievalHit => ({
  chunk: { id, docId: id.split("#")[0]!, docTitle: "Reisekostenrichtlinie", source: "r.md", section: "Verkehrsmittel", text, start: 0, end: text.length },
  score: 1,
  coverage: 1,
});

function fakeClient(response: unknown) {
  const create = vi.fn().mockResolvedValue(response);
  return { client: { beta: { messages: { create } } } as unknown as Anthropic, create };
}

describe("claudeGenerator", () => {
  const hits = [hit("reise#1", "Für Fahrten mit dem privaten PKW werden 0,30 Euro pro Kilometer erstattet."), hit("reise#2", "Parkgebühren werden gegen Beleg erstattet.")];

  it("sends each passage as a citable document and maps citations back to chunks", async () => {
    const { client, create } = fakeClient({
      model: "claude-opus-5-5",
      stop_reason: "end_turn",
      content: [
        { type: "text", text: "Sie erhalten ", citations: null },
        {
          type: "text",
          text: "0,30 Euro pro Kilometer",
          citations: [{ type: "char_location", document_index: 0, start_char_index: 0, end_char_index: 70, cited_text: "Für Fahrten mit dem privaten PKW werden 0,30 Euro pro Kilometer erstattet." }],
        },
        { type: "text", text: ".", citations: null },
      ],
    });
    const answer = await claudeGenerator({ client }).generate("Kilometergeld?", hits);

    const req = create.mock.calls[0]![0];
    expect(req.model).toBe("claude-opus-5-5");
    expect(req.fallbacks).toBe("default");
    expect(req.messages[0].content).toHaveLength(3);
    expect(req.messages[0].content[0]).toMatchObject({ type: "document", citations: { enabled: true } });

    expect(answer.mode).toBe("claude");
    expect(answer.citations).toHaveLength(1);
    expect(answer.citations[0]).toMatchObject({ n: 1, chunkId: "reise#1", docTitle: "Reisekostenrichtlinie" });
    expect(answer.segments.map((s) => s.citations)).toEqual([[], [1], []]);
    expect(answer.reason).toBeUndefined();
  });

  it("flags answers without any citation for the reviewer", async () => {
    const { client } = fakeClient({
      model: "claude-opus-5-5",
      stop_reason: "end_turn",
      content: [{ type: "text", text: "Dazu enthalten die Unterlagen keine Angaben.", citations: null }],
    });
    const answer = await claudeGenerator({ client }).generate("Gehalt?", hits);
    expect(answer.reason).toBe("no-citations");
  });

  it("turns a refusal into an abstained draft instead of throwing", async () => {
    const { client } = fakeClient({ model: "claude-opus-5-5", stop_reason: "refusal", content: [] });
    const answer = await claudeGenerator({ client }).generate("?", hits);
    expect(answer).toMatchObject({ mode: "abstained", reason: "model-refusal" });
  });
});
