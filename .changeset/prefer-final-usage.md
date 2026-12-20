---
"@nemolize/cg": patch
---

`--usage` no longer drops a reply's only final token count when the same `message.id` appears in several files: a final copy now wins over an unfinished one, and the smallest path only breaks ties between copies of the same kind, so renaming files no longer decides between a final and an unfinished copy.
