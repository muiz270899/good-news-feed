// Pure display rules for the 24-hour visitor story viewer
// (Muiz, 26 Dec 2026, from his own test screenshot): the title or
// short description appears once, large, on the story background
// itself; the full description appears once below it on the same
// transparent background; metadata never repeats a part; and an
// http/https address written inside the description becomes a safe
// tappable link without ever turning visitor text into HTML.

export interface DescriptionSegment {
  text: string;
  href: string | null;
}

const URL_PATTERN = /https?:\/\/[^\s<>"'`]+/gi;

// Split visitor description text into plain segments and link
// segments. Only http/https addresses become links; trailing
// sentence punctuation stays outside the link, and an address that
// does not parse as a real http/https URL stays plain text. The
// caller renders segments as React text and <a> elements, so no
// visitor-written HTML can ever reach the page.
export function splitDescriptionLinks(text: string): DescriptionSegment[] {
  const segments: DescriptionSegment[] = [];
  let lastIndex = 0;
  for (const match of text.matchAll(URL_PATTERN)) {
    const raw = match[0];
    const start = match.index ?? 0;
    let href = raw;
    // Sentence punctuation after an address is not part of it:
    // "kunjungi https://kemenag.go.id/layanan . Melalui" and
    // "(https://example.com/page)." keep their punctuation as text.
    while (/[.,;:!?]$/.test(href)) href = href.slice(0, -1);
    for (const [open, close] of [
      ["(", ")"],
      ["[", "]"],
      ["{", "}"],
    ] as const) {
      while (
        href.endsWith(close) &&
        href.split(close).length > href.split(open).length
      ) {
        href = href.slice(0, -1);
      }
    }
    let valid = false;
    try {
      const url = new URL(href);
      valid =
        (url.protocol === "http:" || url.protocol === "https:") &&
        url.hostname.includes(".");
    } catch {
      valid = false;
    }
    if (!valid) continue;
    if (start > lastIndex) {
      segments.push({ text: text.slice(lastIndex, start), href: null });
    }
    segments.push({ text: href, href });
    lastIndex = start + href.length;
  }
  if (lastIndex < text.length) {
    segments.push({ text: text.slice(lastIndex), href: null });
  }
  return segments.length > 0 ? segments : [{ text, href: null }];
}

export function descriptionHasLink(text: string): boolean {
  return splitDescriptionLinks(text).some((segment) => segment.href !== null);
}

// Caption metadata under a visitor story, with no repeated part.
// The header already names the country and the remaining time, so
// the metadata shows the place without its country suffix (or the
// country once when no finer place was written), the category or
// chip once, and the region only when it says something the country
// does not already say: Indonesia in Indonesia is not repeated,
// while Malaysia in Southeast Asia still adds information.
export function reelMetaParts(input: {
  place: string;
  country: string;
  categoryLabel: string;
  regionLabel: string;
}): string[] {
  const place = input.place.trim();
  const country = input.country.trim();
  let placePart = place;
  if (place && country) {
    if (place.toLowerCase() === country.toLowerCase()) {
      placePart = "";
    } else {
      for (const separator of [", ", " · ", " - "]) {
        const suffix = `${separator}${country}`;
        if (place.toLowerCase().endsWith(suffix.toLowerCase())) {
          placePart = place.slice(0, -suffix.length).trim();
          break;
        }
      }
    }
  }
  const parts: string[] = [];
  const seen = new Set<string>();
  const add = (part: string) => {
    const clean = part.trim();
    if (!clean) return;
    const key = clean.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    parts.push(clean);
  };
  add(placePart || country);
  // Muiz, 26 Dec 2026: the visitor category label "From you /
  // Dari kamu" is deleted from this lower caption, leaving just
  // the place or country. Real categories still show. The guard
  // lives here too so the label cannot return through this path.
  const category = input.categoryLabel.trim();
  if (!/^(from you|dari kamu)$/i.test(category)) add(category);
  // The region adds nothing when it is the country itself.
  if (input.regionLabel.trim().toLowerCase() !== country.toLowerCase()) {
    add(input.regionLabel);
  }
  return parts;
}

export interface ReelDisplayPlan {
  /** Large words on the story background itself, or null. */
  bigText: string | null;
  /** Title above the description in the lower text area, or null. */
  captionTitle: string | null;
  /** Full description in the lower text area, or null. */
  captionBody: string | null;
}

// One showing of each piece of writing, never the same title or
// description twice (Muiz's screenshot showed "Testing and
// download" large on the blue and again as the black panel title):
// - Text story with a title: the title is large on the colour, the
//   full description sits below it on the same colour.
// - Text story with only a short description, chip label, or emoji:
//   those words are the large centre of the story, nothing repeats
//   below except metadata and controls.
// - Text story with only a long description, or one carrying a
//   link: the description shows once below, linkified and
//   scrollable; the caller puts the category words large above.
// - Photo story: the photo fills the viewer, the title and full
//   description show once over its lower part.
export function reelDisplayPlan(input: {
  hasPhoto: boolean;
  title: string;
  body: string;
}): ReelDisplayPlan {
  const title = input.title.trim();
  const body = input.body.trim();
  const captionBody = body && body !== title ? body : null;
  if (input.hasPhoto) {
    return { bigText: null, captionTitle: title || null, captionBody };
  }
  if (title) {
    return { bigText: title, captionTitle: null, captionBody };
  }
  if (body && body.length <= 90 && !descriptionHasLink(body)) {
    return { bigText: body, captionTitle: null, captionBody: null };
  }
  return { bigText: null, captionTitle: null, captionBody };
}

// Large-word size steps so a long title stays readable inside the
// story background instead of running off the phone screen.
export function reelBigTextClass(text: string): string {
  const length = [...text].length;
  if (length <= 42) return "reel-big-short";
  if (length <= 90) return "reel-big-medium";
  return "reel-big-long";
}
