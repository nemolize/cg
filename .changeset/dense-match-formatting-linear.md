---
"@nemolize/cg": patch
---

Plain-text output no longer slows down quadratically when one turn holds thousands of matching lines: the tool header above each match is now found in one pass instead of a scan back from every match. Output is unchanged.
