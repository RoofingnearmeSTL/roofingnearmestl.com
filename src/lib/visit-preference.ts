// Optional "when suits you" choices on every request form (Mike, Dec 11 2026, after checking competitor forms):
// time of day and weekday or weekend. Both are optional. The server keeps only these exact values.
export const BEST_TIMES = ["Morning", "Afternoon", "Evening"] as const;
export const BEST_DAYS = ["Weekday", "Weekend"] as const;
export type BestTime = (typeof BEST_TIMES)[number];
export type BestDay = (typeof BEST_DAYS)[number];

export const BEST_TIME_LABEL = "Best time for the inspection";
export const BEST_DAY_LABEL = "Best day";

const pick = <T extends string>(allowed: readonly T[], value: unknown): T | null =>
  typeof value === "string" && (allowed as readonly string[]).includes(value) ? (value as T) : null;

export const cleanBestTime = (value: unknown): BestTime | null => pick(BEST_TIMES, value);
export const cleanBestDay = (value: unknown): BestDay | null => pick(BEST_DAYS, value);

/** "Morning, Weekday" / "Evening" / "Weekend", or "" when neither was chosen. */
export function visitPreferenceText(time: unknown, day: unknown): string {
  return [cleanBestTime(time), cleanBestDay(day)].filter(Boolean).join(", ");
}
