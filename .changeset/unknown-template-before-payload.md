---
'@llazyemail/generate-template': patch
---

Report `UNKNOWN_TEMPLATE` (instead of `NO_PAYLOAD`) when `render`, `write`, or `run` is called with a template id that is not in the catalog and no explicit payload is supplied.
