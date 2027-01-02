"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { supabase } from "./supabase";
import { isOffline, queuePages } from "./offline";
import {
  PAGES_PER_DAY,
  localDay,
  addDays,
  computeStreak,
  type DayRow,
  type Streak,
} from "./streakCore";

export { PAGES_PER_DAY, localDay, addDays, computeStreak, type Streak };

/** Add pages to today's count. Resolves to today's new total, or null if it couldn't be saved. */
export async function logPages(pages: number): Promise<number | null> {
  if (pages <= 0) return null;
  const day = localDay();
  const { data, error } = isOffline()
    ? { data: null, error: true }
    : await supabase.rpc("log_reading", { p_day: day, p_pages: pages });
  if (error) {
    queuePages(day, pages); // counted once you're back online
    return null;
  }
  return data as number;
}

/** The reading streak (solo when no partner, shared when paired), kept up to date live. */
export function useStreak(meId: string | undefined, partnerId?: string | null) {
  const [rows, setRows] = useState<DayRow[] | null>(null);
  const [today, setToday] = useState(() => localDay());

  const load = useCallback(async () => {
    const currentDay = localDay();
    setToday(currentDay);
    const since = addDays(currentDay, -400);
    const { data } = await supabase.from("reading_days").select("reader_id,day,pages").gte("day", since);
    setRows((data ?? []) as DayRow[]);
  }, []);

  useEffect(() => {
    if (!meId) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- loading data from Supabase
    load();
    const ch = supabase
      .channel(`streak:${meId}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "reading_days" }, () => load())
      .subscribe();
    // A new day may have started while the app was in the background
    const onVisible = () => document.visibilityState === "visible" && load();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      supabase.removeChannel(ch);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [meId, load]);

  return useMemo(
    () => (rows && meId ? computeStreak(rows, meId, partnerId ?? null, today) : null),
    [rows, meId, partnerId, today],
  );
}
