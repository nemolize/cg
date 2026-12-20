import { expect, test } from "vitest";

import {
  formatDumpBanner,
  formatDumpTurn,
  formatHit,
  formatHitJson,
  formatSessionLine,
  formatTimestamp,
  resumeCommand,
  shortenPath,
  shouldColor,
  SUBAGENT_MARK,
} from "../src/format.js";

test("shortenPath collapses home to ~", () => {
  expect(shortenPath("/home/u/proj", "/home/u")).toBe("~/proj");
  expect(shortenPath("/home/u", "/home/u")).toBe("~");
  expect(shortenPath("/other/path", "/home/u")).toBe("/other/path");
  expect(shortenPath(undefined, "/home/u")).toBe("?");
});

test("shortenPath does not collapse a home-prefix that is not a boundary", () => {
  expect(shortenPath("/home/username", "/home/u")).toBe("/home/username");
});

test("shouldColor honors mode then TTY", () => {
  expect(shouldColor("always", false)).toBe(true);
  expect(shouldColor("never", true)).toBe(false);
  expect(shouldColor("auto", true)).toBe(true);
  expect(shouldColor("auto", false)).toBe(false);
});

test("formatTimestamp handles missing value", () => {
  expect(formatTimestamp(undefined)).toBe("?");
});

function hit(over) {
  return {
    turn: {
      file: "/x.jsonl",
      lineIndex: 3,
      source: "claude",
      role: "user",
      sessionId: "abcdef12-3456",
      timestamp: "2026-07-10T21:34:00Z",
      timestampMs: Date.parse("2026-07-10T21:34:00Z"),
      cwd: "/home/u/proj",
      gitBranch: "main",
      isMeta: false,
      isSidechain: false,
      textLines: ["line0", "match here", "line2"],
      toolCalls: [],
      toolResults: [],
      ...over,
    },
    matchedLineIndices: [1],
  };
}

/** A pattern search — the shape that populates `matchedLines`. */
const jsonOpts = { pattern: "x" };

test("formatHitJson round-trips through JSON.parse", () => {
  const line = formatHitJson(hit(), jsonOpts, "/home/u");
  const obj = JSON.parse(line);
  expect(obj.role).toBe("user");
  expect(obj.cwdShort).toBe("~/proj");
  expect(obj.sessionId).toBe("abcdef12-3456");
  expect(obj.matchedLines).toEqual(["match here"]);
});

test("resumeCommand builds the claude --resume line", () => {
  expect(resumeCommand(hit())).toBe("claude --resume abcdef12-3456");
});

test("resumeCommand is undefined without a session id", () => {
  const h = hit();
  h.turn.sessionId = undefined;
  expect(resumeCommand(h)).toBe(undefined);
});

test("formatHitJson carries the turn's tool calls", () => {
  const h = hit();
  h.turn.toolCalls = [{ name: "Edit", paths: ["/a.ts"] }];
  expect(JSON.parse(formatHitJson(h, jsonOpts, "/home/u")).toolCalls).toEqual([
    { name: "Edit", paths: ["/a.ts"] },
  ]);
});

test("a patternless search sends no matchedLines, only the attribution", () => {
  const h = hit();
  h.turn.toolCalls = [{ name: "Edit", paths: ["/a.ts"] }];
  h.matchedLineIndices = [0, 1, 2];
  const obj = JSON.parse(
    formatHitJson(h, { pattern: undefined, tools: ["Edit"] }, "/home/u"),
  );
  expect(obj.matchedLines).toEqual([]);
  expect(obj.toolCalls).toEqual([{ name: "Edit", paths: ["/a.ts"] }]);
});

test("a patternless dump still sends the turn's lines", () => {
  const h = hit();
  h.matchedLineIndices = [0, 1, 2];
  const obj = JSON.parse(
    formatHitJson(h, { pattern: undefined, session: "abcdef12" }, "/home/u"),
  );
  expect(obj.matchedLines).toEqual(["line0", "match here", "line2"]);
});

test("formatHitJson omits toolCalls when the turn called nothing", () => {
  expect(
    JSON.parse(formatHitJson(hit(), jsonOpts, "/home/u")),
  ).not.toHaveProperty("toolCalls");
});

const opts = { context: 2, pattern: "x", regex: false, fixed: true };

test("a --tool run names the tool and its path on the header", () => {
  const h = hit();
  h.turn.toolCalls = [{ name: "Edit", paths: ["/home/u/proj/src/a.ts"] }];
  const header = formatHit(
    h,
    { ...opts, tools: ["Edit"] },
    "/home/u",
    false,
  ).split("\n")[0];
  expect(header).toContain("[Edit ~/proj/src/a.ts]");
});

test("the header names only the calls the filters selected", () => {
  const h = hit();
  h.turn.toolCalls = [
    { name: "Read", paths: ["/home/u/proj/a.ts"] },
    { name: "Edit", paths: ["/home/u/proj/b.ts"] },
  ];
  const header = formatHit(
    h,
    { ...opts, tools: ["Edit"] },
    "/home/u",
    false,
  ).split("\n")[0];
  expect(header).toContain("[Edit ~/proj/b.ts]");
  expect(header).not.toContain("Read");
});

test("a pathless tool call still names the tool", () => {
  const h = hit();
  h.turn.toolCalls = [{ name: "Bash", paths: [] }];
  const header = formatHit(
    h,
    { ...opts, tools: ["Bash"] },
    "/home/u",
    false,
  ).split("\n")[0];
  expect(header).toContain("[Bash]");
});

test("--file narrows a multi-path call to the paths it asked about", () => {
  const h = hit();
  h.turn.toolCalls = [
    { name: "Edit", paths: ["/home/u/proj/a.ts", "/home/u/proj/b.ts"] },
  ];
  const header = formatHit(
    h,
    { ...opts, file: "b.ts" },
    "/home/u",
    false,
  ).split("\n")[0];
  expect(header).toContain("[Edit ~/proj/b.ts]");
  expect(header).not.toContain("a.ts");
});

test("without --file every path on the call is named", () => {
  const h = hit();
  h.turn.toolCalls = [
    { name: "Edit", paths: ["/home/u/proj/a.ts", "/home/u/proj/b.ts"] },
  ];
  const header = formatHit(
    h,
    { ...opts, tools: ["Edit"] },
    "/home/u",
    false,
  ).split("\n")[0];
  expect(header).toContain("[Edit ~/proj/a.ts]");
  expect(header).toContain("[Edit ~/proj/b.ts]");
});

test("no tool summary without --tool / --file", () => {
  const h = hit();
  h.turn.toolCalls = [{ name: "Edit", paths: ["/a.ts"] }];
  expect(formatHit(h, opts, "/home/u", false).split("\n")[0]).not.toContain(
    "[Edit",
  );
});

test("a patternless run prints the header alone, not every line", () => {
  const h = hit();
  h.turn.toolCalls = [{ name: "Edit", paths: ["/home/u/proj/a.ts"] }];
  h.matchedLineIndices = [0, 1, 2];
  const out = formatHit(
    h,
    { ...opts, pattern: undefined, tools: ["Edit"] },
    "/home/u",
    false,
  );
  expect(out.split("\n")).toHaveLength(1);
  expect(out).toContain("[Edit ~/proj/a.ts]");
});

test("a tool header out of context range is pulled in", () => {
  const h = hit();
  h.turn.textLines = [
    "⚙ Bash",
    "command: line a",
    "b",
    "c",
    "d",
    "deep match",
    "e",
  ];
  h.matchedLineIndices = [5];
  const out = formatHit(
    h,
    { ...opts, pattern: "deep match" },
    "/home/u",
    false,
  );
  expect(out.split("\n")[0]).toMatch(/ {2}\[Bash\]$/);
});

test("dump banner carries session, cwd and branch once", () => {
  const out = formatDumpBanner(hit().turn, "/home/u", false);
  expect(out).toBe("session abcdef12-3456  ~/proj  (main)");
});

test("dump banner omits the branch when unknown", () => {
  const t = hit().turn;
  t.gitBranch = undefined;
  expect(formatDumpBanner(t, "/home/u", false)).toBe(
    "session abcdef12-3456  ~/proj",
  );
});

test("dump turn prints every line, not just the matched window", () => {
  const h = hit();
  h.turn.textLines = ["a", "b", "c", "d", "e", "f", "g"];
  h.matchedLineIndices = [3];
  const out = formatDumpTurn(h, { ...opts, context: 0, pattern: "d" }, false);
  const lines = out.split("\n");
  // Header timestamp renders in local time, so assert its shape, not a literal.
  expect(lines[0]).toMatch(/^user {2}\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/);
  expect(lines.slice(1)).toEqual([
    "  │ a",
    "  │ b",
    "  │ c",
    "  │ >> d",
    "  │ e",
    "  │ f",
    "  │ g",
  ]);
});

test("dump turn highlights only the matched line, by index", () => {
  const h = hit();
  h.turn.textLines = ["dup", "dup"];
  h.matchedLineIndices = [1];
  const out = formatDumpTurn(h, { ...opts, pattern: "dup" }, true);
  const lines = out.split("\n");
  expect(lines[1]).toBe("  │ dup");
  expect(lines[2]).toContain("\x1b[1;31m");
});

test("a patternless dump highlights nothing and marks nothing", () => {
  const h = hit();
  h.turn.textLines = ["a", "b"];
  h.matchedLineIndices = [0, 1];
  const out = formatDumpTurn(h, { ...opts, pattern: undefined }, true);
  expect(out).not.toContain("\x1b[1;31m");
  expect(out).not.toContain(">>");
});

test("a dump marks matched lines with >> so color-never keeps the signal", () => {
  const h = hit();
  h.turn.textLines = ["a", "match", "b"];
  h.matchedLineIndices = [1];
  const out = formatDumpTurn(h, { ...opts, pattern: "match" }, false);
  expect(out.split("\n").slice(1)).toEqual(["  │ a", "  │ >> match", "  │ b"]);
});

// The mark is asserted as a literal, not via SUBAGENT_MARK: routing both sides
// through the constant lets a wrong value pass every assertion.
test("the exported mark is the literal the output contract promises", () => {
  expect(SUBAGENT_MARK).toBe("▸sub");
});

// Codex ids lead with a timestamp, so a Claude-width 8 chars would print a
// token that matches several sessions when pasted back into --session.
test("a codex header prints enough of the id to name one session", () => {
  const h = hit({
    source: "codex",
    sessionId: "019f6130-41b1-7411-8742-cbd4d7a584b8",
  });
  const header = formatHit(h, opts, "/home/u", false).split("\n")[0];
  expect(header).toContain("codex  019f6130-41b1-7411  user");
});

test("a claude header keeps the 8-char id its output has always shown", () => {
  const header = formatHit(hit(), opts, "/home/u", false).split("\n")[0];
  expect(header).toContain("abcdef12  user");
  expect(header).not.toContain("codex");
});

// Some early Codex rollouts record no parent on a subagent thread, so sessionId
// falls back to the thread's own id and the alias would lie.
test("a subagent with no recorded parent omits parentSessionId rather than self-naming", () => {
  const h = hit({
    source: "codex",
    isSidechain: true,
    sessionId: "same-id",
    agentId: "same-id",
  });
  const obj = JSON.parse(formatHitJson(h, jsonOpts, "/home/u"));
  expect(obj.agentId).toBe("same-id");
  expect("parentSessionId" in obj).toBe(false);
});

test("a subagent with a real parent still names it", () => {
  const h = hit({
    source: "codex",
    isSidechain: true,
    sessionId: "parent-id",
    agentId: "thread-id",
  });
  const obj = JSON.parse(formatHitJson(h, jsonOpts, "/home/u"));
  expect(obj.parentSessionId).toBe("parent-id");
  expect(obj.agentId).toBe("thread-id");
});

test("the session line carries the source marker for codex only", () => {
  expect(formatSessionLine("codex", "cx-1", "/p", 1, "/home/u", false)).toMatch(
    /^codex {2}cx-1/,
  );
  expect(
    formatSessionLine("claude", "cl-1", "/p", 1, "/home/u", false),
  ).toMatch(/^cl-1/);
});

test("a subagent hit is marked on the header, a main-thread one is not", () => {
  const main = formatHit(hit(), opts, "/home/u", false).split("\n")[0];
  expect(main).toContain("abcdef12  user");
  expect(main).not.toContain("▸sub");

  const sub = formatHit(
    hit({ isSidechain: true }),
    opts,
    "/home/u",
    false,
  ).split("\n")[0];
  expect(sub).toContain("abcdef12 ▸sub  user");
});

test("the mark never joins the session id, which is copied back into --session", () => {
  const header = formatHit(
    hit({ isSidechain: true }),
    opts,
    "/home/u",
    false,
  ).split("\n")[0];
  // Whitespace-splitting the header — `awk '{print $N}'` — must still yield a
  // usable id rather than one with the marker glued on.
  expect(header.split(/\s+/)).toContain("abcdef12");
});

test("a subagent dump turn carries the mark and its agent id", () => {
  const h = hit({ isSidechain: true, agentId: "a0d4d2d0b4abed822" });
  const header = formatDumpTurn(h, opts, false).split("\n")[0];
  expect(header).toContain("▸sub a0d4d2d0b4abed822");
});

test("a subagent dump turn without an agent id still marks", () => {
  const header = formatDumpTurn(hit({ isSidechain: true }), opts, false).split(
    "\n",
  )[0];
  expect(header).toMatch(/▸sub$/);
});

test("formatHitJson names the subagent relation instead of leaving it to the path", () => {
  const obj = JSON.parse(
    formatHitJson(
      hit({ isSidechain: true, agentId: "a0d4d2d0b4abed822" }),
      jsonOpts,
      "/home/u",
    ),
  );
  expect(obj.isSubagent).toBe(true);
  expect(obj.agentId).toBe("a0d4d2d0b4abed822");
  expect(obj.parentSessionId).toBe("abcdef12-3456");
});

test("formatHitJson omits the subagent fields on a main-thread hit", () => {
  const obj = JSON.parse(formatHitJson(hit(), jsonOpts, "/home/u"));
  expect(obj.isSubagent).toBe(false);
  expect("agentId" in obj).toBe(false);
  expect("parentSessionId" in obj).toBe(false);
});

test("a dump renders tool calls the same way, keeping the marker inline", () => {
  const h = hit();
  h.turn.textLines = ["⚙ Edit", "old_string: before", "new_string: after"];
  h.matchedLineIndices = [2];
  const out = formatDumpTurn(h, { ...opts, pattern: "after" }, false);
  expect(out.split("\n").slice(1)).toEqual([
    "  │ [Edit]",
    "  │ - before",
    "  │ >> + after",
  ]);
});

test("a dump keeps a suppressed field, since it never elides", () => {
  const h = hit();
  h.turn.textLines = ["⚙ Edit", "replace_all: false", "file_path: /tmp/x"];
  h.matchedLineIndices = [2];
  const out = formatDumpTurn(h, { ...opts, pattern: "/tmp/x" }, false);
  expect(out).toContain("replace_all: false");
});

test("a tool hit names its tool on the header instead of in the body", () => {
  const h = hit();
  h.turn.textLines = ["⚙ Edit", "file_path: /tmp/x", "old_string: needle"];
  h.matchedLineIndices = [2];
  const out = formatHit(h, { ...opts, pattern: "needle" }, "/home/u", false);
  expect(out.split("\n")[0]).toMatch(/ {2}\[Edit\]$/);
  expect(out).not.toContain("⚙");
});

test("a matched tool header renders as the tag, not the raw mark", () => {
  const h = hit();
  h.turn.textLines = ["⚙ Edit", "file_path: /tmp/x"];
  h.matchedLineIndices = [0];
  const out = formatHit(h, { ...opts, pattern: "Edit" }, "/home/u", false);
  expect(out).not.toContain("⚙");
  expect(out.split("\n")[1]).toBe("  │ >> [Edit]");
});

test("edit strings render as diff sides rather than field labels", () => {
  const h = hit();
  h.turn.textLines = ["⚙ Edit", "old_string: before", "new_string: after"];
  h.matchedLineIndices = [2];
  const out = formatHit(h, { ...opts, pattern: "after" }, "/home/u", false);
  expect(out.split("\n").slice(1)).toEqual(["  │ - before", "  │ >> + after"]);
});

test("a noise field is hidden from context but still shows when it matched", () => {
  const h = hit();
  h.turn.textLines = ["⚙ Edit", "replace_all: false", "file_path: /tmp/x"];
  h.matchedLineIndices = [2];
  expect(
    formatHit(h, { ...opts, pattern: "/tmp/x" }, "/home/u", false),
  ).not.toContain("replace_all");

  h.matchedLineIndices = [1];
  expect(
    formatHit(h, { ...opts, pattern: "replace_all" }, "/home/u", false),
  ).toContain("replace_all");
});

test("highlight ranges follow the decorated text, not the extracted line", () => {
  const h = hit();
  h.turn.textLines = ["⚙ Edit", "new_string: needle"];
  h.matchedLineIndices = [1];
  const out = formatHit(h, { ...opts, pattern: "needle" }, "/home/u", true);
  // A raw-offset range would have shifted the highlight past the marker.
  expect(out).toContain("+ \x1b[1;31mneedle\x1b[0m");
});

test("prose is never reinterpreted as tool fields", () => {
  const h = hit();
  h.turn.textLines = ["old_string: this is prose", "tail"];
  h.matchedLineIndices = [0];
  const out = formatHit(h, { ...opts, pattern: "prose" }, "/home/u", false);
  expect(out).toContain("old_string: this is prose");
});

// The pre-decoration renderer printed `⚙ Bash` here; dropping it silently would
// leave the block's own lines unattributed.
test("a header pulled in only as context stays inline, keeping attribution", () => {
  const h = hit();
  h.turn.textLines = ["⚙ Bash", "command: ls", "", "prose match"];
  h.matchedLineIndices = [3];
  const out = formatHit(
    h,
    { ...opts, context: 3, pattern: "prose match" },
    "/home/u",
    false,
  );
  expect(out.split("\n")[0]).not.toContain("[Bash]");
  expect(out).toContain("  │ [Bash]");
});

// Keyed by name, a neighbouring block of the same tool lost its header and its
// diff lines read as part of the matched call's.
test("a neighbouring block of the same tool keeps its own header", () => {
  const h = hit();
  h.turn.textLines = [
    "⚙ Edit",
    "old_string: aaa",
    "⚙ Edit",
    "old_string: MATCHME",
  ];
  h.matchedLineIndices = [3];
  const out = formatHit(
    h,
    { ...opts, context: 4, pattern: "MATCHME" },
    "/home/u",
    false,
  );
  const body = out.split("\n").slice(1);
  expect(body.filter((l) => l.includes("[Edit]"))).toHaveLength(1);
  expect(body[0]).toBe("  │ [Edit]");
});

// The filter names why the turn was selected; the body may be showing a
// different call, and labelling that one with the filter's name is a lie.
test("a filtered run still names the call the body is showing", () => {
  const h = hit();
  h.turn.textLines = ["⚙ Edit", "old_string: MATCHME"];
  h.turn.toolCalls = [
    { name: "Bash", paths: [] },
    { name: "Edit", paths: ["/x"] },
  ];
  h.matchedLineIndices = [1];
  const header = formatHit(
    h,
    { ...opts, pattern: "MATCHME", tools: ["Bash"] },
    "/home/u",
    false,
  ).split("\n")[0];
  expect(header).toContain("[Bash]");
  expect(header).toContain("[Edit]");
});

test("the filter's own name is not repeated as a body tag", () => {
  const h = hit();
  h.turn.textLines = ["⚙ Edit", "old_string: MATCHME"];
  h.turn.toolCalls = [{ name: "Edit", paths: ["/home/u/proj/x"] }];
  h.matchedLineIndices = [1];
  const header = formatHit(
    h,
    { ...opts, pattern: "MATCHME", tools: ["Edit"] },
    "/home/u",
    false,
  ).split("\n")[0];
  expect(header).toContain("[Edit ~/proj/x]");
  expect(header.match(/\[Edit/g)).toHaveLength(1);
});

test("prose does not borrow an earlier call's tool header", () => {
  const h = hit();
  h.turn.textLines = ["⚙ Bash", "command: ls", "", "prose match", "tail"];
  h.matchedLineIndices = [3];
  const out = formatHit(
    h,
    { ...opts, pattern: "prose match" },
    "/home/u",
    false,
  );
  expect(out.split("\n")[0]).not.toContain("[Bash]");
});

test("formatSessionLine prints the full id so it pastes into --session", () => {
  const t = hit().turn;
  const out = formatSessionLine(
    "claude",
    t.sessionId,
    t.cwd,
    3,
    "/home/u",
    false,
  );
  expect(out).toContain(t.sessionId);
  expect(out).toContain("~/proj");
  expect(out).toContain("3 hits");
});

test("formatSessionLine singularises a lone hit", () => {
  const t = hit().turn;
  expect(
    formatSessionLine("claude", t.sessionId, t.cwd, 1, "/home/u", false),
  ).toContain("1 hit ");
});

test("formatSessionLine tolerates a missing session id and cwd", () => {
  const out = formatSessionLine(
    "claude",
    undefined,
    undefined,
    2,
    "/home/u",
    false,
  );
  expect(out).toContain("?");
});

const ESC = "\x1b";

test("control characters from a transcript never reach the terminal raw", () => {
  const h = hit({
    cwd: `/home/u/${ESC}]0;pwn\x07`,
    gitBranch: `b${ESC}[2J`,
    sessionId: `id${ESC}[31m`,
    textLines: [`${ESC}[31mred match\r\x00\x7f\x9b`, `line${ESC}[0m`],
  });
  h.matchedLineIndices = [0];
  const outputs = [
    formatHit(h, { ...opts, pattern: "match" }, "/home/u", false),
    formatHit(h, { ...opts, pattern: "match" }, "/home/u", true),
    formatDumpBanner(h.turn, "/home/u", false),
    formatDumpTurn(h, { ...opts, pattern: "match" }, false),
    formatSessionLine(
      "claude",
      h.turn.sessionId,
      h.turn.cwd,
      2,
      "/home/u",
      false,
    ),
  ];
  const colourCodes = new RegExp(`${ESC}\\[(?:0|1;31|2|36)m`, "g");
  for (const out of outputs) {
    expect(out.replace(colourCodes, "")).not.toMatch(/(?![\n])\p{Cc}/u);
  }
  expect(outputs[0]).toContain("\u241b[31mred match\u240d\u2400\u2421\ufffd");
});

test("tab survives, and highlight offsets still line up after replacement", () => {
  const h = hit({ textLines: [`a\t${ESC}b needle`] });
  h.matchedLineIndices = [0];
  const out = formatHit(h, { ...opts, pattern: "needle" }, "/home/u", true);
  expect(out).toContain("a\t\u241bb \x1b[1;31mneedle\x1b[0m");
});

test("--json keeps the raw text, escaped by JSON itself", () => {
  const h = hit({ textLines: [`${ESC}[31mred`] });
  h.matchedLineIndices = [0];
  const line = formatHitJson(h, { pattern: "red" }, "/home/u");
  expect(line).not.toContain(ESC);
  expect(JSON.parse(line).matchedLines).toEqual([`${ESC}[31mred`]);
});

test("highlight styles a whole pair when ranges split it, and still styles the rest", () => {
  const h = hit();
  h.turn.textLines = ["a😀b"];
  h.matchedLineIndices = [0];
  const out = formatDumpTurn(
    h,
    { ...opts, pattern: "..", regex: true, fixed: false },
    true,
  );
  expect(out).toContain("\x1b[1;31ma😀\x1b[0m\x1b[1;31mb\x1b[0m");
});

function referenceHeaderIndex(lines, idx) {
  for (let i = idx; i >= 0; i--) {
    const line = lines[i] ?? "";
    if (line.startsWith("⚙")) return i;
    if (i < idx && line === "") return undefined;
  }
  return undefined;
}

function headerTools(out) {
  const match = /\s\[([^\]]*)\]$/.exec(out.split("\n")[0] ?? "");
  return match === null ? [] : (match[1] ?? "").split(", ");
}

function formatMatches(lines, matched) {
  const h = hit({ textLines: lines });
  h.matchedLineIndices = matched;
  return formatHit(
    h,
    { ...opts, pattern: "needle", context: 0 },
    "/home/u",
    false,
  );
}

test("header hoisting stops at blank lines and keeps several tool blocks", () => {
  const cases = [
    { lines: ["⚙ Bash", "a", "needle"], matched: [2], tools: ["Bash"] },
    { lines: ["⚙ Bash", "a", "", "needle"], matched: [3], tools: [] },
    {
      lines: ["⚙ Bash", "needle", "", "⚙ Read", "x", "needle"],
      matched: [1, 5],
      tools: ["Bash", "Read"],
    },
    { lines: ["⚙ Bash", "needle", "needle"], matched: [1, 2], tools: ["Bash"] },
    { lines: ["prose", "needle"], matched: [1], tools: [] },
    { lines: ["x", "⚙ Bash needle"], matched: [1], tools: ["Bash needle"] },
    { lines: ["⚙ Bash", "arg", ""], matched: [2], tools: ["Bash"] },
    { lines: ["⚙ Bash", "", "", "x"], matched: [2], tools: [] },
  ];
  for (const { lines, matched, tools } of cases) {
    expect(headerTools(formatMatches(lines, matched))).toEqual(tools);
  }
});

test("header lookup agrees with the scan-back oracle on generated turns", () => {
  let seed = 12345;
  const next = (n) => {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return seed % n;
  };
  const kinds = ["⚙ Bash", "⚙ Read", "arg needle", "arg", "", "needle"];
  for (let round = 0; round < 300; round++) {
    const lines = Array.from(
      { length: 1 + next(40) },
      () => kinds[next(kinds.length)],
    );
    const matched = lines.flatMap((l, i) => (l.includes("needle") ? [i] : []));
    const want = [];
    for (const idx of matched) {
      const at = referenceHeaderIndex(lines, idx);
      const name = at === undefined ? undefined : lines[at].slice(2);
      if (name !== undefined && !want.includes(name)) want.push(name);
    }
    const h = hit({ textLines: lines });
    h.matchedLineIndices = matched;
    const out = formatHit(
      h,
      { ...opts, pattern: "needle", context: 0 },
      "/home/u",
      false,
    );
    expect(headerTools(out)).toEqual(want);
  }
});

test("dense matches format in linear time", () => {
  const count = 100_000;
  const lines = Array.from({ length: count }, () => "needle");
  const h = hit({ textLines: lines });
  h.matchedLineIndices = lines.map((_, i) => i);
  const start = performance.now();
  const out = formatHit(
    h,
    { ...opts, pattern: "needle", context: 0 },
    "/home/u",
    false,
  );
  const elapsed = performance.now() - start;
  expect(out.split("\n")).toHaveLength(count + 1);
  expect(elapsed).toBeLessThan(5000);
});
