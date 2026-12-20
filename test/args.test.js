import { expect, test } from "vitest";

import { HELP, parseArgs } from "../src/args.js";

const HOME = "/home/u";
const ENV = {};
const NOW = Date.parse("2026-07-14T00:00:00Z");

function parse(argv, env = ENV) {
  return parseArgs(argv, env, HOME, NOW);
}

test("pattern is the first non-flag argument", () => {
  const r = parse(["hello"]);
  expect(r.kind).toBe("options");
  if (r.kind === "options") expect(r.options.pattern).toBe("hello");
});

test("missing pattern errors", () => {
  const r = parse([]);
  expect(r.kind).toBe("error");
});

test("--json stands in for the pattern, alone or with a summary flag", () => {
  for (const argv of [["--json"], ["--json", "-c"], ["--json", "-l"]]) {
    const r = parse(argv);
    expect(r.kind).toBe("options");
    if (r.kind === "options") expect(r.options.pattern).toBe(undefined);
  }
});

test("a missing pattern still errors without --json, summary flags included", () => {
  for (const argv of [["-c"], ["-l"], ["--since", "7d"], ["--role", "human"]]) {
    expect(parse(argv)).toStrictEqual({
      kind: "error",
      message: "missing search pattern",
    });
  }
});

test("--json keeps a pattern that is given", () => {
  const r = parse(["needle", "--json"]);
  expect(r.kind).toBe("options");
  if (r.kind === "options") expect(r.options.pattern).toBe("needle");
});

test("help and version", () => {
  expect(parse(["-h"]).kind).toBe("help");
  expect(parse(["--help"]).kind).toBe("help");
  expect(parse(["-V"]).kind).toBe("version");
  expect(parse(["--help", "--nope"]).kind).toBe("help");
  expect(parse(["--version", "--help"]).kind).toBe("version");
  expect(parse(["-hV"]).kind).toBe("help");
  expect(parse(["-Vh"]).kind).toBe("version");
  expect(parse(["-eV", "--nope"]).kind).toBe("version");
  expect(parse(["-hC"]).kind).toBe("help");
  expect(parse(["p", "-Ch"])).toEqual({
    kind: "error",
    message: '--context must be an integer in [0, 10000] (got "h")',
  });
});

test("help documents dash-prefixed option values", () => {
  expect(HELP).toContain("--option=value");
});

test("boolean flags", () => {
  const r = parse(["p", "--regex", "-i", "--include-meta", "--json"]);
  expect(r.kind).toBe("options");
  if (r.kind === "options") {
    expect(r.options.regex).toBe(true);
    expect(r.options.ignoreCase).toBe(true);
    expect(r.options.includeMeta).toBe(true);
    expect(r.options.json).toBe(true);
  }
});

test.each([
  "--help",
  "--version",
  "--regex",
  "--fixed",
  "--ignore-case",
  "--include-meta",
  "--resume",
  "--print-resume",
  "--json",
  "--count",
  "--list-sessions",
])("%s rejects an inline value", (flag) => {
  const result = parse(["p", `${flag}=false`]);
  expect(result.kind).toBe("error");
  if (result.kind === "error") {
    expect(result.message).toContain("does not take an argument");
  }
});

test("--key=value form", () => {
  const r = parse(["p", "--role=assistant", "--context=5"]);
  expect(r.kind).toBe("options");
  if (r.kind === "options") {
    expect(r.options.role).toBe("assistant");
    expect(r.options.context).toBe(5);
  }
});

test("--role validation", () => {
  expect(parse(["p", "--role", "bogus"]).kind).toBe("error");
  const r = parse(["p", "--role", "user"]);
  if (r.kind === "options") expect(r.options.role).toBe("user");
  const human = parse(["p", "--role", "human"]);
  expect(human.kind).toBe("options");
  if (human.kind === "options") expect(human.options.role).toBe("human");
});

test("--since relative duration", () => {
  const r = parse(["p", "--since", "7d"]);
  if (r.kind === "options")
    expect(r.options.sinceMs).toBe(NOW - 7 * 86_400_000);
});

test("--since after --until errors", () => {
  expect(parse(["p", "--since", "1d", "--until", "2d"])).toEqual({
    kind: "error",
    message: "--since must not be after --until",
  });
});

test("--context must be an integer in [0, 10000]", () => {
  expect(parse(["p", "--context="])).toEqual({
    kind: "error",
    message: '--context must be an integer in [0, 10000] (got "")',
  });
  expect(parse(["p", "--context=-1"])).toEqual({
    kind: "error",
    message: '--context must be an integer in [0, 10000] (got "-1")',
  });
  expect(parse(["p", "--context", "x"]).kind).toBe("error");
  expect(parse(["p", "--context", "10001"]).kind).toBe("error");
  expect(parse(["p", "-C", "0"]).kind).toBe("options");
  expect(parse(["p", "-C", "10000"]).kind).toBe("options");
});

test("--max-count must be an integer >= 1", () => {
  expect(parse(["p", "--max-count="])).toEqual({
    kind: "error",
    message: '--max-count must be an integer >= 1 (got "")',
  });
  expect(parse(["p", "--max-count=0"])).toEqual({
    kind: "error",
    message: '--max-count must be an integer >= 1 (got "0")',
  });
  expect(parse(["p", "--max-count=1.5"]).kind).toBe("error");
  expect(parse(["p", "--max-count", "x"]).kind).toBe("error");
  const r = parse(["p", "-m", "20"]);
  expect(r.kind).toBe("options");
  if (r.kind === "options") expect(r.options.maxCount).toBe(20);
});

test("maxCount is undefined when unset", () => {
  const r = parse(["p"]);
  if (r.kind === "options") expect(r.options.maxCount).toBeUndefined();
});

test("--count and --list-sessions map to a summary mode", () => {
  const c = parse(["p", "-c"]);
  if (c.kind === "options") expect(c.options.summary).toBe("count");
  const l = parse(["p", "-l"]);
  if (l.kind === "options") expect(l.options.summary).toBe("sessions");
  const none = parse(["p"]);
  if (none.kind === "options") expect(none.options.summary).toBeUndefined();
});

test("--count and --list-sessions cannot be combined", () => {
  expect(parse(["p", "-c", "-l"])).toEqual({
    kind: "error",
    message: "--count and --list-sessions cannot be combined",
  });
});

test.each([
  ["--resume", "--count"],
  ["--print-resume", "--count"],
  ["--resume", "--list-sessions"],
  ["--print-resume", "--list-sessions"],
])("%s cannot combine with %s", (resume, summary) => {
  const r = parse(["p", summary, resume]);
  expect(r.kind).toBe("error");
  if (r.kind === "error") {
    expect(r.message).toContain(resume);
    expect(r.message).toContain(summary);
  }
});

test("--resume still works without a summary flag", () => {
  expect(parse(["p", "--resume"]).kind).toBe("options");
  expect(parse(["p", "--print-resume"]).kind).toBe("options");
});

test("help documents the survey flags and the output-volume warning", () => {
  expect(HELP).toContain("--max-count");
  expect(HELP).toContain("--count");
  expect(HELP).toContain("--list-sessions");
  expect(HELP).toContain("Examples:");
  expect(HELP).toContain("print megabytes");
});

test("--color validation", () => {
  expect(parse(["p", "--color", "bogus"]).kind).toBe("error");
  const r = parse(["p", "--color", "never"]);
  if (r.kind === "options") expect(r.options.color).toBe("never");
});

test("unknown option errors", () => {
  expect(parse(["p", "--nope"]).kind).toBe("error");
});

test("-- stops flag parsing so a dash-leading pattern works", () => {
  const r = parse(["--", "--looks-like-flag"]);
  expect(r.kind).toBe("options");
  if (r.kind === "options") expect(r.options.pattern).toBe("--looks-like-flag");
});

test("missing value for a value-taking option errors", () => {
  expect(parse(["p", "--root"]).kind).toBe("error");
});

test.each([
  "--root",
  "--role",
  "--since",
  "--until",
  "--cwd",
  "--branch",
  "--tool",
  "--file",
  "-C",
  "--context",
  "--color",
])("%s does not consume the next flag as its value", (option) => {
  const result = parse(["p", option, "--json"]);
  expect(result.kind).toBe("error");
  if (result.kind === "error") {
    expect(result.message).toContain("argument is ambiguous");
  }
});

test.each([
  ["--root", "-", (o) => o.roots.get("claude")?.path],
  ["--cwd", "-generated", (o) => o.cwd],
  ["--branch", "-wip", (o) => o.branch],
])("%s accepts an inline dash-prefixed value", (option, value, read) => {
  const result = parse(["p", `${option}=${value}`]);
  expect(result.kind).toBe("options");
  if (result.kind === "options") {
    expect(read(result.options)).toBe(value);
  }
});

test("grouped short boolean flags are supported", () => {
  const result = parse(["p", "-eFi"]);
  expect(result.kind).toBe("options");
  if (result.kind === "options") {
    expect(result.options.regex).toBe(true);
    expect(result.options.fixed).toBe(true);
    expect(result.options.ignoreCase).toBe(true);
  }
});

test("extra positional argument errors", () => {
  expect(parse(["a", "b"]).kind).toBe("error");
});

test("CG_ROOT overrides default root", () => {
  const r = parse(["p"], { CG_ROOT: "/custom" });
  if (r.kind === "options")
    expect(r.options.roots.get("claude")?.path).toBe("/custom");
});

test("default root falls back to ~/.claude/projects", () => {
  const r = parse(["p"]);
  if (r.kind === "options")
    expect(r.options.roots.get("claude")?.path).toBe(
      "/home/u/.claude/projects",
    );
});

test("--root explicit beats env", () => {
  const r = parse(["p", "--root", "/explicit"], { CG_ROOT: "/env" });
  if (r.kind === "options")
    expect(r.options.roots.get("claude")?.path).toBe("/explicit");
});

test.each([
  ["claude", "CC_GREP_ROOT"],
  ["codex", "CC_GREP_CODEX_ROOT"],
])("legacy %s root env %s still applies", (source, name) => {
  const r = parse(["p"], { [name]: "/legacy" });
  expect(r.kind).toBe("options");
  if (r.kind === "options")
    expect(r.options.roots.get(source)).toEqual({
      path: "/legacy",
      namedBy: name,
    });
});

test.each([
  ["claude", "CG_ROOT", "CC_GREP_ROOT"],
  ["codex", "CG_CODEX_ROOT", "CC_GREP_CODEX_ROOT"],
])("%s root: %s beats legacy %s", (source, current, legacy) => {
  const r = parse(["p"], { [current]: "/new", [legacy]: "/old" });
  expect(r.kind).toBe("options");
  if (r.kind === "options")
    expect(r.options.roots.get(source)).toEqual({
      path: "/new",
      namedBy: current,
    });
});

test("--session makes the pattern optional", () => {
  const r = parse(["--session", "abc123"]);
  expect(r.kind).toBe("options");
  if (r.kind === "options") {
    expect(r.options.session).toBe("abc123");
    expect(r.options.pattern).toBe(undefined);
  }
});

test("--subagents is unset by default, leaving each surface its own default", () => {
  const r = parse(["--session", "abc123"]);
  if (r.kind === "options") expect(r.options.subagents).toBe(undefined);
});

test("--subagents accepts each scope", () => {
  for (const scope of ["include", "exclude", "only"]) {
    const r = parse(["needle", "--subagents", scope]);
    expect(r.kind).toBe("options");
    if (r.kind === "options") expect(r.options.subagents).toBe(scope);
  }
});

test("--subagents rejects an unknown scope", () => {
  const r = parse(["needle", "--subagents", "both"]);
  expect(r.kind).toBe("error");
  if (r.kind === "error") expect(r.message).toMatch(/include\|exclude\|only/);
});

test("--include-subagents still maps to the include scope", () => {
  const r = parse(["--session", "abc123", "--include-subagents"]);
  if (r.kind === "options") expect(r.options.subagents).toBe("include");
});

test("--subagents and --include-subagents cannot be combined", () => {
  const r = parse(["needle", "--subagents", "only", "--include-subagents"]);
  expect(r.kind).toBe("error");
});

test("help documents --subagents", () => {
  expect(HELP).toMatch(/--subagents <include\|exclude\|only>/);
});

test("--session accepts a pattern alongside it", () => {
  const r = parse(["--session", "abc123", "needle"]);
  if (r.kind === "options") {
    expect(r.options.session).toBe("abc123");
    expect(r.options.pattern).toBe("needle");
  }
});

test("--session with an empty value errors", () => {
  expect(parse(["--session="]).kind).toBe("error");
});

test("session is undefined without --session", () => {
  const r = parse(["p"]);
  if (r.kind === "options") expect(r.options.session).toBe(undefined);
});

test("help documents --session", () => {
  expect(HELP).toMatch(/--session <id>/);
});

test("--tool splits a comma-joined value", () => {
  const r = parse(["p", "--tool", "Edit,Write,MultiEdit"]);
  expect(r.kind).toBe("options");
  if (r.kind === "options") {
    expect(r.options.tools).toEqual(["Edit", "Write", "MultiEdit"]);
  }
});

test("repeated --tool flags accumulate", () => {
  const r = parse(["p", "--tool", "Edit", "--tool", "Write"]);
  if (r.kind === "options") expect(r.options.tools).toEqual(["Edit", "Write"]);
});

test("--tool trims spaces and drops empty entries", () => {
  const r = parse(["p", "--tool", "Edit, Write,"]);
  if (r.kind === "options") expect(r.options.tools).toEqual(["Edit", "Write"]);
});

test("--tool with no usable name errors", () => {
  expect(parse(["p", "--tool="]).kind).toBe("error");
  expect(parse(["p", "--tool=,"]).kind).toBe("error");
});

test("--file with an empty value errors", () => {
  expect(parse(["p", "--file="]).kind).toBe("error");
});

test("--tool and --file stand in for the pattern", () => {
  const byTool = parse(["--tool", "Edit"]);
  expect(byTool.kind).toBe("options");
  if (byTool.kind === "options") expect(byTool.options.pattern).toBe(undefined);

  expect(parse(["--file", "src/x.ts"]).kind).toBe("options");
});

test("tools and file are undefined without their flags", () => {
  const r = parse(["p"]);
  if (r.kind === "options") {
    expect(r.options.tools).toBe(undefined);
    expect(r.options.file).toBe(undefined);
  }
});

test("help documents --tool and --file", () => {
  expect(HELP).toMatch(/--tool <name\[,name\.\.\.\]>/);
  expect(HELP).toMatch(/--file <substring>/);
});

test("--source defaults to both, each with its own root", () => {
  const r = parse(["p"]);
  if (r.kind === "options") {
    expect([...r.options.roots.keys()].sort()).toEqual(["claude", "codex"]);
    expect(r.options.roots.get("claude")?.path).toBe(
      "/home/u/.claude/projects",
    );
    expect(r.options.roots.get("codex")?.path).toBe("/home/u/.codex/sessions");
  }
});

test("--source codex scans only the codex root", () => {
  const r = parse(["p", "--source", "codex"]);
  if (r.kind === "options") {
    expect([...r.options.roots.keys()]).toEqual(["codex"]);
  }
});

test("--source claude scans only the claude root", () => {
  const r = parse(["p", "--source", "claude"]);
  if (r.kind === "options") {
    expect([...r.options.roots.keys()]).toEqual(["claude"]);
  }
});

test("--source rejects an unknown value", () => {
  const r = parse(["p", "--source", "gemini"]);
  expect(r.kind).toBe("error");
  if (r.kind === "error") expect(r.message).toContain("claude|codex|both");
});

// Pins the compat guarantee: a script written before Codex support passes
// --root and must keep getting exactly the Claude tree it named.
test("--root names Claude's root whatever --source says", () => {
  const bare = parse(["p", "--root", "/custom"]);
  if (bare.kind === "options") {
    expect(bare.options.roots.get("claude")).toEqual({
      path: "/custom",
      namedBy: "--root",
    });
    expect(bare.options.roots.get("codex")?.path).toBe(
      "/home/u/.codex/sessions",
    );
  }

  const scoped = parse(["p", "--source", "claude", "--root", "/custom"]);
  if (scoped.kind === "options") {
    expect([...scoped.options.roots.keys()]).toEqual(["claude"]);
  }
});

test("--codex-root names Codex's, and the two compose", () => {
  const r = parse(["p", "--root", "/cl", "--codex-root", "/cx"]);
  if (r.kind === "options") {
    expect([...r.options.roots.entries()].sort()).toEqual([
      ["claude", { path: "/cl", namedBy: "--root" }],
      ["codex", { path: "/cx", namedBy: "--codex-root" }],
    ]);
  }
});

test("--codex-root is ignored when --source excludes codex", () => {
  const r = parse(["p", "--source", "claude", "--codex-root", "/cx"]);
  if (r.kind === "options") {
    expect([...r.options.roots.keys()]).toEqual(["claude"]);
  }
});

test("an env-supplied root is marked explicit; a defaulted one is not", () => {
  const r = parse(["p"], { CG_CODEX_ROOT: "/cx" });
  if (r.kind === "options") {
    expect(r.options.roots.get("codex")).toEqual({
      path: "/cx",
      namedBy: "CG_CODEX_ROOT",
    });
    expect(r.options.roots.get("claude")?.namedBy).toBe(undefined);
  }
});

test("--root marks the source it pins as explicit", () => {
  const r = parse(["p", "--root", "/custom"]);
  if (r.kind === "options") {
    expect(r.options.roots.get("claude")?.namedBy).toBe("--root");
  }
});

test("help documents --source", () => {
  expect(HELP).toMatch(/--source <claude\|codex\|both>/);
});

test.each(["--resume", "--print-resume"])(
  "%s cannot combine with --json, which prints no resume command",
  (resume) => {
    const r = parse(["p", "--json", resume]);
    expect(r.kind).toBe("error");
    if (r.kind === "error") {
      expect(r.message).toContain(resume);
      expect(r.message).toContain("--json");
    }
  },
);

test("help says a pattern starting with a dash needs --", () => {
  expect(HELP).toContain("needs -- before it");
});

test("help says both resume flags refuse --json", () => {
  const lines = HELP.split("\n");
  for (const flag of ["--resume ", "--print-resume "]) {
    const at = lines.findIndex((line) => line.trimStart().startsWith(flag));
    expect(lines.slice(at, at + 3).join("\n")).toContain("not with --json");
  }
});

test("--usage stands in for the pattern and takes only the scope options", () => {
  const r = parse([
    "--usage",
    "--source",
    "claude",
    "--root",
    "/r",
    "--codex-root",
    "/c",
    "--session",
    "abc",
    "--subagents",
    "exclude",
    "--since",
    "7d",
    "--until",
    "1d",
    "--cwd",
    "x",
    "--branch",
    "y",
    "--color",
    "never",
  ]);
  expect(r.kind).toBe("options");
  if (r.kind === "options") {
    expect(r.options.usage).toBe(true);
    expect(r.options.pattern).toBe(undefined);
    expect(r.options.subagents).toBe("exclude");
  }
});

test("--usage counts subagents unless told otherwise, --session included", () => {
  for (const argv of [["--usage"], ["--usage", "--session", "abc"]]) {
    const r = parse(argv);
    if (r.kind !== "options") throw new Error("expected options");
    expect(r.options.subagents).toBe("include");
  }
  const alias = parse(["--usage", "--include-subagents"]);
  expect(alias.kind).toBe("options");
});

test("--usage is off unless given", () => {
  const r = parse(["x"]);
  if (r.kind !== "options") throw new Error("expected options");
  expect(r.options.usage).toBe(false);
});

test("--usage with a pattern or a text filter is a usage error naming the flag", () => {
  const refused = [
    [["--usage", "needle"], "a search pattern"],
    [["--usage", "--role", "human"], "--role"],
    [["--usage", "--role", "any"], "--role"],
    [["--usage", "--tool", "Edit"], "--tool"],
    [["--usage", "--file", "x.ts"], "--file"],
    [["--usage", "--include-meta"], "--include-meta"],
    [["--usage", "-e"], "--regex (-e)"],
    [["--usage", "-F"], "--fixed (-F)"],
    [["--usage", "-i"], "--ignore-case (-i)"],
    [["--usage", "-C", "3"], "--context (-C)"],
    [["--usage", "-c"], "--count (-c)"],
    [["--usage", "-l"], "--list-sessions (-l)"],
    [["--usage", "-m", "5"], "--max-count (-m)"],
    [["--usage", "--json"], "--json"],
    [["--usage", "--resume"], "--resume"],
    [["--usage", "--print-resume"], "--print-resume"],
  ];
  for (const [argv, named] of refused) {
    expect(parse(argv)).toStrictEqual({
      kind: "error",
      message: `--usage cannot be combined with ${named}`,
    });
  }
});

test("--help documents --usage, its keys, final and both dedupe rules", () => {
  expect(HELP).toContain("--usage");
  for (const word of [
    "inputTokens",
    "cachedInputTokens",
    "cacheCreationInputTokens",
    "outputTokens",
    "reasoningOutputTokens",
    "totalTokens",
    "final",
    "final copy wins over an unfinished one",
    "smallest path",
    "fork",
  ]) {
    expect(HELP).toContain(word);
  }
});
