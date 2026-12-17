/**
 * Turn a calendar day picked in the UI ("YYYY-MM-DD") into the exact bounds of that day
 * in the user's own timezone, as UTC ISO 8601 instants.
 *
 * The logs table shows times in local time, so "17 Dec" must mean the user's 17 Dec,
 * not the UTC day. The bounds are computed with the browser's own Date (its timezone
 * rules, DST and historical offsets included) and sent in UTC, so no "+HH:MM" offset
 * string is ever built by hand (historical offsets such as +05:53:28 are not whole
 * minutes and would produce an invalid string).
 *
 * The end bound carries microseconds because Postgres stores timestamps to the
 * microsecond: one microsecond before the next local midnight is the last instant of the
 * day, so an inclusive `<=` covers the whole day without leaking into the next one.
 */

/**
 * A finished date: 4-digit year (not starting with 0), real month and day. While a year
 * is being typed, <input type="date"> reports partial years such as "0002" and "0202";
 * those must not be sent as filters.
 */
export function isCompleteDay(day?: string): day is string {
  if (!day || !/^[1-9]\d{3}-\d{2}-\d{2}$/.test(day)) return false;
  const [y, m, d] = day.split('-').map(Number);
  const date = new Date(y, m - 1, d);
  return date.getFullYear() === y && date.getMonth() === m - 1 && date.getDate() === d;
}

/** Local midnight at the start of the given day. */
function localMidnight(day: string): Date {
  const [y, m, d] = day.split('-').map(Number);
  return new Date(y, m - 1, d);
}

/** First instant of a local day, in UTC: "2026-12-17" (IST) -> "2026-12-16T18:30:00.000Z". */
export function startOfLocalDay(day: string): string {
  return localMidnight(day).toISOString();
}

/** Last instant of a local day, in UTC: "2026-12-17" (IST) -> "2026-12-17T18:29:59.999999Z". */
export function endOfLocalDay(day: string): string {
  const nextMidnight = localMidnight(day);
  nextMidnight.setDate(nextMidnight.getDate() + 1); // calendar-aware: handles month/year ends and DST
  const lastMillisecond = new Date(nextMidnight.getTime() - 1); // ...59.999
  return lastMillisecond.toISOString().replace(/Z$/, '999Z'); // ...59.999999 (microsecond precision)
}
