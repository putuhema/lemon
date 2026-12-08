/** Pages you need to turn in a day for it to count. Small on purpose: any reading counts. */
export const PAGES_PER_DAY = 3;

const PAD2: string[] = Array.from({ length: 100 }, (_, i) => (i < 10 ? `0${i}` : `${i}`));
const epochToStr = new Map<number, string>();
const strToEpoch = new Map<string, number>();

/** Exact proleptic Gregorian calendar (YYYY, M[1..12], D[1..31]) -> Unix epoch day (1970-01-01 = 0). */
export function ymdToEpochDay(y: number, m: number, d: number): number {
  const yr = m <= 2 ? y - 1 : y;
  const era = Math.floor(yr / 400);
  const yoe = yr - era * 400;
  const doy = Math.floor((153 * (m > 2 ? m - 3 : m + 9) + 2) / 5) + d - 1;
  const doe = yoe * 365 + Math.floor(yoe / 4) - Math.floor(yoe / 100) + doy;
  return era * 146097 + doe - 719468;
}

/** Parse a YYYY-MM-DD date string to an integer Unix epoch day without allocating Date objects. */
export function dayToEpochDay(day: string): number {
  const cached = strToEpoch.get(day);
  if (cached !== undefined) return cached;
  let y: number;
  let m: number;
  let d: number;
  if (day.length === 10 && day.charCodeAt(4) === 45 && day.charCodeAt(7) === 45) {
    y =
      (day.charCodeAt(0) - 48) * 1000 +
      (day.charCodeAt(1) - 48) * 100 +
      (day.charCodeAt(2) - 48) * 10 +
      (day.charCodeAt(3) - 48);
    m = (day.charCodeAt(5) - 48) * 10 + (day.charCodeAt(6) - 48);
    d = (day.charCodeAt(8) - 48) * 10 + (day.charCodeAt(9) - 48);
  } else {
    [y, m, d] = day.split("-").map(Number);
  }
  const epoch = ymdToEpochDay(y, m, d);
  if (strToEpoch.size > 4096) strToEpoch.clear();
  strToEpoch.set(day, epoch);
  return epoch;
}

/** Format an integer Unix epoch day back to YYYY-MM-DD without allocating Date objects. */
export function epochDayToDay(z: number): string {
  const cached = epochToStr.get(z);
  if (cached !== undefined) return cached;
  const zz = z + 719468;
  const era = Math.floor(zz / 146097);
  const doe = zz - era * 146097;
  const yoe = Math.floor(
    (doe - Math.floor(doe / 1460) + Math.floor(doe / 36524) - Math.floor(doe / 146096)) / 365,
  );
  const y = yoe + era * 400;
  const doy = doe - (365 * yoe + Math.floor(yoe / 4) - Math.floor(yoe / 100));
  const mp = Math.floor((5 * doy + 2) / 153);
  const d = doy - Math.floor((153 * mp + 2) / 5) + 1;
  const m = mp < 10 ? mp + 3 : mp - 9;
  const year = m <= 2 ? y + 1 : y;
  const yStr = year >= 1000 && year <= 9999 ? `${year}` : String(year).padStart(4, "0");
  const str = `${yStr}-${PAD2[m]}-${PAD2[d]}`;
  if (epochToStr.size > 4096) epochToStr.clear();
  epochToStr.set(z, str);
  return str;
}

/** Today's date on this phone, as YYYY-MM-DD. Each of you counts days in your own time zone. */
export function localDay(d = new Date()) {
  return `${d.getFullYear()}-${PAD2[d.getMonth() + 1]}-${PAD2[d.getDate()]}`;
}

/** Shift a YYYY-MM-DD date by whole days. */
export function addDays(day: string, n: number) {
  if (n === 0) return day;
  return epochDayToDay(dayToEpochDay(day) + n);
}

export type DayRow = { reader_id: string; day: string; pages: number };

export type Streak = {
  /** Days in a row you've both read, up to today. */
  current: number;
  best: number;
  meToday: boolean;
  partnerToday: boolean;
  /** Last 7 days, oldest first: who read that day. */
  week: { day: string; me: boolean; partner: boolean }[];
  /** Today on this phone (YYYY-MM-DD). */
  today: string;
  /** Who read on any day (YYYY-MM-DD). */
  on: (day: string) => { me: boolean; partner: boolean };
};

/**
 * Work out the shared streak from both readers' days.
 * You may live in different time zones, so your partner's day counts for your "today"
 * if they read on that date or on the day after (they're already in tomorrow).
 */
export function computeStreak(rows: DayRow[], meId: string, partnerId: string, today = localDay()): Streak {
  const todayEpoch = dayToEpochDay(today);

  // Fast path: encode both readers' days into a tiny L1-cache-resident Uint8Array bitset
  // (bit 1 = me, bit 2 = partner) for O(N) zero-sort, zero-Set streak computation.
  // Covers [todayEpoch - 2048, todayEpoch + 16] (~5.6 years); falls back to Set for huge spans.
  const WINDOW_BACK = 2048;
  const WINDOW_FWD = 16;
  const base = todayEpoch - WINDOW_BACK;
  const span = WINDOW_BACK + WINDOW_FWD + 1;
  const bits = new Uint8Array(span);
  let overflowMine: Set<number> | null = null;
  let overflowTheirs: Set<number> | null = null;
  let minIdx = span;
  let maxIdx = -1;

  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    if (r.pages < PAGES_PER_DAY) continue;
    let bit = 0;
    if (r.reader_id === meId) bit = 1;
    else if (r.reader_id === partnerId) bit = 2;
    else continue;

    const e = dayToEpochDay(r.day);
    const idx = e - base;
    if (idx >= 0 && idx < span) {
      bits[idx] |= bit;
      if (idx < minIdx) minIdx = idx;
      if (idx > maxIdx) maxIdx = idx;
    } else if (bit === 1) {
      (overflowMine ??= new Set()).add(e);
    } else {
      (overflowTheirs ??= new Set()).add(e);
    }
  }

  const todayIdx = WINDOW_BACK;
  // Partner reading tomorrow (different timezone) counts for today
  if ((bits[todayIdx + 1] & 2) !== 0) {
    bits[todayIdx] |= 2;
    if (todayIdx < minIdx) minIdx = todayIdx;
    if (todayIdx > maxIdx) maxIdx = todayIdx;
  }

  if (overflowMine === null && overflowTheirs === null) {
    // Pure bitset path: zero Sets, zero sorting, zero Date allocations
    let current = 0;
    let cursor = (bits[todayIdx] & 3) === 3 ? todayIdx : todayIdx - 1;
    while (cursor >= 0 && (bits[cursor] & 3) === 3) {
      current++;
      cursor--;
    }

    let best = 0;
    let run = 0;
    if (minIdx <= maxIdx) {
      for (let idx = minIdx; idx <= maxIdx; idx++) {
        if ((bits[idx] & 3) === 3) {
          run++;
          if (run > best) best = run;
        } else {
          run = 0;
        }
      }
    }

    const week = new Array<{ day: string; me: boolean; partner: boolean }>(7);
    for (let i = 0; i < 7; i++) {
      const b = bits[todayIdx + i - 6];
      week[i] = {
        day: epochDayToDay(todayEpoch + i - 6),
        me: (b & 1) !== 0,
        partner: (b & 2) !== 0,
      };
    }

    const todayBits = bits[todayIdx];
    return {
      current,
      best: best > current ? best : current,
      meToday: (todayBits & 1) !== 0,
      partnerToday: (todayBits & 2) !== 0,
      week,
      today,
      on: (day) => {
        const idx = dayToEpochDay(day) - base;
        if (idx >= 0 && idx < span) {
          const b = bits[idx];
          return { me: (b & 1) !== 0, partner: (b & 2) !== 0 };
        }
        return { me: false, partner: false };
      },
    };
  }

  // Fallback for dates outside the 5.6-year window
  const hasMe = (e: number) => {
    const idx = e - base;
    return idx >= 0 && idx < span ? (bits[idx] & 1) !== 0 : overflowMine?.has(e) === true;
  };
  const hasPartner = (e: number) => {
    const idx = e - base;
    return idx >= 0 && idx < span ? (bits[idx] & 2) !== 0 : overflowTheirs?.has(e) === true;
  };
  const bothEpoch = (e: number) => hasMe(e) && hasPartner(e);

  let current = 0;
  let cursor = bothEpoch(todayEpoch) ? todayEpoch : todayEpoch - 1;
  while (bothEpoch(cursor)) {
    current++;
    cursor--;
  }

  const shared: number[] = [];
  if (minIdx <= maxIdx) {
    for (let idx = minIdx; idx <= maxIdx; idx++) {
      if ((bits[idx] & 3) === 3) shared.push(base + idx);
    }
  }
  if (overflowMine) {
    for (const e of overflowMine) {
      if (hasPartner(e)) shared.push(e);
    }
  }
  shared.sort((a, b) => a - b);

  let best = 0;
  let run = 0;
  let prev = NaN;
  for (let i = 0; i < shared.length; i++) {
    const e = shared[i];
    run = e === prev + 1 ? run + 1 : 1;
    if (run > best) best = run;
    prev = e;
  }

  const week = new Array<{ day: string; me: boolean; partner: boolean }>(7);
  for (let i = 0; i < 7; i++) {
    const e = todayEpoch + i - 6;
    week[i] = { day: epochDayToDay(e), me: hasMe(e), partner: hasPartner(e) };
  }

  return {
    current,
    best: best > current ? best : current,
    meToday: hasMe(todayEpoch),
    partnerToday: hasPartner(todayEpoch),
    week,
    today,
    on: (day) => {
      const e = dayToEpochDay(day);
      return { me: hasMe(e), partner: hasPartner(e) };
    },
  };
}
