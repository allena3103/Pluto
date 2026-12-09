# Pluto

An AI study assistant. Web chat, SMS and the MCP server answer from the same agent, the same tool functions in `packages/core` and the same Supabase database.

Contract: `docs/plan.md` (human-readable) and `packages/core/src/contract.ts` (zod). They must agree: change both in the same pull request. Setup and workflow: `CONTRIBUTING.md`.

## Rules for every change
- Work locally only. Use the mocks: `PLUTO_LLM=mock`, `SMS_PROVIDER=simulator`, `CANVAS_MODE=fixtures`. Never point scripts or tests at a hosted Supabase project, and never ask for or use real keys.
- Never commit secrets or `.env*` files (only `.env.example`), real course files, or personal data. Seed data stays synthetic.
- Every query filters by `student_id` explicitly AND runs with row-level security on. Never return another student's data.
- The service-role key is server-only and limited to routes that must act without a user session (SMS webhook, ingest, alerts, Canvas sync, magic-link open, the MCP `save_study_guide` text step). Those routes verify a secret, signature or token before creating the client.
- MCP tools are read-only except `save_study_guide` (rules in `docs/plan.md`, "MCP contract"), and scoped to the signed-in student.
- Every model call is charged to the daily quota first (`apps/web/lib/rate-limit.ts`). New routes that call the agent must do the same.
- Every external call (Canvas, Sendblue, Gemini, Supabase) has a timeout and handled errors. Canvas calls handle rate limits (429/403), pagination and empty responses.
- Page numbers are 1-based everywhere.
- Web: mobile first, every screen works at 390px width. Tailwind + shadcn/ui.
- Migrations are additive, new files only, with a timestamp later than the newest one. New tables get RLS on; `packages/core/test/db/rls.test.ts` must list them.
- Don't run `supabase db reset` on a stack you share with others.

## Before a pull request
`npm run typecheck`, `npm run lint` and `npm test` pass (database tests need the local stack; see `CONTRIBUTING.md`). Paste the real output tails in the PR body. Changes to auth, RLS, migrations, the service-role key, tokens or webhooks get a careful security review (`REVIEW.md` is a checklist for it).
