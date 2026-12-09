import type { PlutoDb } from "@pluto/core/context";
import { describe, expect, it, vi } from "vitest";
import { allowAllQuota, clientIpHash, dbQuota, quotaFor } from "./rate-limit";

const STUDENT = "11111111-1111-4111-8111-111111111111";

/** A fake client whose `.rpc(...).abortSignal(...)` resolves to `result`. */
function fakeDb(result: unknown | (() => never)) {
  const rpc = vi.fn(() => ({
    abortSignal: vi.fn(async () => {
      if (typeof result === "function") (result as () => never)();
      return result;
    }),
  }));
  return { db: { rpc } as unknown as PlutoDb, rpc };
}

describe("dbQuota", () => {
  it("passes the student and IP hash and allows when the database allows", async () => {
    const { db, rpc } = fakeDb({ data: { allowed: true, reason: null, tier: "llm_user", first_refusal: false }, error: null });
    expect(await dbQuota(db)({ studentId: STUDENT, ipHash: "b".repeat(64) })).toEqual({ allowed: true });
    expect(rpc).toHaveBeenCalledWith("consume_llm_quota", { p_student_id: STUDENT, p_ip_hash: "b".repeat(64) });
  });

  it("leaves out a missing IP hash", async () => {
    const { db, rpc } = fakeDb({ data: { allowed: true }, error: null });
    await dbQuota(db)({ studentId: STUDENT, ipHash: null });
    expect(rpc).toHaveBeenCalledWith("consume_llm_quota", { p_student_id: STUDENT });
  });

  it("maps each refusal reason and the first-refusal flag", async () => {
    for (const reason of ["user", "ip", "global"] as const) {
      const { db } = fakeDb({ data: { allowed: false, reason, tier: "llm_user", first_refusal: true }, error: null });
      expect(await dbQuota(db)({ studentId: STUDENT })).toEqual({ allowed: false, reason, firstRefusal: true });
    }
  });

  it("fails closed on an error, an odd result, a strange reason or a throw", async () => {
    const closed = { allowed: false, reason: "unavailable", firstRefusal: false };
    expect(await dbQuota(fakeDb({ data: null, error: { message: "boom" } }).db)({ studentId: STUDENT })).toEqual(closed);
    expect(await dbQuota(fakeDb({ data: "yes", error: null }).db)({ studentId: STUDENT })).toEqual(closed);
    expect(
      await dbQuota(fakeDb({ data: { allowed: false, reason: "weird", first_refusal: false }, error: null }).db)({ studentId: STUDENT }),
    ).toEqual(closed);
    const throwing = fakeDb(() => {
      throw new Error("network down");
    });
    expect(await dbQuota(throwing.db)({ studentId: STUDENT })).toEqual(closed);
  });
});

describe("quotaFor", () => {
  it("counts only real model calls", async () => {
    const { db, rpc } = fakeDb({ data: { allowed: true }, error: null });
    expect(quotaFor("mock", db)).toBe(allowAllQuota);
    await quotaFor("gemini", db)({ studentId: STUDENT });
    expect(rpc).toHaveBeenCalledTimes(1);
  });
});

describe("clientIpHash", () => {
  const day = new Date("2026-12-09T12:00:00Z");

  it("is null without a key or an IP", () => {
    expect(clientIpHash(new Headers({ "x-real-ip": "203.0.113.7" }), undefined, day)).toBeNull();
    expect(clientIpHash(new Headers(), "key", day)).toBeNull();
  });

  it("is 64 hex characters and never contains the address", () => {
    const hash = clientIpHash(new Headers({ "x-real-ip": "203.0.113.7" }), "key", day);
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(hash).not.toContain("203.0.113.7");
  });

  it("prefers x-real-ip, then the first x-forwarded-for entry", () => {
    const real = clientIpHash(new Headers({ "x-real-ip": "203.0.113.7", "x-forwarded-for": "198.51.100.1" }), "key", day);
    const forwarded = clientIpHash(new Headers({ "x-forwarded-for": "203.0.113.7, 10.0.0.1" }), "key", day);
    expect(real).toBe(forwarded);
  });

  it("changes with the day and the key", () => {
    const headers = new Headers({ "x-real-ip": "203.0.113.7" });
    const today = clientIpHash(headers, "key", day);
    expect(clientIpHash(headers, "key", new Date("2026-12-10T12:00:00Z"))).not.toBe(today);
    expect(clientIpHash(headers, "other", day)).not.toBe(today);
  });
});
