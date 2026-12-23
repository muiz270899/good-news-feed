// Calendar filter for the permanent home feed.
//
// Muiz's final layout (24 Dec 2026) is one All button with a
// View calendar button under it. The calendar replaces the old
// New/Indonesia/World tabs and the five time-range choices: every
// permanent story can be reached by its day, its Monday-Sunday week,
// its month, or its year, across every year that has stories.
//
// Date rules:
// - Curated stories carry only a source calendar day, stored in
//   sortMs as Date.UTC(year, month - 1, day).
// - Visitor posts carry an exact creation time in sortMs and are
//   placed on the Asia/Jakarta calendar day containing that instant.
// - Reels never enter this module: the caller passes permanent-feed
//   entries only.

export type CalendarLang = "en" | "id";
export type CalendarMode = "day" | "week" | "month" | "year";

export interface CalendarStory {
  kind: "curated" | "post";
  sortMs: number;
}

export interface CalendarDateParts {
  year: number;
  month: number; // 1..12
  day: number; // 1..31
}

export type CalendarSelection =
  | { mode: "day"; year: number; month: number; day: number }
  | { mode: "week"; startDayNumber: number }
  | { mode: "month"; year: number; month: number }
  | { mode: "year"; year: number };

export const CALENDAR_MODES: CalendarMode[] = ["day", "week", "month", "year"];

export const CALENDAR_MODE_LABELS: Record<CalendarLang, Record<CalendarMode, string>> = {
  en: { day: "Day", week: "Week", month: "Month", year: "Year" },
  id: { day: "Hari", week: "Minggu", month: "Bulan", year: "Tahun" },
};

export const CALENDAR_MONTH_NAMES: Record<CalendarLang, string[]> = {
  en: [
    "January", "February", "March", "April", "May", "June",
    "July", "August", "September", "October", "November", "December",
  ],
  id: [
    "Januari", "Februari", "Maret", "April", "Mei", "Juni",
    "Juli", "Agustus", "September", "Oktober", "November", "Desember",
  ],
};

export const CALENDAR_MONTH_SHORT: Record<CalendarLang, string[]> = {
  en: ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"],
  id: ["Jan", "Feb", "Mar", "Apr", "Mei", "Jun", "Jul", "Agu", "Sep", "Okt", "Nov", "Des"],
};

// Monday first, matching the week definition used everywhere here.
export const CALENDAR_WEEKDAY_SHORT: Record<CalendarLang, string[]> = {
  en: ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"],
  id: ["Sen", "Sel", "Rab", "Kam", "Jum", "Sab", "Min"],
};

export const CALENDAR_WEEKDAY_NAMES: Record<CalendarLang, string[]> = {
  en: ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"],
  id: ["Senin", "Selasa", "Rabu", "Kamis", "Jumat", "Sabtu", "Minggu"],
};

const DAY_MS = 86_400_000;

export function jakartaDateParts(ms: number): CalendarDateParts {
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

export function storyCalendarDate(story: CalendarStory): CalendarDateParts {
  if (story.kind === "curated") {
    const date = new Date(story.sortMs);
    return {
      year: date.getUTCFullYear(),
      month: date.getUTCMonth() + 1,
      day: date.getUTCDate(),
    };
  }
  return jakartaDateParts(story.sortMs);
}

export function dayNumber(parts: CalendarDateParts): number {
  return Math.floor(Date.UTC(parts.year, parts.month - 1, parts.day) / DAY_MS);
}

export function partsFromDayNumber(value: number): CalendarDateParts {
  const date = new Date(value * DAY_MS);
  return {
    year: date.getUTCFullYear(),
    month: date.getUTCMonth() + 1,
    day: date.getUTCDate(),
  };
}

// 0 = Monday .. 6 = Sunday for a whole-day number.
export function mondayIndex(value: number): number {
  return (new Date(value * DAY_MS).getUTCDay() + 6) % 7;
}

export function weekStartDayNumber(parts: CalendarDateParts): number {
  const value = dayNumber(parts);
  return value - mondayIndex(value);
}

export function addMonths(
  view: { year: number; month: number },
  delta: number,
): { year: number; month: number } {
  const total = view.year * 12 + (view.month - 1) + delta;
  return { year: Math.floor(total / 12), month: (total % 12) + 1 };
}

export function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

export interface CalendarCell {
  parts: CalendarDateParts;
  dayNumber: number;
  inMonth: boolean;
  weekdayIndex: number; // 0 Monday .. 6 Sunday
}

// Whole Monday-Sunday rows covering the viewed month. Leading and
// trailing cells belong to the neighbouring months (and sometimes
// the neighbouring year) so a week that crosses a boundary is still
// one complete row.
export function monthGrid(year: number, month: number): CalendarCell[][] {
  const first = dayNumber({ year, month, day: 1 });
  const start = first - mondayIndex(first);
  const last = dayNumber({ year, month, day: daysInMonth(year, month) });
  const end = last + (6 - mondayIndex(last));
  const rows: CalendarCell[][] = [];
  for (let rowStart = start; rowStart <= end; rowStart += 7) {
    const row: CalendarCell[] = [];
    for (let offset = 0; offset < 7; offset += 1) {
      const value = rowStart + offset;
      const parts = partsFromDayNumber(value);
      row.push({
        parts,
        dayNumber: value,
        inMonth: parts.year === year && parts.month === month,
        weekdayIndex: offset,
      });
    }
    rows.push(row);
  }
  return rows;
}

export function inCalendarSelection(
  story: CalendarStory,
  selection: CalendarSelection,
): boolean {
  const parts = storyCalendarDate(story);
  switch (selection.mode) {
    case "day":
      return (
        parts.year === selection.year &&
        parts.month === selection.month &&
        parts.day === selection.day
      );
    case "week": {
      const value = dayNumber(parts);
      return value >= selection.startDayNumber && value <= selection.startDayNumber + 6;
    }
    case "month":
      return parts.year === selection.year && parts.month === selection.month;
    case "year":
      return parts.year === selection.year;
  }
}

export interface CalendarCounts {
  total: number;
  // Every year that has at least one story, newest first.
  years: { year: number; count: number }[];
  monthCount: (year: number, month: number) => number;
  dayCount: (parts: CalendarDateParts) => number;
  weekCount: (startDayNumber: number) => number;
}

// Counts come from exactly the entries the caller passes (already
// narrowed by search and source country), so a number on the
// calendar always matches the cards that choice will show.
export function calendarCounts<T extends CalendarStory>(
  stories: readonly T[],
): CalendarCounts {
  const byYear = new Map<number, number>();
  const byMonth = new Map<string, number>();
  const byDay = new Map<number, number>();
  for (const story of stories) {
    const parts = storyCalendarDate(story);
    byYear.set(parts.year, (byYear.get(parts.year) ?? 0) + 1);
    const monthKey = `${parts.year}-${parts.month}`;
    byMonth.set(monthKey, (byMonth.get(monthKey) ?? 0) + 1);
    const value = dayNumber(parts);
    byDay.set(value, (byDay.get(value) ?? 0) + 1);
  }
  return {
    total: stories.length,
    years: [...byYear.entries()]
      .map(([year, count]) => ({ year, count }))
      .sort((a, b) => b.year - a.year),
    monthCount: (year, month) => byMonth.get(`${year}-${month}`) ?? 0,
    dayCount: (parts) => byDay.get(dayNumber(parts)) ?? 0,
    weekCount: (start) => {
      let sum = 0;
      for (let offset = 0; offset < 7; offset += 1) {
        sum += byDay.get(start + offset) ?? 0;
      }
      return sum;
    },
  };
}

export function formatCalendarDate(
  parts: CalendarDateParts,
  lang: CalendarLang,
  withWeekday = false,
): string {
  const monthName = CALENDAR_MONTH_NAMES[lang][parts.month - 1];
  const base =
    lang === "id"
      ? `${parts.day} ${monthName} ${parts.year}`
      : `${parts.day} ${monthName} ${parts.year}`;
  if (!withWeekday) return base;
  const weekday = CALENDAR_WEEKDAY_NAMES[lang][mondayIndex(dayNumber(parts))];
  return `${weekday}, ${base}`;
}

// Clear words for the active-filter marker, never bare numbers.
export function calendarSelectionLabel(
  selection: CalendarSelection,
  lang: CalendarLang,
): string {
  switch (selection.mode) {
    case "day":
      return formatCalendarDate(selection, lang, true);
    case "week": {
      const start = partsFromDayNumber(selection.startDayNumber);
      const end = partsFromDayNumber(selection.startDayNumber + 6);
      const startText = formatCalendarDate(start, lang);
      const endText = formatCalendarDate(end, lang);
      return lang === "id"
        ? `Minggu Senin ${startText} sampai Minggu ${endText}`
        : `Week of Monday ${startText} to Sunday ${endText}`;
    }
    case "month":
      return `${CALENDAR_MONTH_NAMES[lang][selection.month - 1]} ${selection.year}`;
    case "year":
      return lang === "id" ? `Tahun ${selection.year}` : `Year ${selection.year}`;
  }
}

export function calendarEmptyTitle(
  selection: CalendarSelection,
  lang: CalendarLang,
  hasOtherFilter: boolean,
): string {
  const label = calendarSelectionLabel(selection, lang);
  if (lang === "id") {
    return hasOtherFilter
      ? `Tidak ada cerita yang cocok pada ${label}`
      : `Belum ada cerita pada ${label}`;
  }
  return hasOtherFilter
    ? `No matching stories in ${label}`
    : `No stories in ${label} yet`;
}

export function calendarEmptyText(
  selection: CalendarSelection,
  lang: CalendarLang,
  hasOtherFilter: boolean,
): string {
  const label = calendarSelectionLabel(selection, lang);
  if (lang === "id") {
    return hasOtherFilter
      ? `Pencarian atau negara sumber dan kalender ${label} sama-sama membatasi hasil. Coba kata atau negara lain, atau lihat semua cerita.`
      : `Cerita dari masa lain tetap ada. Lihat semua cerita untuk menampilkannya lagi.`;
  }
  return hasOtherFilter
    ? `Your search or source country and the calendar period ${label} are both narrowing the result. Try another word or country, or see all stories.`
    : `Stories from other periods are still here. See all stories to show them again.`;
}
