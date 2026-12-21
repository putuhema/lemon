import { BotHead, type BotMood } from "./BotHead";

export type Peek = {
  key: number;
  color: string;
  mood: BotMood;
  side: "left" | "right";
  label?: string;
  bubble?: string;
};

/** A bot that peeks in from the edge of the page for a moment. */
export function PeekBot({ peek }: { peek: Peek }) {
  const right = peek.side === "right";
  return (
    <div
      key={peek.key}
      aria-live="polite"
      className={`pointer-events-none absolute z-30 flex items-center ${right ? "peek-right right-0 flex-row-reverse" : "peek-left left-0"}`}
      style={{ top: "38%" }}
    >
      <BotHead color={peek.color} size={76} mood={peek.mood} label={peek.label} />
      {peek.bubble && (
        <span
          className={`-mt-10 rounded-full border border-ink/10 bg-paper/95 px-2.5 py-1 text-xs font-semibold text-ink shadow-sm backdrop-blur-md dark:border-white/10 dark:bg-[#26231c]/95 dark:text-[#eee6d3] ${
            right ? "-mr-2" : "-ml-2"
          }`}
        >
          {peek.bubble}
        </span>
      )}
    </div>
  );
}
