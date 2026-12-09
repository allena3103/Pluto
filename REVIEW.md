# REVIEW.md: security review checklist

For a fresh reviewer (person or AI agent) checking a pull request that touches auth, RLS, migrations, the service-role key, tokens or webhooks. Inputs: the project rules (`CLAUDE.md`), the contract (`docs/plan.md`, `packages/core/src/contract.ts`), the PR description, and the diff (`git diff <base>...HEAD`).

1. Run `npm run typecheck`, `npm run lint`, `npm test`, and the smoke script if one exists (`npm run smoke`). Report the exact commands and their result tails first.
2. Exercise the changed behavior yourself: hit the endpoint, run the function, load the page. Report what you ran and what you saw. A passing test suite alone is not proof. Never run a dev or prod server in the foreground (a headless run hangs until it times out): build, start the server in the background on a spare port, curl it, then stop it.
3. Check the diff against the contract: tool names, inputs, outputs, endpoint paths, field names.
4. Check every external call (Canvas, Sendblue, Supabase, Gemini) for error handling and timeouts.
5. Check for secrets in code, missing auth or row-level-security checks, service-role use outside allowed routes, and data returned for the wrong student.
6. Check that page numbers are 1-based and deep links open the right page.
7. Check the diff stays within what the PR description says it changes.

Report each problem as BLOCKING (bug, contract break, security, acceptance check fails) or NON-BLOCKING (style, naming). Give file and line for each. Do not fix anything, and never block on style.

End with one line: `VERDICT: APPROVE` or `VERDICT: CHANGES REQUIRED`.
