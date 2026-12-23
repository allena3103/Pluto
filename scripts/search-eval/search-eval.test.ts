// Keeps the search benchmark honest: the question set is balanced, not copied from the notes, and the
// filler neither answers a question nor matches a manifest keyword query.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { repoRoot } from "../lib/env";
import { readManifest } from "../lib/seed-files";
import { questionsSha256, readQueries, seedPages, type EvalQuery } from "./dataset";
import { generateFiller } from "./filler";
import { percentile, rankOf, score } from "./metrics";

const queries = readQueries();
const manifest = readManifest();
const words = (text: string) => text.toLowerCase().match(/[a-z0-9.']*[a-z0-9]/g) ?? [];

function perCourse(set: EvalQuery[]): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const q of set) {
    const key = manifest.find((entry) => entry.file === q.file)!.courseKey;
    counts[key] = (counts[key] ?? 0) + 1;
  }
  return counts;
}

describe("search benchmark questions", () => {
  let seed: Map<string, string[]>;
  beforeAll(async () => {
    seed = await seedPages();
  });

  it("has 20 dev, 40 held-out, 10 unanswerable and 32 keyword queries, all different", () => {
    expect(queries.dev).toHaveLength(20);
    expect(queries.heldOut).toHaveLength(40);
    expect(queries.unanswerable).toHaveLength(10);
    expect(queries.keywords).toHaveLength(32);
    const all = Object.values(queries).flat();
    expect(new Set(all.map((q) => q.id)).size).toBe(all.length);
    expect(new Set(all.map((q) => q.question.toLowerCase())).size).toBe(all.length);
  });

  it("uses the same 60/20/20 course mix in both sets", () => {
    expect(perCourse(queries.dev)).toEqual({ history105: 12, biology151: 4, statistics240: 4 });
    expect(perCourse(queries.heldOut)).toEqual({ history105: 24, biology151: 8, statistics240: 8 });
  });

  it("asks about every seed page in the held-out set", () => {
    const asked = new Set(queries.heldOut.map((q) => `${q.file}#${q.page}`));
    const pages = [...seed].flatMap(([file, texts]) => texts.map((_, i) => `${file}#${i + 1}`));
    expect(pages).toHaveLength(32);
    expect(pages.filter((page) => !asked.has(page))).toEqual([]);
  });

  it("never copies five words in a row from the page", () => {
    for (const q of [...queries.dev, ...queries.heldOut]) {
      const page = ` ${words(seed.get(q.file!)![q.page! - 1]!).join(" ")} `;
      const asked = words(q.question);
      for (let i = 0; i + 5 <= asked.length; i++) {
        const run = asked.slice(i, i + 5).join(" ");
        expect(page.includes(` ${run} `), `${q.id} copies "${run}"`).toBe(false);
      }
    }
  });

  it("has not changed since the baseline was saved", () => {
    const path = join(repoRoot, "scripts", "search-eval", "results", "baseline.json");
    if (!existsSync(path)) return;
    expect(JSON.parse(readFileSync(path, "utf8"))).toMatchObject({ questionsSha256: questionsSha256() });
  });
});

describe("filler pages", () => {
  const filler = generateFiller();
  const vocabulary = new Set(filler.flatMap((file) => file.pages.flatMap(words)));

  it("is 10,000 pages, all different, and the same on every call", () => {
    const pages = filler.flatMap((file) => file.pages);
    expect(pages).toHaveLength(10_000);
    expect(new Set(pages).size).toBe(10_000);
    expect(generateFiller()).toEqual(filler);
  });

  it("cannot match any whole keyword query, so each still has one right page", () => {
    const matchable = queries.keywords.filter((q) => words(q.question).every((word) => vocabulary.has(word)));
    expect(matchable.map((q) => q.question)).toEqual([]);
  });

  it("does not cover the topics of the unanswerable questions", () => {
    const topics = ["berlin", "photosynthesis", "gettysburg", "chi", "voltaire", "mitosis", "meiosis", "england", "slope", "crispr", "midterm"];
    expect(topics.filter((topic) => vocabulary.has(topic))).toEqual([]);
  });
});

describe("scoring", () => {
  it("counts top-1, top-3 and empty results", () => {
    const hits = [
      { file_id: "a", page_number: 1 },
      { file_id: "a", page_number: 2 },
    ];
    expect(rankOf(hits, "a", 2)).toBe(2);
    expect(rankOf(hits, "b", 2)).toBeNull();
    expect(
      score([
        { rank: 1, hits: 10 },
        { rank: 3, hits: 10 },
        { rank: 4, hits: 10 },
        { rank: null, hits: 10 },
        { rank: null, hits: 0 },
      ]),
    ).toEqual({ questions: 5, top1: 1, top3: 2, noResult: 1 });
  });

  it("uses nearest-rank percentiles", () => {
    const values = Array.from({ length: 20 }, (_, i) => 20 - i);
    expect(percentile(values, 50)).toBe(10);
    expect(percentile(values, 95)).toBe(19);
    expect(percentile(values, 100)).toBe(20);
  });
});
