"use client";

import { memo } from "react";
import type { Reader } from "@/lib/types";
import type { Streak } from "@/lib/streak";
import { LemonTree } from "./LemonTree";

const PAD2 = Array.from({ length: 32 }, (_, i) => (i < 10 ? `0${i}` : `${i}`));
const MONTH_FMT = new Intl.DateTimeFormat(undefined, { month: "long", year: "numeric" });

/** Monday first, two letters each ("Mo", "Tu", …) in the phone's language. */
const WEEKDAYS = Array.from({ length: 7 }, (_, i) =>
  // 2024-01-01 was a Monday
  new Date(2024, 0, 1 + i).toLocaleDateString(undefined, { weekday: "short" }).slice(0, 2),
);

/**
 * This month's reading days: in solo mode, a lemon on every day you read;
 * when paired, a lemon on days you both read and a dot in your color on solo days.
 */
export const MonthCalendar = memo(function MonthCalendar({
  streak,
  me,
  partner,
}: {
  streak: Streak;
  me: Reader;
  partner?: Reader | null;
}) {
  const { current, best, meToday, partnerToday, today, on } = streak;
  const [y, m] = today.split("-").map(Number);
  const ym = `${y}-${PAD2[m]}`;
  const daysInMonth = new Date(y, m, 0).getDate();
  // Blank cells before the 1st (Monday = 0)
  const firstDate = new Date(y, m - 1, 1);
  const lead = (firstDate.getDay() + 6) % 7;
  const monthName = MONTH_FMT.format(firstDate);

  const status = partner
    ? meToday && partnerToday
      ? "You both read today"
      : meToday
        ? `You read today · waiting on ${partner.name}`
        : partnerToday
          ? `${partner.name} read today · your turn`
          : current > 0
            ? "Read a few pages to keep it going"
            : "Read a few pages together to start a streak"
    : meToday
      ? "You read today"
      : current > 0
        ? "Read a few pages to keep it going"
        : "Read a few pages to grow your tree";

  return (
    <section className="rounded-3xl bg-paper p-4 ring-1 ring-ink/5">
      <div className="flex items-center gap-2">
        <div className="-my-3 -ml-2 shrink-0">
          <LemonTree streak={current} size={72} />
        </div>
        <div className="min-w-0 flex-1">
          <p className="whitespace-nowrap font-serif text-3xl leading-none font-semibold tabular-nums">
            {current}
            <span className="ml-1 font-sans text-sm font-medium text-muted">{current === 1 ? "day" : "days"}</span>
          </p>
          <p className="mt-1 truncate text-xs text-muted">{status}</p>
        </div>
        {best > current && <p className="shrink-0 self-start text-[11px] text-muted tabular-nums">Best {best}</p>}
      </div>

      <p className="mt-5 font-serif text-[17px] font-semibold">{monthName}</p>

      <div className="mt-2 grid grid-cols-7 gap-y-1 text-center" role="grid" aria-label={`Reading days in ${monthName}`}>
        {WEEKDAYS.map((d, i) => (
          <span key={i} className="pb-1 text-[10px] font-medium text-muted uppercase">
            {d}
          </span>
        ))}
        {Array.from({ length: lead }, (_, i) => (
          <span key={`lead-${i}`} />
        ))}
        {Array.from({ length: daysInMonth }, (_, i) => {
          const day = `${ym}-${PAD2[i + 1]}`;
          const who = on(day);
          const lit = partner ? who.me && who.partner : who.me;
          const isToday = day === today;
          const future = day > today;
          const label = partner
            ? lit
              ? "you both read"
              : who.me
                ? "you read"
                : who.partner
                  ? `${partner.name} read`
                  : future
                    ? ""
                    : "no reading"
            : lit
              ? "you read"
              : future
                ? ""
                : "no reading";
          return (
            <div key={day} role="gridcell" aria-label={`${i + 1}${label ? `, ${label}` : ""}`} className="flex flex-col items-center gap-0.5">
              <span
                className={`grid size-9 place-items-center rounded-full text-sm tabular-nums ${
                  lit ? "bg-lemon font-semibold text-on-lemon" : future ? "text-muted/50" : ""
                } ${isToday ? "ring-2 ring-ink/70 ring-offset-2 ring-offset-paper" : ""}`}
              >
                {i + 1}
              </span>
              {partner && (
                <span className="flex h-1.5 gap-0.5" aria-hidden>
                  {!lit && who.me && <span className="size-1.5 rounded-full" style={{ background: me.color }} />}
                  {!lit && who.partner && <span className="size-1.5 rounded-full" style={{ background: partner.color }} />}
                </span>
              )}
            </div>
          );
        })}
      </div>

      {partner && (
        <div className="mt-3 flex flex-wrap items-center justify-center gap-x-4 gap-y-1.5 text-[11px] text-muted">
          <span className="flex shrink-0 items-center gap-1.5">
            <span className="size-3 shrink-0 rounded-full bg-lemon" /> Both
          </span>
          <span className="flex min-w-0 max-w-[140px] items-center gap-1.5">
            <span className="size-1.5 shrink-0 rounded-full" style={{ background: me.color }} />
            <span className="truncate">{me.name}</span>
          </span>
          <span className="flex min-w-0 max-w-[140px] items-center gap-1.5">
            <span className="size-1.5 shrink-0 rounded-full" style={{ background: partner.color }} />
            <span className="truncate">{partner.name}</span>
          </span>
        </div>
      )}
    </section>
  );
});
