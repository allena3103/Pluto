// search_notes: finds the right page, and never returns another student's pages.
import type { SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { OTHER_STUDENT_ID } from "../../../../scripts/lib/seed-ids";
import { SKIP_DB_TESTS } from "../db-env";
import { anonClient, createThrowawayUser, deleteUsers, must, serviceClient, type TestUser } from "./helpers";

const RARE = "zanzibarquake"; // only on page 3 of the owner's first file (and on the bystander's page)
const COMMON = "plutonotes"; // on every page
// No page has every word of this question: "settled", "quarrel" and "near" are nowhere. Page 3 has the rest.
const QUESTION = `Which treaty settled the quarrel between the port cities near ${RARE}?`;
const PAGES = 55;

interface Hit {
  file_id: string;
  file_title: string;
  course_id: string;
  course_name: string;
  week_label: string | null;
  page_number: number;
  snippet: string;
  rank: number;
}

describe.skipIf(SKIP_DB_TESTS)("search_notes", () => {
  let service: SupabaseClient;
  let owner: TestUser | undefined;
  let bystander: TestUser | undefined;
  let courseId: string;
  let secondCourseId: string;
  let fileId: string;
  let secondFileId: string;

  async function search(client: SupabaseClient, args: Record<string, unknown>): Promise<Hit[]> {
    return must(await client.rpc("search_notes", args), "search_notes") as Hit[];
  }

  async function makeFile(studentId: string, courseName: string, title: string, pages: string[]) {
    const course = must(
      await service.from("courses").insert({ student_id: studentId, name: courseName }).select("id").single(),
      "course",
    ) as { id: string };
    const file = must(
      await service
        .from("files")
        .insert({ student_id: studentId, course_id: course.id, title, week_label: "Week 4", ingest_status: "ready" })
        .select("id")
        .single(),
      "file",
    ) as { id: string };
    const rows = pages.map((text, i) => ({ student_id: studentId, file_id: file.id, page_number: i + 1, text }));
    must(await service.from("file_pages").insert(rows).select("id"), "file_pages");
    return { courseId: course.id, fileId: file.id };
  }

  beforeAll(async () => {
    service = serviceClient();
    owner = await createThrowawayUser(service, "Search Owner");
    bystander = await createThrowawayUser(service, "Search Bystander");

    const pages = Array.from({ length: PAGES }, (_, i) =>
      i + 1 === 3
        ? `Lecture ${COMMON} page 3. The ${RARE} treaty ended the dispute between the two port cities.`
        : `Lecture ${COMMON} page ${i + 1}. General background material about trade routes.`,
    );
    ({ courseId, fileId } = await makeFile(owner.id, "Search History", "Lecture 7", pages));
    ({ courseId: secondCourseId, fileId: secondFileId } = await makeFile(owner.id, "Search Biology", "Lab notes", [
      `Lab ${COMMON} notes about enzymes.`,
    ]));
    await makeFile(bystander.id, "Bystander Course", "Bystander file", [`Their ${RARE} ${COMMON} notes.`]);
  });

  afterAll(async () => {
    if (service) await deleteUsers(service, [owner, bystander]);
  });

  it("returns the right file and 1-based page for a distinctive word", async () => {
    const hits = await search(service, { p_student_id: owner!.id, p_query: RARE });
    expect(hits).toHaveLength(1);
    const hit = hits[0]!;
    expect(hit.file_id).toBe(fileId);
    expect(hit.page_number).toBe(3);
    expect(hit.file_title).toBe("Lecture 7");
    expect(hit.course_id).toBe(courseId);
    expect(hit.course_name).toBe("Search History");
    expect(hit.week_label).toBe("Week 4");
    expect(hit.snippet.toLowerCase()).toContain(RARE);
    expect(hit.snippet.length).toBeLessThan(400);
    expect(hit.rank).toBeGreaterThan(0);
  });

  it("works for the owner's own session", async () => {
    const hits = await search(owner!.client, { p_student_id: owner!.id, p_query: RARE });
    expect(hits.map((h) => [h.file_id, h.page_number])).toEqual([[fileId, 3]]);
  });

  it("returns nothing for another student's id (explicit filter, service role)", async () => {
    expect(await search(service, { p_student_id: OTHER_STUDENT_ID, p_query: RARE })).toEqual([]);
    // The bystander has the same word; each student only ever gets their own page.
    const theirs = await search(service, { p_student_id: bystander!.id, p_query: RARE });
    expect(theirs).toHaveLength(1);
    expect(theirs[0]!.file_id).not.toBe(fileId);
  });

  it("a user session passing someone else's p_student_id gets nothing (RLS)", async () => {
    expect(await search(bystander!.client, { p_student_id: owner!.id, p_query: RARE })).toEqual([]);
    expect(await search(bystander!.client, { p_student_id: owner!.id, p_query: COMMON, p_limit: 50 })).toEqual([]);
  });

  it("filters by course and clamps the limit to 1..50", async () => {
    const inSecond = await search(service, { p_student_id: owner!.id, p_query: COMMON, p_course_id: secondCourseId });
    expect(inSecond.map((h) => h.file_id)).toEqual([secondFileId]);

    const byDefault = await search(service, { p_student_id: owner!.id, p_query: COMMON });
    expect(byDefault).toHaveLength(10);
    const big = await search(service, { p_student_id: owner!.id, p_query: COMMON, p_limit: 1000 });
    expect(big).toHaveLength(50);
    const zero = await search(service, { p_student_id: owner!.id, p_query: COMMON, p_limit: 0 });
    expect(zero).toHaveLength(1);
    expect(big.every((h) => h.course_id === courseId || h.course_id === secondCourseId)).toBe(true);
  });

  it("returns nothing for a query with no match or no terms", async () => {
    expect(await search(service, { p_student_id: owner!.id, p_query: "xylophonic nonexistentword" })).toEqual([]);
    for (const query of ["", "   ", "what is the", "?!... -- ()", "'", "\\", "\"\"", "&|!:*<->"]) {
      expect(await search(service, { p_student_id: owner!.id, p_query: query }), query).toEqual([]);
    }
  });

  it("finds the right page for a full question when some of its words are not on the page", async () => {
    for (const client of [service, owner!.client]) {
      const hits = await search(client, { p_student_id: owner!.id, p_query: QUESTION });
      expect([hits[0]?.file_id, hits[0]?.page_number]).toEqual([fileId, 3]);
      expect(hits[0]!.snippet).toContain(`**${RARE}**`);
    }
  });

  it("puts pages with every word above pages with some of them", async () => {
    const hits = await search(service, { p_student_id: owner!.id, p_query: `${COMMON} enzymes` });
    expect([hits[0]?.file_id, hits[0]?.page_number]).toEqual([secondFileId, 1]);
    expect(hits).toHaveLength(10);
    expect(hits[0]!.rank).toBeGreaterThan(1);
    expect(hits.slice(1).every((h) => h.rank <= 1)).toBe(true);
  });

  it("ranks one rare word above several common ones", async () => {
    // Every other page has three of these words; page 3 has only the rare one.
    const hits = await search(service, { p_student_id: owner!.id, p_query: `background trade routes ${RARE} missingword` });
    expect([hits[0]?.file_id, hits[0]?.page_number]).toEqual([fileId, 3]);
  });

  it("handles punctuation, quotes and dashes inside a question", async () => {
    for (const query of [
      `So... what's the "${RARE} treaty" -- and who (exactly) signed it?!`,
      `${RARE}: treaty & signatures | parties <-> dates:* !?`,
      `it's o'clock \\ C:\\temp\\${RARE} https://example.com/a?b=1&c='2' ${RARE}`,
    ]) {
      const hits = await search(service, { p_student_id: owner!.id, p_query: query });
      expect([hits[0]?.file_id, hits[0]?.page_number], query).toEqual([fileId, 3]);
    }
  });

  it("never returns a page with an excluded word", async () => {
    expect(await search(service, { p_student_id: owner!.id, p_query: `treaty missingword -${RARE}` })).toEqual([]);
    const others = await search(service, { p_student_id: owner!.id, p_query: `-${RARE}`, p_limit: 50 });
    expect(others.some((h) => h.file_id === fileId && h.page_number === 3)).toBe(false);
    expect(others.every((h) => typeof h.snippet === "string")).toBe(true);
  });

  it("keeps the course filter and the limit for partial matches", async () => {
    const query = `${COMMON} missingword`;
    const inSecond = await search(service, { p_student_id: owner!.id, p_query: query, p_course_id: secondCourseId });
    expect(inSecond.map((h) => h.file_id)).toEqual([secondFileId]);
    expect(await search(service, { p_student_id: owner!.id, p_query: query, p_limit: 1000 })).toHaveLength(50);
    expect(await search(service, { p_student_id: owner!.id, p_query: query, p_limit: 0 })).toHaveLength(1);
  });

  it("never shows another student's pages for a full question", async () => {
    // The bystander's page also has the rare word, so a missing filter would surface it.
    for (const client of [service, owner!.client]) {
      const mine = await search(client, { p_student_id: owner!.id, p_query: QUESTION, p_limit: 50 });
      expect(mine.length).toBeGreaterThan(0);
      expect(mine.every((h) => h.course_id === courseId || h.course_id === secondCourseId)).toBe(true);
    }
    // A signed-in student asking for someone else's id gets nothing (RLS), even for partial matches.
    expect(await search(bystander!.client, { p_student_id: owner!.id, p_query: QUESTION, p_limit: 50 })).toEqual([]);
    expect(await search(service, { p_student_id: OTHER_STUDENT_ID, p_query: `${RARE} missingword` })).toEqual([]);
  });

  it("anonymous callers cannot execute it", async () => {
    const res = await anonClient().rpc("search_notes", { p_student_id: owner!.id, p_query: RARE });
    expect(res.error).not.toBeNull();
    expect(res.data ?? []).toEqual([]);
  });
});
