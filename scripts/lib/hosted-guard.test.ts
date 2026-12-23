import { describe, expect, it } from "vitest";
import { assertHostedPasswords, assertLocalSupabase, exampleValues, isLocalSupabaseUrl } from "./hosted-guard";
import { repoRoot } from "./env";

const NAMES = ["DEMO_STUDENT_PASSWORD", "OTHER_STUDENT_PASSWORD", "JUDGE_STUDENT_PASSWORD"] as const;
const forbidden = exampleValues(repoRoot, NAMES);
const HOSTED = "https://abcdefgh.supabase.co";
const STRONG = "correct-horse-battery-staple";

describe("hosted seed guard", () => {
  it("reads every example password from .env.example", () => {
    expect(forbidden.size).toBeGreaterThan(0);
  });

  it("treats only this machine as local", () => {
    expect(isLocalSupabaseUrl("http://127.0.0.1:54321")).toBe(true);
    expect(isLocalSupabaseUrl("http://localhost:54321")).toBe(true);
    expect(isLocalSupabaseUrl(HOSTED)).toBe(false);
  });

  it("stops a local-only script when the API or the database is hosted, without echoing the password", () => {
    const localDb = "postgresql://postgres:postgres@127.0.0.1:54322/postgres";
    const hostedDb = "postgresql://postgres:hunter2-secret@db.abcdefgh.supabase.co:5432/postgres";
    expect(() => assertLocalSupabase("eval", ["http://127.0.0.1:54321", localDb])).not.toThrow();
    expect(() => assertLocalSupabase("eval", [HOSTED, localDb])).toThrow(/local Supabase only/);
    expect(() => assertLocalSupabase("eval", ["http://127.0.0.1:54321", hostedDb])).toThrow(/^(?!.*hunter2).*local Supabase only/);
  });

  it("allows the example passwords on the local stack", () => {
    const [example] = [...forbidden];
    expect(() =>
      assertHostedPasswords({ script: "seed", supabaseUrl: "http://127.0.0.1:54321", passwords: { P: example }, forbidden }),
    ).not.toThrow();
  });

  it("refuses every example password on a hosted project", () => {
    for (const example of forbidden) {
      expect(() => assertHostedPasswords({ script: "seed", supabaseUrl: HOSTED, passwords: { P: example }, forbidden })).toThrow(
        /public \.env\.example default/,
      );
    }
  });

  it("refuses a missing or short password on a hosted project", () => {
    expect(() => assertHostedPasswords({ script: "seed", supabaseUrl: HOSTED, passwords: { P: undefined }, forbidden })).toThrow(
      /must be set/,
    );
    expect(() => assertHostedPasswords({ script: "seed", supabaseUrl: HOSTED, passwords: { P: "short" }, forbidden })).toThrow(
      /at least/,
    );
  });

  it("allows a real password on a hosted project and never echoes it", () => {
    expect(() => assertHostedPasswords({ script: "seed", supabaseUrl: HOSTED, passwords: { P: STRONG }, forbidden })).not.toThrow();
    const [example] = [...forbidden];
    try {
      assertHostedPasswords({ script: "seed", supabaseUrl: HOSTED, passwords: { P: example }, forbidden });
    } catch (err) {
      expect((err as Error).message).not.toContain(example);
    }
  });
});
