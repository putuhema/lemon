-- Dictionary wordbook: words stashed while reading books, PDFs, or articles.

create table if not exists public.vocab_words (
  id uuid primary key default gen_random_uuid(),
  reader_id uuid not null references public.readers (id) on delete cascade,
  word text not null,
  phonetic text,
  part_of_speech text,
  definition text not null default '',
  example text,
  context text,
  audio_url text,
  book_id uuid references public.books (id) on delete cascade,
  paper_id uuid references public.papers (id) on delete cascade,
  cfi text,
  page integer,
  status text not null default 'learning',
  note text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint vocab_words_status_check check (status in ('learning', 'familiar', 'mastered')),
  constraint vocab_words_at_most_one_parent check (num_nonnulls(book_id, paper_id) <= 1)
);

create index if not exists vocab_words_reader_idx on public.vocab_words (reader_id);
create index if not exists vocab_words_word_idx on public.vocab_words (reader_id, lower(word));

alter table public.vocab_words enable row level security;

create policy "readers see vocab words" on public.vocab_words
  for select to authenticated using (public.is_reader());
create policy "own vocab words insert" on public.vocab_words
  for insert to authenticated with check (public.is_reader() and reader_id = auth.uid());
create policy "own vocab words update" on public.vocab_words
  for update to authenticated using (reader_id = auth.uid()) with check (reader_id = auth.uid());
create policy "own vocab words delete" on public.vocab_words
  for delete to authenticated using (reader_id = auth.uid());

alter publication supabase_realtime add table public.vocab_words;
