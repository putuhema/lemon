"use client";

import { useState } from "react";
import Link from "next/link";
import { ArrowUpRightIcon, CheckSquareIcon, PenToolIcon, PinIcon, SquareIcon, Trash2Icon, TypeIcon } from "lucide-react";
import { haptic } from "@/lib/haptics";
import { timeAgo } from "@/lib/format";
import { resolveStickyPalette, STICKY_COLORS, STICKY_PALETTES, toggleChecklistLine } from "@/lib/notetaking";
import type { InkStroke, StickyColor, StickyNote } from "@/lib/types";
import { BotHead } from "./BotHead";
import { ConfirmButton } from "./ConfirmButton";
import { DoodlePad, DoodleSvg } from "./DoodleCanvas";
import { EMOJI } from "./Notes";
import { Sheet } from "./Sheet";

/** Deterministic tiny paper tilt (-0.9deg to +0.9deg) from note id so sticky walls feel physical. */
function paperTilt(id: string): number {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) | 0;
  return (((h % 19) + 19) % 19 - 9) * 0.1;
}

/** Renders text with interactive `- [ ]` / `- [x]` checkboxes, just like Bear & Apple Notes. */
export function StickyBody({
  body,
  canToggle,
  onToggleLine,
  compact = false,
}: {
  body: string;
  canToggle?: boolean;
  onToggleLine?: (lineIdx: number) => void;
  compact?: boolean;
}) {
  const lines = body.split("\n");
  return (
    <div className={`space-y-1 break-words [overflow-wrap:anywhere] ${compact ? "text-[13.5px] leading-snug" : "text-[15px] leading-relaxed"}`}>
      {lines.map((line, i) => {
        const unchecked = line.match(/^\s*-\s*\[ \]\s*(.*)$/);
        const checked = line.match(/^\s*-\s*\[[xX]\]\s*(.*)$/);
        if (unchecked || checked) {
          const isDone = !!checked;
          const label = (checked ?? unchecked)![1];
          return (
            <button
              key={i}
              type="button"
              disabled={!canToggle}
              onClick={(e) => {
                e.stopPropagation();
                haptic("tick");
                onToggleLine?.(i);
              }}
              className={`flex w-full items-start gap-1.5 text-left ${canToggle ? "active:opacity-70" : "cursor-default"}`}
            >
              {isDone ? (
                <CheckSquareIcon className="mt-0.5 size-4 shrink-0 opacity-65" />
              ) : (
                <SquareIcon className="mt-0.5 size-4 shrink-0 opacity-55" />
              )}
              <span className={isDone ? "line-through opacity-55" : ""}>{label || "…"}</span>
            </button>
          );
        }
        if (!line.trim()) return <div key={i} className="h-1.5" />;
        return (
          <p key={i} className="font-serif">
            {line}
          </p>
        );
      })}
    </div>
  );
}

/** Tactile folded-corner sticky note card for the Sticky Board and Notes Drawer. */
export function StickyNoteCard({
  sticky,
  isMine,
  authorName,
  authorColor,
  sourceLabel,
  sourceHref,
  dark = false,
  onOpen,
  onToggleCheck,
  onTogglePin,
}: {
  sticky: StickyNote;
  isMine: boolean;
  authorName: string;
  authorColor: string;
  sourceLabel?: string | null;
  sourceHref?: string | null;
  dark?: boolean;
  onOpen?: () => void;
  onToggleCheck?: (nextBody: string) => void;
  onTogglePin?: () => void;
}) {
  const pal = resolveStickyPalette(sticky.color);
  const tilt = paperTilt(sticky.id);

  return (
    <div
      role="button"
      tabIndex={0}
      onClick={() => {
        haptic("tick");
        onOpen?.();
      }}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onOpen?.();
        }
      }}
      className="group relative cursor-pointer overflow-hidden rounded-[20px] rounded-br-[6px] p-4 text-left transition-transform duration-150 ease-out active:scale-[0.98]"
      style={{
        background: dark ? pal.darkBg : pal.bg,
        border: `1px solid ${dark ? pal.darkBorder : pal.border}`,
        transform: `rotate(${tilt}deg)`,
      }}
    >
      {/* Folded dog-ear corner */}
      <span
        aria-hidden
        className="pointer-events-none absolute right-0 bottom-0 size-5"
        style={{
          background: `linear-gradient(135deg, ${dark ? pal.darkFold : pal.fold} 48%, transparent 50%)`,
          borderTopLeftRadius: 6,
        }}
      />

      {/* Header */}
      <div className="mb-2 flex items-center gap-2">
        <BotHead color={authorColor} size={20} mood={isMine ? "idle" : "happy"} />
        <span className="min-w-0 flex-1 truncate text-[11px] font-medium opacity-65">
          {isMine ? "You" : authorName} · {timeAgo(sticky.updated_at)}
        </span>
        {sticky.emoji && <span className="text-base leading-none">{sticky.emoji}</span>}
        {isMine && onTogglePin && (
          <button
            type="button"
            aria-label={sticky.pinned ? "Unpin sticky" : "Pin sticky"}
            onClick={(e) => {
              e.stopPropagation();
              haptic("tick");
              onTogglePin();
            }}
            className={`grid size-7 place-items-center rounded-full transition-opacity ${
              sticky.pinned ? "opacity-90" : "opacity-35 hover:opacity-80"
            }`}
            style={{ color: pal.accent }}
          >
            <PinIcon className="size-3.5" fill={sticky.pinned ? "currentColor" : "none"} />
          </button>
        )}
      </div>

      {/* Body */}
      {sticky.body.trim() ? (
        <StickyBody
          body={sticky.body}
          compact
          canToggle={isMine && !!onToggleCheck}
          onToggleLine={(idx) => onToggleCheck?.(toggleChecklistLine(sticky.body, idx))}
        />
      ) : !sticky.doodle?.length ? (
        <p className="font-serif text-sm italic opacity-45">Empty sticky note…</p>
      ) : null}

      {/* Attached doodle sketch */}
      {sticky.doodle && sticky.doodle.length > 0 && (
        <div className="mt-2.5 h-24 overflow-hidden rounded-xl border border-current/10 bg-white/40 dark:bg-black/20">
          <DoodleSvg strokes={sticky.doodle} aspect={0.45} dark={dark} />
        </div>
      )}

      {/* Source jump link */}
      {sourceLabel && (
        <div className="mt-3 flex items-center justify-between gap-2 pt-1.5 border-t border-current/10">
          {sourceHref ? (
            <Link
              href={sourceHref}
              onClick={(e) => e.stopPropagation()}
              className="inline-flex min-w-0 items-center gap-1 text-[11px] font-medium opacity-70 hover:opacity-100"
            >
              <span className="truncate">{sourceLabel}</span>
              <ArrowUpRightIcon className="size-3 shrink-0" />
            </Link>
          ) : (
            <span className="truncate text-[11px] font-medium opacity-60">{sourceLabel}</span>
          )}
        </div>
      )}
    </div>
  );
}

/** Bottom-sheet composer & editor for creating or updating a sticky note (with Write + Doodle tabs!). */
export function StickyNoteEditor({
  open,
  sticky,
  defaultColor = "lemon",
  initialBody = "",
  readOnly = false,
  authorName,
  authorColor,
  tone = "light",
  onClose,
  onSave,
  onDelete,
}: {
  open: boolean;
  sticky: StickyNote | null;
  defaultColor?: StickyColor;
  initialBody?: string;
  readOnly?: boolean;
  authorName?: string;
  authorColor?: string;
  tone?: "light" | "dark";
  onClose: () => void;
  onSave: (data: {
    body: string;
    color: StickyColor;
    emoji: string | null;
    doodle: InkStroke[] | null;
    pinned: boolean;
  }) => void;
  onDelete?: () => void;
}) {
  return (
    <Sheet open={open} onClose={onClose} tone={tone} title={readOnly ? `Sticky from ${authorName ?? "Partner"}` : sticky ? "Sticky note" : "New sticky note"}>
      {open && (
        <StickyNoteEditorBody
          key={sticky ? `${sticky.id}:${sticky.updated_at}` : `new:${defaultColor}:${initialBody.slice(0, 20)}`}
          sticky={sticky}
          defaultColor={defaultColor}
          initialBody={initialBody}
          readOnly={readOnly}
          authorName={authorName}
          authorColor={authorColor}
          tone={tone}
          onSave={onSave}
          onDelete={onDelete}
        />
      )}
    </Sheet>
  );
}

function StickyNoteEditorBody({
  sticky,
  defaultColor,
  initialBody,
  readOnly,
  authorName,
  authorColor,
  tone,
  onSave,
  onDelete,
}: {
  sticky: StickyNote | null;
  defaultColor: StickyColor;
  initialBody: string;
  readOnly: boolean;
  authorName?: string;
  authorColor?: string;
  tone: "light" | "dark";
  onSave: (data: {
    body: string;
    color: StickyColor;
    emoji: string | null;
    doodle: InkStroke[] | null;
    pinned: boolean;
  }) => void;
  onDelete?: () => void;
}) {
  const [body, setBody] = useState(sticky ? sticky.body : initialBody);
  const [color, setColor] = useState<StickyColor>(sticky ? sticky.color : defaultColor);
  const [emoji, setEmoji] = useState<string | null>(sticky ? sticky.emoji : null);
  const [doodle, setDoodle] = useState<InkStroke[]>(sticky?.doodle ?? []);
  const [pinned, setPinned] = useState(sticky ? sticky.pinned : false);
  const [mode, setMode] = useState<"write" | "doodle">(
    sticky && !sticky.body.trim() && (sticky.doodle?.length ?? 0) > 0 ? "doodle" : "write",
  );

  const dark = tone === "dark";
  const pal = resolveStickyPalette(color);

  const insertChecklist = () => {
    haptic("tick");
    setBody((cur) => (cur.trim() ? `${cur}\n- [ ] ` : "- [ ] "));
  };

  if (readOnly && sticky) {
    return (
      <div
        className="rounded-2xl p-4"
        style={{
          background: dark ? pal.darkBg : pal.bg,
          border: `1px solid ${dark ? pal.darkBorder : pal.border}`,
        }}
      >
        <div className="mb-3 flex items-center gap-2 text-xs opacity-70">
          {authorColor && <BotHead color={authorColor} size={22} mood="love" />}
          <span>{authorName} · {timeAgo(sticky.updated_at)}</span>
          {sticky.emoji && <span className="ml-auto text-lg">{sticky.emoji}</span>}
        </div>
        {sticky.body.trim() && <StickyBody body={sticky.body} />}
        {sticky.doodle && sticky.doodle.length > 0 && (
          <div className="mt-3 h-40 overflow-hidden rounded-xl border border-current/10 bg-white/50 dark:bg-black/20">
            <DoodleSvg strokes={sticky.doodle} aspect={0.5} dark={dark} />
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-3.5">
      {/* Paper color swatches + Write/Doodle toggle */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          {STICKY_COLORS.map((c) => {
            const p = STICKY_PALETTES[c];
            return (
              <button
                key={c}
                type="button"
                aria-label={p.label}
                onClick={() => {
                  haptic("tick");
                  setColor(c);
                }}
                className="size-7 rounded-lg transition-transform duration-150 active:scale-90"
                style={{
                  background: dark ? p.darkBg : p.bg,
                  border: `1.5px solid ${color === c ? "#E0AD00" : p.swatch}`,
                  boxShadow: color === c ? "0 0 0 2px rgba(224,173,0,0.3)" : undefined,
                }}
              />
            );
          })}
        </div>

        <div className="flex items-center rounded-full p-0.5 text-xs font-semibold" style={{ background: "rgba(127,127,127,0.12)" }}>
          <button
            type="button"
            onClick={() => {
              haptic("tick");
              setMode("write");
            }}
            className={`flex items-center gap-1 rounded-full px-2.5 py-1.5 transition-colors ${mode === "write" ? "bg-lemon text-on-lemon" : "opacity-65"}`}
          >
            <TypeIcon className="size-3.5" /> Write
          </button>
          <button
            type="button"
            onClick={() => {
              haptic("tick");
              setMode("doodle");
            }}
            className={`flex items-center gap-1 rounded-full px-2.5 py-1.5 transition-colors ${mode === "doodle" ? "bg-lemon text-on-lemon" : "opacity-65"}`}
          >
            <PenToolIcon className="size-3.5" /> Doodle{doodle.length > 0 ? ` · ${doodle.length}` : ""}
          </button>
        </div>
      </div>

      {mode === "write" ? (
        <div
          className="relative rounded-2xl rounded-br-[6px] p-3 transition-colors duration-150"
          style={{
            background: dark ? pal.darkBg : pal.bg,
            border: `1px solid ${dark ? pal.darkBorder : pal.border}`,
          }}
        >
          <textarea
            autoFocus
            value={body}
            onChange={(e) => setBody(e.target.value)}
            rows={4}
            placeholder="Jot down a thought, reminder, or checklist…"
            className="w-full resize-none bg-transparent font-serif text-[16px] leading-relaxed outline-none placeholder:opacity-45"
          />
          <div className="mt-2 flex items-center justify-between border-t border-current/10 pt-2">
            <button
              type="button"
              onClick={insertChecklist}
              className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-medium opacity-75 hover:opacity-100 active:scale-95"
              style={{ background: "rgba(127,127,127,0.12)" }}
            >
              <CheckSquareIcon className="size-3.5" /> Add checklist item
            </button>
            <button
              type="button"
              onClick={() => {
                haptic("tick");
                setPinned((p) => !p);
              }}
              className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-medium transition-opacity active:scale-95 ${pinned ? "opacity-100" : "opacity-60"}`}
              style={{ background: pinned ? "rgba(245,203,46,0.35)" : "rgba(127,127,127,0.12)" }}
            >
              <PinIcon className="size-3.5" fill={pinned ? "currentColor" : "none"} /> {pinned ? "Pinned" : "Pin"}
            </button>
          </div>
        </div>
      ) : (
        <DoodlePad strokes={doodle} onChange={setDoodle} dark={dark} height={200} />
      )}

      {/* Emoji row */}
      <div className="flex items-center justify-between px-1">
        {EMOJI.map((e) => (
          <button
            key={e}
            type="button"
            onClick={() => {
              haptic("tick");
              setEmoji(emoji === e ? null : e);
            }}
            className={`grid size-10 place-items-center rounded-full text-xl transition-[transform,background-color] duration-150 active:scale-90 ${
              emoji === e ? "bg-lemon/50" : "hover:bg-ink/5"
            }`}
          >
            {e}
          </button>
        ))}
      </div>

      {/* Actions */}
      <div className="flex items-center gap-2 pt-1">
        {sticky && onDelete && (
          <ConfirmButton
            ariaLabel="Delete sticky note"
            confirmLabel="Delete?"
            onConfirm={() => {
              haptic("tick");
              onDelete();
            }}
            className="flex h-12 items-center justify-center gap-1.5 rounded-2xl bg-red-500/10 px-4 text-sm font-semibold text-red-700 dark:text-red-300"
          >
            <Trash2Icon className="size-4" />
          </ConfirmButton>
        )}
        <button
          type="button"
          disabled={!body.trim() && doodle.length === 0}
          onClick={() => {
            haptic("success");
            onSave({
              body: body.trim(),
              color,
              emoji,
              doodle: doodle.length ? doodle : null,
              pinned,
            });
          }}
          className="h-12 flex-1 rounded-2xl bg-lemon font-semibold text-on-lemon transition-[transform,filter,opacity] duration-150 hover:brightness-[0.97] active:scale-[0.98] disabled:opacity-45"
        >
          {sticky ? "Save sticky" : "Stick it"}
        </button>
      </div>
    </div>
  );
}
