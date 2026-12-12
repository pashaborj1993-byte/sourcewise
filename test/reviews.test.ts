import { describe, expect, it } from "vitest";
import { memoryStorage, ReviewQueue } from "../src/core/reviews";
import type { GeneratedAnswer } from "../src/core/types";

const answer: GeneratedAnswer = {
  mode: "extractive",
  segments: [{ text: "Es gibt 30 Urlaubstage.", citations: [1] }],
  citations: [],
};

function queue() {
  let i = 0;
  return new ReviewQueue(memoryStorage(), () => new Date("2026-12-01T10:00:00Z"), () => `d${++i}`);
}

describe("ReviewQueue", () => {
  it("creates pending drafts with an audit entry", () => {
    const q = queue();
    const d = q.create("Wie viele Urlaubstage?", answer, []);
    expect(d.status).toBe("pending");
    expect(d.history).toEqual([{ at: "2026-12-01T10:00:00.000Z", actor: "system", action: "created", note: "extractive" }]);
  });

  it("approves unchanged answers with the cited text", () => {
    const q = queue();
    const d = q.approve(q.create("Frage?", answer, []).id, "Petra");
    expect(d.status).toBe("approved");
    expect(d.finalText).toBe("Es gibt 30 Urlaubstage. [1]");
    expect(d.history.map((h) => h.action)).toEqual(["created", "approved"]);
  });

  it("records edits before approval", () => {
    const q = queue();
    const d = q.approve(q.create("Frage?", answer, []).id, "Petra", "Vollzeit: 30 Tage.");
    expect(d.finalText).toBe("Vollzeit: 30 Tage.");
    expect(d.history.map((h) => h.action)).toEqual(["created", "edited", "approved"]);
  });

  it("requires a reason to reject and a reviewer name", () => {
    const q = queue();
    const id = q.create("Frage?", answer, []).id;
    expect(() => q.reject(id, "Petra", " ")).toThrow(/reason/);
    expect(() => q.approve(id, "")).toThrow(/Reviewer/);
    expect(q.reject(id, "Petra", "Veraltet").status).toBe("rejected");
  });

  it("never lets a decided draft change again", () => {
    const q = queue();
    const id = q.create("Frage?", answer, []).id;
    q.approve(id, "Petra");
    expect(() => q.reject(id, "Jonas", "zu spät")).toThrow(/already approved/);
  });

  it("needs a written answer to approve an abstained draft", () => {
    const q = queue();
    const id = q.create("Frage?", { mode: "abstained", segments: [], citations: [] }, []).id;
    expect(() => q.approve(id, "Petra")).toThrow(/written answer/);
    expect(q.approve(id, "Petra", "Bitte an die Personalabteilung wenden.").status).toBe("approved");
  });

  it("persists every change through the storage adapter", () => {
    const storage = memoryStorage();
    const q = new ReviewQueue(storage);
    q.create("Frage?", answer, []);
    expect(new ReviewQueue(storage).list()).toHaveLength(1);
  });
});
