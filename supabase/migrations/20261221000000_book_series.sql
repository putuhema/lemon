-- Optional book series grouping (e.g. Dune #1, Dune Messiah #2, Children of Dune #3).
alter table public.books
  add column if not exists series text,
  add column if not exists series_order double precision;

create index if not exists books_series_idx
  on public.books (series)
  where series is not null;
