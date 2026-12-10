---
'npq': patch
---

Exit with the documented status after flushing a JSON audit report so that open
network handles no longer keep CI jobs and other consumers waiting for EOF.
