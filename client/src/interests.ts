// One-button interest feature (Muiz, 26 Dec 2026): a single
// "♥ Minat saya / ♥ My interests" button in the filter row opens a
// panel where the visitor picks favourite categories and countries.
// The choice lives only in this device's browser storage — no
// account, no server profile, nothing sent to the server — and it
// only narrows the permanent home feed. 24-hour visitor stories are
// never counted or filtered by it. A story matches when its
// category OR its country is among the choices. The button number
// is the live count of matching permanent-feed stories, read from
// the same feed index as the cards, and zero is never written.

export const INTEREST_CATS = [
  "wildlife",
  "environment",
  "health",
  "community",
  "innovation",
  "rescue",
  "yours",
] as const;

export interface InterestCountry {
  key: string;
  en: string;
  id: string;
}

export interface InterestChoice {
  cats: string[];
  countries: InterestCountry[];
}

export const EMPTY_INTERESTS: InterestChoice = { cats: [], countries: [] };

export const INTERESTS_STORAGE_KEY = "good-news-feed-interests-v1";

// Stored values come from this device only and may be old, edited,
// or broken. Anything that is not a known category or a plain
// country record is dropped safely; duplicates collapse. The page
// must never break because of a bad stored value.
export function sanitizeInterests(raw: unknown): InterestChoice {
  if (!raw || typeof raw !== "object") return { cats: [], countries: [] };
  const record = raw as { cats?: unknown; countries?: unknown };
  const cats: string[] = [];
  if (Array.isArray(record.cats)) {
    for (const cat of record.cats) {
      if (
        typeof cat === "string" &&
        (INTEREST_CATS as readonly string[]).includes(cat) &&
        !cats.includes(cat)
      ) {
        cats.push(cat);
      }
    }
  }
  // Keep the panel order stable whatever order storage held.
  cats.sort(
    (a, b) =>
      INTEREST_CATS.indexOf(a as (typeof INTEREST_CATS)[number]) -
      INTEREST_CATS.indexOf(b as (typeof INTEREST_CATS)[number]),
  );
  const countries: InterestCountry[] = [];
  if (Array.isArray(record.countries)) {
    for (const item of record.countries) {
      if (!item || typeof item !== "object") continue;
      const country = item as { key?: unknown; en?: unknown; id?: unknown };
      if (
        typeof country.key !== "string" ||
        !/^[a-z0-9][a-z0-9-]{0,60}$/.test(country.key) ||
        countries.some((saved) => saved.key === country.key)
      ) {
        continue;
      }
      const en =
        typeof country.en === "string" && country.en.trim()
          ? country.en.trim().slice(0, 80)
          : country.key;
      const id =
        typeof country.id === "string" && country.id.trim()
          ? country.id.trim().slice(0, 80)
          : en;
      countries.push({ key: country.key, en, id });
      if (countries.length >= 24) break;
    }
  }
  return { cats, countries };
}

export function hasInterests(choice: InterestChoice): boolean {
  return choice.cats.length > 0 || choice.countries.length > 0;
}

function normCountryName(name: string | undefined): string {
  return (name ?? "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

// The same country can carry two keys in the feed: curated stories
// use a slug ("peru"), while bot and visitor posts use the country
// code form ("country-pe") except for a few mapped slugs. A chosen
// country therefore matches by key or by its English/Indonesian
// name, so choosing Peru counts the curated Peru story and any
// future Peru post alike.
export function sameInterestCountry(
  a: InterestCountry,
  b: InterestCountry,
): boolean {
  if (a.key === b.key) return true;
  const namesA = [normCountryName(a.en), normCountryName(a.id)].filter(Boolean);
  const namesB = [normCountryName(b.en), normCountryName(b.id)].filter(Boolean);
  return namesA.some((name) => namesB.includes(name));
}

export interface InterestEntry {
  cat: string;
  countryKey: string;
  countryEn?: string;
  countryId?: string;
}

// Category OR country: either kind of choice is enough for a story
// to belong in "For me". An empty choice matches nothing, so the
// button count is honestly empty until the visitor picks something.
export function matchesInterests(
  entry: InterestEntry,
  choice: InterestChoice,
): boolean {
  if (!hasInterests(choice)) return false;
  if (choice.cats.includes(entry.cat)) return true;
  const entryNames = [
    normCountryName(entry.countryEn),
    normCountryName(entry.countryId),
  ].filter(Boolean);
  return choice.countries.some(
    (country) =>
      country.key === entry.countryKey ||
      [normCountryName(country.en), normCountryName(country.id)].some(
        (name) => name && entryNames.includes(name),
      ),
  );
}

export function countInterests(
  entries: ReadonlyArray<InterestEntry>,
  choice: InterestChoice,
): number {
  if (!hasInterests(choice)) return 0;
  let n = 0;
  for (const entry of entries) {
    if (matchesInterests(entry, choice)) n += 1;
  }
  return n;
}

// A stable signature so the live button can tell "the visitor just
// changed their choices" apart from "new matching stories arrived".
export function interestsSignature(choice: InterestChoice): string {
  return [
    [...choice.cats].sort().join(","),
    choice.countries.map((country) => country.key).sort().join(","),
  ].join("|");
}
