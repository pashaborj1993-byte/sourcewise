import { describe, expect, it } from "vitest";
import { providerFromEnv, residencyProblems, supportsServerFallbacks } from "../src/server/provider";

describe("Provider and EU residency", () => {
  it("defaults to EU locations for Bedrock and Vertex", () => {
    expect(providerFromEnv({ CLAUDE_PROVIDER: "bedrock" })).toMatchObject({ region: "eu-central-1", model: "eu.anthropic.claude-opus-5-5" });
    expect(providerFromEnv({ CLAUDE_PROVIDER: "vertex" })).toMatchObject({ region: "eu", model: "claude-opus-5-5" });
    expect(providerFromEnv({})).toMatchObject({ provider: "anthropic", model: "claude-opus-5-5" });
    expect(() => providerFromEnv({ CLAUDE_PROVIDER: "openai" })).toThrow(/CLAUDE_PROVIDER/);
  });

  it("sends server-side fallbacks only to the Claude API", () => {
    expect(supportsServerFallbacks(providerFromEnv({}))).toBe(true);
    expect(supportsServerFallbacks(providerFromEnv({ CLAUDE_PROVIDER: "bedrock" }))).toBe(false);
  });

  it("accepts EU configurations", () => {
    expect(residencyProblems(providerFromEnv({ CLAUDE_PROVIDER: "bedrock" }), "eu", true)).toEqual([]);
    expect(residencyProblems(providerFromEnv({ CLAUDE_PROVIDER: "vertex", CLOUD_ML_REGION: "europe-west4" }), "eu", true)).toEqual([]);
    // Offline mode sends nothing anywhere.
    expect(residencyProblems(providerFromEnv({}), "eu", false)).toEqual([]);
  });

  it("refuses configurations that could leave the EU", () => {
    expect(residencyProblems(providerFromEnv({ ANTHROPIC_API_KEY: "k" }), "eu", true)[0]).toMatch(/anthropic/);
    expect(residencyProblems(providerFromEnv({ CLAUDE_PROVIDER: "bedrock", CLAUDE_MODEL: "global.anthropic.claude-opus-5-5" }), "eu", true)[0]).toMatch(/EU inference profile/);
    expect(residencyProblems(providerFromEnv({ CLAUDE_PROVIDER: "bedrock", AWS_REGION: "us-east-1" }), "eu", true)[0]).toMatch(/AWS_REGION/);
    expect(residencyProblems(providerFromEnv({ CLAUDE_PROVIDER: "vertex", CLOUD_ML_REGION: "global" }), "eu", true)[0]).toMatch(/CLOUD_ML_REGION/);
    expect(residencyProblems(providerFromEnv({ VOYAGE_API_KEY: "v" }), "eu", false)[0]).toMatch(/Voyage/);
    expect(residencyProblems(providerFromEnv({ ANTHROPIC_API_KEY: "k" }), "any", true)).toEqual([]);
  });
});
