// Refuses the `.env.example` dev passwords when a seed script targets a hosted Supabase project.
// The defaults are public (they are in this repo), so an account seeded with one is open to anyone.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parse } from "dotenv";

const LOCAL_HOSTS = new Set(["127.0.0.1", "localhost", "::1", "[::1]"]);
const MIN_HOSTED_PASSWORD_LENGTH = 12;

/** True when the Supabase URL points at this machine (the local stack). */
export function isLocalSupabaseUrl(url: string): boolean {
  return LOCAL_HOSTS.has(new URL(url).hostname);
}

/** Throws unless every URL (API or Postgres) points at this machine. For scripts that must never touch a hosted project. */
export function assertLocalSupabase(script: string, urls: readonly string[]): void {
  for (const url of urls) {
    // The host only: a Postgres URL carries a password.
    if (!isLocalSupabaseUrl(url)) throw new Error(`${script}: refusing to run against ${new URL(url).hostname}; local Supabase only`);
  }
}

/** Reads the example values of the named variables from `.env.example`. */
export function exampleValues(repoRoot: string, names: readonly string[]): Set<string> {
  const parsed = parse(readFileSync(join(repoRoot, ".env.example"), "utf8"));
  const values = new Set<string>();
  for (const name of names) {
    const value = parsed[name];
    if (value) values.add(value);
  }
  return values;
}

/**
 * Throws when a hosted project would get a missing, short or example password.
 * Never includes a password in the error.
 */
export function assertHostedPasswords(options: {
  script: string;
  supabaseUrl: string;
  passwords: Record<string, string | undefined>;
  forbidden: ReadonlySet<string>;
}): void {
  if (isLocalSupabaseUrl(options.supabaseUrl)) return;
  for (const [name, value] of Object.entries(options.passwords)) {
    if (!value) {
      throw new Error(`${options.script}: ${name} must be set for a hosted project (the seed default is public)`);
    }
    if (options.forbidden.has(value)) {
      throw new Error(`${options.script}: ${name} is the public .env.example default; set a real one for a hosted project`);
    }
    if (value.length < MIN_HOSTED_PASSWORD_LENGTH) {
      throw new Error(`${options.script}: ${name} must be at least ${MIN_HOSTED_PASSWORD_LENGTH} characters for a hosted project`);
    }
  }
}
