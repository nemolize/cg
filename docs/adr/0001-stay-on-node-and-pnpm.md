# 1. Stay on Node and pnpm; do not move to Bun

- Status: accepted
- Date: 2026-12-22

## Context

Bun 1.5 shipped on 2026-12-18 with `bun compile` (ahead-of-time native
executables), built-in `check` / `lint` / `fmt`, Vitest-compatible `bun test`,
and a faster `bun install`. `cg` is a Node CLI published to npm
(`engines.node >=22`, started as `node dist/cli.js`) that builds with `tsc`,
tests with Vitest, and uses pnpm. We evaluated whether any of this justifies
moving.

## Decision

Keep Node as the runtime and pnpm as the package manager. Do not adopt Bun's
runtime, `bun install`, `bun test`, or `bun check` / `lint` / `fmt`.

## Rationale

- **Runtime speed gain is small.** `dist/cli.js` was run under Node 26.15.1 and
  Bun 1.5.0 against about 8 GB of real transcripts (3 runs each, warm file
  cache, output discarded):

  | Command              | Node           | Bun            |
  | -------------------- | -------------- | -------------- |
  | pattern with hits    | 21.9 s, 241 MB | 18.7 s, 185 MB |
  | pattern with no hits | 16.7 s, 241 MB | 16.9 s, 181 MB |
  | `--usage`            | 21.6 s, 376 MB | 18.7 s, 528 MB |

  The gain is 0-15% and `--usage` uses more memory under Bun. A no-hit search
  still takes about 16 s on both, so reading and parsing the JSONL dominates,
  not the runtime. This is one machine, three runs, one hit pattern: treat it
  as an order of magnitude, not a benchmark.

- **Users run `npx @nemolize/cg`.** Requiring Bun would raise the barrier for
  a gain of at most 15%.
- **`bun install`**: switching means rebuilding the lockfile, workspace
  settings, registry auth and Renovate setup for no new capability.
- **`bun test`**: the current Vitest and `@vitest/coverage-v8` setup works.
  Bun's Vitest compatibility is new and has documented gaps.
- **`bun check` / `lint` / `fmt`**: `bun check` is pinned to TypeScript 7.1
  while this repo uses `typescript ^5.5.0`. It does not replace the ESLint
  plugins or knip.

## Consequences

- No change to the toolchain.
- Revisit if the CLI is distributed as a single executable (then `bun compile`
  is worth evaluating; Bun 1.5 labels it experimental) or if profiling shows a
  runtime-bound hot path. A faster scan is more likely to come from the
  algorithm (for example `prefilter.ts`) than from the runtime.
