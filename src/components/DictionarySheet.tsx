"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import {
  ArrowLeftIcon,
  BookAIcon,
  BookmarkCheckIcon,
  BookmarkPlusIcon,
  ExternalLinkIcon,
  SparklesIcon,
  Trash2Icon,
  Volume2Icon,
} from "lucide-react";
import {
  cycleVocabStatus,
  lookupWord,
  normalizeWord,
  pronounceWord,
  VOCAB_STATUS_META,
  type DictionaryEntry,
} from "@/lib/dictionary";
import { deleteVocabWord, findLocalVocabWord, stashVocabWord, updateVocabWord } from "@/lib/vocabStore";
import { haptic } from "@/lib/haptics";
import type { VocabWord } from "@/lib/types";
import { Sheet } from "@/components/Sheet";

export type DictionaryTarget = {
  word: string;
  context?: string | null;
  bookId?: string | null;
  paperId?: string | null;
  cfi?: string | null;
  page?: number | null;
};

type LookupState =
  | { status: "idle" }
  | { status: "loading"; word: string }
  | { status: "ready"; entry: DictionaryEntry }
  | { status: "missing"; word: string; reason: "not_found" | "offline" | "error" };

export function DictionarySheet({
  target,
  readerId,
  tone = "light",
  onClose,
  onStashed,
  onRemoved,
  onToast,
}: {
  target: DictionaryTarget | null;
  readerId: string;
  tone?: "light" | "dark";
  onClose: () => void;
  onStashed?: (word: VocabWord) => void;
  onRemoved?: (id: string) => void;
  onToast?: (message: string) => void;
}) {
  return (
    <Sheet open={!!target} onClose={onClose} tone={tone} title={undefined}>
      {target && (
        <DictionarySheetBody
          key={`${target.word}:${target.bookId ?? ""}:${target.paperId ?? ""}`}
          target={target}
          readerId={readerId}
          tone={tone}
          onStashed={onStashed}
          onRemoved={onRemoved}
          onToast={onToast}
        />
      )}
    </Sheet>
  );
}

function DictionarySheetBody({
  target,
  readerId,
  tone,
  onStashed,
  onRemoved,
  onToast,
}: {
  target: DictionaryTarget;
  readerId: string;
  tone: "light" | "dark";
  onStashed?: (word: VocabWord) => void;
  onRemoved?: (id: string) => void;
  onToast?: (message: string) => void;
}) {
  const [history, setHistory] = useState<string[]>([target.word]);
  const activeWord = history[history.length - 1];
  const isRootWord = history.length === 1;

  return (
    <DictionaryWordView
      key={activeWord}
      activeWord={activeWord}
      previousWord={history.length > 1 ? history[history.length - 2] : null}
      isRootWord={isRootWord}
      target={target}
      readerId={readerId}
      tone={tone}
      onBack={() => {
        haptic("tick");
        setHistory((prev) => prev.slice(0, -1));
      }}
      onNavigate={(word) => {
        const clean = normalizeWord(word);
        if (!clean || clean === normalizeWord(activeWord)) return;
        haptic("tick");
        setHistory((prev) => [...prev, clean]);
      }}
      onStashed={onStashed}
      onRemoved={onRemoved}
      onToast={onToast}
    />
  );
}

function DictionaryWordView({
  activeWord,
  previousWord,
  isRootWord,
  target,
  readerId,
  tone,
  onBack,
  onNavigate,
  onStashed,
  onRemoved,
  onToast,
}: {
  activeWord: string;
  previousWord: string | null;
  isRootWord: boolean;
  target: DictionaryTarget;
  readerId: string;
  tone: "light" | "dark";
  onBack: () => void;
  onNavigate: (word: string) => void;
  onStashed?: (word: VocabWord) => void;
  onRemoved?: (id: string) => void;
  onToast?: (message: string) => void;
}) {
  const [state, setState] = useState<LookupState>({ status: "loading", word: activeWord });
  const [stashed, setStashed] = useState<VocabWord | null>(() => findLocalVocabWord(activeWord, readerId));
  const [saving, setSaving] = useState(false);
  const [personalNote, setPersonalNote] = useState<string>(() => findLocalVocabWord(activeWord, readerId)?.note ?? "");
  const [customDef, setCustomDef] = useState("");
  const [showNoteInput, setShowNoteInput] = useState(false);

  useEffect(() => {
    const ctrl = new AbortController();

    lookupWord(activeWord, ctrl.signal)
      .then((res) => {
        if (ctrl.signal.aborted) return;
        if (res.ok) {
          setState({ status: "ready", entry: res.entry });
        } else {
          setState({ status: "missing", word: res.word, reason: res.reason });
        }
      })
      .catch(() => {
        /* aborted */
      });

    return () => ctrl.abort();
  }, [activeWord]);

  const entry = state.status === "ready" ? state.entry : null;
  const primaryMeaning = entry?.meanings[0];
  const primaryDef = primaryMeaning?.definitions[0];
  const displayWord = entry?.word ?? (normalizeWord(activeWord) || activeWord);
  const dark = tone === "dark";

  const handleStash = async () => {
    const definition = primaryDef?.definition ?? customDef.trim();
    if (!definition) {
      onToast?.("Add a short meaning to stash this word");
      return;
    }
    setSaving(true);
    haptic("success");
    try {
      const saved = await stashVocabWord({
        reader_id: readerId,
        word: displayWord,
        phonetic: entry?.phonetic ?? null,
        part_of_speech: primaryMeaning?.partOfSpeech ?? null,
        definition,
        example: primaryDef?.example ?? null,
        context: isRootWord ? target.context ?? null : null,
        audio_url: entry?.audioUrl ?? null,
        book_id: isRootWord ? target.bookId ?? null : null,
        paper_id: isRootWord ? target.paperId ?? null : null,
        cfi: isRootWord ? target.cfi ?? null : null,
        page: isRootWord ? target.page ?? null : null,
        note: personalNote.trim() || null,
      });
      setStashed(saved);
      onStashed?.(saved);
      onToast?.(`Stashed “${saved.word}” to learn`);
    } finally {
      setSaving(false);
    }
  };

  const handleCycleStatus = async () => {
    if (!stashed) return;
    haptic("tick");
    const next = cycleVocabStatus(stashed.status);
    const updated = await updateVocabWord(stashed.id, { status: next });
    setStashed(updated);
    onStashed?.(updated);
    onToast?.(`Marked as ${VOCAB_STATUS_META[next].label}`);
  };

  const handleRemove = async () => {
    if (!stashed) return;
    haptic("tap");
    const removedId = stashed.id;
    await deleteVocabWord(removedId);
    setStashed(null);
    setPersonalNote("");
    onRemoved?.(removedId);
    onToast?.("Removed from learned words");
  };

  const handleSaveNote = async () => {
    if (!stashed) return;
    haptic("tick");
    const updated = await updateVocabWord(stashed.id, { note: personalNote.trim() || null });
    setStashed(updated);
    onStashed?.(updated);
    setShowNoteInput(false);
    onToast?.("Saved note");
  };

  return (
    <div className="space-y-4">
      {/* Header row */}
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          {previousWord && (
            <button
              type="button"
              onClick={onBack}
              className="mb-1 inline-flex items-center gap-1 text-xs font-medium opacity-65 hover:opacity-100"
            >
              <ArrowLeftIcon className="size-3.5" /> Back to “{previousWord}”
            </button>
          )}
          <div className="flex flex-wrap items-baseline gap-2">
            <h3 className="font-serif text-2xl font-semibold leading-tight break-words [overflow-wrap:anywhere]">
              {displayWord}
            </h3>
            {entry?.phonetic && (
              <span className="font-mono text-xs opacity-60">{entry.phonetic}</span>
            )}
          </div>
          {entry && (
            <p className="mt-0.5 flex items-center gap-1.5 text-[11px] opacity-55">
              <BookAIcon className="size-3" />
              {entry.source === "dictionaryapi" ? "Dictionary" : "Wiktionary"}
            </p>
          )}
        </div>

        {/* Pronounce button */}
        <button
          type="button"
          onClick={() => {
            haptic("tick");
            pronounceWord(displayWord, entry?.audioUrl);
          }}
          aria-label={`Pronounce ${displayWord}`}
          title="Pronounce"
          className={`grid size-10 shrink-0 place-items-center rounded-full transition-transform active:scale-90 ${
            dark ? "bg-white/10 hover:bg-white/15" : "bg-ink/5 hover:bg-ink/10"
          }`}
        >
          <Volume2Icon className="size-4.5" />
        </button>
      </div>

      {/* Stash / Mastery bar */}
      {stashed ? (
        <div
          className={`flex flex-wrap items-center justify-between gap-2 rounded-2xl px-3.5 py-2.5 ${
            dark ? "bg-white/8" : "bg-lemon/15"
          }`}
        >
          <div className="flex items-center gap-2">
            <BookmarkCheckIcon className="size-4 text-lemon-deep" />
            <span className="text-xs font-semibold">Stashed</span>
            <button
              type="button"
              onClick={handleCycleStatus}
              className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] font-semibold transition-transform active:scale-95"
              style={{
                background: VOCAB_STATUS_META[stashed.status].badgeBg,
                color: dark ? "#f5e9c8" : VOCAB_STATUS_META[stashed.status].badgeText,
              }}
              title="Tap to update mastery"
            >
              <span className="size-1.5 rounded-full" style={{ background: VOCAB_STATUS_META[stashed.status].dot }} />
              {VOCAB_STATUS_META[stashed.status].label}
            </button>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setShowNoteInput((v) => !v)}
              className="rounded-full px-2.5 py-1 text-[11px] font-semibold opacity-75 hover:opacity-100"
            >
              {stashed.note ? "Edit note" : "+ Note"}
            </button>
            <Link
              href="/notes?tab=words"
              className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-semibold opacity-75 hover:opacity-100"
            >
              Wordbook <ExternalLinkIcon className="size-3" />
            </Link>
            <button
              type="button"
              onClick={handleRemove}
              aria-label="Remove from learned words"
              className="grid size-7 place-items-center rounded-full opacity-60 hover:bg-red-500/15 hover:text-red-500 hover:opacity-100"
            >
              <Trash2Icon className="size-3.5" />
            </button>
          </div>
        </div>
      ) : (
        entry && (
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={saving}
              onClick={handleStash}
              className="flex h-10 flex-1 items-center justify-center gap-1.5 rounded-full bg-lemon px-4 text-xs font-semibold text-on-lemon transition-[transform,filter] duration-150 hover:brightness-[0.97] active:scale-[0.98] disabled:opacity-50"
            >
              <BookmarkPlusIcon className="size-4" />
              {saving ? "Stashing…" : "Stash as new learn word"}
            </button>
            <button
              type="button"
              onClick={() => setShowNoteInput((v) => !v)}
              className={`h-10 rounded-full px-3.5 text-xs font-semibold transition-transform active:scale-95 ${
                dark ? "bg-white/10" : "bg-ink/6"
              }`}
            >
              + Note
            </button>
          </div>
        )
      )}

      {/* Optional personal note box */}
      {showNoteInput && (
        <div className="flex items-center gap-2">
          <input
            value={personalNote}
            onChange={(e) => setPersonalNote(e.target.value)}
            placeholder="Memory tip or translation…"
            className={`min-w-0 flex-1 rounded-2xl border px-3 py-2 text-xs outline-none ${
              dark
                ? "border-white/15 bg-white/5 focus:border-lemon"
                : "border-ink/12 bg-paper focus:border-lemon-deep"
            }`}
          />
          {stashed && (
            <button
              type="button"
              onClick={handleSaveNote}
              className="rounded-full bg-lemon px-3.5 py-2 text-xs font-semibold text-on-lemon active:scale-95"
            >
              Save
            </button>
          )}
        </div>
      )}

      {/* Context snippet from the book/article */}
      {isRootWord && target.context && (
        <p
          className={`rounded-2xl border-l-3 px-3 py-2 font-serif text-[13px] italic leading-relaxed opacity-80 ${
            dark ? "border-lemon/60 bg-white/5" : "border-lemon-deep/70 bg-ink/[0.03]"
          }`}
        >
          “{target.context}”
        </p>
      )}

      {/* Lookup body */}
      {state.status === "loading" && (
        <div className="space-y-3 py-2">
          <div className="h-4 w-20 animate-pulse rounded-full bg-current opacity-15" />
          <div className="h-12 w-full animate-pulse rounded-2xl bg-current opacity-10" />
          <div className="h-10 w-5/6 animate-pulse rounded-2xl bg-current opacity-10" />
        </div>
      )}

      {state.status === "missing" && (
        <div
          className={`rounded-2xl border border-dashed p-4 ${
            dark ? "border-white/15 bg-white/[0.03]" : "border-ink/15 bg-ink/[0.02]"
          }`}
        >
          <p className="text-sm font-medium">
            {state.reason === "offline"
              ? "You’re offline — couldn’t fetch a dictionary entry."
              : `No dictionary entry found for “${state.word}”.`}
          </p>
          <p className="mt-1 text-xs opacity-65">
            You can still stash it to your learned words with your own meaning:
          </p>
          <textarea
            value={customDef}
            onChange={(e) => setCustomDef(e.target.value)}
            rows={2}
            placeholder="Write a quick definition or translation…"
            className={`mt-2.5 w-full resize-none rounded-xl border px-3 py-2 text-xs outline-none ${
              dark
                ? "border-white/15 bg-white/5 focus:border-lemon"
                : "border-ink/12 bg-paper focus:border-lemon-deep"
            }`}
          />
          <button
            type="button"
            disabled={!customDef.trim() || saving}
            onClick={handleStash}
            className="mt-2.5 inline-flex h-9 items-center gap-1.5 rounded-full bg-lemon px-4 text-xs font-semibold text-on-lemon active:scale-95 disabled:opacity-45"
          >
            <SparklesIcon className="size-3.5" /> Stash custom word
          </button>
        </div>
      )}

      {entry && (
        <div className="space-y-4 pb-1">
          {entry.meanings.map((m, idx) => (
            <div key={`${m.partOfSpeech}-${idx}`} className="space-y-2">
              <span
                className={`inline-block rounded-full px-2.5 py-0.5 text-[11px] font-semibold tracking-wide lowercase ${
                  dark ? "bg-white/10 text-lemon" : "bg-lemon/25 text-ink"
                }`}
              >
                {m.partOfSpeech}
              </span>
              <ol className="space-y-2.5 pl-4 text-sm leading-relaxed">
                {m.definitions.slice(0, 4).map((d, dIdx) => (
                  <li key={dIdx} className="list-decimal marker:text-xs marker:opacity-45">
                    <p>{d.definition}</p>
                    {d.example && (
                      <p className="mt-0.5 font-serif text-[13px] italic opacity-65">“{d.example}”</p>
                    )}
                  </li>
                ))}
              </ol>

              {m.synonyms && m.synonyms.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5 pt-1">
                  <span className="text-[11px] font-medium opacity-55">Similar:</span>
                  {m.synonyms.slice(0, 6).map((syn) => (
                    <button
                      key={syn}
                      type="button"
                      onClick={() => onNavigate(syn)}
                      className={`rounded-full px-2.5 py-0.5 text-[11px] font-medium transition-transform active:scale-95 ${
                        dark ? "bg-white/10 hover:bg-white/15" : "bg-ink/6 hover:bg-ink/10"
                      }`}
                    >
                      {syn}
                    </button>
                  ))}
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
