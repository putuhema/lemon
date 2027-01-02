"use client";

import { useState } from "react";
import {
  BookAIcon,
  CopyIcon,
  HeadphonesIcon,
  HighlighterIcon,
  ImageIcon,
  PenLineIcon,
  PenToolIcon,
  StickyNoteIcon,
  StrikethroughIcon,
  Trash2Icon,
  TypeIcon,
  UnderlineIcon,
  WavesIcon,
} from "lucide-react";
import { supabase } from "@/lib/supabase";
import { isOffline } from "@/lib/offline";
import { haptic } from "@/lib/haptics";
import { timeAgo } from "@/lib/format";
import {
  HIGHLIGHT_STYLES,
  HIGHLIGHT_SWATCHES,
  QUICK_TAGS,
  resolveHighlightColor,
  resolveHighlightStyle,
} from "@/lib/notetaking";
import { updateAnnotationResilient } from "@/lib/notesStore";
import type { Annotation, HighlightStyle, InkStroke, Reply } from "@/lib/types";
import { BotHead } from "@/components/BotHead";
import { ConfirmButton } from "@/components/ConfirmButton";
import { DoodlePad, DoodleSvg } from "@/components/DoodleCanvas";
import { Sheet } from "@/components/Sheet";

/** Quick reactions on a highlight, in books and journals. */
export const EMOJI = ["💛", "😂", "😭", "🥹", "🔥", "😮"];

/** What a note thread needs from a highlight (a book's or a paper's; both live in "annotations"). */
type NoteLike = Pick<
  Annotation,
  "id" | "reader_id" | "quote" | "note" | "emoji" | "color" | "style" | "tags" | "doodle" | "created_at"
>;

export type NoteDraftResult = {
  note?: string;
  emoji?: string;
  color: string;
  style: HighlightStyle;
  tags?: string[];
  doodle?: InkStroke[];
};

function StyleIcon({ style, className = "size-3.5" }: { style: HighlightStyle; className?: string }) {
  if (style === "underline") return <UnderlineIcon className={className} />;
  if (style === "squiggly") return <WavesIcon className={className} />;
  if (style === "strikethrough") return <StrikethroughIcon className={className} />;
  return <HighlighterIcon className={className} />;
}

/**
 * Floating bottom action bar when text is selected in a book, PDF, or article.
 * Combines Apple Books color & style swatches, quick reactions, Note, Sticky, and Copy.
 */
export function HighlightActionBar({
  color,
  style,
  onColorChange,
  onStyleChange,
  onHighlight,
  onEmoji,
  onNote,
  onSticky,
  onCopy,
  onDefine,
  onListen,
  className = "",
  inlineStyle,
}: {
  color: string;
  style: HighlightStyle;
  onColorChange: (hex: string) => void;
  onStyleChange: (s: HighlightStyle) => void;
  onHighlight: () => void;
  onEmoji: (emoji: string) => void;
  onNote: () => void;
  onSticky: () => void;
  onCopy: () => void;
  onDefine?: () => void;
  onListen?: () => void;
  className?: string;
  inlineStyle?: React.CSSProperties;
}) {
  return (
    <div
      className={`sheet-in inset-x-3 z-30 mx-auto max-w-md rounded-[28px] p-2.5 ${className}`}
      style={{ bottom: "calc(env(safe-area-inset-bottom) + 12px)", ...inlineStyle }}
      onPointerDown={(e) => e.preventDefault()}
    >
      {/* Color swatches + highlight style switcher */}
      <div className="mb-1.5 flex items-center justify-between gap-2 px-1.5 pt-0.5">
        <div className="flex items-center gap-2">
          {HIGHLIGHT_SWATCHES.map((s) => (
            <button
              key={s.id}
              type="button"
              aria-label={`${s.label} highlight`}
              aria-pressed={color === s.hex}
              onClick={() => {
                haptic("tick");
                onColorChange(s.hex);
              }}
              className="size-6 rounded-full transition-transform duration-150 active:scale-90"
              style={{
                background: s.hex,
                boxShadow:
                  color === s.hex
                    ? "0 0 0 2px var(--paper), 0 0 0 3.5px #E0AD00"
                    : "inset 0 0 0 1px rgba(127,127,127,0.28)",
              }}
            />
          ))}
        </div>

        <div className="flex items-center gap-0.5 rounded-full p-0.5" style={{ background: "rgba(127,127,127,0.12)" }}>
          {HIGHLIGHT_STYLES.map((st) => (
            <button
              key={st.id}
              type="button"
              aria-label={st.label}
              title={st.label}
              aria-pressed={style === st.id}
              onClick={() => {
                haptic("tick");
                onStyleChange(st.id);
              }}
              className={`grid size-7 place-items-center rounded-full transition-[background-color,transform] duration-150 active:scale-90 ${
                style === st.id ? "bg-lemon text-on-lemon" : "opacity-65 hover:opacity-100"
              }`}
            >
              <StyleIcon style={st.id} />
            </button>
          ))}
        </div>
      </div>

      {/* Quick emoji reactions */}
      <div className="flex justify-between px-1">
        {EMOJI.map((e) => (
          <button
            key={e}
            type="button"
            onClick={() => onEmoji(e)}
            className="grid size-10 place-items-center rounded-full text-xl transition-transform active:scale-90"
          >
            {e}
          </button>
        ))}
      </div>

      {/* Primary actions */}
      <div className="mt-1.5 flex flex-wrap gap-1.5 text-xs font-semibold">
        <button
          type="button"
          onClick={onHighlight}
          className="flex h-10 min-w-[68px] flex-1 items-center justify-center gap-1 rounded-full px-2.5 transition-transform duration-150 ease-out active:scale-[0.97]"
          style={{ background: color + "55" }}
        >
          <StyleIcon style={style} className="size-3.5" /> Mark
        </button>
        <button
          type="button"
          onClick={onNote}
          className="flex h-10 min-w-[68px] flex-1 items-center justify-center gap-1 rounded-full bg-lemon px-2.5 text-on-lemon transition-[transform,filter] duration-150 ease-out hover:brightness-[0.97] active:scale-[0.97]"
        >
          <PenLineIcon className="size-3.5" /> Note
        </button>
        {onListen && (
          <button
            type="button"
            onClick={onListen}
            className="flex h-10 min-w-[68px] flex-1 items-center justify-center gap-1 rounded-full px-2.5 transition-transform duration-150 ease-out active:scale-[0.97]"
            style={{ background: "rgba(139, 181, 101, 0.28)" }}
            title="Start listening from here"
          >
            <HeadphonesIcon className="size-3.5" /> Listen
          </button>
        )}
        {onDefine && (
          <button
            type="button"
            onClick={onDefine}
            className="flex h-10 min-w-[68px] flex-1 items-center justify-center gap-1 rounded-full px-2.5 transition-transform duration-150 ease-out active:scale-[0.97]"
            style={{ background: "rgba(124, 184, 240, 0.28)" }}
          >
            <BookAIcon className="size-3.5" /> Define
          </button>
        )}
        <button
          type="button"
          onClick={onSticky}
          className="flex h-10 min-w-[68px] flex-1 items-center justify-center gap-1 rounded-full px-2.5 transition-transform duration-150 ease-out active:scale-[0.97]"
          style={{ background: "rgba(245, 203, 46, 0.25)" }}
        >
          <StickyNoteIcon className="size-3.5" /> Sticky
        </button>
        <button
          type="button"
          onClick={onCopy}
          className="flex h-10 min-w-[68px] flex-1 items-center justify-center gap-1 rounded-full px-2.5 transition-transform duration-150 ease-out active:scale-[0.97]"
          style={{ background: "rgba(127,127,127,.14)" }}
        >
          <CopyIcon className="size-3.5" /> Copy
        </button>
      </div>
    </div>
  );
}

export function NoteComposer({
  open,
  quote,
  initialColor = HIGHLIGHT_SWATCHES[0].hex,
  initialStyle = "highlight",
  tone = "light",
  onCancel,
  onSave,
}: {
  open: boolean;
  quote: string;
  initialColor?: string;
  initialStyle?: HighlightStyle;
  tone?: "light" | "dark";
  onCancel: () => void;
  onSave: (draft: NoteDraftResult) => void;
}) {
  return (
    <Sheet open={open} tone={tone} onClose={onCancel} title="Note">
      {open && (
        <NoteComposerBody
          key={`${quote.slice(0, 24)}:${initialColor}:${initialStyle}`}
          quote={quote}
          initialColor={initialColor}
          initialStyle={initialStyle}
          tone={tone}
          onSave={onSave}
        />
      )}
    </Sheet>
  );
}

function NoteComposerBody({
  quote,
  initialColor,
  initialStyle,
  tone,
  onSave,
}: {
  quote: string;
  initialColor: string;
  initialStyle: HighlightStyle;
  tone: "light" | "dark";
  onSave: (draft: NoteDraftResult) => void;
}) {
  const [text, setText] = useState("");
  const [emoji, setEmoji] = useState<string | undefined>();
  const [color, setColor] = useState(initialColor);
  const [style, setStyle] = useState<HighlightStyle>(initialStyle);
  const [tags, setTags] = useState<string[]>([]);
  const [doodle, setDoodle] = useState<InkStroke[]>([]);
  const [mode, setMode] = useState<"write" | "doodle">("write");

  const toggleTag = (t: string) => {
    haptic("tick");
    setTags((cur) => (cur.includes(t) ? cur.filter((x) => x !== t) : [...cur, t]));
  };

  const canSave = text.trim().length > 0 || doodle.length > 0 || tags.length > 0;

  return (
    <>
      <p
        className="line-clamp-3 border-l-4 pl-3 font-serif text-[15px] italic opacity-80 break-words [overflow-wrap:anywhere]"
        style={{ borderColor: color }}
      >
        “{quote}”
      </p>

      {/* Color, style, and Write/Doodle toggle */}
      <div className="mt-3.5 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          {HIGHLIGHT_SWATCHES.map((s) => (
            <button
              key={s.id}
              type="button"
              aria-label={s.label}
              onClick={() => {
                haptic("tick");
                setColor(s.hex);
              }}
              className="size-6 rounded-full transition-transform active:scale-90"
              style={{
                background: s.hex,
                boxShadow:
                  color === s.hex
                    ? "0 0 0 2px var(--paper), 0 0 0 3.5px #E0AD00"
                    : "inset 0 0 0 1px rgba(127,127,127,0.3)",
              }}
            />
          ))}
        </div>

        <div className="flex items-center rounded-full p-0.5 text-xs font-semibold" style={{ background: "rgba(127,127,127,0.12)" }}>
          <button
            type="button"
            onClick={() => {
              haptic("tick");
              setMode("write");
            }}
            className={`flex items-center gap-1 rounded-full px-2.5 py-1 transition-colors ${mode === "write" ? "bg-lemon text-on-lemon" : "opacity-65"}`}
          >
            <TypeIcon className="size-3.5" /> Write
          </button>
          <button
            type="button"
            onClick={() => {
              haptic("tick");
              setMode("doodle");
            }}
            className={`flex items-center gap-1 rounded-full px-2.5 py-1 transition-colors ${mode === "doodle" ? "bg-lemon text-on-lemon" : "opacity-65"}`}
          >
            <PenToolIcon className="size-3.5" /> Doodle{doodle.length > 0 ? ` · ${doodle.length}` : ""}
          </button>
        </div>
      </div>

      {/* Style chips */}
      <div className="mt-2.5 flex gap-1.5">
        {HIGHLIGHT_STYLES.map((st) => (
          <button
            key={st.id}
            type="button"
            onClick={() => {
              haptic("tick");
              setStyle(st.id);
            }}
            className={`flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-medium transition-colors ${
              style === st.id ? "bg-lemon/45 font-semibold" : "opacity-65 hover:opacity-100"
            }`}
            style={{ background: style === st.id ? undefined : "rgba(127,127,127,0.1)" }}
          >
            <StyleIcon style={st.id} className="size-3" /> {st.label}
          </button>
        ))}
      </div>

      {mode === "write" ? (
        <textarea
          autoFocus
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="Write a note, question, or thought…"
          rows={3}
          className="mt-3 w-full resize-none rounded-2xl border border-current/15 bg-white/60 p-3 outline-none focus:border-lemon-deep dark:bg-black/20"
        />
      ) : (
        <div className="mt-3">
          <DoodlePad strokes={doodle} onChange={setDoodle} dark={tone === "dark"} height={180} />
        </div>
      )}

      {/* Quick tags */}
      <div className="mt-2.5 flex flex-wrap gap-1.5">
        {QUICK_TAGS.map((t) => {
          const on = tags.includes(t);
          return (
            <button
              key={t}
              type="button"
              onClick={() => toggleTag(t)}
              className={`rounded-full px-2.5 py-1 text-[11.5px] font-medium transition-[background-color,transform] duration-150 active:scale-95 ${
                on ? "bg-lemon text-on-lemon" : "opacity-70 hover:opacity-100"
              }`}
              style={{ background: on ? undefined : "rgba(127,127,127,0.12)" }}
            >
              #{t}
            </button>
          );
        })}
      </div>

      {/* Reactions */}
      <div className="mt-2 flex gap-1">
        {EMOJI.map((e) => (
          <button
            key={e}
            type="button"
            onClick={() => setEmoji(emoji === e ? undefined : e)}
            className={`grid size-10 place-items-center rounded-full text-xl transition-[transform,background-color] duration-150 ease-out active:scale-90 ${emoji === e ? "bg-lemon/50" : "hover:bg-ink/5"}`}
          >
            {e}
          </button>
        ))}
      </div>

      <button
        type="button"
        disabled={!canSave}
        onClick={() => {
          onSave({
            note: text.trim() || undefined,
            emoji,
            color,
            style,
            tags: tags.length ? tags : undefined,
            doodle: doodle.length ? doodle : undefined,
          });
        }}
        className="mt-4 w-full rounded-2xl bg-lemon py-3.5 font-semibold text-on-lemon transition-[transform,filter,opacity] duration-150 ease-out hover:brightness-[0.97] active:scale-[0.98] disabled:opacity-50"
      >
        Save note
      </button>
    </>
  );
}

export function AnnotationThread<T extends NoteLike>({
  list,
  replies,
  meId,
  colorOf,
  nameOf,
  dark = false,
  onDeleted,
  onReply,
  onUpdated,
  onError,
  onCard,
}: {
  list: T[];
  replies: Reply[];
  meId: string;
  colorOf: (id: string) => string;
  nameOf: (id: string) => string;
  dark?: boolean;
  onDeleted: (id: string) => void;
  onReply: (r: Reply) => void;
  onUpdated: (a: T) => void;
  onError: (message: string) => void;
  onCard: (a: T) => void;
}) {
  const [text, setText] = useState("");
  const [editing, setEditing] = useState<string | null>(null);
  const [editText, setEditText] = useState("");
  const [doodling, setDoodling] = useState<string | null>(null);
  const [editDoodle, setEditDoodle] = useState<InkStroke[]>([]);
  const first = list[0];
  const firstColor = resolveHighlightColor(first.color, colorOf(first.reader_id));

  const patchAnn = async (a: T, basePatch: Record<string, unknown>, extraPatch: { color?: string | null; style?: HighlightStyle | null; tags?: string[] | null; doodle?: InkStroke[] | null }) => {
    const { data, error } = await updateAnnotationResilient<T>(a.id, basePatch, extraPatch, a);
    if (error || !data) {
      onError(isOffline() ? "You’re offline" : "Couldn’t update");
      return;
    }
    onUpdated(data);
  };

  return (
    <div>
      <p
        className="border-l-4 pl-3 font-serif text-[16px] italic leading-relaxed break-words [overflow-wrap:anywhere]"
        style={{ borderColor: firstColor }}
      >
        “{first.quote}”
      </p>

      <div className="mt-3 flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => onCard(first)}
          className="flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-medium transition-transform duration-150 ease-out active:scale-95"
          style={{ background: "rgba(127,127,127,.12)" }}
        >
          <ImageIcon className="size-3.5" /> Quote card
        </button>

        {/* Quick Apple Books-style color + style switcher for your own highlight */}
        {first.reader_id === meId && (
          <>
            <div className="flex items-center gap-1.5 rounded-full px-2 py-1" style={{ background: "rgba(127,127,127,.10)" }}>
              {HIGHLIGHT_SWATCHES.map((s) => (
                <button
                  key={s.id}
                  type="button"
                  aria-label={`Change to ${s.label}`}
                  onClick={() => {
                    haptic("tick");
                    patchAnn(first, {}, { color: s.hex });
                  }}
                  className="size-4.5 rounded-full transition-transform active:scale-90"
                  style={{
                    background: s.hex,
                    boxShadow: firstColor.toLowerCase() === s.hex.toLowerCase() ? "0 0 0 2px var(--paper), 0 0 0 3.5px #E0AD00" : undefined,
                  }}
                />
              ))}
            </div>
            <div className="flex items-center gap-0.5 rounded-full p-0.5" style={{ background: "rgba(127,127,127,.10)" }}>
              {HIGHLIGHT_STYLES.map((st) => {
                const active = resolveHighlightStyle(first.style) === st.id;
                return (
                  <button
                    key={st.id}
                    type="button"
                    aria-label={st.label}
                    onClick={() => {
                      haptic("tick");
                      patchAnn(first, {}, { style: st.id });
                    }}
                    className={`grid size-6 place-items-center rounded-full transition-colors ${active ? "bg-lemon text-on-lemon" : "opacity-60 hover:opacity-100"}`}
                  >
                    <StyleIcon style={st.id} className="size-3" />
                  </button>
                );
              })}
            </div>
          </>
        )}
      </div>

      <div className="mt-4 space-y-3">
        {list.map((a) => {
          const tags = a.tags ?? [];
          return (
            <div key={a.id} className="flex gap-2.5">
              <BotHead color={colorOf(a.reader_id)} size={28} mood={a.reader_id === meId ? "idle" : "love"} />
              <div className="min-w-0 flex-1">
                <p className="truncate text-xs opacity-60">
                  {nameOf(a.reader_id)} · {timeAgo(a.created_at)} {a.emoji}
                </p>

                {editing === a.id ? (
                  <div className="mt-1">
                    <textarea
                      value={editText}
                      onChange={(e) => setEditText(e.target.value)}
                      rows={2}
                      className="w-full resize-none rounded-xl border border-current/20 bg-transparent p-2 outline-none"
                    />
                    <div className="mt-1.5 flex gap-1.5">
                      <button
                        type="button"
                        className="rounded-full bg-lemon px-3 py-1 text-sm font-semibold text-on-lemon"
                        onClick={async () => {
                          await patchAnn(a, { note: editText.trim() || null }, {});
                          setEditing(null);
                        }}
                      >
                        Save
                      </button>
                      <button
                        type="button"
                        className="rounded-full px-3 py-1 text-sm opacity-65"
                        onClick={() => setEditing(null)}
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                ) : (
                  <p className="mt-0.5 break-words [overflow-wrap:anywhere]">
                    {a.note ?? <span className="opacity-50">Highlighted</span>}
                  </p>
                )}

                {/* Attached doodle sketch */}
                {doodling === a.id ? (
                  <div className="mt-2 space-y-2">
                    <DoodlePad strokes={editDoodle} onChange={setEditDoodle} dark={dark} height={170} />
                    <div className="flex gap-1.5">
                      <button
                        type="button"
                        onClick={async () => {
                          await patchAnn(a, {}, { doodle: editDoodle.length ? editDoodle : null });
                          setDoodling(null);
                        }}
                        className="rounded-full bg-lemon px-3 py-1 text-xs font-semibold text-on-lemon"
                      >
                        Save doodle
                      </button>
                      <button
                        type="button"
                        onClick={() => setDoodling(null)}
                        className="rounded-full px-3 py-1 text-xs opacity-65"
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                ) : (
                  a.doodle &&
                  a.doodle.length > 0 && (
                    <div className="mt-2 h-28 overflow-hidden rounded-xl border border-current/10 bg-white/40 dark:bg-black/20">
                      <DoodleSvg strokes={a.doodle} aspect={0.45} dark={dark} />
                    </div>
                  )
                )}

                {/* Tag pills */}
                {(tags.length > 0 || a.reader_id === meId) && editing !== a.id && doodling !== a.id && (
                  <div className="mt-2 flex flex-wrap gap-1">
                    {(a.reader_id === meId ? QUICK_TAGS : tags).map((t) => {
                      const on = tags.includes(t);
                      if (!on && a.reader_id !== meId) return null;
                      return (
                        <button
                          key={t}
                          type="button"
                          disabled={a.reader_id !== meId}
                          onClick={() => {
                            haptic("tick");
                            const next = on ? tags.filter((x) => x !== t) : [...tags, t];
                            patchAnn(a, {}, { tags: next });
                          }}
                          className={`rounded-full px-2 py-0.5 text-[11px] font-medium transition-colors ${
                            on ? "bg-lemon/40 font-semibold" : "opacity-45 hover:opacity-85"
                          }`}
                          style={{ background: on ? undefined : "rgba(127,127,127,0.1)" }}
                        >
                          #{t}
                        </button>
                      );
                    })}
                  </div>
                )}

                {a.reader_id === meId && editing !== a.id && doodling !== a.id && (
                  <div className="mt-2 flex flex-wrap gap-1.5 text-xs font-medium">
                    <button
                      type="button"
                      className="flex items-center gap-1 rounded-full px-3 py-1.5"
                      style={{ background: "rgba(127,127,127,.14)" }}
                      onClick={() => {
                        setEditing(a.id);
                        setEditText(a.note ?? "");
                      }}
                    >
                      <PenLineIcon className="size-3.5" /> {a.note ? "Edit note" : "Add note"}
                    </button>
                    <button
                      type="button"
                      className="flex items-center gap-1 rounded-full px-3 py-1.5"
                      style={{ background: "rgba(127,127,127,.14)" }}
                      onClick={() => {
                        setDoodling(a.id);
                        setEditDoodle(a.doodle ?? []);
                      }}
                    >
                      <PenToolIcon className="size-3.5" /> {a.doodle?.length ? "Edit doodle" : "Doodle"}
                    </button>
                    {(a.note || a.emoji) && (
                      <button
                        type="button"
                        className="rounded-full px-3 py-1.5"
                        style={{ background: "rgba(127,127,127,.14)" }}
                        onClick={() => patchAnn(a, { note: null, emoji: null }, {})}
                      >
                        Remove note
                      </button>
                    )}
                    <ConfirmButton
                      className="flex items-center gap-1 rounded-full bg-red-500/10 px-3 py-1.5 text-red-700 dark:text-red-300"
                      ariaLabel="Delete highlight"
                      onConfirm={async () => {
                        const { error } = await supabase.from("annotations").delete().eq("id", a.id);
                        if (error) return onError(isOffline() ? "You’re offline" : "Couldn’t delete");
                        onDeleted(a.id);
                      }}
                    >
                      <Trash2Icon className="size-3.5" /> Delete
                    </ConfirmButton>
                  </div>
                )}
              </div>
            </div>
          );
        })}

        {replies.map((r) => (
          <div key={r.id} className="ml-8 flex gap-2.5">
            <BotHead color={colorOf(r.reader_id)} size={22} />
            <div className="min-w-0 flex-1">
              <p className="truncate text-xs opacity-60">
                {nameOf(r.reader_id)} · {timeAgo(r.created_at)}
              </p>
              <p className="mt-0.5 break-words [overflow-wrap:anywhere]">{r.body}</p>
            </div>
          </div>
        ))}
      </div>

      <form
        className="mt-4 flex gap-2"
        onSubmit={async (e) => {
          e.preventDefault();
          if (!text.trim()) return;
          const { data } = await supabase
            .from("replies")
            .insert({ annotation_id: first.id, reader_id: meId, body: text.trim() })
            .select()
            .single();
          if (!data)
            return onError(isOffline() ? "You’re offline. Try again when connected." : "Couldn’t send");
          onReply(data as Reply);
          setText("");
        }}
      >
        <input
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="Reply…"
          className="min-w-0 flex-1 rounded-full border border-current/15 bg-transparent px-4 py-2.5 outline-none"
        />
        <button
          disabled={!text.trim()}
          className="shrink-0 rounded-full bg-lemon px-4 font-semibold text-on-lemon transition-[transform,filter,opacity] duration-150 ease-out hover:brightness-[0.97] active:scale-95 disabled:opacity-50"
        >
          Send
        </button>
      </form>
    </div>
  );
}
