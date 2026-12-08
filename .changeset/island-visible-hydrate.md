---
"@sordo/core": patch
---

`<Island hydrate="visible">` now hydrates: the runtime observes the island's rendered children instead of its `display: contents` marker, which has no box and never reported as intersecting (#160).
