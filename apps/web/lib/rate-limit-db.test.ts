import { randomBytes, randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { PlutoDb } from "@pluto/core/context";
import { config } from "dotenv";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { dbQuota } from "./rate-limit";

const envFile = fileURLToPath(new URL("../.env.local", import.meta.url));
if (!process.env.NEXT_PUBLIC_SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) {
  if (existsSync(envFile)) config({ path: envFile, quiet: true });
}

const SKIP_DB_TESTS = process.env.PLUTO_SKIP_DB_TESTS === "1";

// The quota objects are not in the generated `Database` type, so these tests use an untyped client.
type Db = SupabaseClient;

function client(url: string, key: string): Db {
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
}

function hex64(): string {
  return randomBytes(32).toString("hex");
}

describe.skipIf(SKIP_DB_TESTS)("usage quotas against the local database", () => {
  let url: string;
  let anonKey: string;
  let service: Db;
  let limits: Record<string, number>;
  let globalBefore: number | null = null;
  const userIds: string[] = [];

  async function globalCount(): Promise<number | null> {
    const today = new Date().toISOString().slice(0, 10);
    const { data, error } = await service
      .from("usage_counters")
      .select("count")
      .eq("bucket", "llm:global")
      .eq("scope_key", "all")
      .eq("day", today)
      .maybeSingle();
    if (error) throw new Error(error.message);
    return data ? (data.count as number) : null;
  }

  async function makeStudent(appMetadata: Record<string, unknown> = {}): Promise<{ id: string; db: Db }> {
    const email = `quota-${randomUUID()}@pluto.test`;
    const password = randomUUID();
    const { data, error } = await service.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
      app_metadata: appMetadata,
    });
    if (error || !data.user) throw new Error(`createUser failed: ${error?.message}`);
    userIds.push(data.user.id);
    const db = client(url, anonKey);
    const session = await db.auth.signInWithPassword({ email, password });
    if (session.error) throw new Error(session.error.message);
    return { id: data.user.id, db };
  }

  beforeAll(async () => {
    url = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";
    anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? "";
    const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY ?? "";
    if (!url || !anonKey || !serviceKey) {
      throw new Error("DB tests need local Supabase env. Run `npm run env:local` (or set PLUTO_SKIP_DB_TESTS=1).");
    }
    service = client(url, serviceKey);
    const { data, error } = await service.from("usage_limits").select("name, daily_limit");
    if (error) throw new Error(error.message);
    limits = Object.fromEntries((data ?? []).map((row) => [row.name as string, row.daily_limit as number]));
    globalBefore = await globalCount();
  });

  afterAll(async () => {
    // Give back what these tests used from today's shared global counter.
    if (service) {
      const today = new Date().toISOString().slice(0, 10);
      const match = { bucket: "llm:global", scope_key: "all", day: today };
      if (globalBefore === null) await service.from("usage_counters").delete().match(match);
      else await service.from("usage_counters").update({ count: globalBefore }).match(match);
      for (const id of userIds) await service.auth.admin.deleteUser(id);
    }
  });

  it("ships the agreed default limits", () => {
    expect(limits).toEqual({ llm_user: 30, llm_new_user: 10, llm_judge: 300, llm_ip: 20, llm_global: 1000 });
  });

  it("never lets concurrent calls go past a limit", async () => {
    const key = randomUUID();
    const results = await Promise.all(
      Array.from({ length: 25 }, () => service.rpc("consume_daily_quota", { p_bucket: "test", p_key: key, p_limit: 5 })),
    );
    expect(results.every((r) => !r.error)).toBe(true);
    expect(results.filter((r) => r.data === true)).toHaveLength(5);
    await service.from("usage_counters").delete().match({ bucket: "test", scope_key: key });
  });

  it("charges a new account at the new-account limit, refuses after it, and flags only the first refusal", async () => {
    const student = await makeStudent();
    const quota = dbQuota(student.db as unknown as PlutoDb);
    for (let i = 0; i < limits.llm_new_user!; i += 1) {
      expect(await quota({ studentId: student.id })).toEqual({ allowed: true });
    }
    const beforeRefusal = await globalCount();
    expect(await quota({ studentId: student.id })).toEqual({ allowed: false, reason: "user", firstRefusal: true });
    expect(await quota({ studentId: student.id })).toEqual({ allowed: false, reason: "user", firstRefusal: false });
    // A refused call moves no counter.
    expect(await globalCount()).toBe(beforeRefusal);
  });

  it("puts the judge account on its own tier and counts it per IP, undoing the student count on an IP refusal", async () => {
    const judge = await makeStudent({ judge: true });
    const ip = hex64();
    const first = await judge.db.rpc("consume_llm_quota", { p_student_id: judge.id, p_ip_hash: ip });
    expect(first.data).toMatchObject({ allowed: true, tier: "llm_judge" });
    for (let i = 1; i < limits.llm_ip!; i += 1) {
      const { data } = await judge.db.rpc("consume_llm_quota", { p_ip_hash: ip });
      expect(data).toMatchObject({ allowed: true });
    }
    const refused = await judge.db.rpc("consume_llm_quota", { p_ip_hash: ip });
    expect(refused.data).toMatchObject({ allowed: false, reason: "ip" });
    // Another network still gets through on the shared account.
    const other = await judge.db.rpc("consume_llm_quota", { p_ip_hash: hex64() });
    expect(other.data).toMatchObject({ allowed: true });
    const today = new Date().toISOString().slice(0, 10);
    const { data: row } = await service
      .from("usage_counters")
      .select("count")
      .match({ bucket: "llm:student", scope_key: judge.id, day: today })
      .single();
    expect(row?.count).toBe(limits.llm_ip! + 1);
  });

  it("lets the service role charge any student, and nobody else", async () => {
    const a = await makeStudent();
    const b = await makeStudent();
    const byService = await service.rpc("consume_llm_quota", { p_student_id: b.id });
    expect(byService.data).toMatchObject({ allowed: true, tier: "llm_new_user" });

    const foreign = await a.db.rpc("consume_llm_quota", { p_student_id: b.id });
    expect(foreign.error).not.toBeNull();

    const anon = client(url, anonKey);
    expect((await anon.rpc("consume_llm_quota", { p_student_id: a.id })).error).not.toBeNull();
    expect((await a.db.rpc("consume_daily_quota", { p_bucket: "llm:global", p_key: "all", p_limit: 1_000_000 })).error).not.toBeNull();
  });

  it("rejects a malformed IP hash", async () => {
    const a = await makeStudent();
    const { error } = await a.db.rpc("consume_llm_quota", { p_ip_hash: "203.0.113.7" });
    expect(error).not.toBeNull();
  });

  it("hides and protects both tables from students", async () => {
    const a = await makeStudent();
    await a.db.rpc("consume_llm_quota", {});
    for (const table of ["usage_counters", "usage_limits"]) {
      const read = await a.db.from(table).select("*");
      expect(read.error !== null || (read.data ?? []).length === 0).toBe(true);
    }
    await a.db.from("usage_limits").update({ daily_limit: 1_000_000 }).eq("name", "llm_user");
    await a.db.from("usage_counters").delete().eq("scope_key", a.id);
    const { data } = await service.from("usage_limits").select("daily_limit").eq("name", "llm_user").single();
    expect(data?.daily_limit).toBe(limits.llm_user);
    const today = new Date().toISOString().slice(0, 10);
    const { data: kept } = await service
      .from("usage_counters")
      .select("count")
      .match({ bucket: "llm:student", scope_key: a.id, day: today })
      .single();
    expect(kept?.count).toBe(1);
  });
});
