-- search_notes: plain-English questions. The first version returned only pages containing every word of the
-- query, so one word missing from the right page ("Who invented the printing press ...") meant no results.
--
-- Now pages with every word still come first, in the same order as before. Pages with any of the words follow,
-- ordered by how much of the query they cover. A word counts for more when fewer of the matched pages
-- contain it, so "Gutenberg" outweighs "work".
--
-- `rank` is 1 + ts_rank for pages with every word and the covered share, 0 to 1, for the rest.
-- A query that excludes a word or phrase (-word) returns exact matches only: the student asked for a filter.
--
-- Signature, columns, security invoker, student filters and grants are unchanged.

-- A signed-in student's search reads the word vector of every page they own. Longer vectors were stored out of
-- line, one extra fetch per page; `main` keeps them in the row and moves the page text out instead.
-- The update rewrites existing rows (same content) so they get the new layout too.
alter table public.file_pages alter column search set storage main;
update public.file_pages set text = text;

create or replace function public.search_notes(
  p_student_id uuid,
  p_query text,
  p_course_id uuid default null,
  p_limit int default 10
)
returns table (
  file_id uuid,
  file_title text,
  course_id uuid,
  course_name text,
  week_label text,
  page_number int,
  snippet text,
  rank real
)
language sql
stable
security invoker
set search_path = ''
as $$
  -- Materialized so the query text is parsed once. Row-level security keeps signed-in students off the text index
  -- (@@ is not leakproof), and the first version's inlined CTE parsed the query again for every page they own.
  with terms as materialized (
    -- Each distinct word, stemmed and without stopwords, as its own quoted tsquery. Numbered because the numbers are
    -- cheaper to group by than the words.
    select
      t.term_no,
      ('''' || replace(replace(t.lexeme, '\', '\\'), '''', '''''') || '''')::tsquery as term_query
    from unnest(pg_catalog.to_tsvector('english'::regconfig, coalesce(p_query, '')))
      with ordinality as t(lexeme, positions, weights, term_no)
    where coalesce(p_query, '') !~ '(^|\s)-["[:alnum:]]'
  ),
  q as materialized (
    select
      pg_catalog.websearch_to_tsquery('english'::regconfig, coalesce(p_query, '')) as all_words,
      (select pg_catalog.string_agg(t.term_query::text, ' | ')::tsquery from terms t) as any_word,
      greatest(1, least(coalesce(p_limit, 10), 50)) as max_rows
  ),
  matches as materialized (
    -- No join to files here: with one, the planner rescans the student's pages for every file.
    select
      fp.id,
      case when fp.search @@ q.all_words then 1 + pg_catalog.ts_rank(fp.search, q.all_words) end as all_words_rank,
      array(select t.term_no from terms t where fp.search @@ t.term_query) as matched
    from public.file_pages fp
    cross join q
    where fp.student_id = p_student_id
      and (
        p_course_id is null
        or fp.file_id in (
          select f.id from public.files f where f.student_id = p_student_id and f.course_id = p_course_id
        )
      )
      and fp.search @@ (select coalesce(q.all_words || q.any_word, q.all_words) from q)
  ),
  -- Pages that matched the same words share a score, so everything below works on the few word combinations
  -- instead of on every page.
  combinations as materialized (
    select m.matched, count(*) as pages
    from matches m
    group by m.matched
  ),
  weights as materialized (
    -- Inverse document frequency within this search.
    select
      t.term_no,
      pg_catalog.ln(1 + (select sum(a.pages) from combinations a)::float8 / greatest(1, sum(c.pages))::float8) as weight
    from terms t
    left join (select unnest(a.matched) as term_no, a.pages from combinations a) c on c.term_no = t.term_no
    group by t.term_no
  ),
  coverage as materialized (
    -- Rounded to real so that equally rare words tie instead of differing in the last bit.
    select c.matched, (sum(w.weight) / (select sum(a.weight) from weights a))::real as share
    from (select a.matched, unnest(a.matched) as term_no from combinations a) c
    join weights w on w.term_no = c.term_no
    group by c.matched
  ),
  shortlist as materialized (
    -- Keeps every page tied for the last place; the final sort decides between them.
    select
      m.id,
      m.all_words_rank is not null as has_all_words,
      coalesce(m.all_words_rank, v.share) as rank
    from matches m
    left join coverage v on v.matched = m.matched
    order by rank desc
    fetch first (select q.max_rows from q) rows with ties
  ),
  hits as (
    select
      f.id as file_id,
      f.title as file_title,
      c.id as course_id,
      c.name as course_name,
      f.week_label,
      f.added_at,
      fp.page_number,
      fp.text as page_text,
      s.rank,
      -- Between pages covering the same words, prefer the one that uses them more.
      case when s.has_all_words then 0 else pg_catalog.ts_rank(fp.search, q.any_word) end as density,
      case when s.has_all_words then q.all_words else q.any_word end as shown_query
    from shortlist s
    join public.file_pages fp on fp.id = s.id
    join public.files f on f.id = fp.file_id and f.student_id = fp.student_id
    join public.courses c on c.id = f.course_id and c.student_id = f.student_id
    cross join q
    where fp.student_id = p_student_id
      and f.student_id = p_student_id
      and c.student_id = p_student_id
    order by s.rank desc, density desc, f.added_at desc, f.id, fp.page_number
    limit (select q.max_rows from q)
  )
  select
    h.file_id,
    h.file_title,
    h.course_id,
    h.course_name,
    h.week_label,
    h.page_number,
    pg_catalog.ts_headline(
      'english'::regconfig,
      coalesce(h.page_text, ''),
      h.shown_query,
      'MaxWords=30, MinWords=10, MaxFragments=1, StartSel=**, StopSel=**'
    ) as snippet,
    h.rank::real
  from hits h
  order by h.rank desc, h.density desc, h.added_at desc, h.file_id, h.page_number;
$$;

revoke all on function public.search_notes(uuid, text, uuid, int) from public, anon;
grant execute on function public.search_notes(uuid, text, uuid, int) to authenticated, service_role;
