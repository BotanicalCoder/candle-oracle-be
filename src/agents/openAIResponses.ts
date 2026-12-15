import { z } from "zod";

import { logger } from "../utils/logger";

const OPENAI_REVIEW_LOG_LIMIT = 12000;

export function extractResponseText(response: unknown): string | null {
  if (!response || typeof response !== "object") {
    return null;
  }

  const candidate = response as {
    output_text?: unknown;
    output?: Array<{
      content?: Array<{
        type?: string;
        text?: string;
      }>;
    }>;
  };

  if (typeof candidate.output_text === "string" && candidate.output_text.trim()) {
    return candidate.output_text;
  }

  if (!Array.isArray(candidate.output)) {
    return null;
  }

  const textParts: string[] = [];

  for (const item of candidate.output) {
    if (!Array.isArray(item.content)) {
      continue;
    }

    for (const part of item.content) {
      if (typeof part.text === "string" && part.text.trim()) {
        textParts.push(part.text);
      }
    }
  }

  return textParts.length > 0 ? textParts.join("\n").trim() : null;
}

export function normalizeJsonText(value: string): string {
  const trimmed = value.trim();

  if (trimmed.startsWith("```")) {
    return trimmed
      .replace(/^```[a-zA-Z0-9_-]*\s*/, "")
      .replace(/\s*```$/, "")
      .trim();
  }

  return trimmed;
}

export function extractResponseFailureReason(response: unknown): string | null {
  if (!response || typeof response !== "object") {
    return null;
  }

  const candidate = response as {
    error?: { message?: unknown } | null;
    incomplete_details?: { reason?: unknown } | null;
    output?: Array<{
      content?: Array<{
        type?: string;
        refusal?: string;
      }>;
    }>;
  };

  if (candidate.error && typeof candidate.error.message === "string" && candidate.error.message.trim()) {
    return candidate.error.message.trim();
  }

  if (
    candidate.incomplete_details &&
    typeof candidate.incomplete_details.reason === "string" &&
    candidate.incomplete_details.reason.trim()
  ) {
    return `the Responses API returned an incomplete result (${candidate.incomplete_details.reason.trim()})`;
  }

  if (Array.isArray(candidate.output)) {
    for (const item of candidate.output) {
      if (!Array.isArray(item.content)) {
        continue;
      }

      for (const part of item.content) {
        if (part.type === "refusal" && typeof part.refusal === "string" && part.refusal.trim()) {
          return `the model refused the final review: ${part.refusal.trim()}`;
        }
      }
    }
  }

  return null;
}

export function isMaxOutputTokensIncomplete(response: unknown): boolean {
  if (!response || typeof response !== "object") {
    return false;
  }

  const candidate = response as {
    incomplete_details?: { reason?: unknown } | null;
  };

  return candidate.incomplete_details?.reason === "max_output_tokens";
}

function serializeOpenAIResponse(response: unknown): string {
  try {
    const serialized = JSON.stringify(
      response,
      (_key, value) => {
        if (typeof value === "bigint") {
          return value.toString();
        }

        if (value instanceof Error) {
          return {
            name: value.name,
            message: value.message,
            stack: value.stack
          };
        }

        return value;
      },
      2
    );

    if (!serialized) {
      return "[empty OpenAI response]";
    }

    return serialized.length > OPENAI_REVIEW_LOG_LIMIT
      ? `${serialized.slice(0, OPENAI_REVIEW_LOG_LIMIT)}... [truncated]`
      : serialized;
  } catch (error) {
    return error instanceof Error && error.message.trim()
      ? `[unserializable OpenAI response: ${error.message.trim()}]`
      : "[unserializable OpenAI response]";
  }
}

export function logOpenAIResponseDiagnostic(stage: string, response: unknown): void {
  logger.error(`OpenAI response diagnostic (${stage}): ${serializeOpenAIResponse(response)}`);
}

export function extractStructuredOutput<T>(response: unknown, schema: z.ZodType<T>): T | null {
  if (!response || typeof response !== "object") {
    return null;
  }

  const candidate = response as {
    output_parsed?: unknown;
    output?: Array<{
      content?: Array<{
        type?: string;
        parsed?: unknown;
      }>;
    }>;
  };

  const parsedTopLevel = schema.safeParse(candidate.output_parsed);
  if (parsedTopLevel.success) {
    return parsedTopLevel.data;
  }

  if (Array.isArray(candidate.output)) {
    for (const item of candidate.output) {
      if (!Array.isArray(item.content)) {
        continue;
      }

      for (const part of item.content) {
        if (part.type !== "output_text") {
          continue;
        }

        const parsedContent = schema.safeParse(part.parsed);
        if (parsedContent.success) {
          return parsedContent.data;
        }
      }
    }
  }

  const outputText = extractResponseText(response);
  if (!outputText) {
    return null;
  }

  try {
    const parseAttempt = schema.safeParse(JSON.parse(normalizeJsonText(outputText)));
    return parseAttempt.success ? parseAttempt.data : null;
  } catch (error) {
    const message = error instanceof Error && error.message.trim() ? error.message.trim() : "unknown JSON parse error";
    logger.error(
      `OpenAI review JSON parse failed: ${message}. Raw output text: ${normalizeJsonText(outputText).slice(0, OPENAI_REVIEW_LOG_LIMIT)}`
    );
    return null;
  }
}

export type OpenAIWebSource = {
  title: string;
  url: string;
};

function normalizeWebSource(candidate: unknown): OpenAIWebSource | null {
  if (!candidate || typeof candidate !== "object") {
    return null;
  }

  const entry = candidate as {
    title?: unknown;
    url?: unknown;
  };

  if (typeof entry.title !== "string" || !entry.title.trim()) {
    return null;
  }

  if (typeof entry.url !== "string" || !entry.url.trim()) {
    return null;
  }

  return {
    title: entry.title.trim(),
    url: entry.url.trim()
  };
}

export function extractWebSearchSources(response: unknown): OpenAIWebSource[] {
  if (!response || typeof response !== "object") {
    return [];
  }

  const candidate = response as {
    output?: Array<{
      type?: string;
      action?: {
        sources?: unknown;
      };
      content?: Array<{
        type?: string;
        annotations?: Array<{
          type?: string;
          title?: unknown;
          url?: unknown;
        }>;
      }>;
    }>;
  };

  const sources: OpenAIWebSource[] = [];
  const seen = new Set<string>();

  const addSource = (source: OpenAIWebSource | null): void => {
    if (!source) {
      return;
    }

    const key = `${source.title}::${source.url}`;
    if (seen.has(key)) {
      return;
    }

    seen.add(key);
    sources.push(source);
  };

  if (!Array.isArray(candidate.output)) {
    return sources;
  }

  for (const item of candidate.output) {
    if (Array.isArray(item.action?.sources)) {
      for (const source of item.action.sources) {
        addSource(normalizeWebSource(source));
      }
    }

    if (!Array.isArray(item.content)) {
      continue;
    }

    for (const part of item.content) {
      if (!Array.isArray(part.annotations)) {
        continue;
      }

      for (const annotation of part.annotations) {
        if (annotation.type !== "url_citation") {
          continue;
        }

        addSource(normalizeWebSource(annotation));
      }
    }
  }

  return sources;
}
