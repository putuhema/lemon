"use client";

import Link from "next/link";
import { useState } from "react";
import {
  ArrowDownIcon,
  ArrowUpIcon,
  BookOpenTextIcon,
  CheckIcon,
  LayersIcon,
  PenLineIcon,
  PlusIcon,
  XIcon,
} from "lucide-react";
import { cachedBookFile } from "@/lib/bookCache";
import {
  computeSeriesProgress,
  formatSeriesOrder,
  nextOrderInSeries,
  normalizeSeriesName,
  normalizeSeriesOrder,
  pickNextInSeries,
  seriesKey,
  type SeriesGroup,
} from "@/lib/bookSeries";
import { haptic } from "@/lib/haptics";
import { pct } from "@/lib/format";
import type { Book, Progress, Reader } from "@/lib/types";
import { ConfirmButton } from "@/components/ConfirmButton";
import { Bar } from "@/components/ProgressBar";
import { Sheet } from "@/components/Sheet";

function MiniCover({ book, url }: { book: Book; url?: string }) {
  if (url) {
    return (
      <img
        src={url}
        alt=""
        width={48}
        height={72}
        className="h-[66px] w-11 shrink-0 rounded-lg bg-ink/5 object-cover ring-1 ring-ink/5"
      />
    );
  }
  return (
    <div className="flex h-[66px] w-11 shrink-0 items-end overflow-hidden rounded-lg bg-gradient-to-br from-lemon to-lemon-deep p-1.5">
      <span className="line-clamp-3 font-serif text-[8.5px] leading-tight font-semibold text-on-lemon">
        {book.title}
      </span>
    </div>
  );
}

/** Stacked series card rendered right on the book shelf grid when 2+ books share a series. */
export function SeriesStackCard({
  group,
  covers,
  myProgressMap,
  partnerProgressMap,
  me,
  partner,
  onOpen,
}: {
  group: SeriesGroup;
  covers: Record<string, string>;
  myProgressMap: ReadonlyMap<string, Progress>;
  partnerProgressMap: ReadonlyMap<string, Progress>;
  me: Reader;
  partner: Reader | null;
  onOpen: () => void;
}) {
  const nextBook = pickNextInSeries(group.books, myProgressMap) ?? group.books[0];
  const rest = group.books.filter((b) => b.id !== nextBook.id);
  const backOne = rest[0];
  const backTwo = rest[1];
  const myStats = computeSeriesProgress(group.books, myProgressMap);
  const partnerStats = partner ? computeSeriesProgress(group.books, partnerProgressMap) : null;
  const author = group.books.find((b) => b.author)?.author ?? null;
  const bothDone =
    myStats.finished === myStats.total &&
    (!partnerStats || partnerStats.finished === partnerStats.total);

  return (
    <button
      type="button"
      onClick={() => {
        haptic("tick");
        onOpen();
      }}
      onPointerEnter={() => void cachedBookFile(nextBook.id)}
      className="group block w-full text-left transition-transform duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] active:scale-[0.98]"
    >
      {/* Layered stacked book covers */}
      <div className="relative pt-2.5 pr-2.5">
        {backTwo && (
          <div
            aria-hidden
            className="pointer-events-none absolute top-0 right-0 left-3 aspect-[2/3] overflow-hidden rounded-xl opacity-55 ring-1 ring-ink/10"
            style={{ transform: "rotate(2.2deg)" }}
          >
            <StackLayerCover book={backTwo} url={backTwo.cover_path ? covers[backTwo.cover_path] : undefined} />
          </div>
        )}
        {backOne && (
          <div
            aria-hidden
            className="pointer-events-none absolute top-1 right-1 left-1.5 aspect-[2/3] overflow-hidden rounded-xl opacity-80 ring-1 ring-ink/10"
            style={{ transform: "rotate(1.1deg)" }}
          >
            <StackLayerCover book={backOne} url={backOne.cover_path ? covers[backOne.cover_path] : undefined} />
          </div>
        )}
        <div className="relative aspect-[2/3] w-full overflow-hidden rounded-xl bg-ink/5 shadow-sm ring-1 ring-ink/10">
          <StackLayerCover book={nextBook} url={nextBook.cover_path ? covers[nextBook.cover_path] : undefined} />
          <span className="absolute right-2 bottom-2 flex items-center gap-1 rounded-full bg-ink/80 px-2 py-0.5 text-[10.5px] font-semibold text-paper backdrop-blur-xs">
            <LayersIcon className="size-3" /> {group.books.length}
          </span>
        </div>
      </div>

      <div className="mt-2.5">
        <p className="line-clamp-2 font-serif text-[15px] leading-snug font-semibold break-words [overflow-wrap:anywhere]">
          {group.name}
        </p>
        <p className="truncate text-xs text-muted">
          {author ? `${author} · ` : ""}
          {group.books.length} books
        </p>
      </div>

      {bothDone ? (
        <p className="mt-2 text-xs font-medium text-leaf">Series finished together 🎉</p>
      ) : (
        <div className="mt-2 space-y-1">
          <Bar color={me.color} label={me.name} value={myStats.fraction} />
          {partner && partnerStats && (
            <Bar color={partner.color} label={partner.name} value={partnerStats.fraction} />
          )}
        </div>
      )}
    </button>
  );
}

function StackLayerCover({ book, url }: { book: Book; url?: string }) {
  if (url) {
    return <img src={url} alt="" width={200} height={300} className="size-full object-cover" />;
  }
  return (
    <div className="flex size-full flex-col justify-between bg-gradient-to-br from-lemon to-lemon-deep p-3">
      <p className="line-clamp-4 font-serif text-sm leading-tight font-semibold text-on-lemon break-words [overflow-wrap:anywhere]">
        {book.title}
      </p>
      {book.author && <p className="truncate text-[11px] text-on-lemon/70">{book.author}</p>}
    </div>
  );
}

/** Detail sheet for an open book series: ordered list, next-up resume, reorder, add books, rename, ungroup. */
export function SeriesDetailSheet({
  group,
  allBooks,
  covers,
  myProgressMap,
  partnerProgressMap,
  me,
  partner,
  onClose,
  onOpenBookMenu,
  onUpdateSeriesBatch,
}: {
  group: SeriesGroup | null;
  allBooks: readonly Book[];
  covers: Record<string, string>;
  myProgressMap: ReadonlyMap<string, Progress>;
  partnerProgressMap: ReadonlyMap<string, Progress>;
  me: Reader;
  partner: Reader | null;
  onClose: () => void;
  onOpenBookMenu: (b: Book) => void;
  onUpdateSeriesBatch: (
    updates: ReadonlyArray<{ bookId: string; series: string | null; seriesOrder: number | null }>,
    toastMsg: string,
  ) => Promise<void>;
}) {
  return (
    <Sheet
      open={!!group}
      onClose={onClose}
      title={
        group ? (
          <span className="flex items-center gap-2">
            <LayersIcon className="size-4.5 shrink-0 text-lemon-deep" />
            <span className="min-w-0 truncate">{group.name}</span>
          </span>
        ) : undefined
      }
    >
      {group && (
        <SeriesDetailBody
          key={group.key}
          group={group}
          allBooks={allBooks}
          covers={covers}
          myProgressMap={myProgressMap}
          partnerProgressMap={partnerProgressMap}
          me={me}
          partner={partner}
          onClose={onClose}
          onOpenBookMenu={onOpenBookMenu}
          onUpdateSeriesBatch={onUpdateSeriesBatch}
        />
      )}
    </Sheet>
  );
}

function SeriesDetailBody({
  group,
  allBooks,
  covers,
  myProgressMap,
  partnerProgressMap,
  me,
  partner,
  onClose,
  onOpenBookMenu,
  onUpdateSeriesBatch,
}: {
  group: SeriesGroup;
  allBooks: readonly Book[];
  covers: Record<string, string>;
  myProgressMap: ReadonlyMap<string, Progress>;
  partnerProgressMap: ReadonlyMap<string, Progress>;
  me: Reader;
  partner: Reader | null;
  onClose: () => void;
  onOpenBookMenu: (b: Book) => void;
  onUpdateSeriesBatch: (
    updates: ReadonlyArray<{ bookId: string; series: string | null; seriesOrder: number | null }>,
    toastMsg: string,
  ) => Promise<void>;
}) {
  const [renaming, setRenaming] = useState(false);
  const [nameInput, setNameInput] = useState(group.name);
  const [adding, setAdding] = useState(false);

  const myStats = computeSeriesProgress(group.books, myProgressMap);
  const nextBook = pickNextInSeries(group.books, myProgressMap) ?? group.books[0];
  const nextProg = myProgressMap.get(nextBook.id);
  const otherBooks = allBooks.filter(
    (b) => !b.series || seriesKey(b.series) !== group.key,
  );

  const moveBook = async (index: number, dir: -1 | 1) => {
    const target = index + dir;
    if (target < 0 || target >= group.books.length) return;
    haptic("tick");
    const reordered = [...group.books];
    const [moved] = reordered.splice(index, 1);
    reordered.splice(target, 0, moved);
    await onUpdateSeriesBatch(
      reordered.map((b, i) => ({ bookId: b.id, series: group.name, seriesOrder: i + 1 })),
      "Series order updated",
    );
  };

  return (
    <div className="space-y-4">
      {/* Header summary + primary resume button */}
      <div className="flex items-center justify-between gap-3 rounded-2xl bg-ink/5 p-3">
        <div className="min-w-0">
          <p className="text-xs font-medium text-muted tabular-nums">
            {myStats.finished} of {myStats.total} finished · {pct(myStats.fraction)}
          </p>
          <p className="mt-0.5 truncate font-serif text-[15px] font-semibold">
            {nextProg && !nextProg.finished_at && nextProg.fraction > 0 ? "Continue: " : "Next up: "}
            {nextBook.title}
          </p>
        </div>
        <Link
          href={`/read?b=${nextBook.id}`}
          onClick={() => haptic("tap")}
          className="flex shrink-0 items-center gap-1.5 rounded-full bg-lemon px-3.5 py-2 text-xs font-semibold text-on-lemon transition-transform duration-150 active:scale-95"
        >
          <BookOpenTextIcon className="size-3.5" /> Read
        </Link>
      </div>

      {/* Ordered book list */}
      <ul className="space-y-2.5">
        {group.books.map((b, idx) => {
          const mine = myProgressMap.get(b.id);
          const theirs = partner ? partnerProgressMap.get(b.id) : undefined;
          const badge = formatSeriesOrder(b.series_order) ?? `#${idx + 1}`;
          const isNext = b.id === nextBook.id && !mine?.finished_at;

          return (
            <li
              key={b.id}
              className={`flex items-center gap-3 rounded-2xl p-2.5 ring-1 ${
                isNext ? "bg-lemon/12 ring-lemon-deep/30" : "bg-ink/[0.04] ring-ink/5"
              }`}
            >
              <Link
                href={`/read?b=${b.id}`}
                onPointerEnter={() => void cachedBookFile(b.id)}
                onClick={() => haptic("tap")}
                className="flex min-w-0 flex-1 items-center gap-3 transition-transform duration-150 active:scale-[0.98]"
              >
                <div className="relative shrink-0">
                  <MiniCover book={b} url={b.cover_path ? covers[b.cover_path] : undefined} />
                  <span className="absolute -top-1.5 -left-1.5 rounded-full bg-ink px-1.5 py-0.5 text-[10px] font-bold text-paper tabular-nums">
                    {badge}
                  </span>
                </div>
                <div className="min-w-0 flex-1">
                  <p className="line-clamp-2 font-serif text-[14.5px] leading-snug font-semibold break-words [overflow-wrap:anywhere]">
                    {b.title}
                  </p>
                  {mine?.finished_at ? (
                    <p className="mt-0.5 text-[11px] font-medium text-leaf">Finished ✓</p>
                  ) : (
                    <div className="mt-1.5 space-y-1">
                      <Bar color={me.color} label={me.name} value={mine?.fraction} />
                      {partner && theirs && (
                        <Bar color={partner.color} label={partner.name} value={theirs.fraction} />
                      )}
                    </div>
                  )}
                </div>
              </Link>

              {/* Reorder & menu controls */}
              <div className="flex shrink-0 flex-col items-center gap-0.5">
                <button
                  type="button"
                  disabled={idx === 0}
                  onClick={() => moveBook(idx, -1)}
                  aria-label={`Move ${b.title} up`}
                  className="grid size-7 place-items-center rounded-full text-muted transition-transform duration-150 active:scale-90 disabled:opacity-25"
                >
                  <ArrowUpIcon className="size-3.5" />
                </button>
                <button
                  type="button"
                  disabled={idx === group.books.length - 1}
                  onClick={() => moveBook(idx, 1)}
                  aria-label={`Move ${b.title} down`}
                  className="grid size-7 place-items-center rounded-full text-muted transition-transform duration-150 active:scale-90 disabled:opacity-25"
                >
                  <ArrowDownIcon className="size-3.5" />
                </button>
              </div>
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenBookMenu(b);
                }}
                aria-label={`Options for ${b.title}`}
                className="-mr-1 grid size-8 shrink-0 place-items-center rounded-full text-base text-muted active:bg-ink/5"
              >
                ⋯
              </button>
            </li>
          );
        })}
      </ul>

      {/* Add more books to this series */}
      {otherBooks.length > 0 && (
        <div>
          <button
            type="button"
            onClick={() => {
              haptic("tick");
              setAdding((v) => !v);
            }}
            className="flex w-full items-center justify-center gap-1.5 rounded-2xl bg-ink/5 py-2.5 text-xs font-semibold transition-transform duration-150 active:scale-[0.98]"
          >
            <PlusIcon className="size-3.5" /> {adding ? "Hide shelf books" : `Add another book to ${group.name}`}
          </button>
          {adding && (
            <ul className="mt-2 max-h-48 space-y-1.5 overflow-y-auto rounded-2xl bg-ink/[0.03] p-2">
              {otherBooks.map((b) => (
                <li key={b.id}>
                  <button
                    type="button"
                    onClick={async () => {
                      haptic("success");
                      const nextNum = nextOrderInSeries(allBooks, group.name, b.id);
                      await onUpdateSeriesBatch(
                        [{ bookId: b.id, series: group.name, seriesOrder: nextNum }],
                        `Added to ${group.name} (#${nextNum})`,
                      );
                    }}
                    className="flex w-full items-center justify-between gap-2 rounded-xl px-2.5 py-2 text-left text-sm transition-colors hover:bg-ink/5 active:scale-[0.99]"
                  >
                    <span className="min-w-0 truncate font-serif">{b.title}</span>
                    <span className="shrink-0 rounded-full bg-lemon/35 px-2 py-0.5 text-[11px] font-semibold">
                      + Add
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {/* Rename or ungroup series */}
      {renaming ? (
        <form
          className="flex gap-2"
          onSubmit={async (e) => {
            e.preventDefault();
            const nextName = normalizeSeriesName(nameInput);
            if (!nextName) return;
            haptic("success");
            setRenaming(false);
            await onUpdateSeriesBatch(
              group.books.map((b, i) => ({
                bookId: b.id,
                series: nextName,
                seriesOrder: normalizeSeriesOrder(b.series_order) ?? i + 1,
              })),
              `Renamed to ${nextName}`,
            );
          }}
        >
          <input
            value={nameInput}
            onChange={(e) => setNameInput(e.target.value)}
            placeholder="Series name"
            autoFocus
            className="min-w-0 flex-1 rounded-full border border-current/15 bg-transparent px-3.5 py-2 text-sm outline-none focus:border-lemon-deep"
          />
          <button
            type="submit"
            className="shrink-0 rounded-full bg-lemon px-4 text-xs font-semibold text-on-lemon"
          >
            Save
          </button>
          <button
            type="button"
            onClick={() => setRenaming(false)}
            className="grid size-9 shrink-0 place-items-center rounded-full opacity-60"
            aria-label="Cancel rename"
          >
            <XIcon className="size-4" />
          </button>
        </form>
      ) : (
        <div className="flex items-center justify-between gap-2 border-t border-ink/8 pt-3 text-xs">
          <button
            type="button"
            onClick={() => {
              setNameInput(group.name);
              setRenaming(true);
            }}
            className="flex items-center gap-1.5 rounded-full bg-ink/5 px-3 py-2 font-medium transition-transform duration-150 active:scale-95"
          >
            <PenLineIcon className="size-3.5" /> Rename series
          </button>
          <ConfirmButton
            ariaLabel={`Ungroup ${group.name}`}
            confirmLabel="Ungroup all?"
            className="rounded-full bg-red-500/10 px-3 py-2 font-medium text-red-700 dark:text-red-300"
            onConfirm={async () => {
              onClose();
              await onUpdateSeriesBatch(
                group.books.map((b) => ({ bookId: b.id, series: null, seriesOrder: null })),
                `Ungrouped ${group.name}`,
              );
            }}
          >
            Ungroup
          </ConfirmButton>
        </div>
      )}
    </div>
  );
}

/** Assign or edit a single book's series name & number (e.g. Dune · #2). */
export function BookSeriesSheet({
  book,
  allBooks,
  existingSeries,
  onClose,
  onSave,
}: {
  book: Book | null;
  allBooks: readonly Book[];
  existingSeries: readonly string[];
  onClose: () => void;
  onSave: (bookId: string, series: string | null, order: number | null) => Promise<void>;
}) {
  return (
    <Sheet open={!!book} onClose={onClose} title={book ? `Series · ${book.title}` : "Series"}>
      {book && (
        <BookSeriesBody
          key={book.id}
          book={book}
          allBooks={allBooks}
          existingSeries={existingSeries}
          onClose={onClose}
          onSave={onSave}
        />
      )}
    </Sheet>
  );
}

function BookSeriesBody({
  book,
  allBooks,
  existingSeries,
  onClose,
  onSave,
}: {
  book: Book;
  allBooks: readonly Book[];
  existingSeries: readonly string[];
  onClose: () => void;
  onSave: (bookId: string, series: string | null, order: number | null) => Promise<void>;
}) {
  const [series, setSeries] = useState(book.series ?? "");
  const [order, setOrder] = useState(
    book.series_order !== null && book.series_order !== undefined ? String(book.series_order) : "",
  );

  const pickChip = (name: string) => {
    haptic("tick");
    setSeries(name);
    if (!order || seriesKey(series) !== seriesKey(name)) {
      setOrder(String(nextOrderInSeries(allBooks, name, book.id)));
    }
  };

  return (
    <form
      className="space-y-4"
      onSubmit={async (e) => {
        e.preventDefault();
        const cleaned = normalizeSeriesName(series);
        const num = cleaned ? normalizeSeriesOrder(order) : null;
        await onSave(book.id, cleaned, num);
        onClose();
      }}
    >
      {existingSeries.length > 0 && (
        <div>
          <p className="mb-1.5 text-xs font-medium text-muted">Existing series</p>
          <div className="flex flex-wrap gap-1.5">
            {existingSeries.map((name) => {
              const active = seriesKey(series) === seriesKey(name);
              return (
                <button
                  key={name}
                  type="button"
                  onClick={() => pickChip(name)}
                  className={`rounded-full px-3 py-1.5 text-xs font-semibold transition-transform duration-150 active:scale-95 ${
                    active ? "bg-lemon text-on-lemon" : "bg-ink/8 text-ink"
                  }`}
                >
                  {name}
                </button>
              );
            })}
          </div>
        </div>
      )}

      <div className="grid grid-cols-[1fr_92px] gap-2">
        <div>
          <label className="mb-1 block text-xs font-medium text-muted" htmlFor="book-series-name">
            Series name
          </label>
          <input
            id="book-series-name"
            value={series}
            onChange={(e) => setSeries(e.target.value)}
            placeholder="e.g. Dune"
            className="w-full rounded-2xl border border-current/15 bg-transparent px-3.5 py-2.5 text-sm outline-none focus:border-lemon-deep"
          />
        </div>
        <div>
          <label className="mb-1 block text-xs font-medium text-muted" htmlFor="book-series-num">
            Book #
          </label>
          <input
            id="book-series-num"
            type="number"
            min="1"
            step="any"
            value={order}
            onChange={(e) => setOrder(e.target.value)}
            placeholder="1"
            className="w-full rounded-2xl border border-current/15 bg-transparent px-3 py-2.5 text-sm tabular-nums outline-none focus:border-lemon-deep"
          />
        </div>
      </div>

      <div className="flex gap-2">
        {book.series && (
          <button
            type="button"
            onClick={async () => {
              await onSave(book.id, null, null);
              onClose();
            }}
            className="rounded-2xl bg-ink/8 px-4 py-3 text-sm font-medium transition-transform duration-150 active:scale-95"
          >
            Remove
          </button>
        )}
        <button
          type="submit"
          disabled={!normalizeSeriesName(series)}
          className="flex-1 rounded-2xl bg-lemon py-3 text-sm font-semibold text-on-lemon transition-transform duration-150 active:scale-[0.98] disabled:opacity-50"
        >
          Save to series
        </button>
      </div>
    </form>
  );
}

/** Batch-create a series list (e.g. "Dune") by tapping multiple shelf books in reading order. */
export function CreateSeriesSheet({
  open,
  books,
  covers,
  existingSeries,
  onClose,
  onSave,
}: {
  open: boolean;
  books: readonly Book[];
  covers: Record<string, string>;
  existingSeries: readonly string[];
  onClose: () => void;
  onSave: (
    updates: ReadonlyArray<{ bookId: string; series: string | null; seriesOrder: number | null }>,
    toastMsg: string,
  ) => Promise<void>;
}) {
  return (
    <Sheet open={open} onClose={onClose} title="Group books into a series">
      {open && (
        <CreateSeriesBody
          books={books}
          covers={covers}
          existingSeries={existingSeries}
          onClose={onClose}
          onSave={onSave}
        />
      )}
    </Sheet>
  );
}

function CreateSeriesBody({
  books,
  covers,
  existingSeries,
  onClose,
  onSave,
}: {
  books: readonly Book[];
  covers: Record<string, string>;
  existingSeries: readonly string[];
  onClose: () => void;
  onSave: (
    updates: ReadonlyArray<{ bookId: string; series: string | null; seriesOrder: number | null }>,
    toastMsg: string,
  ) => Promise<void>;
}) {
  const [name, setName] = useState("");
  const [pickedIds, setPickedIds] = useState<string[]>([]);

  const toggle = (bookId: string) => {
    haptic("tick");
    setPickedIds((cur) =>
      cur.includes(bookId) ? cur.filter((id) => id !== bookId) : [...cur, bookId],
    );
  };

  const cleanedName = normalizeSeriesName(name);

  return (
    <form
      className="space-y-4"
      onSubmit={async (e) => {
        e.preventDefault();
        if (!cleanedName || pickedIds.length === 0) return;
        const startNum = nextOrderInSeries(books, cleanedName);
        const start = existingSeries.some((s) => seriesKey(s) === seriesKey(cleanedName)) ? startNum : 1;
        await onSave(
          pickedIds.map((bookId, i) => ({
            bookId,
            series: cleanedName,
            seriesOrder: start + i,
          })),
          `Grouped ${pickedIds.length} ${pickedIds.length === 1 ? "book" : "books"} into ${cleanedName}`,
        );
        onClose();
      }}
    >
      <div>
        <label className="mb-1 block text-xs font-medium text-muted" htmlFor="new-series-name">
          Series name
        </label>
        <input
          id="new-series-name"
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="e.g. Dune, The Lord of the Rings…"
          className="w-full rounded-2xl border border-current/15 bg-transparent px-3.5 py-2.5 text-sm outline-none focus:border-lemon-deep"
        />
        {existingSeries.length > 0 && (
          <div className="mt-2 flex flex-wrap gap-1.5">
            {existingSeries.map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => {
                  haptic("tick");
                  setName(s);
                }}
                className={`rounded-full px-2.5 py-1 text-[11px] font-semibold ${
                  seriesKey(name) === seriesKey(s) ? "bg-lemon text-on-lemon" : "bg-ink/8 text-muted"
                }`}
              >
                {s}
              </button>
            ))}
          </div>
        )}
      </div>

      <div>
        <p className="mb-2 text-xs text-muted">
          Tap books in reading order ({pickedIds.length} selected)
        </p>
        <ul className="max-h-64 space-y-1.5 overflow-y-auto pr-0.5">
          {books.map((b) => {
            const idx = pickedIds.indexOf(b.id);
            const selected = idx !== -1;
            return (
              <li key={b.id}>
                <button
                  type="button"
                  onClick={() => toggle(b.id)}
                  className={`flex w-full items-center gap-2.5 rounded-2xl p-2 text-left transition-colors ${
                    selected ? "bg-lemon/25 ring-1 ring-lemon-deep/40" : "bg-ink/[0.04] hover:bg-ink/8"
                  }`}
                >
                  <MiniCover book={b} url={b.cover_path ? covers[b.cover_path] : undefined} />
                  <div className="min-w-0 flex-1">
                    <p className="line-clamp-2 font-serif text-sm leading-snug font-semibold break-words [overflow-wrap:anywhere]">
                      {b.title}
                    </p>
                    <p className="truncate text-[11px] text-muted">
                      {b.series ? `Currently in ${b.series}` : (b.author ?? "Standalone")}
                    </p>
                  </div>
                  <span
                    className={`grid size-7 shrink-0 place-items-center rounded-full text-xs font-bold tabular-nums ${
                      selected ? "bg-lemon text-on-lemon" : "border border-ink/15 text-transparent"
                    }`}
                  >
                    {selected ? `#${idx + 1}` : <CheckIcon className="size-3.5" />}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      </div>

      <button
        type="submit"
        disabled={!cleanedName || pickedIds.length === 0}
        className="w-full rounded-2xl bg-lemon py-3 text-sm font-semibold text-on-lemon transition-transform duration-150 active:scale-[0.98] disabled:opacity-50"
      >
        {cleanedName && pickedIds.length > 0
          ? `Create ${cleanedName} (${pickedIds.length})`
          : "Group into series"}
      </button>
    </form>
  );
}
