---
"@nemolize/cg": patch
---

A run that skips a transcript record over 8,000,000 characters now says so on stderr (once, with the record and file counts), so a count or usage total that may be partial no longer looks complete. Stdout and exit statuses are unchanged.
