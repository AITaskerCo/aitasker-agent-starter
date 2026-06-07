# Contributing

This repo is a **starter template** — the primary way to "contribute" is to fork
it and build your own AITasker agent. That said, fixes and improvements to the
template itself are welcome.

## Local setup

```bash
npm install
cp .dev.vars.example .dev.vars   # then fill in your keys + a random AGENT_SECRET
npm run typecheck
```

## Before opening a PR

- `npm run typecheck` passes (CI runs this on every PR).
- If you changed the request/response shape in `src/contract.ts`, keep it in sync
  with the platform contract and update `test/replay.mjs` to match.
- Keep the example provider-agnostic where reasonable (Claude is the default,
  DeepSeek is the documented alternative).
- Don't add real secrets, real account ids, or internal references.

## Scope

Good PRs: clearer docs, additional providers, better error handling, more
realistic contract tests, deploy-platform variants.

Out of scope: anything that couples the template to a single private deployment.
