---
"@nemolize/cg": patch
---

Colored output (`--color always`) no longer corrupts emoji and other supplementary-plane characters when a regex match covers only part of one (for example `-e .`); the whole character is highlighted instead of showing two replacement characters.
