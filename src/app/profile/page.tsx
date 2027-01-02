"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { CloudOffIcon, LogOutIcon } from "lucide-react";
import { useLemon } from "@/lib/lemon";
import { BUCKET, supabase } from "@/lib/supabase";
import { isOffline, useOffline } from "@/lib/offline";
import type { Book } from "@/lib/types";
import { useStreak } from "@/lib/streak";
import { haptic, hapticsEnabled, setHapticsEnabled } from "@/lib/haptics";
import { getThemePref, setThemePref, type ThemePref } from "@/lib/theme";
import { enablePush, hasPushSubscription, isIOS, isStandalone, pushSupported } from "@/lib/push";
import { loadVocabWords } from "@/lib/vocabStore";
import {
  computeRitualProgress,
  dayPeriodWord,
  loadRitualGoal,
  loadTodayRitual,
  saveRitualGoal,
  type RitualGoal,
  type TodayRitual,
} from "@/lib/readingRitual";
import { AppNav } from "@/components/AppNav";
import { BotHead } from "@/components/BotHead";
import { NotMember, Splash } from "@/components/Gate";
import { RitualPicker, RitualRing } from "@/components/RitualRing";

type ReadingStats = {
  finished: number;
  pages: number;
  highlights: number;
  words: number;
};

type FinishedBook = Pick<Book, "id" | "title" | "author" | "cover_path"> & {
  cover?: string;
};

/** Your reading profile: personal stats, daily rhythm, appearance, notifications, and account. */
export default function ProfilePage() {
  const { ready, me, partner, notMember, toast } = useLemon();
  const offline = useOffline();
  const streak = useStreak(me?.id, partner?.id);

  const [pushOn, setPushOn] = useState<boolean | null>(null);
  const [hapticsOn, setHapticsOn] = useState(true);
  const [themePref, setThemePrefState] = useState<ThemePref>("system");
  const [stats, setStats] = useState<ReadingStats | null>(null);
  const [finishedBooks, setFinishedBooks] = useState<FinishedBook[]>([]);
  const [goal, setGoal] = useState<RitualGoal>(() => loadRitualGoal());
  const [today, setToday] = useState<TodayRitual>(() => loadTodayRitual());

  const refreshRitual = useCallback(() => {
    setGoal(loadRitualGoal());
    setToday(loadTodayRitual());
  }, []);

  useEffect(() => {
    const onVis = () => {
      if (document.visibilityState === "visible") refreshRitual();
    };
    document.addEventListener("visibilitychange", onVis);
    window.addEventListener("focus", refreshRitual);
    return () => {
      document.removeEventListener("visibilitychange", onVis);
      window.removeEventListener("focus", refreshRitual);
    };
  }, [refreshRitual]);

  useEffect(() => {
    if (!me) return;
    let cancelled = false;
    hasPushSubscription().then((v) => !cancelled && setPushOn(v));
    // eslint-disable-next-line react-hooks/set-state-in-effect -- reading saved local preferences after mount
    setHapticsOn(hapticsEnabled());
    setThemePrefState(getThemePref());

    Promise.all([
      supabase
        .from("progress")
        .select("book_id,finished_at")
        .eq("reader_id", me.id)
        .not("finished_at", "is", null)
        .order("finished_at", { ascending: false }),
      supabase.from("reading_days").select("pages").eq("reader_id", me.id),
      supabase.from("annotations").select("id", { count: "exact", head: true }).eq("reader_id", me.id),
      loadVocabWords({ readerId: me.id }).catch(() => []),
    ])
      .then(async ([finRes, daysRes, hlRes, words]) => {
        if (cancelled) return;
        const finRows = (finRes.data ?? []) as Array<{ book_id: string; finished_at: string }>;
        const pages = ((daysRes.data ?? []) as Array<{ pages: number }>).reduce(
          (sum, r) => sum + (r.pages ?? 0),
          0,
        );
        setStats({
          finished: finRows.length,
          pages,
          highlights: hlRes.count ?? 0,
          words: words.length,
        });

        const ids = finRows.map((r) => r.book_id).slice(0, 12);
        if (!ids.length) {
          setFinishedBooks([]);
          return;
        }
        const { data: bookRows } = await supabase
          .from("books")
          .select("id,title,author,cover_path")
          .in("id", ids);
        if (cancelled || !bookRows) return;
        const byId = new Map((bookRows as FinishedBook[]).map((b) => [b.id, b]));
        let cachedCovers: Record<string, string> = {};
        try {
          cachedCovers = JSON.parse(localStorage.getItem("lemon-covers") ?? "{}") as Record<string, string>;
        } catch {}
        const ordered = ids
          .map((id) => byId.get(id))
          .filter((b): b is FinishedBook => !!b)
          .map((b) => ({ ...b, cover: b.cover_path ? cachedCovers[b.cover_path] : undefined }));
        setFinishedBooks(ordered);

        const missingPaths = ordered
          .filter((b) => b.cover_path && !b.cover)
          .map((b) => b.cover_path!);
        if (missingPaths.length && !isOffline()) {
          const { data: signed } = await supabase.storage.from(BUCKET).createSignedUrls(missingPaths, 3600);
          if (signed?.length && !cancelled) {
            const urlMap = new Map<string, string>();
            for (const s of signed) {
              if (s.path && s.signedUrl) urlMap.set(s.path, s.signedUrl);
            }
            setFinishedBooks((prev) =>
              prev.map((b) => (b.cover_path && urlMap.has(b.cover_path) ? { ...b, cover: urlMap.get(b.cover_path) } : b)),
            );
          }
        }
      })
      .catch(() => {});

    return () => {
      cancelled = true;
    };
  }, [me]);

  if (!ready || !me) return notMember ? <NotMember /> : <Splash />;

  const needsInstall = isIOS() && !isStandalone();
  const ritual = computeRitualProgress(goal, today, dayPeriodWord());

  const changeGoal = (next: RitualGoal) => {
    saveRitualGoal(next);
    setGoal(next);
  };

  const subtitle = partner
    ? `Reading with ${partner.name}`
    : streak && streak.current > 0
      ? `${streak.current}-day reading streak`
      : "Your reading space";

  return (
    <main className="mx-auto min-h-dvh max-w-2xl px-5 pt-[calc(env(safe-area-inset-top)+20px)] pb-[calc(env(safe-area-inset-bottom)+104px)]">
      {offline && (
        <p className="mb-3 flex items-center justify-center gap-1.5 text-xs font-medium text-muted" role="status">
          <CloudOffIcon className="size-3.5" /> Offline
        </p>
      )}

      {/* Identity header */}
      <section className="flex flex-col items-center pt-3 text-center">
        <BotHead
          color={me.color}
          size={72}
          mood={streak?.meToday ? "happy" : "idle"}
          bob={!!streak?.meToday}
          label={me.name}
        />
        <h1 className="mt-2 font-serif text-2xl font-semibold leading-tight">{me.name}</h1>
        <p className="mt-1 text-xs text-muted">{subtitle}</p>
      </section>

      {/* Personal reading stats */}
      <section className="mt-6 grid grid-cols-2 gap-2.5 sm:grid-cols-4" aria-label="Your reading stats">
        {(
          [
            { label: "Books finished", value: stats?.finished, href: "/reading" },
            { label: "Pages turned", value: stats?.pages, href: null },
            { label: "Highlights", value: stats?.highlights, href: "/notes?tab=highlights" },
            { label: "Words saved", value: stats?.words, href: "/notes?tab=words" },
          ] as const
        ).map(({ label, value, href }) => {
          const inner = (
            <>
              <p className="truncate font-serif text-2xl leading-tight font-semibold tabular-nums">
                {value === undefined ? "–" : value.toLocaleString()}
              </p>
              <p className="mt-1 truncate text-xs text-muted">{label}</p>
            </>
          );
          return href ? (
            <Link
              key={label}
              href={href}
              onClick={() => haptic("tick")}
              className="min-w-0 rounded-3xl bg-paper px-3.5 py-4 text-center ring-1 ring-ink/5 transition-transform duration-150 active:scale-[0.97]"
            >
              {inner}
            </Link>
          ) : (
            <div
              key={label}
              className="min-w-0 rounded-3xl bg-paper px-3.5 py-4 text-center ring-1 ring-ink/5"
            >
              {inner}
            </div>
          );
        })}
      </section>

      {/* Finished books trophy shelf */}
      {finishedBooks.length > 0 && (
        <section className="mt-4 rounded-3xl bg-paper p-4 ring-1 ring-ink/5">
          <div className="flex items-center justify-between gap-2">
            <p className="font-serif text-[16px] font-semibold">Finished books</p>
            <span className="text-xs text-muted tabular-nums">{finishedBooks.length}</span>
          </div>
          <div className="-mx-1 mt-3 flex gap-3 overflow-x-auto px-1 pb-1">
            {finishedBooks.map((b) => (
              <Link
                key={b.id}
                href={`/book?b=${b.id}`}
                onClick={() => haptic("tick")}
                className="group w-[74px] shrink-0 transition-transform duration-150 active:scale-95"
              >
                {b.cover ? (
                  <img
                    src={b.cover}
                    alt={b.title}
                    width={74}
                    height={110}
                    className="h-[110px] w-[74px] rounded-xl bg-ink/5 object-cover ring-1 ring-ink/8"
                  />
                ) : (
                  <div className="flex h-[110px] w-[74px] items-end rounded-xl bg-gradient-to-br from-lemon to-lemon-deep p-2">
                    <span className="line-clamp-3 font-serif text-[10px] leading-tight font-semibold text-on-lemon">
                      {b.title}
                    </span>
                  </div>
                )}
                <p className="mt-1.5 line-clamp-1 text-[11px] font-medium text-muted group-hover:text-ink">
                  {b.title}
                </p>
              </Link>
            ))}
          </div>
        </section>
      )}

      {/* Daily reading rhythm */}
      <section className="mt-4 rounded-3xl bg-paper p-4 ring-1 ring-ink/5">
        <div className="flex items-center gap-3">
          <RitualRing fraction={ritual.fraction} done={ritual.done} size={36} strokeWidth={3.5} />
          <div className="min-w-0 flex-1">
            <p className="font-serif text-[16px] font-semibold leading-snug">Daily reading rhythm</p>
            <p className="mt-0.5 truncate text-xs text-muted tabular-nums">{ritual.label}</p>
          </div>
        </div>
        <div className="mt-3.5">
          <RitualPicker goal={goal} onChange={changeGoal} compact />
        </div>
      </section>

      {/* Preferences */}
      <section className="mt-4 space-y-3 rounded-3xl bg-paper p-4 ring-1 ring-ink/5">
        <p className="px-1 text-xs font-medium tracking-wide text-muted uppercase">Preferences</p>

        <div>
          <p className="mb-1.5 px-1 text-xs font-medium text-muted">Appearance</p>
          <div
            className="grid grid-cols-3 gap-1 rounded-2xl bg-ink/5 p-1 text-sm font-medium"
            role="radiogroup"
            aria-label="Appearance"
          >
            {(
              [
                ["system", "Auto"],
                ["light", "Light"],
                ["dark", "Dark"],
              ] as const
            ).map(([pref, label]) => (
              <button
                key={pref}
                type="button"
                role="radio"
                aria-checked={themePref === pref}
                onClick={() => {
                  haptic("tick");
                  setThemePref(pref);
                  setThemePrefState(pref);
                }}
                className={`rounded-xl py-2.5 transition-[color,background-color,transform] duration-150 ease-out active:scale-[0.97] ${
                  themePref === pref ? "bg-paper text-ink ring-1 ring-ink/5" : "text-muted hover:text-ink"
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        <label className="flex w-full items-center justify-between rounded-2xl bg-ink/5 px-4 py-3.5 font-medium">
          <span>Haptics</span>
          <input
            type="checkbox"
            // iPhone shows a native switch (and plays its own haptic when flipped)
            {...{ switch: "" }}
            checked={hapticsOn}
            onChange={(e) => {
              setHapticsEnabled(e.target.checked);
              setHapticsOn(e.target.checked);
              if (e.target.checked) haptic("tap");
            }}
            className="size-5 accent-[#E0AD00]"
          />
        </label>

        <div>
          {needsInstall ? (
            <p className="rounded-2xl bg-lemon/25 px-4 py-3.5 text-sm">
              For notifications: <b>Share → Add to Home Screen</b>
            </p>
          ) : !pushSupported() ? (
            <p className="px-1 text-xs text-muted">Notifications not supported on this browser</p>
          ) : pushOn === null ? (
            <div className="h-[52px] animate-pulse rounded-2xl bg-ink/5" />
          ) : pushOn ? (
            <p className="rounded-2xl bg-leaf/10 px-4 py-3.5 text-sm font-medium text-leaf">Notifications on ✓</p>
          ) : (
            <button
              type="button"
              className="w-full rounded-2xl bg-lemon px-4 py-3.5 font-semibold text-on-lemon transition-[transform,filter] duration-150 ease-out hover:brightness-[0.97] active:scale-[0.98]"
              onClick={async () => {
                try {
                  await enablePush(me.id);
                  setPushOn(true);
                  toast("Notifications on");
                } catch (e) {
                  toast((e as Error).message);
                }
              }}
            >
              Turn on notifications
            </button>
          )}
        </div>
      </section>

      {/* Account */}
      <section className="mt-4">
        <button
          type="button"
          className="flex w-full items-center justify-center gap-2 rounded-3xl bg-paper px-4 py-3.5 text-sm font-medium text-muted ring-1 ring-ink/5 transition-[color,transform] duration-150 ease-out hover:text-ink active:scale-[0.98]"
          onClick={() => supabase.auth.signOut()}
        >
          <LogOutIcon className="size-4" />
          Sign out
        </button>
      </section>

      <AppNav active="profile" />
    </main>
  );
}
