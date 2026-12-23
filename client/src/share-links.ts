// One place builds every share destination. Permanent feed stories
// always share their unique Good News Feed address; reels deliberately
// have no sharePath, so they keep sharing the original source address.

export interface ShareLinkInput {
  title: string;
  sharePath: string | null;
  sourceUrl: string | null;
  origin: string;
}

export interface ShareDestinations {
  /** The address being shared: story address, or source for reels. */
  url: string;
  facebook: string;
  x: string;
  farcaster: string;
  /** Instagram has no web share intent here; this text is copied. */
  instagramCopyText: string;
  /** Text written by the copy-link choice. */
  copyText: string;
}

export function storyShareUrl(input: ShareLinkInput): string {
  return input.sharePath
    ? new URL(input.sharePath, input.origin).href
    : (input.sourceUrl ?? "");
}

export function shareDestinations(input: ShareLinkInput): ShareDestinations {
  const url = storyShareUrl(input);
  const text = input.title;
  const e = encodeURIComponent;
  return {
    url,
    facebook: `https://www.facebook.com/sharer/sharer.php?u=${e(url)}&quote=${e(text)}`,
    x: `https://twitter.com/intent/tweet?text=${e(text)}${url ? `&url=${e(url)}` : ""}`,
    farcaster: `https://warpcast.com/~/compose?text=${e(text)}${url ? `&embeds[]=${e(url)}` : ""}`,
    instagramCopyText: url || text,
    copyText: url,
  };
}
