---
"@sordo/core": patch
---

Agents with the real Anthropic SDK (#149):

- A tool round trip sends the model's `thinking` blocks back with the tool result. They were dropped, and current models think by default.
- The default `maxTokens` is 16000, up from 1024, which thinking could use up before any answer.
- The optional peer range is `@anthropic-ai/sdk >=0.30.0 <2`. It allowed only 0.30.x.
