## Summary

What changed and why.

## Contract items touched

None, or the MCP tools, endpoints or tables this changes (`docs/plan.md` and `contract.ts` updated together).

## Checks (real output tails)
- typecheck:
- lint:
- test:
- smoke:

## Security
- [ ] No secrets, `.env*` files, real course files or personal data in the diff
- [ ] New tables have RLS on and are listed in `packages/core/test/db/rls.test.ts`
- [ ] Touches auth, RLS, migrations, the service-role key, tokens or webhooks? Say so here so the reviewer looks closely

## How to test

Steps in local mock mode (`demo@pluto.test`), and the expected result.
