import { parseArgs as parseNodeArgs } from "node:util";

import { parseSinceUntil } from "./duration.js";
import { ALL_SOURCES, resolveRoots } from "./source.js";
import type {
  ColorMode,
  Options,
  RoleFilter,
  SubagentScope,
  SummaryMode,
  TranscriptSource,
} from "./types.js";

export const HELP = `cg — grep your coding agent sessions (Claude Code, Codex)

Usage:
  cg <pattern> [options]
  cg --session <id> [pattern] [options]
  cg --tool <name[,name...]> [--file <substring>] [pattern] [options]
  cg --json [pattern] [options]
  cg --usage [scope options]

Pattern:
  Substring match by default. A pattern starting with - needs -- before it
  (cg -- -foo).
  -e, --regex          Treat <pattern> as a regular expression (lines over
                       1,000,000 UTF-16 code units are skipped)
  -F, --fixed          Force literal match (overrides --regex)
  -i, --ignore-case    Case-insensitive match
  Every mode skips records over 8,000,000 characters and says so on stderr.

Scope:
  --source <claude|codex|both>
                       Which agent's transcripts to search (default: both;
                       an unreadable root nobody named is skipped, while one
                       named by a flag or env var below is an error)
  --root <path>        Claude's transcript root
                       (else $CG_ROOT, else ~/.claude/projects)
  --codex-root <path>  Codex's transcript root
                       (else $CG_CODEX_ROOT, else ~/.codex/sessions)
  Dash-prefixed option values require --option=value (e.g. --cwd=-generated).

Filters:
  --session <id>                Dump one session as a conversation (id or prefix);
                                pattern becomes optional and, if given, highlights
  --subagents <include|exclude|only>
                                Scope subagent turns (default: include when
                                searching, exclude in a --session dump)
  --include-subagents           Deprecated alias for --subagents=include
  --role <user|assistant|human|any>
                                Restrict by turn role (default: any); human =
                                user turns carrying text, not tool output,
                                !-command output or text Claude Code marks as
                                injected (unmarked and Codex-injected text
                                still counts)
  --since <dur|date>            Only turns at/after (7d, 2h, 2026-06-01, or an
                                ISO datetime)
  --until <dur|date>            Only turns at/before
  --cwd <substring>             Restrict to sessions whose cwd matches
  --branch <substring>          Restrict by gitBranch
  --tool <name[,name...]>       Only turns that called one of these tools
                                (case-insensitive, e.g. Edit,Write,MultiEdit)
  --file <substring>            Only turns whose tool call targets a matching
                                path (file_path / notebook_path)
  --include-meta                Include isMeta (skill/system) turns
                                (--role human still drops them)

Context & output:
  -C, --context <N>    Lines of context around each match (default: 2)
  -m, --max-count <N>  Stop after N hits (notes on stderr that it capped)
  -c, --count          Print the number of hits instead of the hits
  -l, --list-sessions  Print one line per matching session, most hits first
  --json               Emit one JSON object per hit — or per session with -l,
                       or a single {"hits":N} with -c (pipeline-friendly);
                       the pattern is optional, and without one every turn
                       that passes the filters is emitted
  --usage              Emit one token-usage JSON object per Claude reply and per
                       Codex model call, independent of any text filter. Takes
                       only the scope options (--source, --root, --codex-root,
                       --session, --subagents (default include), --since,
                       --until, --cwd, --branch, --color) — a pattern or any
                       other filter is a usage error. Keys: the --json keys
                       file, lineIndex (the usage-carrying line), source, cwd,
                       timestamp, sessionId, gitBranch, isSubagent, agentId,
                       parentSessionId, messageId (Claude), plus final (Claude:
                       false when no line of the reply carried its final usage)
                       and usage {inputTokens (cache included), cachedInputTokens,
                       cacheCreationInputTokens, outputTokens,
                       reasoningOutputTokens (Codex), totalTokens}; a key whose
                       source field is missing or invalid is left out, never 0.
                       A message.id found in several files counts once (a
                       final copy wins over an unfinished one, then the
                       smallest path); a Codex event repeating the previous
                       event's info, or replayed from a fork's parent, is dropped
  --color <always|never|auto>   Colorize output (default: auto)
  --resume             Print the resume command for the top hit
                       (\`claude --resume <id>\` / \`codex resume <id>\`);
                       not with --json
  --print-resume       Print the resume command for every hit; not with --json
  -h, --help           Show this help
  -V, --version        Show version

Examples:
  cg "auth flow"                                  Search every transcript
  cg "auth flow" -c                               How many hits? (survey first)
  cg "auth flow" -l                               Which sessions mention it?
  cg "auth flow" --role human --subagents exclude What the human asked, mostly
  cg "auth flow" --since 30d -m 20                Recent, capped at 20 hits
  cg --session a1b2c3d4 --role human              Read one session's asks
  cg "auth flow" --source codex                   Only Codex transcripts

A broad pattern can match thousands of turns and print megabytes. Survey with
-c or -l first, then narrow with the filters above or cap with -m.
`;

export type ParseResult =
  | { kind: "options"; options: Options }
  | { kind: "help" }
  | { kind: "version" }
  | { kind: "error"; message: string };

const ARG_OPTIONS = {
  regex: { type: "boolean", short: "e" },
  fixed: { type: "boolean", short: "F" },
  "ignore-case": { type: "boolean", short: "i" },
  root: { type: "string" },
  "codex-root": { type: "string" },
  source: { type: "string" },
  session: { type: "string" },
  role: { type: "string" },
  since: { type: "string" },
  until: { type: "string" },
  cwd: { type: "string" },
  branch: { type: "string" },
  tool: { type: "string", multiple: true },
  file: { type: "string" },
  "include-meta": { type: "boolean" },
  "include-subagents": { type: "boolean" },
  subagents: { type: "string" },
  context: { type: "string", short: "C" },
  "max-count": { type: "string", short: "m" },
  count: { type: "boolean", short: "c" },
  "list-sessions": { type: "boolean", short: "l" },
  json: { type: "boolean" },
  usage: { type: "boolean" },
  color: { type: "string" },
  resume: { type: "boolean" },
  "print-resume": { type: "boolean" },
  help: { type: "boolean", short: "h" },
  version: { type: "boolean", short: "V" },
} as const;

const parseConfiguredArgs = (args: string[]) =>
  parseNodeArgs({
    args,
    options: ARG_OPTIONS,
    allowPositionals: true,
  });

const SHORT_OPTION_TYPES = new Map<string, "boolean" | "string">();
for (const option of Object.values(ARG_OPTIONS)) {
  if ("short" in option) {
    SHORT_OPTION_TYPES.set(option.short, option.type);
  }
}

const CONTROL_SHORT_OPTIONS = new Map<string, "help" | "version">([
  [ARG_OPTIONS.help.short, "help"],
  [ARG_OPTIONS.version.short, "version"],
]);

const findControlOption = (args: string[]): "help" | "version" | undefined => {
  for (const arg of args) {
    if (arg === "--") return undefined;
    if (arg === "-h" || arg === "--help") return "help";
    if (arg === "-V" || arg === "--version") return "version";
    if (!arg.startsWith("-") || arg.startsWith("--") || arg === "-") continue;

    for (const shortName of arg.slice(1)) {
      const controlOption = CONTROL_SHORT_OPTIONS.get(shortName);
      if (controlOption !== undefined) return controlOption;

      const optionType = SHORT_OPTION_TYPES.get(shortName);
      if (optionType === undefined || optionType === "string") break;
    }
  }
  return undefined;
};

/**
 * Parse argv (excluding node + script) into structured options. Unknown flags
 * and missing values produce an `error` result rather than throwing, so the CLI
 * can print a message + usage and exit non-zero. The first non-flag argument is
 * the pattern — required unless a flag stands in for it (see the guard below);
 * a leading `--` stops option parsing.
 */
export function parseArgs(
  argv: string[],
  env: NodeJS.ProcessEnv,
  home: string,
  now: number = Date.now(),
): ParseResult {
  const controlOption = findControlOption(argv);
  if (controlOption !== undefined) return { kind: controlOption };

  let parsed: ReturnType<typeof parseConfiguredArgs>;
  try {
    parsed = parseConfiguredArgs(argv);
  } catch (error) {
    return err(error instanceof Error ? error.message : String(error));
  }

  const { positionals, values } = parsed;

  if (values.help === true) return { kind: "help" };
  if (values.version === true) return { kind: "version" };

  const session = values.session;
  if (session !== undefined && session === "") {
    return err("--session requires a session id (or a unique prefix)");
  }

  const pattern = positionals[0];
  if (positionals[1] !== undefined) {
    return err(`unexpected extra argument: "${positionals[1]}"`);
  }

  if (values.usage === true) {
    const conflict = usageConflict(values, pattern);
    if (conflict !== undefined) {
      return err(`--usage cannot be combined with ${conflict}`);
    }
  }

  const roleValue = values.role;
  if (
    roleValue !== undefined &&
    roleValue !== "user" &&
    roleValue !== "assistant" &&
    roleValue !== "human" &&
    roleValue !== "any"
  ) {
    return err(
      `--role must be one of user|assistant|human|any (got "${roleValue}")`,
    );
  }
  const role: RoleFilter = roleValue ?? "any";

  const subagentsValue = values.subagents;
  if (
    subagentsValue !== undefined &&
    subagentsValue !== "include" &&
    subagentsValue !== "exclude" &&
    subagentsValue !== "only"
  ) {
    return err(
      `--subagents must be one of include|exclude|only (got "${subagentsValue}")`,
    );
  }
  if (subagentsValue !== undefined && values["include-subagents"] === true) {
    return err("--subagents and --include-subagents cannot be combined");
  }
  // Billing counts subagents, so `--session` must not default them out.
  const subagents: SubagentScope | undefined =
    subagentsValue ??
    (values["include-subagents"] === true || values.usage === true
      ? "include"
      : undefined);

  let sinceMs: number | undefined;
  let untilMs: number | undefined;
  let context = 2;

  try {
    if (values.since !== undefined) {
      sinceMs = parseSinceUntil(values.since, "since", now);
    }
    if (values.until !== undefined) {
      untilMs = parseSinceUntil(values.until, "until", now);
    }
  } catch (error) {
    return err(error instanceof Error ? error.message : String(error));
  }

  if (values.context !== undefined) {
    if (values.context === "") {
      return err('--context must be an integer in [0, 10000] (got "")');
    }
    const parsedContext = Number(values.context);
    if (
      !Number.isInteger(parsedContext) ||
      parsedContext < 0 ||
      parsedContext > 10_000
    ) {
      return err(
        `--context must be an integer in [0, 10000] (got "${values.context}")`,
      );
    }
    context = parsedContext;
  }

  let tools: string[] | undefined;
  if (values.tool !== undefined) {
    tools = values.tool
      .flatMap((value) => value.split(","))
      .map((name) => name.trim())
      .filter((name) => name !== "");
    if (tools.length === 0) {
      return err("--tool requires at least one tool name");
    }
  }

  if (values.file === "") {
    return err("--file requires a path substring");
  }

  // `--tool` / `--file` select turns on their own, so they stand in for the
  // pattern the same way `--session` does; `--json` feeds a pipe, not a terminal.
  if (
    pattern === undefined &&
    session === undefined &&
    tools === undefined &&
    values.file === undefined &&
    values.json !== true &&
    values.usage !== true
  ) {
    return err("missing search pattern");
  }

  let maxCount: number | undefined;
  if (values["max-count"] !== undefined) {
    const parsedMaxCount = Number(values["max-count"]);
    if (
      values["max-count"] === "" ||
      !Number.isInteger(parsedMaxCount) ||
      parsedMaxCount < 1
    ) {
      return err(
        `--max-count must be an integer >= 1 (got "${values["max-count"]}")`,
      );
    }
    maxCount = parsedMaxCount;
  }

  if (values.count === true && values["list-sessions"] === true) {
    return err("--count and --list-sessions cannot be combined");
  }
  const summary: SummaryMode | undefined =
    values.count === true
      ? "count"
      : values["list-sessions"] === true
        ? "sessions"
        : undefined;

  if (summary !== undefined) {
    const summaryFlag = values.count === true ? "--count" : "--list-sessions";
    for (const resumeFlag of ["resume", "print-resume"] as const) {
      if (values[resumeFlag] === true) {
        return err(
          `--${resumeFlag} and ${summaryFlag} cannot be combined — a summary prints no hit to resume`,
        );
      }
    }
  }

  if (values.json === true) {
    for (const resumeFlag of ["resume", "print-resume"] as const) {
      if (values[resumeFlag] === true) {
        return err(
          `--${resumeFlag} and --json cannot be combined — JSON output carries no resume command`,
        );
      }
    }
  }

  const sourceValue = values.source;
  if (
    sourceValue !== undefined &&
    sourceValue !== "claude" &&
    sourceValue !== "codex" &&
    sourceValue !== "both"
  ) {
    return err(
      `--source must be one of claude|codex|both (got "${sourceValue}")`,
    );
  }
  const explicitSource: TranscriptSource | undefined =
    sourceValue === undefined || sourceValue === "both"
      ? undefined
      : sourceValue;
  const sources: readonly TranscriptSource[] =
    explicitSource === undefined ? ALL_SOURCES : [explicitSource];

  const roots = resolveRoots(
    sources,
    { claude: values.root, codex: values["codex-root"] },
    env,
    home,
  );

  const colorValue = values.color;
  if (
    colorValue !== undefined &&
    colorValue !== "always" &&
    colorValue !== "never" &&
    colorValue !== "auto"
  ) {
    return err(
      `--color must be one of always|never|auto (got "${colorValue}")`,
    );
  }
  const color: ColorMode = colorValue ?? "auto";

  if (sinceMs !== undefined && untilMs !== undefined && sinceMs > untilMs) {
    return err("--since must not be after --until");
  }

  return {
    kind: "options",
    options: {
      pattern,
      session,
      regex: values.regex ?? false,
      fixed: values.fixed ?? false,
      ignoreCase: values["ignore-case"] ?? false,
      roots,
      role,
      sinceMs,
      untilMs,
      cwd: values.cwd,
      branch: values.branch,
      tools,
      file: values.file,
      includeMeta: values["include-meta"] ?? false,
      subagents,
      context,
      maxCount,
      summary,
      resume: values.resume ?? false,
      printResume: values["print-resume"] ?? false,
      json: values.json ?? false,
      usage: values.usage ?? false,
      color,
    },
  };
}

const USAGE_REFUSED_FLAGS: readonly [
  keyof ReturnType<typeof parseConfiguredArgs>["values"],
  string,
][] = [
  ["role", "--role"],
  ["tool", "--tool"],
  ["file", "--file"],
  ["include-meta", "--include-meta"],
  ["regex", "--regex (-e)"],
  ["fixed", "--fixed (-F)"],
  ["ignore-case", "--ignore-case (-i)"],
  ["context", "--context (-C)"],
  ["count", "--count (-c)"],
  ["list-sessions", "--list-sessions (-l)"],
  ["max-count", "--max-count (-m)"],
  ["json", "--json"],
  ["resume", "--resume"],
  ["print-resume", "--print-resume"],
];

function usageConflict(
  values: ReturnType<typeof parseConfiguredArgs>["values"],
  pattern: string | undefined,
): string | undefined {
  if (pattern !== undefined) return "a search pattern";
  return USAGE_REFUSED_FLAGS.find(([key]) => values[key] !== undefined)?.[1];
}

function err(message: string): ParseResult {
  return { kind: "error", message };
}
