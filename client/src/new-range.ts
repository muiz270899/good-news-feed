// Time-range choices behind the New/Baru tab. This only filters
// stories that already exist in the permanent feed; it never fetches
// or creates news.
//
// Date rules (agreed with Muiz, 24 Dec 2026):
// - Curated stories carry only a source calendar day, stored in
//   sortMs as Date.UTC(year, month - 1, day). For "Last 24 hours",
//   "Last 7 days", and "Last 30 days" they are compared by whole
//   calendar days against today in Asia/Jakarta: at most 1, 7, or
//   30 days respectively.
// - Visitor posts carry an exact creation time in sortMs and use the
//   equivalent rolling window for those three ranges
//   (1/7/30 x 24 hours).
// - "Last year" / "Tahun kemarin" is different: it means the previous
//   calendar year in Asia/Jakarta only. On 24 Dec 2026 that is
//   1 Jan 2025 through 31 Dec 2025 inclusive, never the last 365
//   days. Curated stories use their source calendar year; visitor
//   posts use the Asia/Jakarta calendar year of their creation time.
// - The 24-hour, 7-day, and 30-day ranges nest inside one another.
//   Last year does not contain them and is not contained by them.
// - Future-dated stories never enter a limited range; they still show
//   under "All newest" in the existing order.

export type NewRange = "all" | "day" | "week" | "month" | "year";
export type NewRangeLang = "en" | "id";

export interface NewRangeStory {
  kind: "curated" | "post";
  sortMs: number;
}

export const NEW_RANGE_OPTIONS: { key: NewRange; days: number | null }[] = [
  { key: "all", days: null },
  { key: "day", days: 1 },
  { key: "week", days: 7 },
  { key: "month", days: 30 },
  { key: "year", days: null },
];

const DAY_MS = 86_400_000;

export const NEW_RANGE_LABELS: Record<NewRangeLang, Record<NewRange, string>> = {
  en: {
    all: "All newest",
    day: "Last 24 hours",
    week: "Last 7 days",
    month: "Last 30 days",
    year: "Last year",
  },
  id: {
    all: "Semua cerita terbaru",
    day: "24 jam terakhir",
    week: "7 hari terakhir",
    month: "30 hari terakhir",
    year: "Tahun kemarin",
  },
};

export const NEW_RANGE_GROUP_LABEL: Record<NewRangeLang, string> = {
  en: "New story time range",
  id: "Rentang waktu cerita Baru",
};

export const NEW_RANGE_SEE_ALL: Record<NewRangeLang, string> = {
  en: "See all newest stories",
  id: "Lihat semua cerita terbaru",
};

const EMPTY_RANGE_PHRASE: Record<NewRangeLang, Record<Exclude<NewRange, "all">, string>> = {
  en: {
    day: "in the last 24 hours",
    week: "in the last 7 days",
    month: "in the last 30 days",
    year: "from last year",
  },
  id: {
    day: "dalam 24 jam terakhir",
    week: "dalam 7 hari terakhir",
    month: "dalam 30 hari terakhir",
    year: "dari tahun kemarin",
  },
};

// Empty-state wording for a limited range. When a search word is also
// narrowing the result, the message names both limits instead of
// blaming the date range alone.
export function newRangeEmptyTitle(
  lang: NewRangeLang,
  range: Exclude<NewRange, "all">,
  hasQuery: boolean,
): string {
  const phrase = EMPTY_RANGE_PHRASE[lang][range];
  if (lang === "id") {
    return hasQuery
      ? `Tidak ada cerita yang cocok ${phrase}`
      : `Belum ada cerita ${phrase}`;
  }
  return hasQuery
    ? `No matching stories ${phrase}`
    : `No stories ${phrase} yet`;
}

export function newRangeEmptyText(
  lang: NewRangeLang,
  range: Exclude<NewRange, "all">,
  hasQuery: boolean,
): string {
  const phrase = EMPTY_RANGE_PHRASE[lang][range];
  if (range === "year") {
    if (lang === "id") {
      return hasQuery
        ? "Kata pencarian dan rentang tahun kemarin sama-sama membatasi hasil. Coba kata lain, atau lihat semua cerita terbaru."
        : "Cerita dari tahun lain tetap ada. Lihat semua cerita terbaru untuk menampilkannya lagi.";
    }
    return hasQuery
      ? "Your search word and the last-year range are both narrowing the result. Try another word, or see all newest stories."
      : "Stories from other years are still here. See all newest stories to show them again.";
  }
  if (lang === "id") {
    return hasQuery
      ? `Kata pencarian dan rentang ${phrase.replace("dalam ", "")} sama-sama membatasi hasil. Coba kata lain, atau lihat semua cerita terbaru.`
      : "Cerita yang lebih lama tetap ada. Lihat semua cerita terbaru untuk menampilkannya lagi.";
  }
  return hasQuery
    ? `Your search word and the ${phrase.replace("in the ", "")} range are both narrowing the result. Try another word, or see all newest stories.`
    : "Older stories are still here. See all newest stories to show them again.";
}

function jakartaDateParts(ms: number): { year: number; month: number; day: number } {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Jakarta",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date(ms));
  const get = (type: string) =>
    Number(parts.find((part) => part.type === type)?.value ?? "0");
  return { year: get("year"), month: get("month"), day: get("day") };
}

// Whole calendar days since the epoch for "today" in Asia/Jakarta.
export function jakartaDayNumber(nowMs: number): number {
  const { year, month, day } = jakartaDateParts(nowMs);
  return Math.floor(Date.UTC(year, month - 1, day) / DAY_MS);
}

// The calendar year before the current Asia/Jakarta year. This is
// the whole meaning of Last year / Tahun kemarin.
export function previousJakartaYear(nowMs: number): number {
  return jakartaDateParts(nowMs).year - 1;
}

export function inNewRange(
  story: NewRangeStory,
  range: NewRange,
  nowMs: number,
): boolean {
  if (range === "all") return true;
  if (range === "year") {
    const wantedYear = previousJakartaYear(nowMs);
    // Curated sortMs is Date.UTC of the source calendar day, so its
    // UTC year is the source year. A visitor post is judged by the
    // Asia/Jakarta calendar year containing its creation instant.
    const storyYear =
      story.kind === "curated"
        ? new Date(story.sortMs).getUTCFullYear()
        : jakartaDateParts(story.sortMs).year;
    return storyYear === wantedYear;
  }
  const days = NEW_RANGE_OPTIONS.find((option) => option.key === range)?.days;
  if (days == null) return true;
  if (story.kind === "curated") {
    // sortMs is Date.UTC of the source calendar day.
    const storyDay = Math.floor(story.sortMs / DAY_MS);
    const diff = jakartaDayNumber(nowMs) - storyDay;
    return diff >= 0 && diff <= days;
  }
  const ageMs = nowMs - story.sortMs;
  return ageMs >= 0 && ageMs <= days * DAY_MS;
}

// Newest first; equal timestamps keep the order they arrived in (the
// feed list is already sorted newest first with its own tie-break).
export function filterNewRange<T extends NewRangeStory>(
  stories: readonly T[],
  range: NewRange,
  nowMs: number,
): T[] {
  return stories
    .map((story, index) => ({ story, index }))
    .filter(({ story }) => inNewRange(story, range, nowMs))
    .sort((a, b) => b.story.sortMs - a.story.sortMs || a.index - b.index)
    .map(({ story }) => story);
}

export function newRangeCounts(
  stories: readonly NewRangeStory[],
  nowMs: number,
): Record<NewRange, number> {
  const counts = { all: 0, day: 0, week: 0, month: 0, year: 0 } as Record<
    NewRange,
    number
  >;
  for (const option of NEW_RANGE_OPTIONS) {
    counts[option.key] = stories.filter((story) =>
      inNewRange(story, option.key, nowMs),
    ).length;
  }
  return counts;
}
