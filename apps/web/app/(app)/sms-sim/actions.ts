"use server";

import { llmFromEnv } from "@/lib/agent-reply";
import { isJudgeUser } from "@/lib/judge";
import { quotaFor } from "@/lib/rate-limit";
import { simulateInboundSms, type SimResult } from "@/lib/sms-inbound";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

/**
 * `/sms-sim` send. Checks the session first, then runs the same inbound handler
 * as the Sendblue webhook with the simulator provider. The webhook secret is
 * never involved. `fromNumber` comes from the form (so a LINK from a new test
 * number works); `simulateInboundSms` only allows 555 test numbers that are
 * unlinked or linked to this viewer.
 */
export async function sendSimMessage(fromNumber: string, content: string): Promise<SimResult> {
  if (typeof fromNumber !== "string" || typeof content !== "string") {
    return { ok: false, error: "Bad request." };
  }
  const supabase = await createClient();
  const { data, error } = await supabase.auth.getUser();
  if (error || !data.user) return { ok: false, error: "Sign in again." };
  if (isJudgeUser(data.user)) return { ok: false, error: "SMS is off on the judge demo account." };

  const appUrl = process.env.APP_URL;
  if (!appUrl) return { ok: false, error: "Server is not configured." };
  const llm = llmFromEnv(process.env.PLUTO_LLM);

  try {
    return await simulateInboundSms(
      { viewerId: data.user.id, fromNumber, content },
      { createAdmin: createAdminClient, appUrl, llm, quota: (admin) => quotaFor(llm, admin) },
    );
  } catch (err) {
    console.error("sms sim failed:", err instanceof Error ? err.message : "unknown error");
    return { ok: false, error: "Something went wrong. Try again." };
  }
}
