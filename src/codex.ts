import { applyPatchPaths } from "./applyPatch.js";
import { isRecord } from "./guards.js";
import { appendLines } from "./lines.js";
import { renderToolInput, renderValue, TOOL_MARK } from "./textExtract.js";
import type { ContentKind, ToolCall, ToolResult, Turn } from "./types.js";

/**
 * Codex records `cwd` only on `session_meta` / `turn_context`, so a parser
 * reading one message line in isolation cannot fill it.
 */
export interface CodexFileState {
  sessionId?: string | undefined;
  threadId?: string | undefined;
  cwd?: string | undefined;
  /** Branch at session start: Codex records it on `session_meta` only. */
  gitBranch?: string | undefined;
  branchRead?: boolean | undefined;
  forkedFromId?: string | undefined;
  isSubagent: boolean;
}

export function newCodexFileState(): CodexFileState {
  return { isSubagent: false };
}

function str(value: unknown): string | undefined {
  return typeof value === "string" && value !== "" ? value : undefined;
}

/**
 * Only the first names the thread and its branch: a rollout carries its
 * ancestors' meta below its own, and last-wins hid the file's own id.
 */
function applySessionMeta(
  payload: Record<string, unknown>,
  state: CodexFileState,
): void {
  const cwd = str(payload["cwd"]);
  if (cwd !== undefined) state.cwd = cwd;
  if (state.branchRead !== true) {
    const git = payload["git"];
    state.gitBranch = isRecord(git) ? str(git["branch"]) : undefined;
    state.branchRead = true;
  }
  if (state.sessionId !== undefined) return;

  const threadSource = str(payload["thread_source"]);
  state.sessionId = str(payload["session_id"]) ?? str(payload["id"]);
  state.threadId = str(payload["id"]);
  state.forkedFromId = str(payload["forked_from_id"]);
  state.isSubagent = threadSource !== undefined && threadSource !== "user";
}

/**
 * `developer` carries injected instructions rather than anything either party
 * said, so it maps onto the flag Claude sets for the same content, `isMeta`.
 */
function readRole(
  role: string | undefined,
): { role: string; isMeta: boolean } | undefined {
  if (role === "user" || role === "assistant") return { role, isMeta: false };
  if (role === "developer") return { role: "user", isMeta: true };
  return undefined;
}

/** An exact list, not "anything but `user.text`": hiding a prompt costs more than showing one. */
const INJECTED_USER_KINDS: ReadonlySet<string> = new Set([
  "agents_md.instructions",
  "environments.environment_context",
  "goal.internal_context",
  "daemon_recovery.internal_context",
]);

function isInjectedUserMessage(payload: Record<string, unknown>): boolean {
  const content = payload["content"];
  const metadata = payload["internal_chat_message_metadata_passthrough"];
  if (!Array.isArray(content) || !isRecord(metadata)) return false;
  const kinds = metadata["content_item_kinds"];
  return (
    Array.isArray(kinds) &&
    kinds.length > 0 &&
    kinds.length === content.length &&
    kinds.every((k) => typeof k === "string" && INJECTED_USER_KINDS.has(k))
  );
}

function collectMessageText(content: unknown): string[] {
  if (typeof content === "string")
    return content === "" ? [] : content.split("\n");
  if (!Array.isArray(content)) return [];
  const out: string[] = [];
  for (const block of content) {
    if (!isRecord(block)) continue;
    const text = block["text"];
    if (typeof text === "string" && text !== "")
      appendLines(out, text.split("\n"));
  }
  return out;
}

function parseArguments(raw: string): unknown {
  try {
    return JSON.parse(raw);
  } catch {
    return raw;
  }
}

function withInput(
  payload: Record<string, unknown>,
  name: string,
  input: unknown,
  paths: string[] = [],
): ToolCall {
  const id = str(payload["call_id"]);
  return {
    ...(id !== undefined ? { id } : {}),
    name,
    paths,
    ...(input != null ? { input } : {}),
  };
}

function readToolCall(
  payload: Record<string, unknown>,
): { toolCall: ToolCall; textLines: string[] } | undefined {
  const name = str(payload["name"]) ?? "";
  const header = name === "" ? [] : [`${TOOL_MARK} ${name}`];

  let input: unknown;
  let body: string[];
  if (payload["type"] === "function_call") {
    input = payload["arguments"];
    if (typeof input === "string") input = parseArguments(input);
    const legacy = payload["input"];
    body =
      input === undefined && typeof legacy === "string"
        ? legacy.split("\n")
        : renderToolInput(input);
  } else {
    input = payload["input"];
    const raw = payload["input"] ?? payload["arguments"];
    body = typeof raw === "string" ? raw.split("\n") : [];
  }

  const textLines = [...header, ...body];
  if (textLines.length === 0) return undefined;
  // Codex records `apply_patch` edits only inside `exec` source.
  const paths =
    payload["type"] === "custom_tool_call" &&
    name === "exec" &&
    typeof input === "string"
      ? applyPatchPaths(input)
      : [];
  return { toolCall: withInput(payload, name, input, paths), textLines };
}

function readSearchCall(
  payload: Record<string, unknown>,
): { toolCall: ToolCall; textLines: string[] } | undefined {
  const name = str(payload["type"]) ?? "";
  const input =
    name === "web_search_call" ? payload["action"] : payload["arguments"];
  if (!isRecord(input) || Object.keys(input).length === 0) return undefined;

  return {
    toolCall: withInput(payload, name, input),
    textLines: [`${TOOL_MARK} ${name}`, ...renderToolInput(input)],
  };
}

/**
 * Only the summary is read because the reasoning body sits in
 * `encrypted_content`; older rollouts are the ones carrying a summary at all.
 */
function readReasoning(payload: Record<string, unknown>): string[] {
  const summary = payload["summary"];
  if (!Array.isArray(summary)) return [];
  const out: string[] = [];
  for (const block of summary) {
    if (!isRecord(block)) continue;
    const text = block["text"];
    if (typeof text === "string" && text !== "")
      appendLines(out, text.split("\n"));
  }
  return out;
}

function readToolResult(payload: Record<string, unknown>): ToolResult {
  const callId = str(payload["call_id"]);
  return { ...(callId !== undefined ? { callId } : {}), isError: null };
}

function readToolOutput(payload: Record<string, unknown>): string[] {
  const output = payload["output"];
  if (typeof output === "string") {
    let text = output;
    try {
      const decoded: unknown = JSON.parse(output);
      text = renderValue(decoded);
    } catch {
      // Plain-text tool output needs no decoding.
    }
    return text === "" ? [] : text.split("\n");
  }
  return collectMessageText(output);
}

export function absorbCodexMeta(
  lineType: unknown,
  payload: Record<string, unknown>,
  state: CodexFileState,
): boolean {
  if (lineType === "session_meta") {
    applySessionMeta(payload, state);
    return true;
  }
  if (lineType === "turn_context") {
    const cwd = str(payload["cwd"]);
    if (cwd !== undefined) state.cwd = cwd;
    return true;
  }
  return false;
}

/**
 * Undefined for the bookkeeping records that dominate a rollout file, since
 * they hold no searchable text; `state` still absorbs metadata they carry.
 */
export function parseCodexLine(
  file: string,
  lineIndex: number,
  line: string,
  state: CodexFileState,
): Turn | undefined {
  let parsed: unknown;
  try {
    parsed = JSON.parse(line);
  } catch {
    return undefined;
  }
  if (!isRecord(parsed)) return undefined;

  const payload = isRecord(parsed["payload"]) ? parsed["payload"] : undefined;
  if (payload === undefined) return undefined;

  const lineType = parsed["type"];
  if (absorbCodexMeta(lineType, payload, state)) return undefined;
  if (lineType !== "response_item") return undefined;

  let role: string;
  let isMeta: boolean;
  let textLines: string[];
  let toolCalls: ToolCall[] = [];
  let toolResults: ToolResult[] = [];
  let contentKind: ContentKind;

  switch (payload["type"]) {
    case "message": {
      const kind = readRole(str(payload["role"]));
      if (kind === undefined) return undefined;
      role = kind.role;
      isMeta =
        kind.isMeta ||
        (payload["role"] === "user" && isInjectedUserMessage(payload));
      textLines = collectMessageText(payload["content"]);
      contentKind = "text";
      break;
    }
    case "agent_message": {
      role = "assistant";
      isMeta = false;
      textLines = collectMessageText(payload["content"]);
      contentKind = "text";
      break;
    }
    case "custom_tool_call":
    case "function_call": {
      const call = readToolCall(payload);
      if (call === undefined) return undefined;
      role = "assistant";
      isMeta = false;
      textLines = call.textLines;
      toolCalls = [call.toolCall];
      contentKind = "tool_use";
      break;
    }
    case "web_search_call":
    case "tool_search_call": {
      const call = readSearchCall(payload);
      if (call === undefined) return undefined;
      role = "assistant";
      isMeta = false;
      textLines = call.textLines;
      toolCalls = [call.toolCall];
      contentKind = "tool_use";
      break;
    }
    case "reasoning": {
      role = "assistant";
      isMeta = false;
      textLines = readReasoning(payload);
      contentKind = "thinking";
      break;
    }
    case "custom_tool_call_output":
    case "function_call_output": {
      role = "user";
      isMeta = false;
      textLines = readToolOutput(payload);
      // Codex records no outcome, so `isError` stays `null` rather than guessing
      // from the paired call's `status`, which is `completed` even for failures.
      toolResults = [readToolResult(payload)];
      contentKind = "tool_result";
      break;
    }
    default:
      return undefined;
  }

  if (textLines.length === 0 && toolResults.length === 0) return undefined;

  const timestamp = str(parsed["timestamp"]);
  const parsedTs = timestamp === undefined ? NaN : Date.parse(timestamp);

  return {
    file,
    lineIndex,
    source: "codex",
    role,
    sessionId: state.sessionId,
    timestamp,
    timestampMs: Number.isNaN(parsedTs) ? undefined : parsedTs,
    cwd: state.cwd,
    gitBranch: state.gitBranch,
    isMeta,
    isSidechain: state.isSubagent,
    agentId: state.isSubagent ? state.threadId : undefined,
    textLines,
    toolCalls,
    toolResults,
    contentKinds: [contentKind],
  };
}
