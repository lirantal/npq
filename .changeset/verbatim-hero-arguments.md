---
'npq': patch
---

Forward every argument unchanged from `npq-hero` to the package manager, so
aliased commands such as `npm publish --dry-run` keep their `--dry-run` flag
instead of running for real.
