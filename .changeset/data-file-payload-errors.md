---
'@llazyemail/generate-template': patch
---

Wrap failures while loading a probed `{templateId}.data.js` / `{slug}.data.js` payload file as `GenerateTemplateError` with code `NO_PAYLOAD`, matching the behavior of an explicit `dataPath`.
