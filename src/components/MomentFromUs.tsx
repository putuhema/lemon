"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { ShuffleIcon } from "lucide-react";
import { useLemon } from "@/lib/lemon";
import { supabase } from "@/lib/supabase";
import { localDay } from "@/lib/streak";
import { haptic } from "@/lib/haptics";
import { BotHead } from "./BotHead";

type Row = {
  id: string;
  book_id: string | null;
  paper_id: string | null;
  reader_id: string;
  quote: string;
  note: string | null;
  emoji: string | null;
  fraction: number;
  cfi: string | null;
};
type Moment = Row & { title: string; href: string };

/** Partner notes unlock once you've read up to them, same as in the readers. */
const SLACK = { book: 0.003, paper: 0.01 };

/** A number from a string, so a day always picks the same moment. */
function hash(s: string) {
  let h = 0;
  for (const c of s) h = (Math.imul(h, 31) + c.charCodeAt(0)) | 0;
  return Math.abs(h);
}

/** One of your highlights or notes from before, a different one each day. */
export function MomentFromUs() {
  const { me, partner, colorOf, nameOf } = useLemon();
  const [pool, setPool] = useState<Row[]>([]);
  const [pickIdx, setPickIdx] = useState(0);
  const [moment, setMoment] = useState<Moment | null | undefined>(undefined);

  useEffect(() => {
    if (!me) return;
    let cancelled = false;
    (async () => {
      const [a, bp, pp] = await Promise.all([
        supabase
          .from("annotations")
          .select("id,book_id,paper_id,reader_id,quote,note,emoji,fraction,cfi")
          .order("created_at"),
        supabase.from("progress").select("book_id,max_fraction").eq("reader_id", me.id),
        supabase.from("paper_progress").select("paper_id,max_fraction").eq("reader_id", me.id),
      ]);
      const bookMax = new Map((bp.data ?? []).map((r) => [r.book_id as string, r.max_fraction as number]));
      const paperMax = new Map((pp.data ?? []).map((r) => [r.paper_id as string, r.max_fraction as number]));
      // Yours, plus theirs from parts you've already read (no spoilers)
      const eligible = ((a.data ?? []) as Row[]).filter((r) => {
        if (r.reader_id === me.id) return true;
        if (r.book_id) return r.fraction <= (bookMax.get(r.book_id) ?? 0) + SLACK.book;
        if (r.paper_id) return r.fraction <= (paperMax.get(r.paper_id) ?? 0) + SLACK.paper;
        return false;
      });
      if (!eligible.length) {
        if (!cancelled) {
          setPool([]);
          setMoment(null);
        }
        return;
      }
      // Notes and reactions say more than a bare highlight, so pick from those when there are some
      const rich = eligible.filter((r) => r.note || r.emoji);
      const from = rich.length >= 3 ? rich : eligible;
      if (!cancelled) {
        setPool(from);
        setPickIdx(hash(localDay()) % from.length);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [me]);

  useEffect(() => {
    if (!pool.length) return;
    let cancelled = false;
    const pick = pool[pickIdx % pool.length];
    (async () => {
      const { data: source } = pick.book_id
        ? await supabase.from("books").select("title").eq("id", pick.book_id).maybeSingle()
        : await supabase.from("papers").select("title").eq("id", pick.paper_id!).maybeSingle();
      if (cancelled) return;
      const href = pick.book_id
        ? `/read?b=${pick.book_id}${pick.cfi ? `&at=${encodeURIComponent(pick.cfi)}` : ""}`
        : `/paper?p=${pick.paper_id}&note=${pick.id}`;
      setMoment({ ...pick, title: (source?.title as string | undefined) ?? "", href });
    })();
    return () => {
      cancelled = true;
    };
  }, [pool, pickIdx]);

  if (!me) return null;
  if (moment === undefined) return <div className="h-[156px] animate-pulse rounded-3xl bg-ink/5" />;

  const heading = partner ? "A moment from us" : "From your notes";

  if (moment === null) {
    return (
      <section className="rounded-3xl border-2 border-dashed border-ink/10 px-5 py-6 text-center">
        <p className="text-xs font-medium tracking-wide text-muted uppercase">{heading}</p>
        <p className="mt-2 text-sm text-muted">
          Highlight something while you read{partner ? ` and ${partner.name} does too` : ""}. Your favorite lines will
          show up here.
        </p>
      </section>
    );
  }

  const mine = moment.reader_id === me.id;
  return (
    <section className="rounded-3xl bg-paper p-5 ring-1 ring-ink/5">
      <div className="flex items-center justify-between gap-2">
        <p className="text-xs font-medium tracking-wide text-muted uppercase">{heading}</p>
        {pool.length > 1 && (
          <button
            type="button"
            onClick={() => {
              haptic("tick");
              setPickIdx((i) => (i + 1) % pool.length);
            }}
            aria-label="Show another saved moment"
            className="inline-flex items-center gap-1 rounded-full bg-ink/5 px-2.5 py-1 text-[11px] font-medium text-muted transition-[color,transform] duration-150 hover:text-ink active:scale-95"
          >
            <ShuffleIcon className="size-3" /> Another
          </button>
        )}
      </div>
      <Link href={moment.href} className="mt-3 block transition-transform active:scale-[0.99]">
        <blockquote
          className="border-l-4 pl-3 font-serif text-[17px] leading-relaxed italic line-clamp-5 break-words [overflow-wrap:anywhere]"
          style={{ borderColor: colorOf(moment.reader_id) }}
        >
          “{moment.quote}”
        </blockquote>
        {moment.note && (
          <p className="mt-3 line-clamp-4 text-[15px] leading-snug break-words [overflow-wrap:anywhere]">{moment.note}</p>
        )}
        <div className="mt-4 flex items-center gap-2 text-xs text-muted">
          <BotHead color={colorOf(moment.reader_id)} size={22} mood={mine ? "idle" : "love"} />
          <span className="min-w-0 truncate">
            {mine ? "You" : nameOf(moment.reader_id)}
            {moment.emoji ? ` ${moment.emoji}` : ""}
            {moment.title ? ` · ${moment.title}` : ""}
          </span>
        </div>
      </Link>
    </section>
  );
}
