#!/usr/bin/env node
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { HELP, parseArgs } from "./args.js";
import {
  formatDumpBanner,
  formatDumpTurn,
  formatHit,
  formatHitJson,
  formatSessionLine,
  resumeCommand,
  shouldColor,
} from "./format.js";
import { isRecord } from "./guards.js";
import {
  isReadableDir,
  MAX_JSONL_RECORD_CHARS,
  SkippedRecords,
} from "./loader.js";
import { search } from "./search.js";
import type { Hit, Options, ResolvedRoot, TranscriptSource } from "./types.js";
import { formatUsageJson } from "./usage.js";
import { scanUsage } from "./usageScan.js";

/** Read at runtime rather than hardcoded: a literal drifts from package.json on release. */
function readVersion(): string {
  const pkgPath = join(
    dirname(fileURLToPath(import.meta.url)),
    "..",
    "package.json",
  );
  const pkg: unknown = JSON.parse(readFileSync(pkgPath, "utf8"));
  if (isRecord(pkg) && typeof pkg["version"] === "string")
    return pkg["version"];
  throw new Error(`no version field in ${pkgPath}`);
}

/**
 * Exit quietly when a downstream consumer closes the pipe (`cg foo | head`,
 * `| less` then `q`). Without this, the next `stdout.write` emits an unhandled
 * EPIPE `error` event and Node crashes with a stack trace.
 */
function installEpipeGuard(): void {
  process.stdout.on("error", (err: NodeJS.ErrnoException) => {
    if (err.code === "EPIPE") process.exit(0);
    throw err;
  });
}

/**
 * Write to stdout, awaiting `drain` when the internal buffer is full. Without
 * this, a fast producer piped into a slow consumer buffers unbounded output
 * in memory.
 */
async function writeStdout(chunk: string): Promise<void> {
  if (!process.stdout.write(chunk)) {
    await new Promise<void>((resolve) => process.stdout.once("drain", resolve));
  }
}

function unreadableRootsMessage(roots: ResolvedRoot[]): string {
  const listed = roots
    .map(({ path, namedBy }) =>
      namedBy === undefined ? `"${path}"` : `"${path}" (${namedBy})`,
    )
    .join(", ");
  const verb =
    roots.length > 1
      ? "are not readable directories"
      : "is not a readable directory";
  return `cg: no transcripts found — ${listed} ${verb}\n`;
}

function skippedRecordsMessage(skipped: SkippedRecords): string | undefined {
  if (skipped.recordCount === 0) return undefined;
  const records = skipped.recordCount;
  const files = skipped.fileCount;
  return (
    `cg: skipped ${String(records)} ${records === 1 ? "record" : "records"} ` +
    `over ${String(MAX_JSONL_RECORD_CHARS)} characters in ${String(files)} ` +
    `${files === 1 ? "file" : "files"}; results may be partial\n`
  );
}

async function main(): Promise<number> {
  installEpipeGuard();
  const home = homedir();
  const parsed = parseArgs(process.argv.slice(2), process.env, home);

  switch (parsed.kind) {
    case "help":
      await writeStdout(HELP);
      return 0;
    case "version":
      await writeStdout(readVersion() + "\n");
      return 0;
    case "error":
      process.stderr.write(`cg: ${parsed.message}\n\n${HELP}`);
      return 2;
  }

  const requested = parsed.options;

  // A machine with only one agent installed is the normal case, so a defaulted
  // root is dropped silently — but a root the user named is theirs to fix.
  const readableRoots = new Map<TranscriptSource, ResolvedRoot>();
  const missingExplicit: ResolvedRoot[] = [];
  for (const [source, root] of requested.roots) {
    if (await isReadableDir(root.path)) {
      readableRoots.set(source, root);
    } else if (root.namedBy !== undefined) {
      missingExplicit.push(root);
    }
  }
  const ROOT_HINT =
    `Set --root / --codex-root, or CG_ROOT / CG_CODEX_ROOT, if your ` +
    `transcripts live elsewhere.\n`;
  if (missingExplicit.length > 0) {
    process.stderr.write(unreadableRootsMessage(missingExplicit) + ROOT_HINT);
    return 1;
  }
  if (readableRoots.size === 0) {
    process.stderr.write(
      unreadableRootsMessage([...requested.roots.values()]) + ROOT_HINT,
    );
    return 1;
  }
  const opts: Options = { ...requested, roots: readableRoots };

  const skipped = new SkippedRecords();
  try {
    return await run(opts, home, skipped);
  } finally {
    const message = skippedRecordsMessage(skipped);
    if (message !== undefined) process.stderr.write(message);
  }
}

async function run(
  opts: Options,
  home: string,
  skipped: SkippedRecords,
): Promise<number> {
  if (opts.roots.has("codex") && opts.file !== undefined) {
    process.stderr.write(
      "cg: --file matches only Codex apply_patch edits; other Codex tool calls are not searched\n",
    );
  }

  if (opts.usage) {
    let records = 0;
    for await (const event of scanUsage(opts, skipped)) {
      records++;
      await writeStdout(formatUsageJson(event) + "\n");
    }
    return records > 0 ? 0 : 1;
  }

  // Typed `boolean`, but Node leaves it `undefined` when stdout is not a TTY.
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-boolean-literal-compare
  const color = shouldColor(opts.color, process.stdout.isTTY === true);

  let count = 0;
  let firstHit: Hit | undefined;
  const resumeLines: string[] = [];
  const dumping = opts.session !== undefined;
  const dumpedSessions = new Set<string>();
  let lastDumpKey: string | undefined;
  // Keyed by source and file as well as id: a shared "?" would merge unrelated
  // sessionless turns, and the two agents' id spaces overlap in form.
  const sessionTally = new Map<
    string,
    {
      source: TranscriptSource;
      sessionId?: string | undefined;
      cwd?: string | undefined;
      hits: number;
    }
  >();

  try {
    for await (const hit of search(opts, skipped)) {
      count++;
      firstHit ??= hit;

      // Tracked for every output format: the ambiguity warning is as useful to
      // a `--json` consumer, which would otherwise silently mix two sessions.
      const dumpKey = `${hit.turn.source}\0${hit.turn.sessionId ?? "?"}`;
      const newSession = dumping && !dumpedSessions.has(dumpKey);
      if (newSession) dumpedSessions.add(dumpKey);

      if (opts.summary === "sessions") {
        const key =
          hit.turn.source + "\0" + (hit.turn.sessionId ?? `\0${hit.turn.file}`);
        const seen = sessionTally.get(key);
        if (seen === undefined) {
          sessionTally.set(key, {
            source: hit.turn.source,
            sessionId: hit.turn.sessionId,
            cwd: hit.turn.cwd,
            hits: 1,
          });
        } else {
          seen.hits++;
        }
      } else if (opts.summary === "count") {
        // Counted by `count` above; nothing to render per hit.
      } else if (opts.json) {
        await writeStdout(formatHitJson(hit, opts, home) + "\n");
      } else if (dumping) {
        if (dumpKey !== lastDumpKey) {
          const banner = formatDumpBanner(hit.turn, home, color);
          await writeStdout(
            (lastDumpKey === undefined ? "" : "\n") + banner + "\n\n",
          );
          lastDumpKey = dumpKey;
        }
        await writeStdout(formatDumpTurn(hit, opts, color) + "\n\n");
      } else {
        await writeStdout(formatHit(hit, opts, home, color) + "\n\n");
      }

      if (opts.printResume) {
        const cmd = resumeCommand(hit);
        // Every turn of a dump carries the same id, so print it once per session.
        if (cmd !== undefined && !(dumping && !newSession)) {
          resumeLines.push(cmd);
        }
      }
    }
  } catch (err) {
    // A matcher-build error (bad regex) surfaces on first use.
    process.stderr.write(
      `cg: ${err instanceof Error ? err.message : String(err)}\n`,
    );
    return 2;
  }

  // Without this, "N hits" and "stopped at N" are indistinguishable — and a
  // truncated --session dump reads as the whole conversation.
  if (opts.maxCount !== undefined && count >= opts.maxCount) {
    process.stderr.write(
      `cg: stopped at ${String(opts.maxCount)} (--max-count); ` +
        `more may match\n`,
    );
  }

  if (dumping && dumpedSessions.size > 1) {
    process.stderr.write(
      `cg: "${opts.session ?? ""}" matched ${String(dumpedSessions.size)} sessions — ` +
        `pass a longer prefix to dump just one\n`,
    );
  }
  // A pattern or a filter empties a session that exists, so this reports the
  // turns rather than diagnosing the id the user would otherwise re-check.
  if (dumping && count === 0) {
    const narrowed =
      opts.pattern !== undefined ||
      opts.role !== "any" ||
      opts.sinceMs !== undefined ||
      opts.untilMs !== undefined ||
      opts.cwd !== undefined ||
      opts.branch !== undefined ||
      opts.tools !== undefined ||
      opts.file !== undefined ||
      opts.subagents !== undefined;
    process.stderr.write(
      `cg: no turns for session "${opts.session ?? ""}" — ` +
        (narrowed
          ? "check the id, or loosen the pattern/filters\n"
          : "check the id, or try --subagents=include\n"),
    );
  }

  if (opts.summary === "count") {
    await writeStdout(
      (opts.json ? JSON.stringify({ hits: count }) : String(count)) + "\n",
    );
  } else if (opts.summary === "sessions") {
    // Ranked, not discovery order: the point of a survey is which sessions to
    // read first.
    const ranked = [...sessionTally.values()].sort((a, b) => b.hits - a.hits);
    for (const { source, sessionId, cwd, hits } of ranked) {
      await writeStdout(
        (opts.json
          ? JSON.stringify({ source, sessionId, hits, cwd })
          : formatSessionLine(source, sessionId, cwd, hits, home, color)) +
          "\n",
      );
    }
  }

  if (opts.resume && firstHit !== undefined) {
    const cmd = resumeCommand(firstHit);
    if (cmd !== undefined) await writeStdout(`\n${cmd}\n`);
  }
  if (opts.printResume && resumeLines.length > 0) {
    await writeStdout("\n" + resumeLines.join("\n") + "\n");
  }

  return count > 0 ? 0 : 1;
}

// Set exitCode and let Node drain stdout naturally rather than calling
// process.exit(code), which truncates any unflushed output when piped into
// a slow consumer.
main()
  .then((code) => {
    process.exitCode = code;
  })
  .catch((err: unknown) => {
    process.stderr.write(
      `cg: unexpected error: ${err instanceof Error ? (err.stack ?? err.message) : String(err)}\n`,
    );
    process.exitCode = 2;
  });
