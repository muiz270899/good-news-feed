// Card-front word limit (Muiz, 25 Dec 2026): every feed card shows
// at most the first 30 words. The full text stays untouched in Read
// story. No writing bot is involved; this only limits what the card
// displays. For visitor posts the caller passes the body after chip
// hashtags have been taken out, so chip hashtags do not count toward
// the 30 words. A fifth hashtag that stayed as an ordinary word does
// count, exactly like any other word.

export const CARD_SUMMARY_MAX_WORDS = 30;

export function cardSummaryWords(text: string): string[] {
  return text.trim().split(/\s+/u).filter(Boolean);
}

export function truncateCardSummary(
  text: string,
  maxWords = CARD_SUMMARY_MAX_WORDS,
): string {
  const words = cardSummaryWords(text);
  if (words.length <= maxWords) return text.trim();
  const shown = words.slice(0, maxWords).join(" ");
  // The ellipsis sits directly after the thirtieth word. Trailing
  // sentence punctuation is dropped first so the card never shows a
  // doubled mark such as "word.…"; the stored text is not changed.
  return `${shown.replace(/[,.;:!?]+$/u, "")}…`;
}
