# Pluto: architecture and contract

Source of truth for the contract (MCP tools, internal API, data model), together with `packages/core/src/contract.ts` (zod). The two must agree: a pull request that changes one changes the other.

## Scope

The core moment: in Claude, a student types "build me a study guide from my History 105 notes from the past 2 weeks, use Pluto," and Claude pulls the real notes through the Pluto MCP and writes the guide, with no downloading or pasting.

**Build (the vertical slice)**

- Canvas sync of courses, assignments and lecture PDFs (a student's own courses, plus seeded demo data)
- PDF ingestion with page-level search, so every answer can point to an exact page
- Pluto MCP server with login, connected to Claude
- Web dashboard: Claude-style chat, weighted grade view, PDF viewer that opens to a page
- SMS reply (reactive): student texts a question, Pluto texts back a link to the exact notes page
- One scripted proactive alert: a button or timer on the demo student sends the "heaviest crunch week" text with an ICS calendar link

* Deadline-change alerts: every Canvas sync compares due dates with the last saved copy, and Pluto texts the student when one moves (the demo uses a seeded date change)
* One MCP server that connects to both Claude and ChatGPT, shown in the demo

**Not built yet (roadmap)**

- Gradescope scraping, Piazza, Brightspace and Moodle
- Canvas inbox sync (only if Canvas sync is done early)
- iMessage group chats
- Full autonomous crunch-week scanning across a whole semester
- Apple and Google calendar write access (an ICS link replaces it)

## Architecture at a glance

&#91;embedded content: architecture · 3 surfaces, core, database, integrations\]

Claude, ChatGPT, the web app and SMS all reach one core backed by one database, so a note found by text opens the same page in the web app.

## Stack

Use well-known tools so one person can move fast; the one real choice is search, where Postgres full-text comes before any embeddings service.

| Layer | Choice | Why |
| --- | --- | --- |
| Web app | Next.js (React) on Vercel, installable as a PWA | One codebase for laptop and phone; home-screen install with no app store |
| Auth and database | Supabase Auth, Postgres, Storage; local Supabase (Docker) for development, hosted project for deploys | Postgres holds courses, grades and page text, Storage holds the PDFs |
| Note search | Postgres full-text search, one row per PDF page | Fastest to build and no extra service; add vector search only if time remains |
| PDF handling | Per-page text extraction on upload; pdf.js viewer that opens to a page number | Page-level answers are the feature |
| Agent | Google Gemini API (`@google/genai`) with function calling, one agent loop shared by web chat and SMS | Same tools as the MCP, so every surface behaves alike |
| MCP server | TypeScript MCP SDK (streamable HTTP) served from the Next.js app at `/api/mcp` on Vercel; Supabase Auth OAuth 2.1 server with dynamic client registration; consent page at `/oauth/consent`; demo-student bearer token fallback | One deployment and one auth system; Claude and ChatGPT connect as custom connectors; access tokens respect row-level security |
| SMS | Sendblue free sandbox (iMessage/SMS, no approval needed); Twilio Virtual Phone or a dashboard SMS simulator as fallback | Twilio toll-free verification needs review time, so it will not clear before kickoff. Sandbox limits: 10 verified contacts, and each person must text the number first; Pluto can then reply for 24 hours |
| Calendar | ICS feed link per student | Works with Apple and Google Calendar with no calendar OAuth |
| Repo and CI | One GitHub repo, npm workspaces, typecheck, lint and tests on every push; Tailwind + shadcn/ui for the web UI | Catches breakage early with many parallel agents |

## Data model outline

Ten groups of data, and every row belongs to one student with row-level security on, so a student only ever sees their own rows.

| Table | Holds | Main fields |
| --- | --- | --- |
| profiles | One row per student | name, phone number for SMS, encrypted Canvas token |
| courses | A student's courses | name, term, Canvas course id |
| assignments | Deliverables | course, title, due date, previous due date, date-changed time, points, weight group, score, graded or not, instructions (Canvas description as plain text), Canvas link |
| assignment\_files and assignment\_file\_pages | Files linked from an assignment's Canvas instructions (handouts, case questions); kept apart from notes: never on the Notes page or in notes search | assignment, file name, type (`pdf`, `docx` read; `other` listed only), storage path, ingest status, page text |
| grade\_groups | Weighting rules | course, group name (homework, exams), weight percent |
| files | Lecture PDFs and syllabi | course, title, week label, added date, source (Canvas or manual), storage path, ingest status |
| file\_pages | Searchable text | file, page number, page text, search index |
| chat\_sessions and chat\_messages | Web and SMS conversations | session, role, text, cited file and page, channel |
| saved\_notes | Study guides and summaries built from notes: web chat answers, and guides Claude saves through the MCP `save_study_guide` tool; shown on the Notes page by class | class (null when the answer cites several), chat session (null for MCP saves), source (`chat` or `mcp`), title, body, cited file pages |
| magic\_links | One-time links sent by SMS | token, student, target (a file page or a saved note, exactly one), expiry |
| alerts | Proactive alerts | student, kind (crunch week or date change), week or assignment, message, sent time, calendar feed token |

## MCP contract

Eight read-only tools plus one write tool, `save_study_guide`. The write tool can only add a saved note for the signed-in student and text that student; it never edits or deletes anything.

| Tool | Inputs | Returns |
| --- | --- | --- |
| list\_courses | none | course id, name, term |
| get\_recent\_notes | course (name or id), days (default 14) | every file added in the window: title, week label, date, page text in order, a truncated flag, deep link |
| get\_note\_pages | file id, optional first and last page | text of those pages with page numbers |
| search\_notes | query, optional course, limit | matching pages: file, page, short snippet, deep link |
| get\_deadlines | optional course, days ahead (default 30) | assignment id, title, due date, previous due date if it moved, points, weight group, status, attachment count |
| get\_assignment | assignment id (from get\_deadlines) | title, class, due date, points, status, instructions text, web link `/assignments/<id>`, attachments (name, type, status, page count, web link, page text), a truncated flag (60,000-character cap shared by instructions and attachments) |
| get\_grades | optional course | score and weight per group, running weighted grade, count of ungraded items |
| get\_crunch\_weeks | weeks ahead (default 8) | weeks ranked by number and weight of deliverables due (stretch; also feeds the SMS alert) |
| save\_study\_guide (write) | title (1-200 chars), markdown body (1-60,000 chars) that cites pages with deep links, optional course (name or id) | saved note id, title, class name or null, web link to the saved note, number of cited pages kept, text status (`sent`, `no_phone` or `failed`) |

- **Auth:** the student signs in with their Pluto account through OAuth; every call is scoped to that student.
- **Size rule:** get\_recent\_notes stops at a fixed text cap and sets the truncated flag; Claude then calls get\_note\_pages for the rest.
- **Citations:** every result carries a deep link to the exact page in the web app, so the study guide can cite pages.
- **Changes:** a tool name or field changes here first, then in code.
- **Write tool rules (`save_study_guide`):**
  - Inserts one `saved_notes` row with `source = 'mcp'` for the signed-in student, then texts that student's linked phone a magic link that opens the saved guide. A failed or skipped text never undoes the save.
  - Cited pages are the deep links (`/notes/<fileId>?page=<n>`) in the body that point at the student's own files and existing pages; anything else is dropped without being read. At most 100 kept.
  - Class: the `course` input when given (resolved like every other tool, `course_not_found` otherwise); else the class every cited file shares; else none.
  - Limit: 10 MCP saves per student per rolling hour; the 11th returns the `rate_limited` tool error and saves and texts nothing.
  - Works on every MCP auth method (OAuth, demo bearer, demo URL token). OAuth inserts with the student's own token under RLS; the demo methods use the service role with an explicit `student_id`. The text step (magic link + SMS) uses the service role, created only after auth succeeded and the row exists, with the student id from auth, never from tool input.
  - Published with `readOnlyHint: false`, `destructiveHint: false`, `idempotentHint: false`. Not offered to the web or SMS agent (web chat already saves its own notes).
- **Prompts:** the server publishes three MCP prompts (read-only text templates; clients show them as one-click options):

| Prompt | Arguments | Asks the model to |
| --- | --- | --- |
| study\_guide | course (required), days (optional, default 14) | read the course's recent notes (`get_recent_notes`, then `get_note_pages` when truncated), write a study guide citing every fact with its deep link, then save it with `save_study_guide` |
| cram\_plan | weeks (optional, default 8) | find the heaviest week (`get_crunch_weeks`), read what is due (`get_deadlines`), find the notes for each item (`search_notes`), and write a day-by-day plan with page links |
| quiz\_me | course (required), topic (optional), count (optional, default 8) | write a practice quiz from the notes, answers at the end, each answer linking to the exact page it comes from |

* **Client support:** standard remote MCP over streamable HTTP at `/api/mcp` with OAuth, so Claude, ChatGPT and Cursor connect to the same server. Test ChatGPT at build step 4; the live demo runs in Claude.

## Internal API contract

Ten endpoints connect the web app, the agent and the integrations; settle each one's field-level shapes before building it.

| Endpoint | Called by | In | Out |
| --- | --- | --- | --- |
| /api/ingest | Canvas sync, manual import | file id | status; fills file\_pages |
| /api/chat | web chat view | session id, message | streamed reply with cited file and page; clarifying questions when details are missing; saved-note notice |
| /api/agent/reply | SMS webhook | student id, text, channel | reply text and optional deep link |
| /api/grades | web grade view | optional course | same data as get\_grades |
| /api/magic-link | the agent, internally | student id, file id, page | one-time URL |
| /open/:token | a phone tapping the link | token | signs the student in, opens the PDF at the page, or the saved note for a saved-note link |
| /api/sms/inbound | Sendblue | incoming message | finds the student by phone, calls agent/reply, texts the answer. A YES-style reply within 24 hours of a sent crunch-week alert gets a study plan for that alert's week, built by the same agent and tools |
| /api/alerts/demo | the demo button | student id | sends the crunch-week SMS with a calendar link, ending with "Want a plan? Reply YES." |
| /cal/:token.ics | Apple or Google Calendar | feed token | study blocks as a calendar feed |
| /api/alerts/deadline-change | Canvas sync, after each sync | student id, assignment id, old and new due date | texts the student the new date with a calendar link |

**Daily quotas.** Every model call from `/api/chat`, `/api/agent/reply` and `/api/sms/inbound` (and `/sms-sim`) is charged first through `consume_llm_quota` (Postgres, migration `20261209000100_usage_quotas.sql`). Limits live in the `usage_limits` table: per student per UTC day (`llm_user` 30, `llm_new_user` 10 for accounts under 24 hours old, `llm_judge` 300 for the shared demo account), per client IP for the demo and new accounts (`llm_ip` 20, keyed hash only), and in total (`llm_global` 1000). Over a limit, `/api/chat` and `/api/agent/reply` answer 429 `{ error }`; if the check fails they answer 503 (fail closed). SMS sends one notice per student per day, then stays silent. With `PLUTO_LLM=mock` nothing is counted.
