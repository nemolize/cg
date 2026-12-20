import { execFileSync, spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { expect, test } from "vitest";

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
const cliPath = join(repoRoot, "dist", "cli.js");

// The roots default off $HOME, so a test that does not name one would read the
// developer's own transcripts and its result would vary per machine.
function cliEnv(env) {
  return { ...process.env, HOME: "/nonexistent-home", ...env };
}

function runCli(args, env) {
  if (!existsSync(cliPath)) {
    throw new Error(`${cliPath} not found — run \`pnpm run build\` first`);
  }
  return execFileSync("node", [cliPath, ...args], {
    encoding: "utf8",
    env: cliEnv(env),
  });
}

function spawnCli(args, env) {
  return spawnSync("node", [cliPath, ...args, "--color", "never"], {
    encoding: "utf8",
    env: cliEnv(env),
  });
}

test("--version reports the version in package.json", () => {
  const pkg = JSON.parse(readFileSync(join(repoRoot, "package.json"), "utf8"));
  expect(runCli(["--version"]).trim()).toBe(pkg.version);
});

function withCorpus(fn) {
  const dir = mkdtempSync(join(tmpdir(), "cg-cli-"));
  const turn = (sessionId, cwd) =>
    JSON.stringify({
      type: "user",
      sessionId,
      timestamp: "2026-07-13T00:00:00Z",
      cwd,
      message: { content: "a needle here" },
    });
  writeFileSync(
    join(dir, "a.jsonl"),
    [turn("aaaaaaaa-1111-2222-3333-444444444444", "/proj-a")].join("\n"),
  );
  writeFileSync(
    join(dir, "b.jsonl"),
    [
      turn("bbbbbbbb-1111-2222-3333-444444444444", "/proj-b"),
      turn("bbbbbbbb-1111-2222-3333-444444444444", "/proj-b"),
    ].join("\n"),
  );
  try {
    fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test("--count prints the hit total instead of the hits", () => {
  withCorpus((root) => {
    const out = runCli(["needle", "--root", root, "-c"]);
    expect(out.trim()).toBe("3");
    expect(out).not.toContain("needle here");
  });
});

test("--list-sessions prints one line per session with full ids", () => {
  withCorpus((root) => {
    const lines = runCli(["needle", "--root", root, "-l", "--color", "never"])
      .trim()
      .split("\n");
    expect(lines.length).toBe(2);
    // Ranked by hits, not discovery order: b.jsonl has 2, a.jsonl has 1.
    expect(lines[0]).toContain("bbbbbbbb-1111-2222-3333-444444444444");
    expect(lines[0]).toContain("2 hits");
    expect(lines[1]).toContain("aaaaaaaa-1111-2222-3333-444444444444");
    expect(lines[1]).toContain("1 hit");
  });
});

test("--max-count caps the rendered hits", () => {
  withCorpus((root) => {
    const out = runCli([
      "needle",
      "--root",
      root,
      "-m",
      "1",
      "--color",
      "never",
    ]);
    expect(out.match(/needle here/g).length).toBe(1);
  });
});

test("--json pairs with the summary flags", () => {
  withCorpus((root) => {
    expect(
      JSON.parse(runCli(["needle", "--root", root, "-c", "--json"])),
    ).toEqual({ hits: 3 });

    const rows = runCli(["needle", "--root", root, "-l", "--json"])
      .trim()
      .split("\n")
      .map((l) => JSON.parse(l));
    expect(rows.length).toBe(2);
    expect(rows[0]).toEqual({
      source: "claude",
      sessionId: "bbbbbbbb-1111-2222-3333-444444444444",
      hits: 2,
      cwd: "/proj-b",
    });
  });
});

test("--json without a pattern emits every turn that passes the filters, text-less ones included", () => {
  const dir = mkdtempSync(join(tmpdir(), "cg-cli-"));
  const line = (type, timestamp, content) =>
    JSON.stringify({
      type,
      sessionId: "eeeeeeee-1111-2222-3333-444444444444",
      timestamp,
      cwd: "/proj-e",
      message: { content },
    });
  writeFileSync(
    join(dir, "e.jsonl"),
    [
      line("user", "2026-07-13T00:00:00Z", "hello"),
      line("assistant", "2026-07-13T00:00:01Z", [
        { type: "tool_use", id: "t1", name: "Bash", input: { command: "x" } },
      ]),
      line("user", "2026-07-13T00:00:02Z", [
        { type: "tool_result", tool_use_id: "t1", content: "" },
      ]),
      line("user", "2026-01-01T00:00:00Z", "old"),
    ].join("\n"),
  );
  try {
    const rows = (args) =>
      runCli([...args, "--root", dir, "--json"])
        .trim()
        .split("\n")
        .map((l) => JSON.parse(l));

    expect(rows(["--since", "2026-07-01"])).toHaveLength(3);
    expect(rows([])).toHaveLength(4);
    expect(rows(["--role", "assistant"])).toHaveLength(1);
    expect(JSON.parse(runCli(["--root", dir, "--json", "-c"]))).toEqual({
      hits: 4,
    });
    expect(runCli(["--root", dir, "--json", "-l"]).trim().split("\n")).toEqual([
      JSON.stringify({
        source: "claude",
        sessionId: "eeeeeeee-1111-2222-3333-444444444444",
        hits: 4,
        cwd: "/proj-e",
      }),
    ]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("without --json a missing pattern exits 2", () => {
  withCorpus((root) => {
    for (const args of [[], ["-c"], ["-l"], ["--since", "7d"]]) {
      const r = spawnCli([...args, "--root", root]);
      expect(r.status).toBe(2);
      expect(r.stderr).toContain("missing search pattern");
      expect(r.stdout).toBe("");
    }
  });
});

test("summary --json omits absent keys, matching the per-hit shape", () => {
  const dir = mkdtempSync(join(tmpdir(), "cg-cli-noid-"));
  try {
    writeFileSync(
      join(dir, "a.jsonl"),
      JSON.stringify({
        type: "user",
        timestamp: "2026-07-13T00:00:00Z",
        message: { content: "a needle here" },
      }),
    );
    const row = JSON.parse(
      runCli(["needle", "--root", dir, "-l", "--json"]).trim(),
    );
    // `null` would be a second absent-value convention; formatHitJson drops the key.
    expect("sessionId" in row).toBe(false);
    expect("cwd" in row).toBe(false);
    expect(row.hits).toBe(1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("sessionless turns in different files stay separate sessions", () => {
  const dir = mkdtempSync(join(tmpdir(), "cg-cli-split-"));
  try {
    const turn = JSON.stringify({
      type: "user",
      timestamp: "2026-07-13T00:00:00Z",
      message: { content: "a needle here" },
    });
    writeFileSync(join(dir, "a.jsonl"), turn);
    writeFileSync(join(dir, "b.jsonl"), turn);
    const rows = runCli(["needle", "--root", dir, "-l", "--json"])
      .trim()
      .split("\n");
    // A shared "?" key would collapse these into one fake 2-hit session.
    expect(rows.length).toBe(2);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("--max-count notes on stderr that it capped", () => {
  withCorpus((root) => {
    const capped = spawnCli(["needle", "--root", root, "-m", "1"]);
    expect(capped.stderr).toContain("--max-count");

    // Uncapped runs must stay quiet, or the note becomes noise on every search.
    const uncapped = spawnCli(["needle", "--root", root]);
    expect(uncapped.stderr).toBe("");
  });
});

test("-c and -m compose: the count reports the capped total", () => {
  withCorpus((root) => {
    expect(runCli(["needle", "--root", root, "-c", "-m", "2"]).trim()).toBe(
      "2",
    );
  });
});

test("--session composes with -c", () => {
  withCorpus((root) => {
    const out = runCli([
      "--session",
      "bbbbbbbb-1111-2222-3333-444444444444",
      "--root",
      root,
      "-c",
    ]);
    expect(out.trim()).toBe("2");
  });
});

test.each([
  ["--resume", "-c"],
  ["--print-resume", "-c"],
  ["--resume", "-l"],
  ["--print-resume", "-l"],
])("%s with %s is a usage error, not silently ignored", (resume, summary) => {
  withCorpus((root) => {
    expect(() => runCli(["needle", "--root", root, summary, resume])).toThrow(
      expect.objectContaining({ status: 2 }),
    );
  });
});

test("a summary with no hits still exits 1, like a search", () => {
  withCorpus((root) => {
    expect(() => runCli(["nomatch", "--root", root, "-c"])).toThrow(
      expect.objectContaining({ status: 1 }),
    );
  });
});

// One agent per machine is the normal case, so the absent root is not an error
// — but the run must still search the one that is there.
test("a defaulted root that does not exist is skipped, not fatal", () => {
  withCorpus((root) => {
    expect(runCli(["needle", "-c"], { CG_ROOT: root }).trim()).toBe("3");
  });
});

// Distinct from the row above: the user named this path, so silently searching
// the other source would answer a question they did not ask.
test("a named root that does not exist is an error, even when the other is readable", () => {
  withCorpus((root) => {
    expect(() =>
      runCli(["needle", "-c"], {
        CG_ROOT: root,
        CG_CODEX_ROOT: "/nonexistent-codex-root",
      }),
    ).toThrow(expect.objectContaining({ status: 1 }));
  });
});

// A stale CG_CODEX_ROOT in a shell profile otherwise surfaces as a bare
// path, leaving the reader to guess which of three places set it.
test("the error names what set an unreadable root, and how to fix it", () => {
  let err;
  try {
    runCli(["needle", "-c"], { CG_CODEX_ROOT: "/nonexistent-codex" });
  } catch (e) {
    err = e;
  }
  expect(err.status).toBe(1);
  expect(err.stderr).toContain('"/nonexistent-codex" (CG_CODEX_ROOT)');
  expect(err.stderr).toContain("Set --root");
});

test("--file says what Codex coverage it has when a Codex root is in scope", () => {
  withCorpus((root) => {
    const codexDir = mkdtempSync(join(tmpdir(), "cg-cli-cx-"));
    try {
      const run = spawnCli(["needle", "--file", "src", "-c"], {
        CG_ROOT: root,
        CG_CODEX_ROOT: codexDir,
      });
      expect(run.stderr).toContain(
        "--file matches only Codex apply_patch edits",
      );
    } finally {
      rmSync(codexDir, { recursive: true, force: true });
    }
  });
});

test("the --file notice names --file but not --branch, which Codex answers", () => {
  withCorpus((root) => {
    const codexDir = mkdtempSync(join(tmpdir(), "cg-cli-cx-"));
    try {
      const env = { CG_ROOT: root, CG_CODEX_ROOT: codexDir };
      const both = spawnCli(
        ["needle", "--file", "src", "--branch", "main", "-c"],
        env,
      );
      expect(both.stderr).toContain(
        "--file matches only Codex apply_patch edits",
      );
      expect(both.stderr).not.toContain("--branch");
      const branchOnly = spawnCli(["needle", "--branch", "main", "-c"], env);
      expect(branchOnly.stderr).toBe("");
    } finally {
      rmSync(codexDir, { recursive: true, force: true });
    }
  });
});

test("--branch selects a Codex session on the branch it started on", () => {
  const dir = mkdtempSync(join(tmpdir(), "cg-cli-codex-branch-"));
  try {
    const rollout = (id, git) =>
      [
        JSON.stringify({
          timestamp: "2026-07-13T00:00:00Z",
          type: "session_meta",
          payload: {
            session_id: id,
            id,
            cwd: "/cx-proj",
            thread_source: "user",
            ...git,
          },
        }),
        JSON.stringify({
          timestamp: "2026-07-13T00:01:00Z",
          type: "response_item",
          payload: {
            type: "message",
            role: "user",
            content: [{ type: "input_text", text: "a needle here" }],
          },
        }),
      ].join("\n");
    writeFileSync(
      join(dir, "rollout-2026-07-13T00-00-00-on-feat.jsonl"),
      rollout("on-feat", { git: { branch: "feat/x" } }),
    );
    writeFileSync(
      join(dir, "rollout-2026-07-13T00-00-00-no-git.jsonl"),
      rollout("no-git", {}),
    );
    const emptyClaude = join(dir, "claude");
    mkdirSync(emptyClaude);
    for (const source of ["codex", "both"]) {
      const run = spawnCli([
        "needle",
        "--source",
        source,
        "--root",
        emptyClaude,
        "--codex-root",
        dir,
        "--branch",
        "feat/x",
        "-l",
        "--json",
      ]);
      expect(run.stderr).toBe("");
      expect(
        run.stdout
          .trim()
          .split("\n")
          .map((l) => JSON.parse(l).sessionId),
      ).toEqual(["on-feat"]);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("--file selects a Codex turn that edits the file through apply_patch", () => {
  const dir = mkdtempSync(join(tmpdir(), "cg-cli-cx-"));
  try {
    const patch = (path) =>
      `await tools.apply_patch(${JSON.stringify(`*** Begin Patch\n*** Update File: ${path}\n*** End Patch`)})`;
    const call = (input) =>
      JSON.stringify({
        timestamp: "2026-07-13T00:00:00.000Z",
        type: "response_item",
        payload: { type: "custom_tool_call", name: "exec", input },
      });
    const meta = JSON.stringify({
      timestamp: "2026-07-13T00:00:00.000Z",
      type: "session_meta",
      payload: { id: "s1", cwd: "/p" },
    });
    writeFileSync(
      join(dir, "rollout-2026-07-13T00-00-00-s1.jsonl"),
      [meta, call(patch("/p/src/a.ts"))].join("\n"),
    );
    writeFileSync(
      join(dir, "rollout-2026-07-13T00-00-01-s2.jsonl"),
      [
        meta.replace("s1", "s2"),
        call('tools.exec_command({cmd:"cat /p/src/a.ts"})'),
      ].join("\n"),
    );
    const emptyClaude = join(dir, "claude");
    mkdirSync(emptyClaude);
    const run = spawnCli([
      "--source",
      "codex",
      "--root",
      emptyClaude,
      "--codex-root",
      dir,
      "--file",
      "src/a.ts",
      "--json",
    ]);
    const hits = run.stdout
      .trim()
      .split("\n")
      .map((l) => JSON.parse(l));
    expect(hits.map((h) => h.sessionId)).toEqual(["s1"]);
    expect(hits[0].toolCalls[0].paths).toEqual(["/p/src/a.ts"]);
    expect(run.stderr.match(/--file matches only/g)).toHaveLength(1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the notice stays quiet when no Codex root is in scope", () => {
  withCorpus((root) => {
    const run = spawnCli([
      "needle",
      "--file",
      "src",
      "--root",
      root,
      "--source",
      "claude",
      "-c",
    ]);
    expect(run.stderr).toBe("");
  });
});

test("every root missing names them all", () => {
  let err;
  try {
    runCli(["needle", "-c"], {
      CG_ROOT: "/nonexistent-a",
      CG_CODEX_ROOT: "/nonexistent-b",
    });
  } catch (e) {
    err = e;
  }
  expect(err.status).toBe(1);
  expect(err.stderr).toContain("/nonexistent-a");
  expect(err.stderr).toContain("/nonexistent-b");
});

test("a codex root is searched under the codex schema end to end", () => {
  const dir = mkdtempSync(join(tmpdir(), "cg-cli-codex-"));
  try {
    writeFileSync(
      join(dir, "rollout-2026-07-13T00-00-00-t1.jsonl"),
      [
        JSON.stringify({
          timestamp: "2026-07-13T00:00:00Z",
          type: "session_meta",
          payload: {
            session_id: "cx-1",
            id: "cx-1",
            cwd: "/cx-proj",
            thread_source: "user",
          },
        }),
        JSON.stringify({
          timestamp: "2026-07-13T00:01:00Z",
          type: "response_item",
          payload: {
            type: "message",
            role: "user",
            content: [{ type: "input_text", text: "a needle here" }],
          },
        }),
      ].join("\n"),
    );
    const rows = runCli([
      "needle",
      "--source",
      "codex",
      "--codex-root",
      dir,
      "-l",
      "--json",
    ])
      .trim()
      .split("\n")
      .map((l) => JSON.parse(l));
    expect(rows).toEqual([
      { source: "codex", sessionId: "cx-1", hits: 1, cwd: "/cx-proj" },
    ]);
    expect(
      runCli([
        "needle",
        "--source",
        "codex",
        "--codex-root",
        dir,
        "-m",
        "1",
        "--print-resume",
      ]),
    ).toContain("codex resume cx-1");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a codex open_page url is searchable end to end", () => {
  const dir = mkdtempSync(join(tmpdir(), "cg-cli-codex-url-"));
  try {
    writeFileSync(
      join(dir, "rollout-2026-07-13T00-00-00-t1.jsonl"),
      [
        JSON.stringify({
          timestamp: "2026-07-13T00:00:00Z",
          type: "session_meta",
          payload: {
            session_id: "cx-1",
            id: "cx-1",
            cwd: "/cx-proj",
            thread_source: "user",
          },
        }),
        JSON.stringify({
          timestamp: "2026-07-13T00:01:00Z",
          type: "response_item",
          payload: {
            type: "web_search_call",
            action: { type: "open_page", url: "https://x.test/needle-page" },
          },
        }),
      ].join("\n"),
    );
    const out = runCli([
      "x.test/needle",
      "--source",
      "codex",
      "--codex-root",
      dir,
      "--color",
      "never",
    ]);
    expect(out).toContain("url: https://x.test/needle-page");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("--json carries a tool call's input in full, on a hit and in a --session dump", () => {
  const dir = mkdtempSync(join(tmpdir(), "cg-cli-"));
  const long = "x".repeat(100_000);
  const input = { command: `echo needle ${long}`, nested: { big: long } };
  const sessionId = "cccccccc-1111-2222-3333-444444444444";
  writeFileSync(
    join(dir, "c.jsonl"),
    JSON.stringify({
      type: "assistant",
      sessionId,
      timestamp: "2026-07-13T00:00:00Z",
      cwd: "/proj-c",
      message: { content: [{ type: "tool_use", name: "Bash", input }] },
    }),
  );
  try {
    for (const args of [
      ["needle", "--root", dir, "--json"],
      ["--session", sessionId, "--root", dir, "--json"],
    ]) {
      const rows = runCli(args)
        .trim()
        .split("\n")
        .map((l) => JSON.parse(l));
      expect(rows).toHaveLength(1);
      expect(rows[0].toolCalls[0].input).toStrictEqual(input);
      expect(rows[0].toolCalls[0].input.nested.big).toBe(long);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("--json links results to calls, and an empty result is searchable only without a pattern", () => {
  const dir = mkdtempSync(join(tmpdir(), "cg-cli-"));
  const sessionId = "dddddddd-1111-2222-3333-444444444444";
  const line = (type, content) =>
    JSON.stringify({
      type,
      sessionId,
      timestamp: "2026-07-13T00:00:00Z",
      cwd: "/proj-d",
      message: { content },
    });
  writeFileSync(
    join(dir, "d.jsonl"),
    [
      line("assistant", [
        {
          type: "tool_use",
          id: "toolu_1",
          name: "Bash",
          input: { command: "x" },
        },
      ]),
      line("user", [
        {
          type: "tool_result",
          tool_use_id: "toolu_1",
          is_error: true,
          content: "",
        },
      ]),
    ].join("\n"),
  );
  try {
    const parse = (args) =>
      runCli(args)
        .trim()
        .split("\n")
        .filter((l) => l !== "")
        .map((l) => JSON.parse(l));

    const dump = parse(["--session", sessionId, "--root", dir, "--json"]);
    expect(dump).toHaveLength(2);
    expect(dump[0].toolCalls[0].id).toBe("toolu_1");
    expect(dump[1].toolResults).toStrictEqual([
      { callId: "toolu_1", isError: true },
    ]);
    expect(dump[1].toolCalls).toBeUndefined();
    expect(dump[0].toolResults).toBeUndefined();

    expect(parse(["--tool", "Bash", "--root", dir, "--json"])).toHaveLength(1);
    expect(parse(["command", "--root", dir, "--json"])).toHaveLength(1);
    expect(runCli(["--session", sessionId, "--root", dir, "-c"]).trim()).toBe(
      "2",
    );

    const text = runCli([
      "--session",
      sessionId,
      "--root",
      dir,
      "--color",
      "never",
    ]);
    expect(text).toContain("dddddddd");
    expect(text.trimEnd()).toMatch(/\nuser {2}\d{4}-\d\d-\d\d \d\d:\d\d$/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("--json links a Codex call to its empty output", () => {
  const dir = mkdtempSync(join(tmpdir(), "cg-cli-"));
  const rec = (payload) =>
    JSON.stringify({
      timestamp: "2026-07-13T00:00:00Z",
      type: "response_item",
      payload,
    });
  writeFileSync(
    join(dir, "rollout-2026-07-13T00-00-00-thread-1.jsonl"),
    [
      JSON.stringify({
        type: "session_meta",
        payload: { id: "thread-1", cwd: "/proj-e", thread_source: "user" },
      }),
      rec({
        type: "function_call",
        name: "send_message",
        call_id: "call_1",
        arguments: "{}",
      }),
      rec({ type: "function_call_output", call_id: "call_1", output: "" }),
    ].join("\n"),
  );
  try {
    const rows = runCli([
      "--session",
      "thread-1",
      "--source",
      "codex",
      "--codex-root",
      dir,
      "--json",
    ])
      .trim()
      .split("\n")
      .map((l) => JSON.parse(l));
    expect(rows).toHaveLength(2);
    expect(rows[0].toolCalls[0].id).toBe(rows[1].toolResults[0].callId);
    expect(rows[1].toolResults[0].isError).toBeNull();
    expect(rows[0]).not.toHaveProperty("messageId");
    expect(rows[1]).not.toHaveProperty("messageId");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("--json lists contentKinds and --role human drops tool-result-only lines", () => {
  const dir = mkdtempSync(join(tmpdir(), "cg-cli-"));
  const line = (type, content) =>
    JSON.stringify({
      type,
      sessionId: "eeeeeeee-1111-2222-3333-444444444444",
      timestamp: "2026-07-13T00:00:00Z",
      cwd: "/proj-e",
      message: { content },
    });
  writeFileSync(
    join(dir, "e.jsonl"),
    [
      line("user", "marker typed by the human"),
      line("user", [
        { type: "tool_result", tool_use_id: "t1", content: "marker output" },
      ]),
      line("user", [
        { type: "tool_result", tool_use_id: "t2", content: "marker mixed" },
        { type: "text", text: "marker typed after a result" },
      ]),
    ].join("\n"),
  );
  try {
    const rows = (args) =>
      runCli(["marker", "--root", dir, "--json", ...args])
        .trim()
        .split("\n")
        .map((l) => JSON.parse(l));

    expect(rows([]).map((r) => r.contentKinds)).toStrictEqual([
      ["text"],
      ["tool_result"],
      ["tool_result", "text"],
    ]);
    expect(rows(["--role", "user"])).toHaveLength(3);
    expect(rows(["--role", "human"]).map((r) => r.contentKinds)).toStrictEqual([
      ["text"],
      ["tool_result", "text"],
    ]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("--json carries messageId so the lines of one reply group in jq", () => {
  const dir = mkdtempSync(join(tmpdir(), "cg-cli-"));
  const line = (type, id, content) =>
    JSON.stringify({
      type,
      sessionId: "ffffffff-1111-2222-3333-444444444444",
      timestamp: "2026-07-13T00:00:00Z",
      cwd: "/proj-f",
      message: { ...(id === undefined ? {} : { id }), content },
    });
  writeFileSync(
    join(dir, "f.jsonl"),
    [
      line("user", undefined, "marker typed by the human"),
      line("assistant", "msg_a", [{ type: "text", text: "marker one" }]),
      line("assistant", "msg_a", [
        {
          type: "tool_use",
          id: "t1",
          name: "Bash",
          input: { command: "marker" },
        },
      ]),
      line("assistant", "msg_a", [
        {
          type: "tool_use",
          id: "t2",
          name: "Bash",
          input: { command: "marker" },
        },
      ]),
      line("assistant", "msg_b", [{ type: "text", text: "marker two" }]),
      line("assistant", 7, [{ type: "text", text: "marker non-string id" }]),
    ].join("\n"),
  );
  try {
    const rows = runCli(["marker", "--root", dir, "--json"])
      .trim()
      .split("\n")
      .map((l) => JSON.parse(l));

    expect(rows.map((r) => r.messageId)).toStrictEqual([
      undefined,
      "msg_a",
      "msg_a",
      "msg_a",
      "msg_b",
      undefined,
    ]);
    expect(rows[0]).not.toHaveProperty("messageId");
    expect(rows[5]).not.toHaveProperty("messageId");

    const groups = Object.groupBy(
      rows.filter((r) => r.messageId !== undefined),
      (r) => r.messageId,
    );
    expect(Object.values(groups).map((g) => g.length)).toStrictEqual([3, 1]);

    const dump = runCli(["--session", "ffffffff", "--root", dir, "--json"])
      .trim()
      .split("\n")
      .map((l) => JSON.parse(l));
    expect(dump.map((r) => r.messageId)).toStrictEqual(
      rows.map((r) => r.messageId),
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// The README's recipes are run as written, `cg` arguments and `jq` program
// both: a test of a copy would stay green while the documented text drifted.
function readmeRecipe(heading) {
  const readme = readFileSync(join(repoRoot, "README.md"), "utf8");
  const start = readme.indexOf(`### ${heading}\n`);
  if (start === -1) throw new Error(`no section "${heading}"`);
  const match = /^cg (.*) \| jq (-\w+ )?'([^']*)'/m.exec(readme.slice(start));
  if (match === null) throw new Error(`no recipe under "${heading}"`);
  return {
    args: match[1].split(" "),
    flags: match[2]?.trim(),
    program: match[3],
  };
}

function runRecipe(heading, root) {
  const { args, flags, program } = readmeRecipe(heading);
  return JSON.parse(
    execFileSync("jq", [...(flags === undefined ? [] : [flags]), program], {
      encoding: "utf8",
      input: runCli([...args, "--root", root]),
    }),
  );
}

const daysAgo = (n) => new Date(Date.now() - n * 86_400_000).toISOString();

test("the sessions-active recipe counts sessions, not turns, per project", () => {
  const dir = mkdtempSync(join(tmpdir(), "cg-cli-"));
  const turn = (sessionId, cwd, timestamp, content = "hello") =>
    JSON.stringify({
      type: "user",
      sessionId,
      timestamp,
      cwd,
      message: { content },
    });
  const emptyResult = [{ type: "tool_result", tool_use_id: "t1", content: "" }];
  writeFileSync(
    join(dir, "a.jsonl"),
    [
      turn("s1", "/proj-a", daysAgo(10)),
      turn("s1", "/proj-a", daysAgo(2)),
      turn("s2", "/proj-a", daysAgo(5)),
      turn("s3", "/proj-b", daysAgo(8)),
      turn("s4", "/proj-b", daysAgo(90)),
      turn("s5", "/proj-c", daysAgo(4), emptyResult),
    ].join("\n"),
  );
  try {
    expect(runRecipe("Sessions active per project", dir)).toStrictEqual([
      { cwd: "/proj-a", sessionsActive: 2 },
      { cwd: "/proj-b", sessionsActive: 1 },
      { cwd: "/proj-c", sessionsActive: 1 },
    ]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the edit-attempts recipe counts Edit and Write calls per file, not the other calls in a turn", () => {
  const dir = mkdtempSync(join(tmpdir(), "cg-cli-"));
  const call = (name, file) => ({
    type: "tool_use",
    id: `${name}-${file}`,
    name,
    input: { file_path: file },
  });
  const turn = (sessionId, blocks) =>
    JSON.stringify({
      type: "assistant",
      sessionId,
      timestamp: daysAgo(1),
      cwd: "/proj",
      message: { content: blocks },
    });
  // y.ts is read in a turn that also edits x.ts: --tool keeps the turn, so
  // only the recipe's own filter drops the Read.
  writeFileSync(
    join(dir, "a.jsonl"),
    [
      turn("s1", [call("Edit", "/proj/x.ts"), call("Read", "/proj/y.ts")]),
      turn("s1", [call("Write", "/proj/x.ts")]),
      turn("s2", [call("Edit", "/proj/x.ts")]),
      turn("s2", [call("Edit", "/proj/z.ts"), call("Edit", "/proj/z.ts")]),
      turn("s3", [call("Write", "/proj/w.ts")]),
      turn("s3", [call("Grep", "/proj/x.ts")]),
    ].join("\n"),
  );
  try {
    expect(runRecipe("Edit attempts per file", dir)).toStrictEqual([
      { file: "/proj/x.ts", attempts: 3 },
      { file: "/proj/z.ts", attempts: 2 },
      { file: "/proj/w.ts", attempts: 1 },
    ]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test.each(["--resume", "--print-resume"])(
  "--json with %s is a usage error, not silently ignored",
  (resume) => {
    withCorpus((root) => {
      expect(() =>
        runCli(["needle", "--root", root, "--json", resume]),
      ).toThrow(expect.objectContaining({ status: 2 }));
    });
  },
);

test("--usage prints one record per reply, whatever the text filters would select", () => {
  const dir = mkdtempSync(join(tmpdir(), "cg-cli-"));
  const reply = (id, text) =>
    JSON.stringify({
      type: "assistant",
      sessionId: "s1",
      timestamp: "2026-11-01T00:00:00Z",
      message: {
        id,
        stop_reason: "end_turn",
        usage: {
          input_tokens: 1,
          cache_read_input_tokens: 2,
          cache_creation_input_tokens: 3,
          output_tokens: 4,
        },
        content: [{ type: "text", text }],
      },
    });
  writeFileSync(
    join(dir, "a.jsonl"),
    [reply("m1", "needle"), reply("m2", "other")].join("\n"),
  );
  try {
    const out = runCli(["--usage", "--source", "claude", "--root", dir]);
    const records = out
      .trim()
      .split("\n")
      .map((l) => JSON.parse(l));
    expect(records.map((r) => r.messageId)).toStrictEqual(["m1", "m2"]);
    expect(records[0].usage).toStrictEqual({
      inputTokens: 6,
      cachedInputTokens: 2,
      cacheCreationInputTokens: 3,
      outputTokens: 4,
      totalTokens: 10,
    });
    const refused = spawnCli(["--usage", "needle", "--root", dir]);
    expect(refused.status).toBe(2);
    expect(refused.stderr).toContain("--usage cannot be combined with");
    const none = spawnCli(["--usage", "--since", "1h", "--root", dir]);
    expect(none.status).toBe(1);
    expect(none.stdout).toBe("");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a literal search finds a needle on a line past the regex limit, --regex skips it", () => {
  const dir = mkdtempSync(join(tmpdir(), "cg-cli-"));
  const length = 1_000_001;
  writeFileSync(
    join(dir, "large.jsonl"),
    JSON.stringify({
      type: "user",
      sessionId: "large",
      timestamp: "2026-07-13T00:00:00Z",
      cwd: "/proj-large",
      message: { content: "x".repeat(length - 6) + "needle" },
    }),
  );
  const count = (...flags) =>
    spawnCli(["--source", "claude", "--root", dir, ...flags, "needle", "-c"]);
  try {
    for (const flags of [[], ["--fixed"], ["--regex", "--fixed"], ["-i"]]) {
      const res = count(...flags);
      expect(res.status).toBe(0);
      expect(res.stdout.trim()).toBe("1");
    }
    expect(count("--regex").status).toBe(1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("colored output keeps supplementary-plane text intact when a match splits a pair", () => {
  const dir = mkdtempSync(join(tmpdir(), "cg-cli-"));
  const sessionId = "cccccccc-1111-2222-3333-444444444444";
  writeFileSync(
    join(dir, "emoji.jsonl"),
    JSON.stringify({
      type: "user",
      sessionId,
      timestamp: "2026-07-13T00:00:00Z",
      cwd: "/proj-emoji",
      message: { content: "a😀b 𠮷" },
    }),
  );
  // eslint-disable-next-line no-control-regex
  const stripSgr = (s) => s.replace(/\x1b\[[0-9;]*m/g, "");
  const run = (color, ...args) =>
    runCli(["--source", "claude", "--root", dir, ...args, "--color", color]);
  try {
    for (const pattern of [
      ".",
      "..",
      "\\uDE00",
      "\\uD83D",
      "[\\uD800-\\uDFFF]",
    ]) {
      for (const extra of [[], ["--session", sessionId]]) {
        const args = ["-e", pattern, ...extra];
        const colored = run("always", ...args);
        expect(colored).toContain("\x1b[1;31m");
        expect(stripSgr(colored)).toBe(run("never", ...args));
      }
    }
    expect(stripSgr(run("always", "-e", "."))).toContain("a😀b 𠮷");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a session that returns after another keeps its own banner in a prefix dump", () => {
  const dir = mkdtempSync(join(tmpdir(), "cg-cli-"));
  const turn = (sessionId, content) =>
    JSON.stringify({
      type: "user",
      sessionId,
      timestamp: "2026-07-13T00:00:00Z",
      cwd: "/proj",
      message: { content },
    });
  writeFileSync(
    join(dir, "a.jsonl"),
    [turn("abc1", "one"), turn("abc2", "two"), turn("abc1", "one again")].join(
      "\n",
    ),
  );
  try {
    const args = ["--source", "claude", "--root", dir, "--session", "abc"];
    const dump = spawnCli(args);
    const banners = dump.stdout
      .split("\n")
      .filter((line) => line.includes("abc1") || line.includes("abc2"));
    expect(banners.map((l) => (l.includes("abc1") ? "abc1" : "abc2"))).toEqual([
      "abc1",
      "abc2",
      "abc1",
    ]);
    expect(dump.stdout.indexOf("one again")).toBeGreaterThan(
      dump.stdout.lastIndexOf("abc1"),
    );
    expect(dump.stderr).toContain("matched 2 sessions");

    const resume = spawnCli([...args, "--print-resume"]);
    const commands = resume.stdout
      .split("\n")
      .filter((line) => line.includes("--resume"));
    expect(commands).toHaveLength(2);

    const json = runCli([...args, "--json"]);
    expect(json.trim().split("\n")).toHaveLength(3);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

const OVER_LIMIT = 8_000_001;

function withOversizedCorpus(lines, fn) {
  const dir = mkdtempSync(join(tmpdir(), "cg-cli-"));
  const reply = (id, pad = 0) =>
    JSON.stringify({
      type: "assistant",
      sessionId: "ffffffff-1111-2222-3333-444444444444",
      timestamp: "2026-07-13T00:00:00Z",
      message: {
        id,
        stop_reason: "end_turn",
        usage: { input_tokens: 1, output_tokens: 2 },
        content: [{ type: "text", text: "needle" + "x".repeat(pad) }],
      },
    });
  const oversized = (id) => {
    const base = reply(id).length;
    return reply(id, OVER_LIMIT - base);
  };
  writeFileSync(
    join(dir, "a.jsonl"),
    lines.map((l) => (l === "big" ? oversized("big") : reply(l))).join("\n"),
  );
  try {
    fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test("a skipped oversized record is reported once on stderr, stdout untouched", () => {
  withOversizedCorpus(["msg_1", "big"], (root) => {
    for (const args of [
      ["needle", "--root", root, "-c"],
      ["needle", "--root", root, "--json"],
      ["--usage", "--root", root],
    ]) {
      const r = spawnCli(args);
      expect(r.status).toBe(0);
      expect(r.stderr).toBe(
        "cg: skipped 1 record over 8000000 characters in 1 file; results may be partial\n",
      );
    }
    expect(spawnCli(["needle", "--root", root, "-c"]).stdout.trim()).toBe("1");
  });
});

test("a run where every record is oversized still exits 1, with the warning", () => {
  withOversizedCorpus(["big", "big"], (root) => {
    for (const args of [
      ["needle", "--root", root],
      ["--usage", "--root", root],
    ]) {
      const r = spawnCli(args);
      expect(r.status).toBe(1);
      expect(r.stdout).toBe("");
      expect(r.stderr).toContain("cg: skipped 2 records over 8000000");
    }
  });
});

test("a run with nothing oversized prints no warning", () => {
  withOversizedCorpus(["msg_1"], (root) => {
    expect(spawnCli(["needle", "--root", root]).stderr).toBe("");
  });
});

test("--max-count stopping early reports only the records it reached", () => {
  withOversizedCorpus(["big", "msg_1", "big"], (root) => {
    const r = spawnCli(["needle", "--root", root, "-m", "1"]);
    expect(r.status).toBe(0);
    expect(r.stderr).toContain("cg: skipped 1 record over 8000000");
    expect(r.stderr).toContain("stopped at 1");
  });
});

test("records skipped in several files are counted per file", () => {
  const dir = mkdtempSync(join(tmpdir(), "cg-cli-"));
  const huge = "x".repeat(OVER_LIMIT);
  writeFileSync(join(dir, "a.jsonl"), huge);
  writeFileSync(join(dir, "b.jsonl"), `${huge}\n${huge}`);
  try {
    const r = spawnCli(["needle", "--root", dir]);
    expect(r.stderr).toBe(
      "cg: skipped 3 records over 8000000 characters in 2 files; results may be partial\n",
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
