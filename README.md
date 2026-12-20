# cg

_grep your coding agent sessions._

> Formerly `cc-grep` (`@nemolize/cc-grep`). The `cc-grep` command still works
> as an alias.

Grep across every Claude Code and Codex session transcript on your machine, so
you can find past conversations by content — _"what did I discuss with the agent
about X three weeks ago?"_

You solved something with an agent weeks ago and now hit the same problem — but
the shell history is gone and you can't remember which project it was in.
`cg "denyRead"` finds the turn; `--resume` drops you back into that
session.

Claude Code stores each session as a JSONL transcript under
`~/.claude/projects/`, and Codex stores one per thread under
`~/.codex/sessions/`. `cg` scans both and prints matching turns with their
project, timestamp, session id, and role — plus a ready-to-run resume command
(`claude --resume <id>` or `codex resume <id>`, whichever the hit came from) to
jump back into any hit.

Whichever root exists is searched, so a machine with only one agent installed
needs no configuration. [Codex support](#codex-support) covers where the two
sources differ.

Read-only. Nothing ever leaves your machine.

## Usage

```
npx @nemolize/cg <pattern> [options]
cg <pattern> [options]              # once installed globally
cg --session <id> [pattern]         # read one session as a conversation
cg --source codex <pattern>         # one agent's transcripts only
cg --tool Edit --file <path>        # which session touched a file (Claude)
cg --json [options]                 # every turn as JSON, no pattern needed
cg --usage [scope options]          # one token-usage record per reply
```

```
$ npx @nemolize/cg "auth flow"
~/proj-a  2026-07-10 21:34  a1b2c3d4  user
  │ …preceding line…
  │ >> …matched line with auth flow highlighted…
  │ …following line…
```

### Pattern

- Substring match by default.
- `-e, --regex` — treat the pattern as a regular expression. A regex search
  skips any line longer than 1,000,000 UTF-16 code units, as a guard against
  catastrophic backtracking; literal searches have no such limit.
- Every mode (search, `--json`, `--summary`, `--session`, `--usage`) skips a
  transcript record longer than 8,000,000 characters. A run that skipped any
  prints one line to stderr (`cg: skipped N records over 8000000 characters in M
files; results are partial`) and leaves stdout and the exit status as they were,
  so a count or usage total from such a run is a lower bound.
- `-F, --fixed` — force literal match (overrides `--regex`).
- `-i, --ignore-case` — case-insensitive match.
- A pattern starting with `-` needs `--` before it, as with `grep`:
  `cg -- -foo`.

### Scope

- `--source <claude|codex|both>` — which agent's transcripts to search
  (default: `both`). A root nobody named — `~/.claude/projects` or
  `~/.codex/sessions` — is skipped when it does not exist, so a machine with one
  agent installed needs no configuration. A root you **named** — by flag or by
  env var — is an error when it is unreadable: searching the other source
  instead would answer a question you did not ask.
- `--root <path>` / `--codex-root <path>` — one flag per source, so either can
  be relocated without changing what the other means. Each falls back to its env
  override — `$CG_ROOT`, `$CG_CODEX_ROOT` (the pre-rename `CC_GREP_*` names still
  work) — and then to the path
  above.

### Filters

- `--session <id>` — dump one session as a conversation instead of searching;
  see [Reading one session](#reading-one-session).
- `--subagents <include|exclude|only>` — scope subagent turns. Defaults differ
  per surface: a search includes them, a `--session` dump excludes them; see
  [Subagent turns](#subagent-turns). `--include-subagents` is a deprecated alias
  for `--subagents=include`.
- `--role <user|assistant|human|any>` — restrict by turn role (default: `any`).
  Claude Code records tool results as `user` turns, so `user` also returns tool
  output. `human` keeps only `user` turns that carry text, not tool output — see
  [Telling typed text from tool output](#telling-typed-text-from-tool-output).
- `--since <dur|date>` / `--until <dur|date>` — time window. Accepts a relative
  duration (`7d`, `2h`, `30m`, `1w`), an ISO date (`2026-06-01`) or an ISO
  datetime (`2026-06-01T12:00:00Z`). Anything else, a bare `7` or a day that does
  not exist (`2026-02-30`) included, is a usage error.
- `--cwd <substring>` — restrict to sessions whose working directory matches.
- `--branch <substring>` — restrict by the git branch. A Claude turn matches on
  the branch checked out at that turn; a Codex turn matches on the branch its
  session started on, the only one Codex records.
- `--tool <name[,name...]>` — restrict to turns that called one of these tools,
  matched case-insensitively. Repeatable, so `--tool Edit --tool Write` and
  `--tool Edit,Write` are the same request.
- `--file <substring>` — restrict to turns whose tool call targets a matching
  path (`file_path` / `notebook_path`). See
  [Finding which session touched a file](#finding-which-session-touched-a-file).
- `--include-meta` — include `isMeta` (skill/system-injected) turns, off by
  default.

### Surveying a broad pattern

A pattern that matches thousands of turns prints megabytes, which is the wrong
first move — especially when the output is going into an agent's context window.
Survey first, then narrow:

- `-c, --count` — print how many hits there are, and nothing else.
- `-l, --list-sessions` — print one line per matching session (full id, hit
  count, cwd), most hits first. The id is printed in full, so the line pastes
  into `--session`.
- `-m, --max-count <N>` — stop after N hits, and note on stderr that it capped.
  Piping through `head` also ends the scan (the EPIPE guard sees the closed
  pipe), so this is not about speed: `-m` stops at exactly hit N rather than at
  whatever the pipe buffer held, never cuts a hit mid-block, keeps the exit
  status meaningful, and composes with `-c`.

```
$ cg "denyRead" -c
223

$ cg "denyRead" -l
3bdb74bf-2a64-400b-94cb-b76a9f0620df    30 hits  ~/dotfiles
74b82329-00d8-4530-bb8b-c08d85d38c05    25 hits  ~/dotfiles
…
```

`--json` pairs with both: `-c` emits a single `{"hits":223}`, `-l` emits one
`{"sessionId":…,"hits":…,"cwd":…}` per session. Neither composes with
`--resume` / `--print-resume` — a summary prints no hit to resume, so the
combination is a usage error rather than a silently dropped flag.

### Context & output

- `-C, --context <N>` — lines of context around each match (default: 2).
- `--json` — emit one JSON object per hit, one per line, for piping to `jq`.
  The pattern is optional with it: without one, every turn that passes the
  filters is emitted (see [Aggregating with jq](#aggregating-with-jq)). Without
  `--json` a missing pattern is still an error, since printing every turn to a
  terminal is never what was meant.
- `--color <always|never|auto>` — colorize output (default: auto-detects a TTY).
- `--resume` — print the resume command for the top hit only, worded for the
  agent that hit came from. Use once your filters have narrowed things down to
  the session you want. A session id with anything beyond letters, digits, `-` and
  `_` gets no command, since a transcript supplies it and the line is pasted into
  a shell.
- `--print-resume` — print the resume command for every hit. Use while
  browsing, so any hit can be jumped into. Neither resume flag composes with
  `--json`: JSON output carries no resume command, so the combination is a usage
  error.

## Reading one session

Finding a past decision is a two-step job: search narrows to a session, then you
read that session to recover the reasoning. `--session` covers the second step —
it prints a session as a conversation instead of searching across all of them:

```
$ cg --session a1b2c3d4 --role human
session a1b2c3d4-5e6f-7890-abcd-ef1234567890  ~/proj-a  (main)

user  2026-07-10 21:30
  │ why did we drop the retry wrapper here?

user  2026-07-10 21:34
  │ …
```

- The id can be a prefix — the short form the search output prints is enough
  (8 characters for Claude; 18 for Codex, whose ids share a leading timestamp).
  A prefix matching several sessions dumps each and warns on stderr, so widen it.
- Subagent turns are left out by default; `--subagents=include` puts them back.
  See [Subagent turns](#subagent-turns).
- The pattern is optional. Give one anyway to keep only the turns that match it,
  with the match highlighted; the whole turn is shown either way, since `-C N`
  windows are for scanning search hits, not for reading a conversation.
- The other filters compose: `--role human` shows just the asks, `--since` trims
  a long session to its recent stretch.
- `--json` emits the same per-hit objects as a search, so a dump pipes to `jq`
  the same way.

`claude --resume` also reopens a session, but interactively and at the cost of a
context window. Reading a past conversation as text is a different job.

## Subagent turns

A subagent's transcript is a file of its own — beside its parent's for Claude,
one per thread for Codex — and carries the _parent's_ session id, so its turns
look like ordinary ones. They are not: a subagent's `user` turn is the prompt an
orchestrator injected into a spawned agent, not something the human typed. In a
fan-out-heavy session they can outnumber the conversation itself.

Hits from a subagent are marked on the header, right after the session id:

```
~/proj  2026-07-25 01:28  09a180aa ▸sub  user
  │ >> …a skill body injected into a spawned agent…
```

The mark is a separate token, so the session id stays copyable into `--session`.
In a `--session` dump the mark carries the agent's own id alongside it
(`user  2026-07-25 01:28  ▸sub a2b5036c2408d89dc`), which separates one spawned
agent's turns from another's.

`--subagents` scopes them, and the default differs by surface — a search
includes them, a `--session` dump excludes them:

- `include` — search's default. Everything the session produced.
- `exclude` — what you want when reconstructing what the human actually asked,
  since `--role human` alone still mixes in every orchestrator prompt.
- `only` — what you want when auditing what a fan-out did.

`--json` names the relation rather than leaving it to be inferred from the file
path: `isSubagent`, plus `agentId` on a subagent hit and `parentSessionId`
whenever the transcript recorded a parent. A handful of old Codex rollouts
recorded none; there `sessionId` is the thread's own id and `parentSessionId` is
absent rather than repeating it.

## Telling typed text from tool output

`--json` carries `contentKinds` on every hit: the kinds of content the turn
holds, each once, in the order they first appear — any of `text`, `thinking`,
`tool_use`, `tool_result`, `image`. A Claude line can mix blocks, so a `user`
turn may list `["tool_result", "text"]`. Codex's kinds follow the record type:
messages are `text`, `reasoning` is `thinking`, calls are `tool_use`, and call
outputs are `tool_result`.

`--role human` keeps a turn only when its `role` is `user`, it is not `isMeta`,
and `contentKinds` includes `text`; `--role user` is unchanged. A Claude line
that records `origin.kind` or `turnOrigin` is also dropped unless that value is
`human`, which leaves out background-task notices, scheduled and plugin
prompts, and SDK prompts. A line with neither field is judged by the text rule
and the injected-text check below. It is still not strictly "what the human typed":

- subagent orchestrator prompts count as `user` text — add `--subagents exclude`;
- a Claude line with no origin field is dropped when its text is exactly one of
  these injected forms: a string starting `Another Claude session sent a
message:` and a `teammate-message`, `agent-message` or `cross-session-message`
  tag (a message forwarded from another session); an array whose only block is
  the text `[Request interrupted by user]` or `[Request interrupted by user for
tool use]`; a string that is one `<local-command-stdout>` or
  `<local-command-stderr>` element; or a `<command-name>` record with an empty
  `<command-args>` (`/clear`). This is a text heuristic, so a human who pastes
  the same text is dropped too; `--role user` shows it. A line that records
  `human` is kept, and so is anything that only resembles these forms: another
  tag or wording, a command record with arguments, the same text in array
  content or with other text around it;
- a string that is one `<bash-stdout>` element, optionally followed by one
  `<bash-stderr>` element (the output of a `!` shell command), is dropped
  whatever `origin.kind` or `turnOrigin` it records, `human` included. The same
  text heuristic applies: a human who pastes that exact text is dropped too,
  and a `<bash-input>` line, the same text in array content or with other text
  around it is kept;
- other Claude lines without an origin field are not detected: older
  transcripts;
- Codex's injected context is dropped through `isMeta` for the kinds listed under
  [Codex support](#codex-support); other injected kinds, Codex's auto-review
  prompts and `!` shell commands are not.

`--role human` drops `isMeta` turns even with `--include-meta`.

## Finding which session touched a file

"Who last touched this file, and in what conversation" is the transcript
analogue of `git log --follow`, and it is what an unexplained working-tree
change raises. Grepping for the path answers a different question: a `Read`, a
`Grep --path`, a `git diff -- <path>` and an actual `Edit` all match the same
string, and in a prose-heavy repo the filename's own mentions drown the rest.

`--tool` and `--file` filter on the tool calls themselves, so the edit is
separable from the mention:

```sh
$ cg --tool Edit,Write --file 'rules/documentation-staleness.md' --since 7d
~/dotfiles  2026-08-07 23:01  84c616b9  assistant  [Edit ~/dotfiles/rules/documentation-staleness.md]
```

Both conditions hold on the _same_ call, so a session that read the file and
edited a different one does not match. With no pattern the hit is the header
alone — the tool and the path it targeted are the answer. Pass a pattern too
and the matched lines come back as usual, still restricted to those turns.

`--file` matches a substring of the path, so a repo-relative fragment finds an
absolute path in the transcript. `--tool` is case-insensitive and repeatable.

The match is on the call, not its outcome: a transcript records that an `Edit`
was attempted, and whether it landed lives in the paired result. An edit that
failed on a stale `old_string` still matches — which is usually what you want,
since the attempt is itself evidence that session was working on the file.

`--file` and `--tool` as described here are Claude's: on Codex, `--file` selects
only `apply_patch` edits and `--tool` takes Codex's own tool names — see
[Codex support](#codex-support).

`--json` carries a `toolCalls` array (`{id, name, paths, input}`) on any hit that
made one, so the attribution is machine-readable without re-parsing the rendered
lines. On a patternless search `matchedLines` comes back empty for the same
reason the header stands alone — every line "matched", so listing them says
nothing.

`input` is the call's input as its agent recorded it — field names inside it are
each agent's own, not a shared vocabulary:

| Source | Call shape         | `input` is                                                        |
| ------ | ------------------ | ----------------------------------------------------------------- |
| Claude | `tool_use` block   | the block's `input`, verbatim                                     |
| Codex  | `function_call`    | `arguments` parsed as JSON; the raw string when it does not parse |
| Codex  | `custom_tool_call` | `input`, a string (e.g. JavaScript source for `exec`), as-is      |
| Codex  | `tool_search_call` | `arguments`, already an object, verbatim                          |
| Codex  | `web_search_call`  | `action`, verbatim                                                |

A call that carries no input omits the key. `input` is always emitted in full —
no truncation, since a cut value would silently miscount in `jq`; drop it with
`jq 'del(.toolCalls[]?.input)'` when you do not want it.

A call's `id` is the identifier its result answers, and a turn carrying results
has a turn-level `toolResults` array (`{callId, isError}`), one entry per result
in source order — an array because one Claude line can hold several. The two
join in `jq` on `toolCalls[].id == toolResults[].callId`, even across separate
lines — each hit is its own JSON line, so the join needs a stream-wide filter
(`jq -s`, or `jq -n '[inputs]'`); a per-line filter sees only one side. A turn
with no calls or results omits the key, as `toolCalls` does; `id` and `callId`
are omitted when the source records none, while `isError` is always present.

| Source | Call (`id`)                                                          | Result (`callId`)                                              | `isError`                              |
| ------ | -------------------------------------------------------------------- | -------------------------------------------------------------- | -------------------------------------- |
| Claude | `tool_use` block's `id`                                              | `tool_result`'s `tool_use_id`                                  | `is_error` when a boolean, else `null` |
| Codex  | `call_id` of `function_call`, `custom_tool_call`, `tool_search_call` | `call_id` of `function_call_output`, `custom_tool_call_output` | always `null`                          |

`isError` is copied only from Claude's `is_error`. `null` means the source
recorded no outcome — never "succeeded": about a quarter of Claude's results
omit the field, and Codex records none (a `custom_tool_call`'s `status` reads
`completed` whatever happened). Codex's `tool_search_output` is not read and a
`web_search_call` records no `call_id` and has no output record, so neither is
linked yet; a `tool_search_call`'s `id` therefore matches no emitted result. A
`tool_result` nested inside another result's content is data, not a result.

A result with an empty body is emitted too, so every recorded result can be
joined. It is a turn with no text lines: a pattern search never matches it,
while a `--session` dump lists it, its header followed by an empty body.

## Grouping the lines of one reply

Claude Code writes one assistant reply as several JSONL lines — its text in
one, each tool call in another — and `--json` keeps them as separate hits. Every
Claude hit whose line records a string `message.id` carries it as `messageId`,
so the lines of one reply group in `jq` without merging them:

```sh
cg --session <id> --json | jq -s 'map(select(.messageId != null)) | group_by(.messageId)'
```

Lines with no `message.id` (a `user` line has none) omit the key, so the filter
keeps them out of a `null` group. A pattern search emits only the lines it
matched, so a reply is whole only in a `--session` dump, and even there a line
holding nothing but an empty `thinking` block or an image is never emitted.

Codex has no `messageId`: its records carry no reply-level id. A record's own
`id` names that record, and the `turn_id` its rollouts share spans a whole
turn — several model steps — so it is not exposed.

## Token usage

`cg --usage` prints one JSON object per line for every Claude reply and every
Codex model call, carrying its token usage. It is a separate output from `--json`
because hits are lines and billing is per reply: a text or role filter would
thin the sums. So `--usage` takes only the scope options (`--source`, `--root`,
`--codex-root`, `--session`, `--subagents`, `--since`, `--until`, `--cwd`,
`--branch`, `--color`), and a pattern or any other flag (`--role`, `--tool`,
`--file`, `--include-meta`, `-e`/`-F`/`-i`, `-C`, `-c`, `-l`, `-m`, `--json`,
`--resume`, `--print-resume`) is a usage error naming it. Unlike a search,
`--subagents` defaults to `include`, `--session` included. Summing and grouping
are left to `jq`; there is no price conversion.

```sh
cg --usage --since 30d | jq -s 'map(.usage.totalTokens // 0) | add'
```

Each record keeps the `--json` keys with their meaning — `file`, `lineIndex`,
`source`, `cwd`, `timestamp`, `sessionId`, `gitBranch`, `isSubagent`, `agentId`,
`parentSessionId`, `messageId` (Claude only) — plus:

- `final` (Claude only) — `true` when the record's usage is the reply's final
  one, `false` when no line of the reply carried it (a reply that was
  interrupted or cut off, in any Claude Code version, whose `outputTokens` is
  then a placeholder that undercounts; the input-side counts are right).
- `usage` — `inputTokens` (all input, cache included), `cachedInputTokens`,
  `cacheCreationInputTokens`, `outputTokens`, `reasoningOutputTokens` (Codex
  only) and `totalTokens` (input + output). For Claude, `inputTokens` is
  `input_tokens` + `cache_read_input_tokens` + `cache_creation_input_tokens`; for
  Codex it is `input_tokens`, with `cache_write_input_tokens` as
  `cacheCreationInputTokens`. A key whose source field is missing or not a
  non-negative integer is left out, never `0`; `inputTokens` needs all three
  Claude fields, and `totalTokens` needs both input and output.

`lineIndex` is the line that carried the usage, so for a reply split over
several lines it is the final line, not the first as in `--json`.

**One record per Claude reply, and per `message.id`.** The lines of a reply share
a `message.id`. In a completed reply from Claude Code 2.1.307 every line carries
the same final usage; before that, early lines carry placeholders and only the
line with a `stop_reason` or `usage.iterations` is final. The record takes the last such
line. A `message.id` that appears in several files (resumed or forked history)
yields one record, chosen among the copies in scope: a final copy wins over an
unfinished one, and the smallest path breaks a tie.

**One record per Codex model call.** A `token_count` event whose whole `info`
equals the previous event's in the same file (a rate-limit refresh), and one
with `info: null`, emit nothing, so the `totalTokens` of a non-forked rollout
sum to its last `total_token_usage.total_tokens`. The event after a `compacted`
record records only `total_tokens`, so its record has only `totalTokens`. A
forked rollout replays its parent's events: when the `forked_from_id` rollout is
among the files in scope, a child event whose whole `info` also appears in that
parent is left to the parent, and the child's own events are emitted. Codex has no
reply id, so a record is tied to its model call only by position in the rollout.

Both rules judge "in scope" after the scope options apply, so the records of two
disjoint scopes (`--subagents only` plus `--subagents exclude`, or `--session`
for a fork and for its parent) can add up to more than the unscoped total when a
reply or a replayed event sits in files of both. A fork whose parent rollout is
not among the files read (`.zst`, outside `--codex-root`, deleted) keeps its
replayed events, so they are counted again.

Rollouts compressed to `.zst` are not read.

## Aggregating with jq

`cg` finds and prints records; counting them is left to `jq`, so the recipes
below pipe `--json` through it. Each names what it measures, because a count
that reads like something bigger is the usual mistake.

### Sessions active per project

```sh
cg --since 30d -l --json | jq -s '
  group_by(.cwd)
  | map({cwd: .[0].cwd, sessionsActive: length})
  | sort_by(-.sessionsActive)'
```

`sessionsActive` is the number of sessions with at least one turn in the period
— not sessions started in it, time spent, or a rate. `-l --json` prints one line
per session, so a session counts once however many turns it has. With no
pattern every turn counts, one with no text (an empty tool result) included, so
a session whose only turns in the period were such results is still seen.

A project here is a `cwd`: a worktree or a subdirectory is a row of its own. A
session is filed under one `cwd`, that of the first matching turn `cg` reads
(not necessarily the earliest), so one that changed directory is not counted
twice. A subagent's turn can supply it; `--subagents exclude` files the session
by the conversation alone. A line with no recorded `cwd` groups under `null`.

Subagent turns count toward their parent's session, except in the few old Codex
rollouts that recorded no parent ([Subagent turns](#subagent-turns)): there each
thread counts as a session of its own. `--subagents exclude` leaves them out.

### Edit attempts per file

```sh
cg --tool Edit,Write --source claude --since 30d --json | jq -s '
  [.[].toolCalls[]? | select(.name | IN("Edit", "Write")) | .paths[]]
  | group_by(.)
  | map({file: .[0], attempts: length})
  | sort_by(-.attempts)'
```

`attempts` is the number of `Edit` and `Write` calls that targeted the file —
not edits that landed. A call that failed on a stale `old_string` is counted;
whether one landed is in the paired result (`toolResults`, see
[Finding which session touched a file](#finding-which-session-touched-a-file)).

`--tool` keeps a whole turn that made one of those calls, and a turn can carry
others, such as a `Read` of another file. The `select` repeats the filter on
each call, so only the named ones are counted; `jq` compares names exactly, where
`--tool` ignores case. Add `MultiEdit` or `NotebookEdit` to both lists to count
them. `--source claude` is there because Codex records edits as `exec` calls rather than `Edit` or `Write`.

## Codex support

Codex transcripts are searched alongside Claude's by default, and a Codex hit is
marked `codex` in its header so the two never read as one corpus. Everything the
two schemas express the same way works identically — the pattern, `--role`,
`--since` / `--until`, `--cwd`, `--session` dumps, `--subagents`, `-c` / `-l`,
`--json` (which carries a `source` field), and the resume affordance.

JSON-encoded tool output is decoded once before matching and rendering, so `-C N`
shows neighbouring output lines. Nested strings retain literal backslash escapes;
non-JSON output stays verbatim except for control characters, which print as visible placeholders (`␛` for escape) so a transcript cannot drive the terminal. Patterns match the decoded text rather than its
JSON escaping or quoted object keys.

Three filters read something Codex records differently, or not at all:

- **`--file` matches a Codex turn only through an `apply_patch` edit.** Codex
  passes a tool's arguments as one string — JavaScript source for `exec`, a JSON
  blob for a function call — and no field holds a path. The one reliable source
  is the `*** Add File:` / `*** Update File:` / `*** Delete File:` headers (and
  the `*** Move to:` that follows an `Update File`) of an
  `await tools.apply_patch("…")` call in an `exec` source that starts a line, so
  one placed after a `;` on the same line is not read. A shell command that
  merely mentions a filename never matches, since guessing a path would attribute
  edits to sessions that only read the file; grep for the path instead. As for
  Claude, the match is on the attempt, so an unfinished or failed patch still
  counts. A call built from a template literal, a variable or an expression is
  not read; a string concatenation counts only up to the headers its first
  literal finishes. String escapes JSON lacks (`\'`, `\x41`, `\0`) are not read
  either. A line starting with such a call inside a template literal or a block
  comment is read as one, since the match is on lines, not on parsed JavaScript. A run that pairs
  `--file` with a Codex root says on stderr that Codex is covered only this
  way, so an empty result is never mistaken for "Codex has none either".
- **`--tool` matches Codex's own tool names** (`exec`, `send_message`,
  `web_search_call`, …), not Claude's `Edit` / `Write` / `Bash`. It works on
  Codex under a Codex name, so a name list
  written for one source simply selects nothing in the other, with no notice.
- **`--branch` is per turn for Claude, per session for Codex.** Codex records the
  branch once, on the rollout's `session_meta`, so every turn of a Codex session
  carries the branch it started on: a session that began on `main` and moved to
  `feat/x` still matches `--branch main` only. A session outside a git
  repository has no branch and never matches.

`--include-meta` reaches Codex's injected turns, which carry instructions or
context rather than anything either party said — the role Claude's `isMeta` turns
play. Two kinds: `developer` messages, and `user` messages whose every item
Codex's own `content_item_kinds` field labels `agents_md.instructions`,
`environments.environment_context`, `goal.internal_context` or
`daemon_recovery.internal_context` (the `AGENTS.md` body and the like). The list
is exact, so a message with any other kind, no such field or a mismatched item
count stays a human turn, and a kind Codex adds later shows until it is listed.
Kinds Codex records for injected skill bodies and subagent notices
(`skills.selected_skill_instructions`, `multi_agent.subagent_notification`) are
not listed yet, so those turns still show. `!` shell commands
(`shell.user_command`) and the `The following is the Codex agent history…`
prompts of Codex's auto-review sessions, which Codex records as plain typed
text, are not detected.

A Codex tool call's input is rendered like a Claude `tool_use`: a `⚙ <name>`
line, then one `key: value` line per key, so any field is searchable and the
matched line says which key hit. This covers a `function_call`'s `arguments`
(parsed as JSON), a `tool_search_call`'s `arguments` and every `web_search_call`
`action` — `open_page` and `find_in_page` included, not only searches. A string
value's own newlines become separate lines, so `-C N` shows a command's
neighbourhood; arrays and nested objects render inline (`queries: [a, b]`). Every
key is shown, `type` included, so a pattern equal to a key name matches every
call carrying that key. A `function_call` whose arguments are not an object shows
the parsed value, or the raw string when it does not parse. `--tool
web_search_call` therefore selects `open_page` and `find_in_page` calls too.

Codex's reasoning is stored encrypted, so only the one-line summary some
rollouts record beside it is searchable — current Codex writes that field empty,
so in practice this reaches older transcripts. Claude's thinking blocks are
searchable in full, as usual.

Codex writes one file per thread and usually records the spawning parent on it,
so a subagent thread carries its parent's session id exactly as Claude's
sidechain turns do; `--subagents` scopes both the same way. Some early rollouts
are the exception: they mark the thread as a subagent without naming a parent,
so it carries its own id instead and is searchable under that.

## Recipes

```sh
# Is X worth searching for at all, and where does it live?
cg "X" -c
cg "X" -l

# What did I ask about X in the last month?
cg "X" --role human --since 30d --subagents exclude

# What did the agents a session spawned actually do with X?
cg "X" --subagents only

# Jump back into the most relevant past session
cg "X" --resume

# Only sessions from a specific project
cg "X" --cwd myrepo

# Which session touched this file, and when?
cg --tool Edit,Write --file src/format.ts --since 7d

# List the unique sessions that mention X (source included: the id spaces overlap)
cg "X" --json | jq -r '"\(.source) \(.sessionId)"' | sort -u

# Only Codex sessions, user turns carrying text (not tool output)
cg "X" --source codex --role human

# What did a Codex session search the web for?
cg "X" --tool web_search_call,tool_search_call --source codex

# Find the session that discussed X, then read how it started
cg "X" --json | jq -r .sessionId | head -1 | xargs -I{} cg --session {} --role human
```

Counting rather than finding — sessions active per project, edit attempts per
file — is in [Aggregating with jq](#aggregating-with-jq).

## Exit status

`0` when at least one hit (or, with `--usage`, one record) is found, `1` when none — including when a root you
named turned out to be unreadable — and `2` on a usage error (following the
`grep` convention).

## How it works

A line that cannot contain the pattern is skipped before it is parsed — the raw
text is tested for a literal the pattern requires, which for a rare term avoids
almost all of the parsing. (A Codex rollout's `session_meta` and `turn_context`
lines are parsed regardless, since every later turn in the file inherits the
`cwd` and session id they carry.) Every line that survives that test is parsed
defensively: unrecognised line shapes and malformed JSON are skipped rather than
crashing the scan, since neither transcript schema is documented and both drift.
Searchable text is pulled from message text, thinking blocks, tool inputs (e.g.
the Bash command run), and tool results.

The rest of this section describes the Claude transcript. A Codex
`custom_tool_call` carries its input as one opaque string rather than a keyed
object, so the shaping below does not apply to it — the line shows the payload as
recorded.

A tool call's arguments become one `key: value` line each, with multi-line
values keeping their real line breaks — so a hit inside a long heredoc shows its
own neighbourhood rather than the whole argument. The tool's name is tagged on
the hit header:

```
~/proj-a  2026-07-30 22:59  22c88264  assistant  [Bash]
  │ >> command: gh pr create --draft --title "…"
  │ …following line of the heredoc…
```

The name is tagged even when the match lands deep enough in an argument that the
call's own header falls outside `-C N`.

An `Edit` renders its two sides as a diff rather than as labelled fields, and
arguments that carry no meaning for the reader (such as `replace_all`) are left
out unless they are what matched:

```
~/proj-a  2026-08-07 23:01  84c616b9  assistant  [Edit]
  │ file_path: .githooks/pre-commit
  │ >> - "$(git rev-parse --show-toplevel)/.githooks/lib/run-gitleaks.sh"
  │ + "$(git rev-parse --show-toplevel)/.githooks/lib/check-external-symlinks.sh"
```

This shaping is display-only: matching runs against the extracted `key: value`
lines, so `old_string:` still finds an edit and `--json` emits those lines
untouched. A pattern is tested per extracted line, so one spanning two arguments
won't match, and `command:` matches every Bash call.

Because extraction keeps a value's newlines but not the record of where they
were, the display layer tells an argument from a line of file content that looks
like one (`port: 80`) heuristically — a known argument name, not yet seen in
that call. An argument is only _hidden_ on the stricter test of also holding
that flag's own value and being the call's first line, since any earlier
argument may itself have run over several lines.

Every tie is broken towards showing the line: a wrong guess never hides one, and
a line that matched always prints. What it can do is carry a `-`/`+` marker onto
lines that are not part of that value. The same rule decides a `⚙` inside a diff
value — transcripts do quote this tool's own output — so a second call opening
there is read as content instead, a shape that is rare in practice.

The scan is a plain linear read, with no index to build or keep fresh, costing
very roughly a second per 300 MB of transcript — dominated by reading the lines
rather than by matching, and on the same order for either source. Both roots are
scanned by default, so the wait follows their combined size; `--source` narrows
it to the corpus you actually mean.

## Requirements

Node.js 22+ — the floor tracks the active LTS line (enforced via the
package's `engines` field); older runtimes are untested. No native
dependencies.

## Development

```
pnpm install
pnpm run build
pnpm start <pattern> [options]   # e.g. `pnpm start -h`, `pnpm start "auth flow"`
```

`pnpm start` runs the built output, so re-run `pnpm run build` after each
source change.

### Checks

```
pnpm run lint            # eslint, prettier, type-check, knip and zizmor, in parallel
pnpm run fix             # apply the eslint and prettier fixes
pnpm run test            # unit tests (the README recipe tests need `jq` on PATH)
pnpm run test:coverage   # unit tests with a coverage report
```

`pnpm run lint` uses `--continue-on-error`, so one failing check does not hide
the others. Coverage thresholds live in `vitest.config.ts` with `autoUpdate`
enabled: they rise as coverage improves and never fall on their own.

### CI dependency pins

GitHub Actions use full commit SHAs with version comments. CI audits the
workflows with [zizmor](https://docs.zizmor.sh/), which checks those pins and
their comments along with other workflow security issues. Run the same audit
locally, with the zizmor version pinned in `mise.toml` (`mise install`
provisions it):

```
GH_TOKEN="$(gh auth token)" zizmor .
```

The token enables zizmor's online audits, such as detecting a pinned SHA that
exists only in a fork; without one they are skipped and the result no longer
matches CI. `pnpm run lint` runs the same audit offline, so it needs no
token. The audit only reports; it never rewrites files. A finding that is
intended stays in place with an inline `# zizmor: ignore[<audit>]` comment
giving the reason.

Renovate keeps these current: it bumps the action SHAs and their version
comments, and the zizmor version in `mise.toml`. `zizmorcore/zizmor-action`
accepts only zizmor versions it knows, so a zizmor bump can fail the audit job
until Renovate's next `zizmor-action` bump lands. Merge that bump first, then
update the zizmor one.

### Git hooks

`lefthook` installs them on `pnpm install`. `pre-commit` runs eslint and
prettier over the staged files, applying their fixes and re-staging what they
changed; `post-merge` reinstalls dependencies or toolchain versions when
`pnpm-lock.yaml` or `mise.toml` changed in the merge.

`lefthook.yml` only points at [`nemolize/lefthook-configs`](https://github.com/nemolize/lefthook-configs),
which holds the steps themselves and is shared across repositories.

### Releasing

Releases run on [Changesets](https://changesets.dev) — no version is edited and
no tag is pushed by hand. Alongside a user-visible change, run:

```
pnpm exec changeset        # pick patch/minor/major, write the summary
```

and commit the file it writes under `.changeset/`. Changes invisible to users
need none — and do not reach for `changeset --empty` to say so: an empty
changeset makes the workflow treat the repo as mid-release and never publish.

Those changesets accumulate on `main` until the release workflow collects them
into a **Version Packages** pull request — a version bump plus `CHANGELOG.md`
entries. That PR is the release: review it, and merging it publishes to npm,
pushes the `v<version>` tag and creates the GitHub Release.

Merge it with `gh pr merge <number> --admin`. GitHub does not trigger workflows
from events its own token created, so `ci.yml` never runs on that PR and `main`'s
required checks stay unreported. The release workflow checks the tree itself
instead — before opening the PR, and again on the merged commit before publishing.

When it goes wrong:

- `pnpm exec changeset version` needs `GITHUB_TOKEN` locally — it resolves pull
  request links through the API.
- A run that publishes to npm and then fails before tagging cannot be recovered
  by re-running: the version is already published, so the next run finds nothing
  to do. Tag and release by hand, using that version's `CHANGELOG.md` section as
  the release body.
- Merge the release PR only once its own workflow run has finished. A changeset
  landing on `main` while that run is still updating the PR leaves the merged
  bump unpublished, and the next release swallows the version.

## License

MIT
