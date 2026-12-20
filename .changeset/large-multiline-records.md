---
"@nemolize/cg": patch
---

A single Claude or Codex record with hundreds of thousands of lines no longer aborts the whole scan with `Maximum call stack size exceeded`; its lines, including the last one, stay searchable and later turns are still read.
