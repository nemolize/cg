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

  Each cell is the mean of 3 runs, memory is peak RSS, and the patterns were
  `denyRead` (hits) and a random literal (no hits). The gain is about -1% to
  15% and `--usage` uses more memory under Bun. A no-hit search skips JSON
  parsing through the prefilter (`src/prefilter.ts`), so its ~17 s on both is
  reading and line splitting, which the runtime barely changes. Parsing and
  matching are what Bun speeds up (hits minus no-hits: about 5 s on Node, 2 s
  on Bun), but they are a minority of wall time on this corpus. This is one
  machine and two patterns: treat it as an order of magnitude, not a
  benchmark.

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
  runtime-bound hot path. A faster scan is more likely to come from reading
  and splitting fewer bytes (`src/loader.ts`) than from the runtime.
