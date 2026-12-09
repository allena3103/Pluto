# Contributing to Pluto

Thanks for helping. You don't need any API keys: Gemini, SMS and Canvas all run as local mocks.

## Local setup

You need Node 24+ and Docker (for the local Supabase stack).

```bash
npm ci
npx supabase start     # local Postgres, Auth and Storage, with migrations and seed
npm run env:local      # writes apps/web/.env.local from the local stack and .env.example
npm run seed           # loads the synthetic courses and lecture PDFs
npm run dev            # http://localhost:3000
```

Sign in as `demo@pluto.test` with password `pluto-demo-local-1` (local only).

`npm run env:local` sets the mock modes for you:

| Setting | Mock value | What it does |
| --- | --- | --- |
| `PLUTO_LLM` | `mock` | A deterministic agent instead of Gemini |
| `SMS_PROVIDER` | `simulator` | Texts are logged, never sent. Try it at `/sms-sim` |
| `CANVAS_MODE` | `fixtures` | Canvas data comes from `packages/canvas/fixtures` |

Don't add real keys to your local env to test a change. If something only works with a real service, say so in the PR and a maintainer will check it.

## Checks

Run these before opening a pull request. CI runs the same ones.

```bash
npm run typecheck
npm run lint
npm test          # unit tests, plus database tests against the local stack
npm run smoke     # end-to-end check of the core tools
```

No Docker? `PLUTO_SKIP_DB_TESTS=1 npm test` runs the unit tests only. CI still runs the database tests.

## Pull requests

- Branch from `main`, keep the change focused, and fill in the PR template.
- Read `CLAUDE.md` for the project rules (it is also what AI coding agents load). The important ones: never commit secrets or real personal data, keep every query scoped to the signed-in student with RLS on, and keep migrations additive.
- If you change the contract, update both `docs/plan.md` and `packages/core/src/contract.ts`.
- A maintainer reviews and merges every PR.

## Security

Please don't open a public issue for a vulnerability. See [SECURITY.md](SECURITY.md).

## License

By contributing, you agree that your contributions are licensed under the [MIT License](LICENSE).
