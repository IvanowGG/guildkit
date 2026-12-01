const UNIT_MS = {
  s: 1_000,
  m: 60_000,
  h: 3_600_000,
  d: 86_400_000,
  w: 604_800_000,
} as const;

type Unit = keyof typeof UNIT_MS;

const ALIASES: Record<string, Unit> = {
  s: 's', sec: 's', secs: 's', second: 's', seconds: 's',
  m: 'm', min: 'm', mins: 'm', minute: 'm', minutes: 'm',
  h: 'h', hr: 'h', hrs: 'h', hour: 'h', hours: 'h',
  d: 'd', day: 'd', days: 'd',
  w: 'w', wk: 'w', wks: 'w', week: 'w', weeks: 'w',
};

const PART = /(\d+(?:\.\d+)?)\s*([a-z]+)/g;

/**
 * Parse human durations such as `10m`, `1h30m`, `2 days`, `1w 2d` into milliseconds.
 * Returns `null` for anything that is not entirely made of `<number><unit>` parts.
 */
export function parseDuration(input: string): number | null {
  const text = input.trim().toLowerCase();
  if (!text) return null;

  // Everything except whitespace must be `<number><unit>` parts: rejects "10", "5m garbage", "-3h".
  if (text.replace(PART, '').trim() !== '') return null;

  let total = 0;
  for (const [, amount, rawUnit] of text.matchAll(PART)) {
    const unit = ALIASES[rawUnit!];
    if (!unit) return null;
    total += Number(amount) * UNIT_MS[unit];
  }

  const ms = Math.round(total);
  return ms > 0 ? ms : null;
}

/** Format milliseconds as a compact human string, e.g. `1d 2h 5m`. */
export function formatDuration(ms: number): string {
  if (ms < 1_000) return '0s';
  const parts: string[] = [];
  let rest = Math.floor(ms / 1_000) * 1_000;
  for (const unit of ['w', 'd', 'h', 'm', 's'] as const) {
    const size = UNIT_MS[unit];
    const amount = Math.floor(rest / size);
    if (amount > 0) {
      parts.push(`${amount}${unit}`);
      rest -= amount * size;
    }
  }
  return parts.join(' ');
}

/** Discord caps member timeouts at 28 days. */
export const MAX_TIMEOUT_MS = 28 * UNIT_MS.d;
/** Reminders further out than a year are almost always typos. */
export const MAX_REMINDER_MS = 365 * UNIT_MS.d;
