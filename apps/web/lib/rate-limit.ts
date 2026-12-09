import { createHmac } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { PlutoDb } from "@pluto/core/context";

/**
 * Daily quotas for model calls, shared by every server instance (Postgres, not memory).
 * Limits live in the `usage_limits` table; see supabase/migrations/*_usage_quotas.sql.
 */

export type QuotaReason = "user" | "ip" | "global" | "unavailable";

export type QuotaDecision = { allowed: true } | { allowed: false; reason: QuotaReason; firstRefusal: boolean };

export type QuotaCheck = (input: { studentId: string; ipHash?: string | null }) => Promise<QuotaDecision>;

const QUOTA_TIMEOUT_MS = 5_000;

/** Fixed strings only. */
export const QUOTA_TEXT: Record<QuotaReason, string> = {
  user: "You've reached today's limit for Pluto answers. It resets at midnight UTC.",
  ip: "This network has reached today's limit for demo answers. It resets at midnight UTC.",
  global: "Pluto has reached its daily limit for answers. Try again tomorrow.",
  unavailable: "Pluto can't answer right now. Try again in a moment.",
};

/** For mock mode and tests: the mock model costs nothing, so nothing is counted. */
export const allowAllQuota: QuotaCheck = async () => ({ allowed: true });

/** `consume_llm_quota` is not in `Database`. This cast is the only place that names it. */
type QuotaDatabase = {
  public: {
    Tables: Record<string, never>;
    Views: Record<string, never>;
    Functions: {
      consume_llm_quota: {
        Args: { p_student_id?: string; p_ip_hash?: string };
        Returns: { allowed: boolean; reason: string | null; tier: string; first_refusal: boolean };
      };
    };
  };
};

function isReason(value: unknown): value is Exclude<QuotaReason, "unavailable"> {
  return value === "user" || value === "ip" || value === "global";
}

/**
 * Charges one call against `consume_llm_quota`. With the student's own client the database
 * charges `auth.uid()`; with the service role it charges `studentId`. Fails closed: any error
 * or timeout refuses the call.
 */
export function dbQuota(db: PlutoDb): QuotaCheck {
  return async ({ studentId, ipHash }) => {
    try {
      const client = db as unknown as SupabaseClient<QuotaDatabase>;
      const args: { p_student_id: string; p_ip_hash?: string } = { p_student_id: studentId };
      if (ipHash) args.p_ip_hash = ipHash;
      const { data, error } = await client
        .rpc("consume_llm_quota", args)
        .abortSignal(AbortSignal.timeout(QUOTA_TIMEOUT_MS));
      if (error || !data || typeof data !== "object") {
        console.error("quota check failed:", error?.message ?? "no result");
        return { allowed: false, reason: "unavailable", firstRefusal: false };
      }
      if (data.allowed === true) return { allowed: true };
      return {
        allowed: false,
        reason: isReason(data.reason) ? data.reason : "unavailable",
        firstRefusal: data.first_refusal === true,
      };
    } catch (err) {
      console.error("quota check failed:", err instanceof Error ? err.message : "unknown error");
      return { allowed: false, reason: "unavailable", firstRefusal: false };
    }
  };
}

/** Counts real model calls only. The mock model is free, so local dev and CI are not limited. */
export function quotaFor(llm: "mock" | "gemini", db: PlutoDb): QuotaCheck {
  return llm === "gemini" ? dbQuota(db) : allowAllQuota;
}

/**
 * The client IP, keyed and hashed so the database never stores an address. The day is part of
 * the input, so hashes cannot be linked across days. Returns null when there is no IP or no key.
 * On Vercel, `x-real-ip` and `x-forwarded-for` are set by the platform, not the client.
 */
export function clientIpHash(headers: Headers, key: string | undefined, now: Date = new Date()): string | null {
  if (!key) return null;
  const ip = headers.get("x-real-ip")?.trim() || headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  if (!ip) return null;
  const day = now.toISOString().slice(0, 10);
  return createHmac("sha256", key).update(`${day}\n${ip}`).digest("hex");
}
