"use client";

import Link from "next/link";
import { Suspense, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { BookOpenTextIcon, ChevronLeftIcon, MessageCircleIcon } from "lucide-react";
import { useLemon } from "@/lib/lemon";
import { supabase, BUCKET } from "@/lib/supabase";
import type { Annotation, Book, Progress, Reply } from "@/lib/types";
import { pct } from "@/lib/format";
import { countBy } from "@/lib/collections";
import { TopBar } from "@/components/Floating";
import { BotHead } from "@/components/BotHead";

type Data = { book: Book; cover?: string; progress: Progress[]; anns: Annotation[]; replies: Reply[] };

const day = (iso: string) => new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });

/** "Our book": a keepsake of reading one book together. */
export default function OurBookPage() {
  return (
    <Suspense>
      <OurBook />
    </Suspense>
  );
}

function OurBook() {
  const id = useSearchParams().get("b") ?? "";
  const { me, partner, colorOf, nameOf } = useLemon();
  const [data, setData] = useState<Data | null>(null);

  useEffect(() => {
    if (!me) return;
    (async () => {
      const [b, p, a] = await Promise.all([
        supabase.from("books").select("*").eq("id", id).single(),
        supabase.from("progress").select("*").eq("book_id", id),
        supabase.from("annotations").select("*").eq("book_id", id).order("fraction"),
      ]);
      if (!b.data) return;
      const anns = (a.data ?? []) as Annotation[];
      const [r, coverRes] = await Promise.all([
        anns.length
          ? supabase.from("replies").select("*").in("annotation_id", anns.map((x) => x.id))
          : Promise.resolve({ data: [] as Reply[] }),
        b.data.cover_path
          ? supabase.storage.from(BUCKET).createSignedUrl(b.data.cover_path, 3600)
          : Promise.resolve({ data: null as { signedUrl?: string } | null }),
      ]);
      const cover = coverRes.data?.signedUrl;
      setData({ book: b.data as Book, cover, progress: (p.data ?? []) as Progress[], anns, replies: (r.data ?? []) as Reply[] });
    })();
  }, [id, me]);

  if (!me || !data) return <main className="min-h-dvh bg-cream" />;

  const { book, cover, progress, replies } = data;
  const mine = progress.find((p) => p.reader_id === me.id);
  const theirs = partner ? progress.find((p) => p.reader_id === partner.id) : undefined;
  // No spoilers: their notes only count up to where you've read.
  const seen = Math.max(mine?.max_fraction ?? 0, mine?.fraction ?? 0) + 0.003;
  const anns = data.anns.filter((a) => a.reader_id === me.id || a.fraction <= seen);
  const replyCountByAnnId = countBy(replies, (r) => r.annotation_id);
  const replyCount = (annId: string) => replyCountByAnnId.get(annId) ?? 0;
  let visibleReplyTotal = 0;
  let notesCount = 0;
  for (let i = 0; i < anns.length; i++) {
    const a = anns[i];
    if (a.note) notesCount++;
    visibleReplyTotal += replyCount(a.id);
  }
  const done = partner ? !!(mine?.finished_at && theirs?.finished_at) : !!mine?.finished_at;
  const finishedOn = done
    ? partner
      ? [mine!.finished_at!, theirs!.finished_at!].sort().at(-1)!
      : mine!.finished_at!
    : null;
  const days = finishedOn
    ? Math.max(1, Math.round((new Date(finishedOn).getTime() - new Date(book.created_at).getTime()) / 86400000))
    : null;

  const moments = anns
    .filter((a) => a.note || a.emoji || replyCount(a.id) > 0)
    .sort((a, b) => replyCount(b.id) - replyCount(a.id) || (b.note ? 1 : 0) - (a.note ? 1 : 0) || a.fraction - b.fraction)
    .slice(0, 8)
    .sort((a, b) => a.fraction - b.fraction);

  return (
    <main className="mx-auto min-h-dvh max-w-2xl px-5 pt-[calc(env(safe-area-inset-top)+76px)] pb-[calc(env(safe-area-inset-bottom)+40px)]">
      <TopBar>
        <Link href="/reading" className="-ml-1.5 grid size-10 place-items-center rounded-full" aria-label="Back">
          <ChevronLeftIcon className="size-5" />
        </Link>
        <h1 className="mr-auto font-serif text-lg font-semibold">{partner ? "Our book" : "Book keepsake"}</h1>
        <Link
          href={`/read?b=${book.id}`}
          className="flex h-9 items-center gap-1.5 rounded-full bg-lemon px-3.5 text-sm font-semibold text-on-lemon transition-[transform,filter] duration-150 ease-out hover:brightness-[0.97] active:scale-95"
        >
          <BookOpenTextIcon className="size-4" /> Read
        </Link>
      </TopBar>

      <section className="flex flex-col items-center text-center">
        {cover ? (
          <img src={cover} alt="" width={128} height={192} className="h-48 w-32 rounded-xl bg-ink/5 object-cover ring-1 ring-ink/5" />
        ) : (
          <div className="flex h-48 w-32 items-end overflow-hidden rounded-xl bg-gradient-to-br from-lemon to-lemon-deep p-3 text-left font-serif font-semibold text-on-lemon">
            <span className="line-clamp-4 break-words [overflow-wrap:anywhere]">{book.title}</span>
          </div>
        )}
        <div className="-mt-6 flex items-end gap-1">
          <BotHead color={me.color} size={56} mood={done ? "happy" : "reading"} bob={done} label={me.name} />
          {partner && (
            <BotHead color={partner.color} size={56} mood={done ? "love" : "reading"} bob={done} label={partner.name} />
          )}
        </div>
        <h2 className="mt-3 max-w-full font-serif text-2xl font-semibold leading-tight text-balance break-words [overflow-wrap:anywhere]">{book.title}</h2>
        {book.author && <p className="max-w-full truncate text-sm text-muted">{book.author}</p>}
        <p className="mt-3 rounded-full bg-paper px-4 py-1.5 text-sm ring-1 ring-ink/5">
          {done
            ? `${partner ? "Finished together" : "Finished"} · ${day(finishedOn!)} · ${days} ${days === 1 ? "day" : "days"}`
            : `Started ${day(book.created_at)}`}
        </p>
      </section>

      {!done && (
        <section className="mt-6 space-y-2.5 rounded-3xl bg-paper p-4 ring-1 ring-ink/5">
          {([
            [me, mine],
            ...(partner ? [[partner, theirs]] : []),
          ] as Array<[typeof me, Progress | undefined]>).map(([reader, prog]) => (
            <div key={reader.id} className="flex items-center gap-2.5">
              <BotHead color={reader.color} size={28} mood={prog?.finished_at ? "happy" : "reading"} />
              <div className="h-2 flex-1 overflow-hidden rounded-full bg-ink/8">
                <div className="h-full rounded-full" style={{ width: pct(prog?.fraction), background: reader.color }} />
              </div>
              <span className="w-10 text-right text-xs tabular-nums text-muted">{prog?.finished_at ? "✓" : pct(prog?.fraction)}</span>
            </div>
          ))}
        </section>
      )}

      <section className={`mt-3 grid gap-2 text-center ${partner ? "grid-cols-3" : "grid-cols-2"}`}>
        {(partner
          ? [
              ["Notes", notesCount],
              ["Highlights", anns.length],
              ["Replies", visibleReplyTotal],
            ]
          : [
              ["Notes", notesCount],
              ["Highlights", anns.length],
            ]
        ).map(([label, n]) => (
          <div key={label} className="min-w-0 rounded-2xl bg-paper px-2 py-3 ring-1 ring-ink/5">
            <p className="truncate font-serif text-2xl font-semibold tabular-nums">{n}</p>
            <p className="truncate text-xs text-muted">{label}</p>
          </div>
        ))}
      </section>

      {moments.length > 0 && (
        <section className="mt-8">
          <h3 className="mb-3 font-serif text-lg font-semibold">{partner ? "Our moments" : "Saved moments"}</h3>
          <div className="space-y-3">
            {moments.map((a) => (
              <Link
                key={a.id}
                href={`/read?b=${book.id}`}
                className="block rounded-3xl bg-paper p-4 ring-1 ring-ink/5 transition-transform duration-150 ease-out active:scale-[0.98]"
              >
                <p className="line-clamp-5 border-l-4 pl-3 font-serif text-[15px] italic leading-relaxed break-words [overflow-wrap:anywhere]" style={{ borderColor: colorOf(a.reader_id) }}>
                  “{a.quote}”
                </p>
                <div className="mt-3 flex items-start gap-2">
                  <BotHead color={colorOf(a.reader_id)} size={24} mood={a.note ? "love" : "idle"} label={nameOf(a.reader_id)} />
                  <p className="min-w-0 flex-1 line-clamp-4 text-sm break-words [overflow-wrap:anywhere]">
                    {a.note ?? <span className="text-muted">{nameOf(a.reader_id)}</span>} {a.emoji}
                  </p>
                  {replyCount(a.id) > 0 && (
                    <span className="inline-flex shrink-0 items-center gap-1 text-xs tabular-nums text-muted">
                      <MessageCircleIcon className="size-3.5" /> {replyCount(a.id)}
                    </span>
                  )}
                </div>
              </Link>
            ))}
          </div>
        </section>
      )}
    </main>
  );
}
