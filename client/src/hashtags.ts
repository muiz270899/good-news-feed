// Visitor-written hashtags (Muiz, 25 Dec 2026): a visitor writes
// hashtags inside the story body itself, for example
// "Warga membersihkan sungai. #sungai #gotongroyong", and the first
// four distinct ones are shown as chips on the card. Nothing is
// generated for the visitor: no category tag, no country tag, no
// kindness tag, and no added #goodnews. The stored body is never
// changed; only the card summary and the 24-hour viewer description
// have the chip hashtags taken out so they are not shown twice. The
// Read story page keeps the visitor's original words whole.
//
// A hashtag is a word beginning with #: letters (including accented
// letters), digits, and underscores after the #, at least one letter,
// and 1 to 24 characters after the #. A lone #, a digits-only word, a
// word longer than 24 characters, and the fragment of a link (the #
// in https://example.com/page#part) are not hashtags. Hashtags past
// the fourth distinct one stay as ordinary words in the summary, so
// no visitor writing silently disappears.

export interface VisitorHashtags {
  // Chip labels without the leading #, first-written form kept,
  // duplicates (any letter case) shown once, at most four.
  tags: string[];
  // The body with every occurrence of a chip hashtag removed and the
  // leftover spacing and punctuation tidied. Hashtags past the fourth
  // distinct one, and words that are not hashtags, stay untouched.
  cleaned: string;
}

const MAX_CHIPS = 4;
const MAX_TAG_LENGTH = 24;

// The # must start a word: at the start of the text or after
// whitespace or opening punctuation. A # glued to a letter, digit,
// slash, or dot belongs to a link or another word, never a hashtag.
const HASHTAG_PATTERN =
  /(^|[\s(\[{"'“‘«])#([\p{L}\p{N}_]+)/gu;
const HAS_LETTER = /\p{L}/u;

interface HashtagMatch {
  tag: string;
  normalized: string;
  start: number; // index of the #
  end: number; // index just past the tag word
}

function findHashtags(body: string): HashtagMatch[] {
  const matches: HashtagMatch[] = [];
  for (const match of body.matchAll(HASHTAG_PATTERN)) {
    const tag = match[2] ?? "";
    // Count characters, not UTF-16 units, so accented and astral
    // letters each count once toward the 24-character limit.
    if ([...tag].length > MAX_TAG_LENGTH) continue;
    if (!HAS_LETTER.test(tag)) continue;
    const start = (match.index ?? 0) + (match[1] ?? "").length;
    matches.push({
      tag,
      normalized: tag.toLowerCase(),
      start,
      end: start + 1 + tag.length,
    });
  }
  return matches;
}

function tidySummary(text: string): string {
  return text
    .replace(/\(\s*\)|\[\s*\]|\{\s*\}/g, "")
    .replace(/[ \t]+/g, " ")
    .replace(/ +([.,!?;:%)\]}])/g, "$1")
    .replace(/([(\[{]) +/g, "$1")
    .split("\n")
    .map((line) => line.trim())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .replace(/^[,;:]\s*/, "")
    .trim();
}

export function visitorHashtags(body: string): VisitorHashtags {
  const matches = findHashtags(body);
  const tags: string[] = [];
  const chipKeys = new Set<string>();
  for (const match of matches) {
    if (chipKeys.has(match.normalized)) continue;
    if (tags.length >= MAX_CHIPS) break;
    chipKeys.add(match.normalized);
    tags.push(match.tag);
  }
  if (tags.length === 0) return { tags, cleaned: body };

  let cleaned = "";
  let cursor = 0;
  for (const match of matches) {
    if (!chipKeys.has(match.normalized)) continue;
    cleaned += body.slice(cursor, match.start);
    cursor = match.end;
  }
  cleaned += body.slice(cursor);
  return { tags, cleaned: tidySummary(cleaned) };
}

// Search text for a visitor body: the hashtags with and without the
// # so searching "sungai" and "#sungai" both find a post tagged
// #sungai. The body itself is already searched as written; this adds
// the bare tag words for hashtags whose body form carries punctuation
// or letter case a plain substring search might miss.
export function visitorHashtagSearchText(body: string): string {
  return visitorHashtags(body)
    .tags.map((tag) => `#${tag.toLowerCase()} ${tag.toLowerCase()}`)
    .join(" ");
}
