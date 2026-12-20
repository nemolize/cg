---
"@nemolize/cg": patch
---

A literal search (the default, `--fixed`, `-i`) no longer silently drops a match on a line longer than 1,000,000 UTF-16 code units, and highlights it. Only `--regex` still skips such lines, as a guard against catastrophic backtracking; the README and `--help` now say so.
