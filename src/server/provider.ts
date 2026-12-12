import Anthropic, { betaRefusalFallbackMiddleware } from "@anthropic-ai/sdk";
import { AnthropicBedrock } from "@anthropic-ai/bedrock-sdk";
import { AnthropicVertex } from "@anthropic-ai/vertex-sdk";

/**
 * Where Claude runs. `anthropic` is the Claude API (inference in the US or globally);
 * `bedrock` and `vertex` let you pin inference to the EU:
 *   - Amazon Bedrock, region eu-central-1 (Frankfurt) with the EU inference profile `eu.anthropic.…`
 *   - Google Vertex AI, multi-region `eu` (or a single `europe-*` region for models that offer one)
 */
export type ClaudeProvider = "anthropic" | "bedrock" | "vertex";

export interface ProviderConfig {
  provider: ClaudeProvider;
  model: string;
  region?: string;
  projectId?: string;
  /** Optional fallback model for refusals, used through the SDK middleware on Bedrock and Vertex. */
  fallbackModel?: string;
  /** Voyage embeddings are configured (a separate, non-EU-pinned processor). */
  embeddings: boolean;
}

/** The minimal client surface the answer generator needs; all three SDK clients provide it. */
export interface ClaudeClient {
  beta: { messages: Pick<Anthropic["beta"]["messages"], "create"> };
}

const DEFAULT_MODEL: Record<ClaudeProvider, string> = {
  anthropic: "claude-opus-5-5",
  bedrock: "eu.anthropic.claude-opus-5-5",
  vertex: "claude-opus-5-5",
};

export function providerFromEnv(env: NodeJS.ProcessEnv): ProviderConfig {
  const provider = (env.CLAUDE_PROVIDER || "anthropic").toLowerCase();
  if (provider !== "anthropic" && provider !== "bedrock" && provider !== "vertex") {
    throw new Error(`CLAUDE_PROVIDER must be anthropic, bedrock or vertex (got "${env.CLAUDE_PROVIDER}")`);
  }
  const region =
    provider === "bedrock" ? env.AWS_REGION || env.AWS_DEFAULT_REGION || "eu-central-1"
    : provider === "vertex" ? env.CLOUD_ML_REGION || "eu"
    : undefined;
  return {
    provider,
    model: env.CLAUDE_MODEL || DEFAULT_MODEL[provider],
    region,
    projectId: provider === "vertex" ? env.ANTHROPIC_VERTEX_PROJECT_ID || undefined : undefined,
    fallbackModel: env.CLAUDE_FALLBACK_MODEL || undefined,
    embeddings: Boolean(env.VOYAGE_API_KEY),
  };
}

/** True when the provider has credentials to try (the SDKs resolve the details themselves). */
export function providerConfigured(cfg: ProviderConfig, env: NodeJS.ProcessEnv): boolean {
  if (cfg.provider === "anthropic") return Boolean(env.ANTHROPIC_API_KEY || env.ANTHROPIC_AUTH_TOKEN);
  // Bedrock uses the AWS credential chain, Vertex uses Google ADC: choosing the provider is the opt-in.
  if (cfg.provider === "vertex") return Boolean(cfg.projectId);
  return true;
}

export function createClaudeClient(cfg: ProviderConfig): ClaudeClient {
  const middleware = cfg.fallbackModel ? [betaRefusalFallbackMiddleware([{ model: cfg.fallbackModel }])] : undefined;
  switch (cfg.provider) {
    case "bedrock":
      return new AnthropicBedrock({ awsRegion: cfg.region, ...(middleware ? { middleware } : {}) });
    case "vertex":
      return new AnthropicVertex({ region: cfg.region, projectId: cfg.projectId, ...(middleware ? { middleware } : {}) });
    default:
      return new Anthropic();
  }
}

/**
 * Server-side refusal fallbacks are a Claude API feature. Bedrock and Vertex don't accept the
 * parameter, so there the optional SDK middleware above handles refusals instead.
 */
export const supportsServerFallbacks = (cfg: ProviderConfig) => cfg.provider === "anthropic";

export type Residency = "eu" | "any";

/**
 * With DATA_RESIDENCY=eu, refuses any configuration that would send questions or document
 * passages to a processor outside the EU. Returns the list of problems (empty = compliant).
 */
export function residencyProblems(cfg: ProviderConfig, residency: Residency, claudeEnabled: boolean): string[] {
  if (residency !== "eu") return [];
  const problems: string[] = [];
  if (claudeEnabled) {
    if (cfg.provider === "anthropic") {
      problems.push(
        "CLAUDE_PROVIDER=anthropic runs inference in the US or globally. Use CLAUDE_PROVIDER=bedrock (eu-central-1) or vertex (eu), or ANSWER_MODE=extractive.",
      );
    }
    if (cfg.provider === "bedrock") {
      if (!cfg.region?.startsWith("eu-")) problems.push(`AWS_REGION must be an EU region (got "${cfg.region}").`);
      if (!/^(eu\.|arn:aws:bedrock:eu-)/.test(cfg.model)) {
        problems.push(
          `CLAUDE_MODEL must be an EU inference profile such as "eu.anthropic.claude-opus-5-5" (got "${cfg.model}"). "global." profiles can route outside the EU.`,
        );
      }
    }
    if (cfg.provider === "vertex" && !(cfg.region === "eu" || cfg.region?.startsWith("europe-"))) {
      problems.push(`CLOUD_ML_REGION must be "eu" or a europe-* region (got "${cfg.region}"). "global" can route outside the EU.`);
    }
  }
  if (cfg.embeddings) {
    problems.push("VOYAGE_API_KEY is set, but Voyage embeddings are not pinned to the EU. Unset it: keyword search alone reaches 100 % hit@3 on the sample set.");
  }
  return problems;
}
