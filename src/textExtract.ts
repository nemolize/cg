import { isRecord } from "./guards.js";
import type { ContentKind, ToolCall, ToolResult } from "./types.js";

/** Text lines plus the tool calls `--tool` / `--file` filter on. */
export interface ExtractedContent {
  textLines: string[];
  toolCalls: ToolCall[];
  toolResults: ToolResult[];
  contentKinds: ContentKind[];
}

/**
 * Extract searchable text lines from a transcript line's `message.content`.
 *
 * `content` is either a plain string or an array of content blocks. Blocks come
 * in several shapes (text / thinking / tool_use / tool_result / image); each is
 * flattened to zero or more text lines. Anything unrecognised is skipped rather
 * than throwing — the schema is undocumented and drifts, so extraction degrades
 * gracefully. A block's own text may contain newlines; those are split so that
 * matching and `-C N` context operate per visual line.
 *
 * Tool calls are collected structurally too: the rendered lines lose which
 * field a value came from.
 */
export function extractContent(content: unknown): ExtractedContent {
  const out: string[] = [];
  const found: Structural = {
    toolCalls: [],
    toolResults: [],
    kinds: new Set(),
  };
  collect(content, out, 0, found);
  return {
    textLines: out.flatMap((s) => s.split("\n")),
    toolCalls: found.toolCalls,
    toolResults: found.toolResults,
    contentKinds: [...found.kinds],
  };
}

/** Text-only view of {@link extractContent}. */
export function extractTextLines(content: unknown): string[] {
  return extractContent(content).textLines;
}

const MAX_DEPTH = 8;

interface Structural {
  toolCalls: ToolCall[];
  toolResults: ToolResult[];
  kinds: Set<ContentKind>;
}

function collect(
  node: unknown,
  out: string[],
  depth: number,
  found: Structural | null,
): void {
  if (node == null || depth > MAX_DEPTH) return;

  if (typeof node === "string") {
    if (node.length > 0) {
      out.push(node);
      found?.kinds.add("text");
    }
    return;
  }

  if (Array.isArray(node)) {
    for (const item of node) collect(item, out, depth + 1, found);
    return;
  }

  if (!isRecord(node)) return;
  const block = node;

  switch (block["type"]) {
    case "text":
      collect(block["text"], out, depth + 1, found);
      return;
    case "thinking": {
      const thinking = block["thinking"];
      if (typeof thinking === "string" && thinking.length > 0) {
        found?.kinds.add("thinking");
      }
      collect(thinking, out, depth + 1, null);
      return;
    }
    case "tool_result":
      // A `tool_use` or `tool_result` echoed back inside a result is data, not
      // one the session made, so collection stops here (text still extracts).
      found?.toolResults.push(readToolResult(block));
      found?.kinds.add("tool_result");
      collect(block["content"], out, depth + 1, null);
      return;
    case "tool_use":
      found?.kinds.add("tool_use");
      collectToolUse(block, out, found?.toolCalls ?? null);
      return;
    case "image":
      found?.kinds.add("image");
      return; // no text to search
    default:
      if (typeof block["text"] === "string") out.push(block["text"]);
      return;
  }
}

function readToolResult(block: Record<string, unknown>): ToolResult {
  const callId = block["tool_use_id"];
  const isError = block["is_error"];
  return {
    ...(typeof callId === "string" && callId !== "" ? { callId } : {}),
    isError: typeof isError === "boolean" ? isError : null,
  };
}

/** Prefix identifying a tool-call header line in the output. */
export const TOOL_MARK = "⚙";

/**
 * Matching only these keeps a `Grep --path` scoping a search distinguishable
 * from an `Edit` of the same file — which session *targeted* it is the question.
 */
const PATH_FIELDS = new Set(["file_path", "notebook_path"]);

/**
 * Values keep their real newlines so `-C N` shows a hit's neighbourhood rather
 * than a whole heredoc.
 */
function collectToolUse(
  block: Record<string, unknown>,
  out: string[],
  toolCalls: ToolCall[] | null,
): void {
  const name = typeof block["name"] === "string" ? block["name"] : "";
  const id = block["id"];
  if (name !== "") out.push(`${TOOL_MARK} ${name}`);

  const input = block["input"];
  appendLines(out, renderToolInput(input));
  const paths = isRecord(input)
    ? Object.entries(input).flatMap(([key, value]) =>
        PATH_FIELDS.has(key) && typeof value === "string" && value !== ""
          ? [value]
          : [],
      )
    : [];

  // A nameless, pathless call matches neither filter and would only render as
  // an empty `[]` label.
  if (name !== "" || paths.length > 0) {
    toolCalls?.push({
      ...(typeof id === "string" && id !== "" ? { id } : {}),
      name,
      paths,
      ...(input != null ? { input } : {}),
    });
  }
}

/**
 * Not `out.push(...lines)`: a spread passes every line as a call argument, and a
 * record with enough lines exceeds the engine's argument limit.
 */
export function appendLines(out: string[], lines: readonly string[]): void {
  for (const line of lines) out.push(line);
}

export function renderToolInput(input: unknown): string[] {
  if (input == null) return [];
  const lines = isRecord(input)
    ? Object.entries(input).map(
        ([key, value]) => `${key}: ${renderValue(value)}`,
      )
    : [renderValue(input)];
  return lines.flatMap((line) => line.split("\n"));
}

/**
 * Nested strings are spliced in raw rather than JSON-escaped, so a value's own
 * newlines become real lines while a literal backslash-n in the data stays
 * literal. Strings are not recursively parsed as JSON.
 */
export function renderValue(value: unknown, depth = 0): string {
  if (typeof value === "string") return value;
  if (depth > MAX_DEPTH) return safeStringify(value);
  if (Array.isArray(value)) {
    return `[${value.map((v) => renderValue(v, depth + 1)).join(", ")}]`;
  }
  if (isRecord(value)) {
    const fields = Object.entries(value).map(
      ([k, v]) => `${k}: ${renderValue(v, depth + 1)}`,
    );
    return `{${fields.join(", ")}}`;
  }
  return safeStringify(value);
}

function safeStringify(value: unknown): string {
  try {
    // The lib types this as `string`, but it returns `undefined` for
    // `undefined` and any value that serialises to nothing.
    // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition
    return JSON.stringify(value) ?? "";
  } catch {
    return "";
  }
}
