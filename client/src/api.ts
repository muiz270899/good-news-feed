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
  authorName: string | null;
  authorKind: "owner" | "named" | "visitor";
  canDelete: boolean;
  createdAt: string;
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
  sourceUrl: string;
  photoUrl: string;
  authorName: string | null;
  authorKind: "owner" | "named" | "visitor";
  canDelete: boolean;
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
  authorName: string | null;
  createdAt: string;
}

export interface ListFeedResponse {
  posts: VisitorPost[];
  calendarPosts: PermanentPostIndex[];
  likeCounts: Record<string, number>;
  myLikes: string[];
  comments: FeedComment[];
  viewer: ViewerInfo;
}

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
  photo: { dataBase64: string; mimeType: string };
}

interface ActionMap {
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
    args: CreateContentArgs;
    response: { id: number; expiresAt: string };
  };
  deleteReel: { args: { token: string; id: number }; response: { ok: true } };
  toggleReelLike: {
    args: { token: string; reelId: number };
    response: { liked: boolean; count: number };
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
  addReelComment: (args: ActionMap["addReelComment"]["args"]) =>
    call("addReelComment", args),
  deleteReelComment: (args: ActionMap["deleteReelComment"]["args"]) =>
    call("deleteReelComment", args),
  addLegacyReelComment: (args: ActionMap["addLegacyReelComment"]["args"]) =>
    call("addLegacyReelComment", args),
  deleteLegacyReelComment: (args: ActionMap["deleteLegacyReelComment"]["args"]) =>
    call("deleteLegacyReelComment", args),
};
