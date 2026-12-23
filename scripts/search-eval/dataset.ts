// Questions and pages for the search benchmark, and loading them for one local-only student.
import { createHash, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type pg from "pg";
import { extractPdfPages } from "@pluto/core/ingest";
import type { PlutoDb } from "@pluto/core/context";
import { repoRoot } from "../lib/env";
import { readManifest, SEED_PDF_DIR, seedFileId } from "../lib/seed-files";
import { COURSE_NAMES } from "../lib/seed-ids";
import { generateFiller } from "./filler";

export const EVAL_STUDENT_ID = "55555555-5555-4555-8555-555555555555";
const EVAL_STUDENT_EMAIL = "search-eval@pluto.test";
const QUESTIONS_PATH = join(repoRoot, "scripts", "search-eval", "questions.json");
/** Fixed, so `added_at` tie-breaks are the same on every run. */
const TERM_START_MS = Date.parse("2026-11-13T00:00:00Z");
const DAY_MS = 24 * 60 * 60 * 1000;
const INSERT_BATCH = 500;

/** One query to run. `file` and `page` are the correct answer; absent when the notes have none. */
export interface EvalQuery {
  id: string;
  question: string;
  file?: string;
  page?: number;
}

export const SPLITS = ["dev", "heldOut", "keywords", "unanswerable"] as const;
export type Split = (typeof SPLITS)[number];

/** Line endings are normalised so the hash is the same on Windows and Linux checkouts. */
function questionsText(): string {
  return readFileSync(QUESTIONS_PATH, "utf8").replace(/\r\n/g, "\n");
}

export function questionsSha256(): string {
  return createHash("sha256").update(questionsText()).digest("hex");
}

export function readQueries(): Record<Split, EvalQuery[]> {
  const written = JSON.parse(questionsText()) as Record<Exclude<Split, "keywords">, EvalQuery[]>;
  const keywords = readManifest().flatMap((entry) =>
    entry.pages.map((page) => ({ id: `k:${entry.file}#${page.page}`, question: page.query, file: entry.file, page: page.page })),
  );
  return { ...written, keywords };
}

interface EvalFile {
  id: string;
  course: string;
  title: string;
  weekLabel: string;
  addedAt: string;
  pages: string[];
}

/** The 32 seed pages, read from the PDFs with the same extractor as ingest. */
export async function seedPages(): Promise<Map<string, string[]>> {
  const pages = new Map<string, string[]>();
  for (const entry of readManifest()) {
    pages.set(entry.file, await extractPdfPages(readFileSync(join(SEED_PDF_DIR, entry.file))));
  }
  return pages;
}

async function buildFiles(): Promise<EvalFile[]> {
  const seed = await seedPages();
  const files: EvalFile[] = readManifest().map((entry) => ({
    id: seedFileId(EVAL_STUDENT_ID, entry.file),
    course: COURSE_NAMES[entry.courseKey],
    title: entry.title,
    weekLabel: entry.weekLabel,
    addedAt: new Date(TERM_START_MS - entry.addedDaysAgo * DAY_MS).toISOString(),
    pages: seed.get(entry.file)!,
  }));
  generateFiller().forEach((file, i) => {
    files.push({
      ...file,
      id: seedFileId(EVAL_STUDENT_ID, `filler-${i}`),
      addedAt: new Date(TERM_START_MS - (i % 100) * DAY_MS).toISOString(),
    });
  });
  return files;
}

/** Hash of every stored page in a fixed order; equal hashes mean two runs searched the same data. */
async function storedDataset(db: pg.Client): Promise<{ pages: number; md5: string }> {
  const { rows } = await db.query<{ pages: number; md5: string }>(
    `select count(*)::int as pages,
            coalesce(md5(string_agg(md5(concat_ws('|', f.id, f.title, f.added_at at time zone 'utc', c.name, fp.page_number, fp.text)), ''
              order by fp.file_id, fp.page_number)), '') as md5
     from public.file_pages fp
     join public.files f on f.id = fp.file_id
     join public.courses c on c.id = f.course_id
     where fp.student_id = $1`,
    [EVAL_STUDENT_ID],
  );
  return rows[0]!;
}

export async function removeEvalStudent(db: pg.Client): Promise<void> {
  // Cascades to the profile and every row it owns.
  await db.query("delete from auth.users where id = $1", [EVAL_STUDENT_ID]);
}

/** Recreates the benchmark student with the seed pages and the filler. Returns a password for signing in. */
export async function loadDataset(
  admin: PlutoDb,
  db: pg.Client,
): Promise<{ email: string; password: string; pages: number; md5: string }> {
  await removeEvalStudent(db);
  const password = randomBytes(18).toString("base64url");
  const { error } = await admin.auth.admin.createUser({
    id: EVAL_STUDENT_ID,
    email: EVAL_STUDENT_EMAIL,
    password,
    email_confirm: true,
    user_metadata: { name: "Search Benchmark" },
  });
  if (error) throw new Error(`search-eval: creating the benchmark student failed: ${error.message}`);

  const files = await buildFiles();
  const courseIds = new Map([...new Set(files.map((f) => f.course))].map((name) => [name, seedFileId(EVAL_STUDENT_ID, `course-${name}`)]));

  await db.query("begin");
  try {
    await db.query(
      `insert into public.courses (id, student_id, name, term)
       select id, $1, name, 'Benchmark' from unnest($2::uuid[], $3::text[]) as t(id, name)`,
      [EVAL_STUDENT_ID, [...courseIds.values()], [...courseIds.keys()]],
    );
    await db.query(
      `insert into public.files (id, student_id, course_id, title, week_label, added_at, page_count, ingest_status)
       select id, $1, course_id, title, week_label, added_at, page_count, 'ready'
       from unnest($2::uuid[], $3::uuid[], $4::text[], $5::text[], $6::timestamptz[], $7::int[])
         as t(id, course_id, title, week_label, added_at, page_count)`,
      [
        EVAL_STUDENT_ID,
        files.map((f) => f.id),
        files.map((f) => courseIds.get(f.course)!),
        files.map((f) => f.title),
        files.map((f) => f.weekLabel),
        files.map((f) => f.addedAt),
        files.map((f) => f.pages.length),
      ],
    );
    const pages = files.flatMap((f) => f.pages.map((text, i) => ({ fileId: f.id, page: i + 1, text })));
    for (let start = 0; start < pages.length; start += INSERT_BATCH) {
      const batch = pages.slice(start, start + INSERT_BATCH);
      await db.query(
        `insert into public.file_pages (student_id, file_id, page_number, text)
         select $1, file_id, page_number, text from unnest($2::uuid[], $3::int[], $4::text[]) as t(file_id, page_number, text)`,
        [EVAL_STUDENT_ID, batch.map((p) => p.fileId), batch.map((p) => p.page), batch.map((p) => p.text)],
      );
    }
    await db.query("commit");
  } catch (err) {
    await db.query("rollback").catch(() => undefined);
    throw err;
  }
  // What autovacuum would do shortly after a real import; doing it now keeps runs comparable.
  await db.query("vacuum analyze public.courses");
  await db.query("vacuum analyze public.files");
  await db.query("vacuum analyze public.file_pages");
  return { email: EVAL_STUDENT_EMAIL, password, ...(await storedDataset(db)) };
}
