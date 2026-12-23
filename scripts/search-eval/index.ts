// Search benchmark: how often `search_notes` puts the right page first, and how long it takes.
// LOCAL Supabase only. Loads the 32 seed pages plus 10,000 filler pages for a throwaway student,
// calls the real function over the API, then deletes the student.
//
//   npm run eval:search                    dev questions and manifest keywords only; for tuning, saves nothing
//   npm run eval:search -- --full <label>  every split, once; saves scripts/search-eval/results/<label>.json
//
// A saved label is never overwritten, so a held-out score cannot be quietly re-rolled.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { cpus, release, totalmem, type } from "node:os";
import { join } from "node:path";
import { createClient } from "@supabase/supabase-js";
import pg from "pg";
import type { PlutoDb } from "@pluto/core/context";
import type { Database } from "@pluto/core/database.types";
import { loadLocalEnv, repoRoot, requireEnv } from "../lib/env";
import { assertLocalSupabase } from "../lib/hosted-guard";
import { seedFileId } from "../lib/seed-files";
import { EVAL_STUDENT_ID, loadDataset, questionsSha256, readQueries, removeEvalStudent, SPLITS, type EvalQuery, type Split } from "./dataset";
import { latency, rankOf, score, type Latency, type Score } from "./metrics";

const HTTP_TIMEOUT_MS = 15_000;
const STATEMENT_TIMEOUT_MS = 120_000;
/** The tool's default page of results (packages/core/src/contract.ts). */
const LIMIT = 10;
/** Every query is timed this many times per role; all timings count, including the first. */
const PASSES = 5;

/** Web chat and MCP search as the signed-in student (row-level security); SMS uses the service role. */
type Role = "session" | "serviceRole";

interface QueryResult extends EvalQuery {
  /** Position of the correct page, null when it was not returned. */
  rank: number | null;
  hits: number;
  top: { title: string; page: number } | null;
}

interface SplitResult {
  score: Score;
  latency: Record<Role, Latency>;
  results: QueryResult[];
}

function client(url: string, key: string): PlutoDb {
  return createClient<Database>(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: {
      fetch: (input, init) => fetch(input, { ...init, signal: init?.signal ?? AbortSignal.timeout(HTTP_TIMEOUT_MS) }),
    },
  });
}

async function search(db: PlutoDb, question: string) {
  const started = performance.now();
  const { data, error } = await db.rpc("search_notes", { p_student_id: EVAL_STUDENT_ID, p_query: question, p_limit: LIMIT });
  const ms = performance.now() - started;
  if (error) throw new Error(`search_notes failed for "${question}": ${error.message}`);
  return { ms, hits: data ?? [] };
}

async function runSplit(clients: Record<Role, PlutoDb>, queries: EvalQuery[]): Promise<SplitResult> {
  const timings: Record<Role, number[]> = { session: [], serviceRole: [] };
  const results: QueryResult[] = [];
  for (let pass = 0; pass < PASSES; pass++) {
    for (const query of queries) {
      const { ms, hits } = await search(clients.session, query.question);
      timings.session.push(ms);
      const asService = await search(clients.serviceRole, query.question);
      timings.serviceRole.push(asService.ms);
      const key = (rows: typeof hits) => rows.map((h) => `${h.file_id}#${h.page_number}`).join(" ");
      if (key(hits) !== key(asService.hits)) throw new Error(`roles disagree on the results for "${query.question}"`);
      if (pass > 0) continue;
      const rank = query.file && query.page ? rankOf(hits, seedFileId(EVAL_STUDENT_ID, query.file), query.page) : null;
      const top = hits[0] ? { title: hits[0].file_title, page: hits[0].page_number } : null;
      results.push({ ...query, rank, hits: hits.length, top });
    }
  }
  return {
    score: score(results),
    latency: { session: latency(timings.session), serviceRole: latency(timings.serviceRole) },
    results,
  };
}

function print(split: Split, result: SplitResult): void {
  const { questions: n, top1, top3, noResult } = result.score;
  const pct = (count: number) => `${count}/${n} (${((100 * count) / n).toFixed(1)}%)`;
  const ms = (l: Latency) => `median ${l.medianMs} ms, p95 ${l.p95Ms} ms, max ${l.maxMs} ms`;
  console.log(`\n${split}`);
  if (split === "unanswerable") {
    console.log(`  returned pages anyway ${pct(n - noResult)}   no result (correct) ${pct(noResult)}`);
  } else {
    console.log(`  top-1 ${pct(top1)}   top-3 ${pct(top3)}   no result ${pct(noResult)}`);
    for (const r of result.results.filter((q) => q.rank !== 1)) {
      const got = r.top ? `top hit "${r.top.title}" p.${r.top.page}` : "no results";
      console.log(`  - ${r.id} rank ${r.rank ?? "none"}: ${r.question} [${got}]`);
    }
  }
  console.log(`  signed-in session: ${ms(result.latency.session)}`);
  console.log(`  service role:      ${ms(result.latency.serviceRole)}`);
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const label = args[0] === "--full" ? args[1] : undefined;
  if (args.length > 0 && (args.length !== 2 || !label || !/^[a-z0-9-]+$/.test(label))) {
    throw new Error("usage: npm run eval:search [-- --full <label>]  (label: a-z, 0-9 and dashes)");
  }
  const outDir = join(repoRoot, "scripts", "search-eval", "results");
  const outFile = label ? join(outDir, `${label}.json`) : undefined;
  if (outFile && existsSync(outFile)) throw new Error(`search-eval: ${outFile} exists; a saved result is never overwritten`);

  loadLocalEnv();
  const url = requireEnv("NEXT_PUBLIC_SUPABASE_URL");
  const dbUrl = requireEnv("SUPABASE_DB_URL");
  assertLocalSupabase("search-eval", [url, dbUrl]);

  const admin = client(url, requireEnv("SUPABASE_SERVICE_ROLE_KEY"));
  const session = client(url, requireEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY"));
  const db = new pg.Client({ connectionString: dbUrl, statement_timeout: STATEMENT_TIMEOUT_MS, connectionTimeoutMillis: 10_000 });
  await db.connect();
  try {
    const dataset = await loadDataset(admin, db);
    console.log(`search-eval: ${dataset.pages} pages loaded, md5 ${dataset.md5}`);
    const { error } = await session.auth.signInWithPassword({ email: dataset.email, password: dataset.password });
    if (error) throw new Error(`search-eval: sign-in failed: ${error.message}`);

    const { rows } = await db.query<{ fn: string; version: string }>(
      `select md5(pg_get_functiondef('public.search_notes(uuid,text,uuid,int)'::regprocedure)) as fn,
              current_setting('server_version') as version`,
    );
    const queries = readQueries();
    const splits: Partial<Record<Split, SplitResult>> = {};
    for (const split of label ? SPLITS : (["dev", "keywords"] as const)) {
      const result = await runSplit({ session, serviceRole: admin }, queries[split]);
      splits[split] = result;
      print(split, result);
    }
    if (!outFile) return;

    const report = {
      label,
      ranAt: new Date().toISOString(),
      gitCommit: execFileSync("git", ["rev-parse", "HEAD"], { cwd: repoRoot, encoding: "utf8" }).trim(),
      questionsSha256: questionsSha256(),
      dataset: { pages: dataset.pages, md5: dataset.md5 },
      searchFunctionMd5: rows[0]!.fn,
      settings: { limit: LIMIT, passes: PASSES },
      machine: {
        os: `${type()} ${release()}`,
        cpu: cpus()[0]?.model.trim(),
        cores: cpus().length,
        memoryGb: Math.round(totalmem() / 1024 ** 3),
        node: process.version,
        postgres: rows[0]!.version,
      },
      splits,
    };
    mkdirSync(outDir, { recursive: true });
    writeFileSync(outFile, `${JSON.stringify(report, null, 2)}\n`);
    console.log(`\nsearch-eval: saved ${outFile}`);
  } finally {
    await removeEvalStudent(db);
    await db.end();
  }
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
