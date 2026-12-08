-- Rich notetaking: highlight colors/styles/tags/doodles, sticky notes, on-page doodles, and a shared notebook.

-- Extend existing highlights with optional color, style, tags, and inline doodle sketch.
alter table public.annotations
  add column if not exists color text,
  add column if not exists style text default 'highlight',
  add column if not exists tags text[] default '{}',
  add column if not exists doodle jsonb;

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'annotations_style_check'
  ) then
    alter table public.annotations
      add constraint annotations_style_check
      check (style is null or style in ('highlight', 'underline', 'squiggly', 'strikethrough'));
  end if;
end $$;

-- Tactile sticky notes: pinned onto a book page, a PDF/article page, or kept standalone on the sticky wall.
create table if not exists public.sticky_notes (
  id uuid primary key default gen_random_uuid(),
  reader_id uuid not null references public.readers (id) on delete cascade,
  book_id uuid references public.books (id) on delete cascade,
  paper_id uuid references public.papers (id) on delete cascade,
  cfi text,
  page integer,
  fraction double precision not null default 0,
  x double precision not null default 0.5,
  y double precision not null default 0.25,
  body text not null default '',
  color text not null default 'lemon',
  emoji text,
  doodle jsonb,
  pinned boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint sticky_notes_at_most_one_parent check (num_nonnulls(book_id, paper_id) <= 1)
);
create index if not exists sticky_notes_book_idx on public.sticky_notes (book_id);
create index if not exists sticky_notes_paper_idx on public.sticky_notes (paper_id);

-- Freehand pen & highlighter doodles anchored to a book location, PDF page, or article.
create table if not exists public.page_doodles (
  id uuid primary key default gen_random_uuid(),
  reader_id uuid not null references public.readers (id) on delete cascade,
  book_id uuid references public.books (id) on delete cascade,
  paper_id uuid references public.papers (id) on delete cascade,
  cfi text,
  page integer,
  fraction double precision not null default 0,
  strokes jsonb not null default '[]'::jsonb,
  updated_at timestamptz not null default now(),
  constraint page_doodles_one_parent check (num_nonnulls(book_id, paper_id) = 1)
);
create index if not exists page_doodles_book_idx on public.page_doodles (book_id);
create index if not exists page_doodles_paper_idx on public.page_doodles (paper_id);

-- Standalone & book/paper-linked notebook entries.
create table if not exists public.notebook_notes (
  id uuid primary key default gen_random_uuid(),
  reader_id uuid not null references public.readers (id) on delete cascade,
  book_id uuid references public.books (id) on delete cascade,
  paper_id uuid references public.papers (id) on delete cascade,
  title text not null default '',
  body text not null default '',
  color text not null default 'paper',
  tags text[] not null default '{}',
  doodle jsonb,
  pinned boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint notebook_notes_at_most_one_parent check (num_nonnulls(book_id, paper_id) <= 1)
);

-- RLS: both readers see everything; each reader writes/updates/deletes their own.
alter table public.sticky_notes enable row level security;
alter table public.page_doodles enable row level security;
alter table public.notebook_notes enable row level security;

create policy "readers see sticky notes" on public.sticky_notes
  for select to authenticated using (public.is_reader());
create policy "own sticky notes insert" on public.sticky_notes
  for insert to authenticated with check (public.is_reader() and reader_id = auth.uid());
create policy "own sticky notes update" on public.sticky_notes
  for update to authenticated using (reader_id = auth.uid()) with check (reader_id = auth.uid());
create policy "own sticky notes delete" on public.sticky_notes
  for delete to authenticated using (reader_id = auth.uid());

create policy "readers see page doodles" on public.page_doodles
  for select to authenticated using (public.is_reader());
create policy "own page doodles insert" on public.page_doodles
  for insert to authenticated with check (public.is_reader() and reader_id = auth.uid());
create policy "own page doodles update" on public.page_doodles
  for update to authenticated using (reader_id = auth.uid()) with check (reader_id = auth.uid());
create policy "own page doodles delete" on public.page_doodles
  for delete to authenticated using (reader_id = auth.uid());

create policy "readers see notebook notes" on public.notebook_notes
  for select to authenticated using (public.is_reader());
create policy "own notebook notes insert" on public.notebook_notes
  for insert to authenticated with check (public.is_reader() and reader_id = auth.uid());
create policy "own notebook notes update" on public.notebook_notes
  for update to authenticated using (reader_id = auth.uid()) with check (reader_id = auth.uid());
create policy "own notebook notes delete" on public.notebook_notes
  for delete to authenticated using (reader_id = auth.uid());

-- Live realtime sync
alter publication supabase_realtime add table public.sticky_notes;
alter publication supabase_realtime add table public.page_doodles;
alter publication supabase_realtime add table public.notebook_notes;
