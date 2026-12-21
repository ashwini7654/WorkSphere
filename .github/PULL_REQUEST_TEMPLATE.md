## Summary

<!-- Describe what changed and why. Link related issues (e.g. Fixes #12). -->

## Type of Change

- [ ] Feature
- [ ] Bug fix
- [ ] Refactor / cleanup
- [ ] Documentation
- [ ] Infrastructure / Docker
- [ ] AI prompt, tool schema, agent workflow, or evaluation change

## Verification

- [ ] `npm test` (or relevant workspace test command) passes
- [ ] `npm run typecheck` and `npm run lint` pass
- [ ] `npm run eval:prompts` passes (required if any file in `ai/`, `ai.ts`, `tools.ts`, `followups.ts`, or `recommend.py` changed)
- [ ] No secrets, tokens, `.env` files, or real user data added

## Security & Data Integrity Checklist

- [ ] Server-side authorization and tenant isolation preserved
- [ ] Inputs validated with Zod / Pydantic
- [ ] Concurrent writes or retries remain safe (version checks / idempotency keys)
- [ ] Errors do not leak stack traces, credentials, or sensitive records

## AI / Prompt / Tool Change Review (complete if applicable)

- **Artifact ID & version change:** <!-- e.g. status-v2 -> status-v3 -->
- **Owner & rationale:**
- **Behavior & regression risk:**
- **Security review:** <!-- Prompt injection, redaction, tool allowlist, approval gate -->
- **Cost & latency impact:** <!-- max_tokens, timeout, retry count, model change -->
- **Before / after example:**

| Case | Before | After |
|---|---|---|
| Input | | |
| Output | | |

- **Rollback target & steps:** <!-- Previous approved version in ai/registry.json -->
