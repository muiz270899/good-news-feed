// Typed client for this server's own JSON API.
//
// Every visitor of this public address talks to the same server and the
// same shared database: POST /api/<action> with the action arguments as
// JSON. There is no Muse account, no per-visitor copy, and no browser
// storage for posts, reels, likes, or comments — the server response is
// the single source of truth, so a creation or deletion by one visitor
// is what every other visitor reads next.

export interface VisitorPost {
  id: number;
  title: string;
  body: string;
  place: string;
  countryCode: string;
  countryKey: string;
  countryEn: string;
  countryId: string;
  region: "id" | "sea" | "world";
  sourceUrl: string | null;
  photoUrl: string | null;
  /** Credit written by the photo-source bot; null on old posts. */
  photoCredit: string | null;
  /** Card category decided by the bot from the source page; null on
   * old posts, which keep the "From you / Dari kamu" label. */
  category: string | null;
  authorName: string | null;
  authorKind: "owner" | "named" | "visitor";
  canDelete: boolean;
  createdAt: string;
  /** "auto" = inserted by the discovery bot, labelled on the card. */
  originKind: "visitor" | "auto";
  titleEn: string | null;
  titleId: string | null;
  bodyEn: string | null;
  bodyId: string | null;
  placeEn: string | null;
  placeId: string | null;
  publisher: string | null;
  /** Source story date for auto posts; null for visitor posts. */
  storyDate: string | null;
}

export interface FeedComment {
  id: number;
  storyKey: string;
  body: string;
  authorName: string | null;
  authorKind: "owner" | "named" | "visitor";
  canDelete: boolean;
  createdAt: string;
}

export interface VisitorReel {
  id: number;
  title: string;
  body: string;
  place: string;
  countryCode: string;
  countryKey: string;
  countryEn: string;
  countryId: string;
  region: "id" | "sea" | "world";
  /** Null on a visitor's own story shared without a source link. */
  sourceUrl: string | null;
  /** True only when a pasted source link passed the checker bot and
   * photo match. A no-link story is never verified. */
  sourceChecked: boolean;
  photoUrl: string | null;
  bgColor: string | null;
  photoCredit: string | null;
  category: string | null;
  authorName: string | null;
  authorKind: "owner" | "named" | "visitor";
  canDelete: boolean;
  /** True only on the creator's own view of a story hidden by the
   * report-review bot from other visitors. */
  hidden: boolean;
  createdAt: string;
  expiresAt: string;
}

export interface ReelComment {
  id: number;
  reelId: number;
  body: string;
  authorName: string | null;
  authorKind: "owner" | "named" | "visitor";
  canDelete: boolean;
  createdAt: string;
}

export interface LegacyReelComment {
  id: number;
  countryKey: string;
  storyKey: string;
  body: string;
  authorName: string | null;
  authorKind: "owner" | "named" | "visitor";
  canDelete: boolean;
  createdAt: string;
}

export interface ViewerInfo {
  isOwner: boolean;
  canWrite: boolean;
  name: string | null;
}

// Light index row for every permanent visitor post, used for total
// counts, search, and source-country matching beyond the latest 200
// cards. The response field keeps its old internal calendarPosts name.
export interface PermanentPostIndex {
  id: number;
  title: string;
  body: string;
  place: string;
  countryCode: string;
  countryKey: string;
  countryEn: string;
  countryId: string;
  region: "id" | "sea" | "world";
  sourceUrl: string | null;
  category: string | null;
  authorName: string | null;
  createdAt: string;
  /** "auto" = inserted by the discovery bot, labelled on the card. */
  originKind: "visitor" | "auto";
  titleEn: string | null;
  titleId: string | null;
  bodyEn: string | null;
  bodyId: string | null;
  placeEn: string | null;
  placeId: string | null;
  publisher: string | null;
  /** Source story date for auto posts; null for visitor posts. */
  storyDate: string | null;
}

export interface ListFeedResponse {
  posts: VisitorPost[];
  calendarPosts: PermanentPostIndex[];
  likeCounts: Record<string, number>;
  myLikes: string[];
  comments: FeedComment[];
  viewer: ViewerInfo;
}

/** The only three reactions on a 24-hour good-news story, in order. */
export type ReelReaction = "warm-hug" | "heart" | "hug-support";
export type ReelReactionCounts = Record<ReelReaction, number>;

export interface ListReelsResponse {
  reels: VisitorReel[];
  legacyCountries: {
    countryKey: string;
    countryEn: string;
    countryId: string;
    expiresAt: string;
  }[];
  likeCounts: Record<string, number>;
  myLikes: number[];
  /** Per-story warm-hug/heart/hug-support counts; old likes are heart. */
  reactionCounts: Record<string, ReelReactionCounts>;
  /** This visitor's active reaction per story id, if any. */
  myReactions: Record<string, ReelReaction>;
  /** Distinct visitors who started a share, per story id. */
  shareCounts: Record<string, number>;
  /** Story ids this visitor has already shared. */
  myShares: number[];
  /** Story ids this visitor has already reported. */
  myReports: number[];
  comments: ReelComment[];
  legacyComments: LegacyReelComment[];
  viewer: ViewerInfo;
}

export interface CreateContentArgs {
  token: string;
  title: string;
  body: string;
  place: string;
  countryCode: string;
  countryKey: string;
  countryEn: string;
  countryId: string;
  region: "id" | "sea" | "world";
  sourceUrl: string;
  photoMatch: { sessionId: string; candidateIndex: number; score: number };
}

// Camera-first 24-hour visitor story (Muiz, 26 Dec 2026): caption
// and place may be empty, no headline is forced, and the source link
// is optional. With a link, photoMatch proves the photo came from
// that source page. Without a link, photoData carries the visitor's
// own compressed photo and the story is labelled as having no
// source link. The permanent feed post args above are unchanged.
export interface CreateReelArgs {
  token: string;
  title: string;
  body: string;
  place: string;
  countryCode: string;
  countryKey: string;
  countryEn: string;
  countryId: string;
  region: "id" | "sea" | "world";
  sourceUrl: string;
  intent?:
    | "good-moment"
    | "helping"
    | "nature"
    | "family"
    | "animals-plants"
    | "small-win"
    | "health"
    | "learning"
    | "food-harvest"
    | "places"
    | "creativity"
    | "sport"
    | "community-teamwork"
    | "grateful";
  intentLabel?: string;
  bgColor?: "green" | "blue" | "yellow" | "pink" | "purple" | "cream";
  photoMatch?: { sessionId: string; candidateIndex: number; score: number };
  photoData?: { dataBase64: string; mimeType: string };
}

export interface PhotoCandidate {
  index: number;
  credit: string;
  variantPaths: string[];
}

export interface PhotoCandidatesResponse {
  sessionId: string;
  candidates: PhotoCandidate[];
}

interface ActionMap {
  photoCandidates: {
    args: { token: string; sourceUrl: string };
    response: PhotoCandidatesResponse;
  };
  listFeed: { args: { token: string }; response: ListFeedResponse };
  listFeedPosts: {
    args: { token: string; ids: number[] };
    response: { posts: VisitorPost[] };
  };
  createPost: { args: CreateContentArgs; response: { id: number } };
  deletePost: { args: { token: string; id: number }; response: { ok: true } };
  toggleLike: {
    args: { token: string; storyKey: string };
    response: { liked: boolean; count: number };
  };
  addComment: {
    args: { token: string; storyKey: string; body: string };
    response: { id: number };
  };
  deleteComment: { args: { token: string; id: number }; response: { ok: true } };
  listReels: { args: { token: string }; response: ListReelsResponse };
  createReel: {
    args: CreateReelArgs;
    response: { id: number; expiresAt: string; sourceChecked: boolean };
  };
  deleteReel: { args: { token: string; id: number }; response: { ok: true } };
  toggleReelLike: {
    args: { token: string; reelId: number };
    response: { liked: boolean; count: number };
  };
  reactReel: {
    args: { token: string; reelId: number; reaction: ReelReaction };
    response: {
      myReaction: ReelReaction | null;
      counts: ReelReactionCounts;
      count: number;
    };
  };
  shareReel: {
    args: {
      token: string;
      reelId: number;
      channel: "facebook" | "x" | "instagram" | "farcaster" | "copy";
    };
    response: { shared: true; count: number };
  };
  reportReel: {
    args: {
      token: string;
      reelId: number;
      reason:
        | "scam"
        | "spam"
        | "violence"
        | "sexual"
        | "hate"
        | "false-info"
        | "other";
      note: string;
    };
    response: { reported: true; already: boolean; hidden: boolean };
  };
  addReelComment: {
    args: { token: string; reelId: number; body: string };
    response: { id: number };
  };
  deleteReelComment: {
    args: { token: string; id: number };
    response: { ok: true };
  };
  addLegacyReelComment: {
    args: { token: string; countryKey: string; storyKey: string; body: string };
    response: { id: number };
  };
  deleteLegacyReelComment: {
    args: { token: string; id: number };
    response: { ok: true };
  };
}

export type ApiResponse<
  _Client,
  Name extends keyof ActionMap,
> = ActionMap[Name]["response"];

async function call<Name extends keyof ActionMap>(
  name: Name,
  args: ActionMap[Name]["args"],
): Promise<ActionMap[Name]["response"]> {
  let response: Response;
  try {
    response = await fetch(`/api/${name}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(args),
    });
  } catch {
    throw new Error(
      "Server tidak dapat dihubungi. Periksa sambungan internet lalu coba lagi.",
    );
  }
  const payload: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const message =
      payload &&
      typeof payload === "object" &&
      "error" in payload &&
      typeof (payload as { error?: unknown }).error === "string"
        ? (payload as { error: string }).error
        : "Permintaan gagal. Coba lagi.";
    throw new Error(message);
  }
  return payload as ActionMap[Name]["response"];
}

export const api = {
  photoCandidates: (args: ActionMap["photoCandidates"]["args"]) =>
    call("photoCandidates", args),
  listFeed: (args: ActionMap["listFeed"]["args"]) => call("listFeed", args),
  listFeedPosts: (args: ActionMap["listFeedPosts"]["args"]) =>
    call("listFeedPosts", args),
  createPost: (args: ActionMap["createPost"]["args"]) => call("createPost", args),
  deletePost: (args: ActionMap["deletePost"]["args"]) => call("deletePost", args),
  toggleLike: (args: ActionMap["toggleLike"]["args"]) => call("toggleLike", args),
  addComment: (args: ActionMap["addComment"]["args"]) => call("addComment", args),
  deleteComment: (args: ActionMap["deleteComment"]["args"]) =>
    call("deleteComment", args),
  listReels: (args: ActionMap["listReels"]["args"]) => call("listReels", args),
  createReel: (args: ActionMap["createReel"]["args"]) => call("createReel", args),
  deleteReel: (args: ActionMap["deleteReel"]["args"]) => call("deleteReel", args),
  toggleReelLike: (args: ActionMap["toggleReelLike"]["args"]) =>
    call("toggleReelLike", args),
  reactReel: (args: ActionMap["reactReel"]["args"]) => call("reactReel", args),
  shareReel: (args: ActionMap["shareReel"]["args"]) => call("shareReel", args),
  reportReel: (args: ActionMap["reportReel"]["args"]) => call("reportReel", args),
  addReelComment: (args: ActionMap["addReelComment"]["args"]) =>
    call("addReelComment", args),
  deleteReelComment: (args: ActionMap["deleteReelComment"]["args"]) =>
    call("deleteReelComment", args),
  addLegacyReelComment: (args: ActionMap["addLegacyReelComment"]["args"]) =>
    call("addLegacyReelComment", args),
  deleteLegacyReelComment: (args: ActionMap["deleteLegacyReelComment"]["args"]) =>
    call("deleteLegacyReelComment", args),
};
