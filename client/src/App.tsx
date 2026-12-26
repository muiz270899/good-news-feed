// Good News Feed — standalone shared-server version. The look, layout,
// copy and behaviour mirror the Muse version exactly; the difference is
// underneath: visitor posts, reels, likes and comments live in ONE
// shared database on this server, so every visitor of this public
// address sees the same feed and a creator's deletion removes the post
// for everyone. This file has no Muse / Hatch SDK dependency.

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type CSSProperties,
  type FormEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type ApiResponse, type ReelReaction } from "./api";
import { matchAttachedPhoto, PHOTO_MATCH_THRESHOLD } from "./photo-match";
import { CURATED, CURATED_CONTEXT } from "./stories";
import { shareDestinations, storyShareUrl } from "./share-links";
import { visitorHashtags, visitorHashtagSearchText } from "./hashtags";
import { truncateCardSummary } from "./card-summary";
import {
  INTEREST_CATS,
  INTERESTS_STORAGE_KEY,
  countInterests,
  hasInterests,
  interestsSignature,
  matchesInterests,
  sameInterestCountry,
  sanitizeInterests,
  type InterestChoice,
} from "./interests";
import {
  reelBigTextClass,
  reelDisplayPlan,
  reelMetaParts,
  splitDescriptionLinks,
} from "./reel-viewer";

type Lang = "en" | "id";
type Page = "home" | "liked" | "saved";
type FeedData = ApiResponse<typeof api, "listFeed">;
type VisitorPost = FeedData["posts"][number];
type FeedComment = FeedData["comments"][number];
type ReelData = ApiResponse<typeof api, "listReels">;
type VisitorReel = ReelData["reels"][number];
type ReelComment = ReelData["comments"][number];
type LegacyReelComment = ReelData["legacyComments"][number];

interface Story {
  key: string;
  kind: "curated" | "post";
  idNum: number;
  postId: number | null;
  region: "id" | "sea" | "world";
  cat: string;
  color: string;
  sortMs: number;
  newsSortMs: number;
  postedMs: number;
  postedDateKey: string | null;
  dateEn: string;
  dateId: string;
  placeEn: string;
  placeId: string;
  titleEn: string;
  titleId: string;
  summaryEn: string;
  summaryId: string;
  contextEn: string[];
  contextId: string[];
  sourceName: string;
  sourceUrl: string | null;
  // Unique Good News Feed address for permanent feed stories
  // (/story/curated-<id> or /story/post-<id>); null for reels, whose
  // share sheet keeps using the source link as before.
  sharePath: string | null;
  photoUrl: string | null;
  photoCredit: string;
  posterBig: string;
  posterSubEn: string;
  posterSubId: string;
  countryKey: string;
  countryEn: string;
  countryId: string;
  countryCode: string | null;
  authorName: string | null;
  authorKind: "owner" | "named" | "visitor" | "source";
  canDelete: boolean;
  /** "auto" posts were inserted by the discovery bot and carry the
   * "Automatically discovered / Ditemukan otomatis" label. */
  originKind: "curated" | "visitor" | "auto";
  publisher: string | null;
}

const PALETTE = ["#c4f041", "#bce6fa", "#aac2aa", "#fa8e66", "#f3bd77", "#9ec3d5", "#e0f661"];
const SHAPES = ["", "sh-circle", "sh-half", "sh-arch", "sh-quarter", "sh-tri", "sh-diamond", "sh-ring"];
const PHOTO_CREDIT: Record<number, string> = {
  14: "Nhân Dân",
  20: "Moorfields Eye Hospital",
  23: "LinesNews (photographer not named on source page)",
  24: "Inside News (Bangladesh)",
  25: "UNICEF/UNI1063433/Tistechok",
  26: "Difusión, via Inforegión",
  27: "Vincent Horison, Soit, Yanthi (Tzu Chi Medan)",
  28: "Sasaka Indonesia (photographer not named on source page)",
  29: "Department of National Parks, Wildlife and Plant Conservation, Thailand",
  30: "Città della Salute e della Scienza di Torino (photographer not named on source page)",
  31: "RwandaLink (photographer not named on source page)",
  32: "Ministry of Local Government and Community Development, Jamaica",
  33: "Nature and Culture International (photographer not named on source page)",
  34: "Counting Coral (photographer not named on source page)",
  35: "Marc Sanchez / SWNS, via Good News Network",
  36: "Samuel Moore, via Gavi / VaccinesWork",
};
// Muiz's final posted-date rule (25 Dec 2026): Today, 7 days,
// 30 days, and Pick a date follow the Asia/Jakarta date a post was
// first created in this feed, for curated, visitor, and automatic
// posts alike. The news date on each card stays the original source
// date and is shown separately as News/Berita, beside Posted/
// Diposting. Ranges are whole Asia/Jakarta calendar dates. Reels
// never enter this permanent-feed filter.
type DateFilter =
  | { kind: "today" }
  | { kind: "7" }
  | { kind: "30" }
  | { kind: "date"; date: string };

function jakartaDateKey(value: Date): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Jakarta",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(value);
  const part = (type: string) =>
    parts.find((item) => item.type === type)?.value ?? "";
  return `${part("year")}-${part("month")}-${part("day")}`;
}

function shiftedDateKey(dateKey: string, days: number): string {
  const [year = 1970, month = 1, day = 1] = dateKey.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, day + days))
    .toISOString()
    .slice(0, 10);
}

function dateFilterRange(
  filter: DateFilter,
  todayKey: string,
): [string, string] {
  if (filter.kind === "today") return [todayKey, todayKey];
  if (filter.kind === "7") return [shiftedDateKey(todayKey, -6), todayKey];
  if (filter.kind === "30") return [shiftedDateKey(todayKey, -29), todayKey];
  return [filter.date, filter.date];
}

function matchesDateFilter(
  dateKey: string,
  filter: DateFilter,
  todayKey: string,
): boolean {
  const [start, end] = dateFilterRange(filter, todayKey);
  return dateKey >= start && dateKey <= end;
}

function formatDateKey(dateKey: string, lang: Lang): string {
  const [year = 1970, month = 1, day = 1] = dateKey.split("-").map(Number);
  return new Intl.DateTimeFormat(lang === "id" ? "id-ID" : "en-GB", {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(Date.UTC(year, month - 1, day)));
}

function formatPostedDateKey(dateKey: string, lang: Lang): string {
  const [year = 1970, month = 1, day = 1] = dateKey.split("-").map(Number);
  return new Intl.DateTimeFormat(lang === "id" ? "id-ID" : "en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(Date.UTC(year, month - 1, day)));
}

// Muiz's curated Posted-date spread (25 Dec 2026, adjusted
// 26 Dec 2026 at Muiz's order): twelve curated cards posted
// 24 Dec and twenty-four posted 23 Dec, the day of this
// repository's first commit. No curated card is posted 22 Dec.
// The ID lists keep the exact card order shown before this
// spread, newest group first; the minute offsets are only a
// stable internal sort key inside each displayed date. The
// news date on every card stays the original source date.
const CURATED_POSTED_GROUPS: { day: number; ids: number[] }[] = [
  { day: 24, ids: [30, 31, 32, 34, 33, 29, 27, 35, 28, 36, 24, 26] },
  { day: 23, ids: [23, 25, 1, 19, 4, 14, 15, 2, 6, 20, 10, 21, 13, 11, 8, 5, 9, 3, 7, 22, 17, 16, 12, 18] },
];

function curatedPostedMoment(id: number): { dateKey: string; ms: number } {
  for (const group of CURATED_POSTED_GROUPS) {
    const index = group.ids.indexOf(id);
    if (index >= 0) {
      return {
        dateKey: `2026-12-${group.day}`,
        ms: Date.UTC(2026, 11, group.day, 16, 50 - index),
      };
    }
  }
  return { dateKey: "2026-12-23", ms: Date.UTC(2026, 11, 23, 16, 0) };
}

function compareFeedStories(
  a: { sortMs: number; newsSortMs: number; idNum: number },
  b: { sortMs: number; newsSortMs: number; idNum: number },
): number {
  return b.sortMs - a.sortMs || b.newsSortMs - a.newsSortMs || a.idNum - b.idNum;
}

const CAT_MOTIF: Record<string, string> = {
  wildlife: "paw",
  environment: "leaf",
  community: "heart",
  health: "cross",
  innovation: "spark",
  yours: "heart",
};

function Motif({ name }: { name: string }) {
  if (name === "paw")
    return (
      <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
        <ellipse cx="12" cy="16.5" rx="4.6" ry="3.8" />
        <circle cx="5.2" cy="11.5" r="2.1" />
        <circle cx="9" cy="7.6" r="2.3" />
        <circle cx="15" cy="7.6" r="2.3" />
        <circle cx="18.8" cy="11.5" r="2.1" />
      </svg>
    );
  if (name === "leaf")
    return (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" aria-hidden="true">
        <path d="M5 19C5 11 10 5 20 4c-.5 10-5.5 15-13 15M5 19c2-5 5.5-8.5 10-11" />
      </svg>
    );
  if (name === "cross")
    return (
      <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
        <path d="M10 3.5h4V10h6.5v4H14v6.5h-4V14H3.5v-4H10Z" />
      </svg>
    );
  if (name === "spark")
    return (
      <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
        <path d="M12 2.5 14.2 9.8 21.5 12 14.2 14.2 12 21.5 9.8 14.2 2.5 12 9.8 9.8Z" />
      </svg>
    );
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M12 20.7C6.4 16.9 3 13.6 3 9.9 3 7.2 5 5 7.6 5c1.7 0 3.3.9 4.4 2.4C13.1 5.9 14.7 5 16.4 5 19 5 21 7.2 21 9.9c0 3.7-3.4 7-9 10.8Z" />
    </svg>
  );
}

function Icon({ name }: { name: string }) {
  const paths: Record<string, ReactNode> = {
    heart: <path d="M12 20.7C6.4 16.9 3 13.6 3 9.9 3 7.2 5 5 7.6 5c1.7 0 3.3.9 4.4 2.4C13.1 5.9 14.7 5 16.4 5 19 5 21 7.2 21 9.9c0 3.7-3.4 7-9 10.8Z" />,
    comment: <path d="M21 12a8 8 0 0 1-8 8H4l2.3-2.9A8 8 0 1 1 21 12Z" />,
    bookmark: <path d="M6.5 3.5h11V21L12 16.8 6.5 21Z" />,
    share: <path d="M13.5 5.5 20 3l-2.5 6.5M20 3l-8.6 8.6M10 5H5.5A1.5 1.5 0 0 0 4 6.5v12A1.5 1.5 0 0 0 5.5 20h12a1.5 1.5 0 0 0 1.5-1.5V14" />,
    home: <path d="M4 11 12 4l8 7M6 9.5V20h12V9.5" />,
    plus: <path d="M12 5v14M5 12h14" />,
    info: (
      <>
        <circle cx="12" cy="12" r="9" />
        <path d="M12 11v5.5" />
        <circle cx="12" cy="7.8" r="1.15" fill="currentColor" stroke="none" />
      </>
    ),
    trash: <path d="M4 7h16M9.5 7V4.5h5V7M6.5 7l1 13h9l1-13M10 11v5M14 11v5" />,
  };
  const width = name === "plus" ? "2.8" : name === "home" || name === "info" ? "2.1" : "2";
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={width}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {paths[name]}
    </svg>
  );
}

// The three good-news emoticons Muiz chose for the left of the
// story bottom row (26 Dec 2026 final), in this order: warm hug,
// heart, hug support. Good News Feed's own design, not copied
// from any other app's story row.
const REEL_REACTION_EMOJI: Record<ReelReaction, string> = {
  "warm-hug": "\u{1F917}",
  heart: "\u2764\uFE0F",
  "hug-support": "\u{1FAC2}",
};
function ReactionIcon({ reaction }: { reaction: ReelReaction }) {
  return (
    <span className="reel-reaction-emoji" aria-hidden="true">
      {REEL_REACTION_EMOJI[reaction]}
    </span>
  );
}

// Good News Feed's own share mark for the green pill at the
// bottom right of a 24-hour story: a rising sprout, good news
// passed on so it keeps growing. Drawn for this site; not any
// other app's share arrow.
function SproutShareIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.1"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M12 21v-8" />
      <path d="M12 13c0-3.2-2.4-5.4-6-5.4 0 3.6 2.2 5.4 6 5.4Z" />
      <path d="M12 10.5c0-3.4 2.5-5.7 6.2-5.7 0 3.8-2.3 5.7-6.2 5.7Z" />
    </svg>
  );
}

function ShareIcon({ name }: { name: string }) {
  if (name === "facebook")
    return (
      <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
        <path d="M13.6 21v-6.9h2.3l.35-2.7h-2.65V9.7c0-.78.22-1.31 1.34-1.31h1.43V5.98c-.25-.03-1.1-.11-2.08-.11-2.06 0-3.47 1.26-3.47 3.56v1.97H8.5v2.7h2.32V21h2.78Z" />
      </svg>
    );
  if (name === "x")
    return (
      <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
        <path d="M17.9 4h2.72l-5.95 6.8L21.66 20h-5.48l-4.29-5.6L6.98 20H4.25l6.36-7.27L3.9 4h5.62l3.88 5.12L17.9 4Zm-.96 14.36h1.51L8.7 5.56H7.08l9.86 12.8Z" />
      </svg>
    );
  if (name === "instagram")
    return (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
        <rect x="3.5" y="3.5" width="17" height="17" rx="5" />
        <circle cx="12" cy="12" r="4" />
        <circle cx="17.3" cy="6.7" r="1.15" fill="currentColor" stroke="none" />
      </svg>
    );
  if (name === "farcaster")
    return (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden="true">
        <path d="M5 20V10.5a7 7 0 0 1 14 0V20M5 14.5h14" />
      </svg>
    );
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="9" y="9" width="11" height="11" rx="2.5" />
      <path d="M5.5 15H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v.5" />
    </svg>
  );
}

// Live count words for the closing card and the region sentences:
// Muiz, 25 Dec 2026, the green closing card still said thirty-six
// while the feed held 37. These follow the live total (curated +
// automatically discovered + visitor home-feed posts; 24-hour
// visitor stories never count), so a bot or visitor post changes
// the sentence on the open page without a reload.
const ONES_EN = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen"];
const TENS_EN = ["", "", "twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"];
function numberWordEn(n: number): string {
  if (!Number.isInteger(n) || n < 0 || n > 999) return String(n);
  if (n < 20) return ONES_EN[n]!;
  if (n < 100) return TENS_EN[Math.floor(n / 10)] + (n % 10 ? `-${ONES_EN[n % 10]}` : "");
  return `${ONES_EN[Math.floor(n / 100)]} hundred${n % 100 ? ` ${numberWordEn(n % 100)}` : ""}`;
}
const ONES_ID = ["nol", "satu", "dua", "tiga", "empat", "lima", "enam", "tujuh", "delapan", "sembilan", "sepuluh", "sebelas"];
function numberWordId(n: number): string {
  if (!Number.isInteger(n) || n < 0 || n > 999) return String(n);
  if (n < 12) return ONES_ID[n]!;
  if (n < 20) return `${ONES_ID[n - 10]} belas`;
  if (n < 100) return `${ONES_ID[Math.floor(n / 10)]} puluh${n % 10 ? ` ${ONES_ID[n % 10]}` : ""}`;
  const hundreds = Math.floor(n / 100);
  return `${hundreds === 1 ? "seratus" : `${ONES_ID[hundreds]} ratus`}${n % 100 ? ` ${numberWordId(n % 100)}` : ""}`;
}
const capFirst = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
function ctaText(lang: Lang, total: number): string {
  return lang === "id"
    ? `${capFirst(numberWordId(total))} alasan terperiksa untuk merasa lebih baik tentang dunia, masing-masing satu ketukan dari sumber bernama. Bagikan umpan ini kepada seseorang yang terus doomscrolling.`
    : `${capFirst(numberWordEn(total))} checked reasons to feel better about the world, each one tap from its named source. Share the feed with someone who keeps doomscrolling.`;
}

// Page copy: the old version's EN body text and ID_TEXT, verbatim.
const PAGE = {
  en: {
    skip: "Skip to the feed", navCta: "Open the feed",
    heroNote: "no doomscrolling here, promise", heroRotSr: "good",
    heroH1a: "Only the", heroH1b: "stuff happening in the world.",
    heroP: "A social feed with one rule: every permanent feed story is a real, verifiable good thing — from Indonesia and across the world — linked straight to its named source. Use the plus button to create a permanent home-feed post. Use Create story in the 24-hour visitor stories panel for a separate visitor story everyone can see for 24 hours before it is deleted. No account. No outrage. Just proof the world is still working.",
    heroCta1: "Start reading", heroCta2: "How stories are found",
    hm1: "verified stories", hm2: "statistics", hm3: "source-linked", hm4: "accounts needed",
    c1: "Indonesia", c2: "Wildlife", c3: "Health", c4: "People",
    feedHand: "showing only good news", feedH2: "The good-news timeline. Only good things.",
    feedP: "Two separate paths: the plus button in the bottom navigation creates a permanent post for this home feed, while Create story in the 24-hour visitor stories panel creates a 24-hour visitor story in its country of origin's circle. A feed post never enters the visitor stories, and a visitor story never becomes a feed card. Tap a country circle to open its live visitor stories full-screen, one after another.",
    feedNote: "every card = one checked source",
    aboutHand: "what is this?", aboutH2: "A feed that refuses to ruin your day.",
    aboutP: "Most feeds are engineered to make you angry, because anger keeps you scrolling. This one is engineered the other way: permanent home-feed posts are checked against a named source and stay saved, while separate 24-hour visitor stories are visible to everyone for 24 hours before they are deleted.",
    orbitCore: "good news only",
    sats: ["Wildlife", "Health", "Schools", "Oceans", "Forests", "Villages", "Science", "Kids"],
    pr1h: "Real stories, named sources",
    pr1p: "Every post links to a named publisher — a UN agency, a zoo, a university, a city government. Where an outlet carried another organisation's report, that origin is named on the card too. If you cannot check it, it does not ship.",
    pr2h: "Good things happen everywhere",
    pr2p: "Good things are also happening around us. There are forests being cared for again, children achieving great things, fishers returning home safely, free treatment, and bridges connecting villages. From Southeast Asia to other countries, good things keep happening.",
    pr3h: "Open to everyone",
    pr3p: "No sign-up, no paywall, no algorithm deciding what you feel. Use the bottom plus button for a permanent home-feed post, or Create story for a separate 24-hour visitor story. Press All for every story, Indonesia for Indonesian stories, or All countries to choose a country. The simple date buttons are Today, 7 days, 30 days, and Pick a date; country, date, and search can narrow the feed together before you read the original in one tap.",
    bbHand: "the usual feed", bbH2: "Too many things pulling you away from what actually matters.",
    dooms: ["another crisis", "more outrage", "who is winning the argument?", "breaking: everything is broken", "doom, updated hourly", "rage bait"],
    bbSwap: "so we built the opposite →", bbCta: "See the good news",
    faqHand: "good questions", faqH2: "Straight answers.",
    faqP: "Everything about where the stories come from and what this feed is for.",
    faq: [
      ["Do I need an account to read?", "No. The feed is public and free for everyone. No sign-up, no paywall, no advertising tracking — open the page and read. The bottom plus button creates a permanent home-feed post; Create story creates a separate visitor story that every visitor can see for 24 hours before it is deleted. Feed and visitor-story likes and comments are kept separate."],
      ["Are these stories real?", "The permanent feed is: every feed post is a real reported event linked to a named publisher — a UN agency, a zoo, a university, a government — and you can open its source yourself. A 24-hour visitor story with a source link is checked the same way and labelled Source checked. A 24-hour visitor story without a link is that visitor’s own moment, labelled Visitor story · no source link; its title, description, and chip are lightly checked before it goes live, and it is not called verified."],
      ["Where do these stories come from?", "From places across Southeast Asia and other countries where the good news happened."],
      ["How does the All button work?", "All shows the whole permanent main feed. The number on the button is the live count of all permanent stories. Tapping All turns the For me view off and clears the country and date choices, while keeping the active search and without erasing your saved interests. While this page stays open and visible it checks again by itself about every 20 seconds, so new stories and live counts appear without reloading."],
      ["What is My interests?", "Tap \u2665 My interests and choose one or more favourite categories and/or favourite countries. A story matches when its category OR its country is one of your choices. After you choose, the button becomes \u2665 For me with the live number of matching stories. Your choices are stored only on your device, with no account, and are not sent to the server. This is for the permanent main feed, not the 24-hour visitor stories. Tapping All returns to the whole feed without erasing your choices."],
      ["How does the Indonesia button work?", "Indonesia shows only permanent main-feed stories that come from Indonesia. The number on the button is the live count of Indonesian stories."],
      ["How does All countries work?", "All countries opens the list of countries that have stories, each with its count, so you can choose one country and see the stories from that country. The country filter can be combined with interests, date, and search to narrow the results."],
      ["How do the date buttons work?", "Today, 7 days, 30 days, and Pick a date filter by the date each story was posted in Good News Feed, not by the date of the original news. Today means the current Asia/Jakarta date, 7 days means today and the six previous dates, 30 days means today and the twenty-nine previous dates, and Pick a date means one chosen date. The original news date stays written separately on each card beside the Posted date. The date filter can be combined with country, interests, and search. Tapping the active date button again, or its marker cross, clears only the date."],
      ["What is this for?", "This page was built for poidh Base Bounty 1627: “Build a social feed that only shows good things happening in the world.”"],
    ] as [string, string][],
    ctaHand: "one last thing", ctaH2: "End today on a good note.",
    ctaBtn: "Read the feed",
    footBig: "made with hope, in the world.",
    footNote1Pre: "Built for ",
    footNote1Post: " · Every permanent feed story links to a named source",
  },
  id: {
    skip: "Lewati ke umpan", navCta: "Buka umpan",
    heroNote: "tidak ada doomscrolling di sini, janji", heroRotSr: "baik",
    heroH1a: "Hanya hal", heroH1b: "yang terjadi di dunia.",
    heroP: "Umpan sosial dengan satu aturan: setiap cerita umpan permanen adalah hal baik yang nyata dan dapat diverifikasi — dari Indonesia dan seluruh dunia — tertaut langsung ke sumbernya yang bernama. Gunakan tombol tambah untuk membuat postingan umpan beranda permanen. Gunakan tombol Buat cerita pada panel Cerita pengunjung 24 jam untuk cerita pengunjung terpisah yang terlihat semua orang selama 24 jam sebelum terhapus. Tanpa akun. Tanpa kemarahan. Hanya bukti dunia masih bekerja.",
    heroCta1: "Mulai membaca", heroCta2: "Cara cerita ditemukan",
    hm1: "cerita terverifikasi", hm2: "statistik", hm3: "tertaut ke sumber", hm4: "akun dibutuhkan",
    c1: "Indonesia", c2: "Satwa liar", c3: "Kesehatan", c4: "Manusia",
    feedHand: "hanya menampilkan kabar baik", feedH2: "Linimasa kabar baiknya. Hanya hal baik.",
    feedP: "Ada dua jalan terpisah: tombol tambah pada navigasi bawah membuat postingan permanen untuk umpan beranda ini, sedangkan tombol Buat cerita pada panel Cerita pengunjung 24 jam membuat cerita pengunjung 24 jam pada lingkaran negara asalnya. Postingan umpan tidak pernah masuk cerita pengunjung, dan cerita pengunjung tidak pernah menjadi kartu umpan. Ketuk lingkaran negara untuk membuka cerita pengunjung yang masih hidup layar penuh berurutan.",
    feedNote: "setiap kartu = satu sumber terperiksa",
    aboutHand: "apa ini?", aboutH2: "Umpan yang menolak merusak harimu.",
    aboutP: "Kebanyakan umpan dirancang membuat kamu marah, karena kemarahan membuat kamu terus menggulir. Umpan ini dirancang sebaliknya: postingan umpan beranda permanen diperiksa terhadap sumbernya yang bernama dan tetap tersimpan, sedangkan cerita pengunjung 24 jam yang terpisah terlihat semua orang selama 24 jam sebelum terhapus.",
    orbitCore: "hanya kabar baik",
    sats: ["Satwa", "Sehat", "Sekolah", "Laut", "Hutan", "Desa", "Sains", "Anak"],
    pr1h: "Cerita nyata, sumber bernama",
    pr1p: "Setiap kiriman tertaut ke penerbit bernama — lembaga PBB, kebun binatang, universitas, pemerintah kota. Jika sebuah media memuat laporan organisasi lain, asal laporan itu juga disebut pada kartu. Jika tidak bisa diperiksa, tidak diterbitkan.",
    pr2h: "Hal baik terjadi di mana-mana",
    pr2p: "Hal baik juga ada di sekitar kita. Ada hutan yang kembali dijaga, anak-anak yang berprestasi, nelayan yang pulang dengan selamat, pengobatan gratis, dan jembatan yang menghubungkan desa. Dari Asia Tenggara sampai negara lain, hal baik terus terjadi.",
    pr3h: "Terbuka untuk semua orang",
    pr3p: "Tanpa pendaftaran, tanpa dinding bayar, tanpa algoritma yang menentukan perasaan kamu. Gunakan tombol tambah bawah untuk postingan umpan beranda permanen, atau tombol Buat cerita untuk cerita pengunjung 24 jam yang terpisah. Tekan Semua untuk semua cerita, Indonesia untuk cerita Indonesia, atau Semua negara untuk memilih negara. Tombol tanggal sederhananya adalah Hari ini, 7 hari, 30 hari, dan Pilih tanggal; negara, tanggal, dan pencarian dapat mempersempit umpan bersama-sama sebelum kamu membaca sumber aslinya dalam satu ketukan.",
    bbHand: "umpan yang biasa", bbH2: "Terlalu banyak hal menarikmu menjauh dari yang benar-benar penting.",
    dooms: ["krisis lagi", "kemarahan lagi", "siapa menang debat?", "terkini: semua rusak", "malapetaka, diperbarui tiap jam", "umpan kemarahan"],
    bbSwap: "jadi kami membuat kebalikannya →", bbCta: "Lihat kabar baiknya",
    faqHand: "pertanyaan bagus", faqH2: "Jawaban lurus.",
    faqP: "Semua tentang asal cerita dan untuk apa halaman ini.",
    faq: [
      ["Apakah saya perlu akun untuk membaca?", "Tidak. Umpannya publik dan gratis untuk siapa pun. Tidak ada pendaftaran, tidak ada dinding bayar, dan tidak ada pelacakan iklan — buka halamannya dan baca. Tombol tambah bawah membuat postingan umpan beranda permanen; tombol Buat cerita membuat cerita pengunjung terpisah yang terlihat semua pengunjung selama 24 jam sebelum terhapus. Suka dan komentar umpan serta cerita pengunjung disimpan terpisah."],
      ["Apakah cerita ini nyata?", "Umpan permanennya nyata: setiap postingan umpan adalah peristiwa nyata yang dilaporkan dan tertaut ke penerbit bernama — lembaga PBB, kebun binatang, universitas, pemerintah — dan sumbernya dapat kamu buka sendiri. Cerita pengunjung 24 jam dengan tautan sumber diperiksa dengan cara yang sama dan berlabel Sumber diperiksa. Cerita pengunjung 24 jam tanpa tautan adalah momen pengunjung itu sendiri, berlabel Cerita pengunjung · tanpa tautan sumber; judul, deskripsi, dan kepingnya diperiksa ringan sebelum tayang, dan cerita itu tidak disebut terverifikasi."],
      ["Dari mana saja cerita ini berasal?", "Dari tempat-tempat di Asia Tenggara dan negara lain tempat kabar baik itu terjadi."],
      ["Bagaimana cara kerja tombol Semua?", "Semua menampilkan seluruh umpan utama permanen. Angka pada tombol adalah hitungan hidup semua cerita permanen. Mengetuk Semua mematikan tampilan Untuk saya dan menghapus pilihan negara dan tanggal, sambil mempertahankan pencarian yang sedang aktif dan tanpa menghapus pilihan minat yang tersimpan di perangkat. Selama halaman ini terbuka dan terlihat, halaman memeriksa lagi sendiri kira-kira tiap 20 detik, sehingga cerita baru dan hitungan hidup tampil tanpa memuat ulang."],
      ["Apa itu Minat saya?", "Ketuk \u2665 Minat saya, lalu pilih satu atau beberapa kategori kesukaan dan/atau negara kesukaan. Cerita cocok bila kategorinya ATAU negaranya sesuai pilihanmu. Sesudah memilih, tombol berubah menjadi \u2665 Untuk saya plus angka hidup cerita yang cocok. Pilihanmu hanya tersimpan di perangkatmu, tanpa akun, dan tidak dikirim ke server. Fitur ini untuk umpan utama permanen, bukan cerita pengunjung 24 jam. Mengetuk Semua kembali ke seluruh umpan tanpa menghapus pilihanmu."],
      ["Bagaimana cara kerja tombol Indonesia?", "Indonesia hanya menampilkan cerita umpan utama permanen yang berasal dari Indonesia. Angka pada tombol adalah hitungan hidup cerita Indonesia."],
      ["Bagaimana cara kerja Semua negara?", "Semua negara membuka daftar negara yang mempunyai cerita, masing-masing beserta jumlahnya, supaya kamu dapat memilih satu negara dan melihat cerita dari negara itu. Filter negara dapat digabung dengan minat, tanggal, dan pencarian untuk mempersempit hasil."],
      ["Bagaimana cara kerja tombol tanggal?", "Hari ini, 7 hari, 30 hari, dan Pilih tanggal menyaring menurut tanggal cerita diposting di Good News Feed, bukan tanggal berita aslinya. Hari ini berarti tanggal berjalan menurut Asia/Jakarta, 7 hari berarti hari berjalan dan enam tanggal sebelumnya, 30 hari berarti hari berjalan dan dua puluh sembilan tanggal sebelumnya, dan Pilih tanggal berarti satu tanggal pilihan. Tanggal berita asli tetap ditulis terpisah pada kartu di samping tanggal Diposting. Filter tanggal dapat digabung dengan negara, minat, dan pencarian. Mengetuk tombol tanggal aktif lagi, atau tanda silang penandanya, hanya menghapus tanggal."],
      ["Untuk apa halaman ini?", "Halaman ini dibuat untuk poidh Base Bounty 1627: “Bangun umpan sosial yang hanya menampilkan hal baik yang terjadi di dunia.”"],
    ] as [string, string][],
    ctaHand: "satu hal terakhir", ctaH2: "Akhiri hari ini dengan catatan baik.",
    ctaBtn: "Baca umpannya",
    footBig: "dibuat dengan harapan, di dunia.",
    footNote1Pre: "Dibuat untuk ",
    footNote1Post: " · Setiap cerita umpan permanen tertaut ke sumber bernama",
  },
};

// Interface strings: the old version's STR, verbatim except the few
// sentences that described browser-only storage.
const STR = {
  en: {
    allLabel: "All", indonesiaLabel: "Indonesia", hideCountries: "Hide countries", filterGroup: "Feed filters",
    interestBtn: "My interests", interestForMe: "For me", interestNew: "New",
    interestTitle: "My interests",
    interestIntro: "For the main feed. Your choices are saved only on this device — no account, and nothing is sent to the server. 24-hour visitor stories are not filtered or counted here.",
    interestCatsLabel: "Choose one or more of your interests", interestCountriesLabel: "Favourite countries (choose any number)",
    interestCountryPh: "Search a country…", interestCountryNone: "No country matches that name",
    interestRule: "A story matches when its category OR its country is one of your choices.",
    interestSee: (n: number) => (n > 0 ? `See ${n} ${n === 1 ? "story" : "stories"} for me` : "See stories for me"),
    interestNoneMatch: "No story matches yet. The button stays alive: when a matching story arrives, its number appears by itself.",
    interestClear: "Clear choices", interestClose: "Close my interests",
    interestRemoveCountry: (name: string) => `Remove ${name} from my interests`,
    interestActiveHint: "Showing stories that match your interests. Tap \u2665 For me to change them.",
    interestEmptyTitle: "No matching stories yet",
    interestEmptyText: "No permanent-feed story matches your chosen categories or countries yet. The \u2665 For me button stays alive — when a matching story arrives, its number appears by itself without reloading.",
    interestEdit: "Change interests", interestSeeAll: "See all stories",
    interestChosen: (n: number) => (n === 1 ? "1 choice saved on this device" : `${n} choices saved on this device`),
    storiesCount: (n: number) => (n === 1 ? "1 story" : `${n} stories`),
    countryActive: (label: string, n: number) => `Country: ${label} · ${n === 1 ? "1 story" : `${n} stories`}`,
    clearCountry: "Clear country filter",
    todayLabel: "Today", days7Label: "7 days", days30Label: "30 days", pickDateLabel: "Pick a date",
    dateActive: (label: string, n: number) => `Date: ${label} · ${n === 1 ? "1 story" : `${n} stories`}`,
    clearDate: "Clear date filter",
    dateEmptyTitle: "No stories for this date choice",
    dateEmptyText: "No permanent-feed story matches this date together with the active country and search. Tap the active date button again or clear the date marker to widen the feed.",
    seeAllStories: "See all stories", loadingStories: "Loading the stories for this choice…",
    worldCountries: "Countries with stories", allCountries: "All countries",
    cats: { wildlife: "Wildlife", environment: "Environment", community: "Community", health: "Health", innovation: "Innovation", rescue: "Rescue", yours: "From you" } as Record<string, string>,
    regions: { id: "Indonesia", sea: "Southeast Asia", world: "World" } as Record<string, string>,
    like: "Like", photo: "Photo", comment: "Comment", save: "Save", share: "Share", read: "Read story", source: "Read at the source",
    home: "Home", likedTab: "Liked", savedTab: "Saved", info: "About", add: "Create feed post",
    searchPh: "Search stories, places, sources…", searchLabel: "Search stories",
    count: (n: number, total: number) => `Showing ${n} of ${total} stories`,
    emptyTitle: "Nothing here yet", emptyText: "No story matches. Try another word, or go back to the full feed.", reset: (total: number) => `Show all ${total} stories`,
    savedEmptyTitle: "No saved stories yet", savedEmptyText: "Tap Save on any story and it will wait for you here, even after you reload.",
    likedEmptyTitle: "No liked stories yet", likedEmptyText: "Tap Like on any story and it will wait for you here, even after you reload.",
    likedPageHand: "your favourites", likedPageTitle: "Liked feed", likedPageText: "Every story you liked, gathered in one place. Tap Like again on a story to take it off this page.",
    savedPageHand: "kept for later", savedPageTitle: "Saved feed", savedPageText: "Every story you saved, gathered in one place. Tap the save icon again on a story to take it off this page.",
    backHome: "Back to home", pageCount: (n: number) => (n === 1 ? "1 story" : `${n} stories`),
    likedEndTitle: "That's everything you liked.", savedEndTitle: "That's everything you saved.", pageEndText: "Head back to the main feed for more good things.",
    endHand: "that's the feed", endTitle: (n: number) => `${n} good things, for now — updated automatically.`, endText: "Every story above is real and linked to its named source. Come back tomorrow for more of the good stuff.", endInvite: "Got good news from your place? Create your own post and share it with every visitor.", endCreate: "Create a post", again: "Back to top",
    copied: "Story link copied", copiedBtn: "Copied", copyFailed: "Could not copy the link",
    likedToast: "Liked", unlikedToast: "Removed from liked", savedToast: "Saved", unsavedToast: "Removed from saved",
    dlgSource: "Open the source", dlgCopy: "Copy link", dlgClose: "Close", shareTitle: "Share this story",
    igCopied: "Link copied — paste it into your Instagram post, story, or message.",
    cmtTitle: "Comments", cmtEmpty: "No comments yet. Say something kind.", cmtLabel: "Your comment", cmtPh: "Write a kind comment…", cmtSend: "Post comment", you: "You",
    visitor: "A visitor", owner: "Feed owner", visitorPhoto: "Visitor photo", cmtDelete: "Delete",
    deleteCommentTitle: "Delete this comment?",
    deleteCommentText: (body: string) =>
      `The comment “${body}” will be deleted for every visitor. This cannot be undone.`,
    deleteCommentFailed: "The comment could not be deleted. Please try again.",
    createTitleLabel: "Headline", createTitlePh: "Something good happened…",
    createPlaceLabel: "Place", createPlacePh: "City, country", createPlaceListLabel: "Choose a country",
    createPlaceNone: "No country matches that name", createPlaceNeed: "Choose its country from the list",
    createBodyLabel: "What happened?", createBodyPhFeed: "Tell the full story…", createBodyPhReel: "Tell it in a sentence or two…",
    createBodyHintFeed: "Write the full story, up to 20,000 characters. The card shows the first 30 words and Read story shows all of it. You can write hashtags inside your story, for example #river #cleanup; up to four appear as tags on the card.",
    createBodyHintReel: "A 24-hour visitor story can be up to 320 characters. You can write hashtags inside your story, for example #river #cleanup; up to four appear as tags.",
    createPhotoLabel: "Photo", createPhotoBtn: "Choose a photo", createPhotoChange: "Change photo", createPhotoRemove: "Remove photo",
    createTitleRequired: "Headline is required — please fill it in.",
    createPlaceRequired: "Place is required — please fill it in.",
    createBodyRequired: "This field is required — tell what happened.",
    createBodyTooLongFeed: "Your story is too long — the limit is 20,000 characters. Shorten it and try again; nothing was cut or saved.",
    createBodyTooLongReel: "Your 24-hour story is too long — the limit is 320 characters. Shorten it and try again; nothing was cut or saved.",
    createPhotoRequired: "Photo is required — please choose a photo.",
    createSourceRequired: "Source link is required — please fill it in.",
    createPhotoHintFeed: "Shown on your permanent feed post for every visitor, with the photo credit written automatically by the bot.",
    createPhotoHintReel: "Shown on your story for every visitor, with the photo credit written automatically by the bot.",
    photoRuleShort: "The image must be taken directly from this source link.",
    photoRuleFull: "The image must be taken directly from the good-news source link you entered. Do not attach an image from anywhere else. The bot will open your source link, match your image against the images on the source page, and write the photo credit automatically. An image that does not match the source page will be rejected.",
    photoRuleInfoLabel: "Photo rule: read the full explanation",
    photoRuleClose: "Close the photo rule explanation",
    photoMatchFailed: "The bot rejected this upload because the image you attached does not match any image on its source link. The image must be taken directly from the good-news source link you entered; do not attach an image from anywhere else. Take one of the images on that source page, then try again.",
    createPhotoBad: "That file is not a photo",
    createSourceLabel: "Source link", createSourcePh: "Paste the good-news source link",
    createSourceBad: "⚠ Add a source link with a correct address — for example https://example.com. Paste the good-news source link there.",
    yourPhoto: "Your photo",
    createSending: "Checking the source link and matching the photo…",
    deletePost: "Delete my post", deletedToast: "Post deleted",
    deleteTitle: (title: string) => `Delete “${title}”?`,
    deleteText: "This post, its photo, likes, and comments will be deleted for every visitor. This cannot be undone.",
    deleteCancel: "Cancel", deleteAction: "Delete", deleting: "Deleting…",
    deleteFailed: "The post could not be deleted. Please try again.",
    createHandle: "Drag up to open the form fully, drag down to close it",
    reelsTitle: "24-hour visitor stories", reelsSub: "Only stories created here · separate from the home feed · visible to every visitor for 24 hours",
    createFeedTitle: "Create a home-feed post",
    createFeedText: "This post belongs to the permanent home feed. Every post is public and can be seen by everyone around the world without signing in. After the checker bot reads the required source link, matches your photo against the images on that source page, and writes the photo credit automatically, the post appears as a card in the home feed, joins its country of origin in the feed counts, and can be searched, liked, commented on, shared, and saved. It does not enter the visitor-story circles, has no countdown, and is not deleted after 24 hours. Only its creator can delete it.",
    createFeedSend: "Post to home feed", createFeedToast: "Feed post published — it is now in the home feed",
    createFeedFailedTitle: "This feed post was not published",
    createReel: "Create story",
    reelsEmpty: "No 24-hour visitor stories are live right now. Create the first one — every visitor can see it for 24 hours.",
    reelOpen: (title: string) => `Open visitor story: ${title}`,
    reelRemaining: (hours: number, minutes: number) =>
      hours > 0 ? `${hours}h ${minutes}m left` : minutes > 0 ? `${minutes}m left` : "Less than a minute left",
    createReelTitle: "Create a visitor story",
    createReelText: "This 24-hour visitor story is separate from the permanent feed and does not become a feed card. It is public, everyone can see it without signing in, and it is deleted automatically after exactly 24 hours with its photo, likes, and comments. Title and description are optional, a one-tap chip can state the good intent, and the source link may be left empty: without a link the story is labelled Visitor story · no source link; with a link the bot checks the source page and matches the photo, and the story is labelled Source checked.",
    createReelSend: "Post my story", createReelToast: "Story posted — every visitor can see it for 24 hours",
    createReelFailedTitle: "This story was not published",
    storyTakePhoto: "Take a photo", storyPickPhoto: "Choose a photo",
    storyPickText: "Start with a photo, or just write. Your story is public, everyone can see it without signing in, and it disappears by itself after exactly 24 hours.",
    storyCaptionPh: "Description (optional)…", storyTitlePh: "Title (optional)", storyEmojiLabel: "Add an emoji",
    storyCountryLabel: "Country of origin", storyCountryPh: "Country, for example Indonesia — or City, country",
    storyCountryRequired: "Choose the country of origin from the list.",
    storySourceLabel: "Have a source link? Paste it here (optional)",
    storySourcePh: "Source link (optional)",
    storySourceHint: "With a link, the bot checks that source page and matches your photo against it, then the story is labelled Source checked. Without a link, this is your own visitor story and is labelled Visitor story · no source link.",
    storyShare24: "Share for 24 hours", storySharing: "Sharing…",
    storyChangePhoto: "Change photo",
    storyLiveTitle: (time: string, date: string) => `✅ Live! It disappears tomorrow at ${time} (${date})`,
    storyLiveText: "Your story is public and everyone around the world can see it without signing in. It is deleted automatically after exactly 24 hours, together with its photo, reactions, and comments. It is now first in its country of origin's visitor-story list.",
    storyView: "View story",
    storyNoSourceLabel: "Visitor story · no source link",
    storySourceCheckedLabel: "Source checked",
    visitorStoryTitle: "Visitor story",
    reelMsgPh: "Comment…",
    reelMsgPublicHint: "Comments are visible to all visitors.",
    reelMsgSend: "Send", reelCommentNew: "New",
    reelCmtEmpty: "No comments yet. Write your first good-news comment.",
    reelCmtFailed: "Your comment was not sent yet. Your words stay in the column; please try sending again.",
    reactionWarmHug: "Warm hug", reactionHeart: "Love", reactionHugSupport: "Hug support", reelReactionsLabel: "Reactions",
    storyClearSource: "Clear the link and share as my own story",
    storyCaptionCount: (n: number) => `${n}/320 characters`,
    storyChecking: "Checking for a moment…",
    storyAddSource: "+ Add a source link (optional)",
    storyChooseCountry: "Choose country",
    storySearchCountry: "Search country…",
    storyCountryNearby: "Nearby first",
    storyCountryEmpty: "No country found. Try another name, for example Japan or Jepang.",
    storyCountryClear: "Clear typing",
    storyChips: [
      { key: "good-moment", label: "A good moment today" },
      { key: "helping", label: "Helping others" },
      { key: "nature", label: "Beautiful nature" },
      { key: "family", label: "Family and friends" },
      { key: "animals-plants", label: "Animals and plants" },
      { key: "small-win", label: "A small win" },
      { key: "health", label: "Health and energy" },
      { key: "learning", label: "Learning something new" },
      { key: "food-harvest", label: "Food and harvest" },
      { key: "places", label: "Places and journeys" },
      { key: "creativity", label: "Creativity and making" },
      { key: "sport", label: "Sport and movement" },
      { key: "community-teamwork", label: "Community and teamwork" },
      { key: "grateful", label: "Grateful today" },
    ] as const,
    storyMoreChips: "More", storyFewerChips: "Less",
    storyWriteOnly: "Write only", storyAddPhoto: "Add a photo",
    storyBgLabel: "Background colour",
    storyEmptyText: "Write a title or description, or pick one chip first",
    storyTextPreviewHint: "Your words on this colour — title, description, and chip are all optional, but a story without a photo needs at least one of them.",
    deleteReel: "Delete my story", deletedReelToast: "Story deleted",
    reportStory: "Report story", reportMenuLabel: "Story options",
    reportTitle: "Report this story",
    reportText: "The bot reviews every report and hides a story only when its content is clearly bad. A good or doubtful story stays visible.",
    reportReasons: [
      { key: "scam", label: "Scam" },
      { key: "spam", label: "Spam" },
      { key: "violence", label: "Violence" },
      { key: "sexual", label: "Sexual content" },
      { key: "hate", label: "Hate speech" },
      { key: "false-info", label: "False information" },
      { key: "other", label: "Other" },
    ] as const,
    reportNoteLabel: "Note (optional)", reportNotePh: "Tell us a little more (optional)…",
    reportSend: "Send report", reportSending: "Sending…",
    reportDone: "Thank you, your report has been received",
    reportAlready: "You have already reported this story",
    reportFailed: "Your report was not sent yet. Please try again.",
    storyHiddenLabel: "Hidden from other visitors by the report bot",
    deleteReelTitle: (title: string) => `Delete the story “${title}”?`,
    deleteReelText: "This story, its photo, likes, and comments will be deleted for every visitor now, before its 24 hours are over. This cannot be undone.",
    deleteReelFailed: "The story could not be deleted. Please try again.",
    reelPhoto: "Visitor story photo", yourReelPhoto: "Your story photo",
    prevReel: "Previous story", nextReel: "Next story",
    justNow: "Just now",
    infoCloseLabel: "Close About panel",
    shareHandle: "Drag up to open the share panel fully, drag down to close it",
    infoTitle: "Only the good stuff",
    autoLabel: "Automatically discovered", newsLabel: "News", postedLabel: "Posted",
    infoText: (total: number, visitor: number, auto: number) =>
      `A social feed with one rule: only good news. This permanent home feed contains ${total} ${total === 1 ? "story" : "stories"} (and will grow automatically), including ${visitor} visitor ${visitor === 1 ? "post" : "posts"} so far (live count) and ${auto} automatically discovered ${auto === 1 ? "post" : "posts"}. The visitor-post count changes as soon as a visitor post is accepted. The plus button in the bottom navigation creates a permanent home-feed post. Create story in the 24-hour visitor stories panel creates a separate visitor story that everyone can see for 24 hours before it is deleted.`,
    infoRuleGood: "Only good news.",
    infoRuleGoodText: "Every story in the permanent home feed is a real good thing happening in the world, checked against a named source you can open from its card. A visitor feed post carries the category the bot decides from its source page and the region of its country of origin, appears in the home feed and its country-of-origin feed count, and stays saved. It never enters the visitor-story circles and has no 24-hour countdown.",
    infoRuleCountry: "Feed posts and visitor stories join their country separately.",
    infoRuleCountryText: "Choose the country where it happened. A home-feed post joins that country in the permanent feed and its feed counts, but not its visitor-story circle. A visitor story joins that country of origin's visitor-story list for 24 hours, but does not become a feed card or enter feed counts. Their likes and comments are also separate.",
    infoRuleReview: "A checker bot reviews feed posts and visitor stories.",
    infoRuleReviewText: "The permanent home feed stays strict: before a visitor feed post appears, the checker bot opens its required source link, checks that the page itself is good news, matches the attached photo against that page's article images, writes the photo credit, and decides the category from that page. A 24-hour visitor story is lighter and different: it starts from the camera or gallery, its title and description are optional, one-tap chips can state the good intent, and the source link may be left empty. With a link, the same source and photo check applies and the story is labelled Source checked. Without a link it is the visitor's own story, labelled Visitor story · no source link and never called verified; before it goes live the bot lightly checks the title, description, and chip, and only something clearly not a good thing is stopped. The bot judges those words and, when given, the source page; it cannot reliably judge the camera photo itself. Any visitor can report a 24-hour story from the vertical three dots at its top right; the bot reviews every report and hides the story from other visitors only when its content is clearly bad, while a good or doubtful story stays visible.",
    infoRuleDiscovery: "A bot discovers fresh good news by itself.",
    infoRuleDiscoveryText: "Throughout the day, one post at a time with a gap between posts, the discovery bot reads trusted sources, checks the original source link, photo, date, place, and country, and inserts at most ten unique permanent posts a day labelled \u201cAutomatically discovered\u201d. The same happening from another publisher, a similar title, the same photo, or the same source link is rejected as a duplicate, and a doubtful candidate is rejected rather than inserted to reach the number. The date buttons follow the date a post was first created in this feed in Western Indonesian Time, while the News date on its card remains the original source date. Stories in this section passed the same source, photo, place, country, and duplicate gates. How it works: every 30 minutes the bot checks new candidates from trusted good-news sources against strict gates \u2014 a real positive outcome that already happened, an original source link, a photo taken directly from the source page with a clear credit, a proved place and country, and no duplicate source, event, title, or photo. Candidates that pass wait in a ready queue. A spaced insertion slot then re-checks the best ready candidate and inserts one story at a time, targeting ten unique automatic posts per day. Ten is a target, not a promise: fewer are inserted when fewer stories are worthy, and the gates are never lowered to reach the number. You can check every story yourself: each card names its publisher and links straight to the original article.",
    infoRuleReels: "Visitor stories live for 24 hours.",
    infoRuleReelsText: "Visitor stories are made with Create story: take or choose a photo, or Write only on a chosen background colour; optionally add a title, a description, emoji, or a one-tap good-intent chip, keep the guessed country chip or tap it to change, optionally add a source link, then Share for 24 hours. The fastest photo path is just photo, then Share; a story without a photo needs at least a title, a description, an emoji, or one chip. A new story appears first in its country of origin's visitor-story list without reloading, and the country circle follows the newest story. Every visitor can open a live visitor story without an account, with its remaining time, reactions, comments, sharing, and its source when one was given; only its creator can delete it early. Exactly 24 hours after creation it is deleted automatically and completely, together with its photo, reactions, and comments. Visitor stories never become feed cards and never enter the permanent feed counts.",
    countLabels: ["Stories", "Countries", "Visitor posts", "Automatically discovered", "Curated"],
    countLive: "LIVE",
    countNotes: [
      "All cards in the feed",
      "Where the stories come from",
      "Made by visitors; source checked by this website bot. Live count: changes when a post is accepted.",
      "From an original article on a source website; passed this website\u2019s source and photo gates",
      "Made by the makers of this website from original articles on source websites",
    ],
    infoOriginText: "The original article is on a source website such as Mongabay, UNICEF, or ANTARA; it was not made by Good News Feed. What the makers of this website made is the story card in the feed, with a credited photo, news date, posted date, and a link to that original article.",
    sourcesLabel: (n: number) => `The ${n} sources in this feed`, infoClose: "Back to the feed",
    rot: ["good", "hopeful", "kind", "bright"],
    loadError: "The shared feed could not be loaded.", retry: "Try again",
    viewOnly: "This access can read the feed but not create feed posts or visitor stories.",
    prevStory: "Previous story", nextStory: "Next story",
  },
  id: {
    allLabel: "Semua", indonesiaLabel: "Indonesia", hideCountries: "Sembunyikan negara", filterGroup: "Saringan umpan",
    interestBtn: "Minat saya", interestForMe: "Untuk saya", interestNew: "Baru",
    interestTitle: "Minat saya",
    interestIntro: "Untuk umpan utama. Pilihanmu tersimpan hanya di perangkat ini — tanpa akun, dan tidak ada yang dikirim ke server. Cerita pengunjung 24 jam tidak disaring dan tidak dihitung di sini.",
    interestCatsLabel: "Pilih satu atau beberapa minatmu", interestCountriesLabel: "Negara kesukaan (boleh lebih dari satu)",
    interestCountryPh: "Cari negara…", interestCountryNone: "Tidak ada negara yang cocok dengan nama itu",
    interestRule: "Cerita cocok bila kategorinya ATAU negaranya termasuk pilihanmu.",
    interestSee: (n: number) => (n > 0 ? `Lihat ${n} cerita untuk saya` : "Lihat cerita untuk saya"),
    interestNoneMatch: "Belum ada cerita yang cocok. Tombolnya tetap hidup: bila cerita yang cocok datang, angkanya muncul sendiri.",
    interestClear: "Hapus pilihan", interestClose: "Tutup minat saya",
    interestRemoveCountry: (name: string) => `Hapus ${name} dari minat saya`,
    interestActiveHint: "Menampilkan cerita yang sesuai minatmu. Ketuk \u2665 Untuk saya untuk mengubah minat.",
    interestEmptyTitle: "Belum ada cerita yang cocok",
    interestEmptyText: "Belum ada cerita umpan permanen yang cocok dengan kategori atau negara pilihanmu. Tombol \u2665 Untuk saya tetap hidup — bila cerita yang cocok datang, angkanya muncul sendiri tanpa memuat ulang.",
    interestEdit: "Ubah minat", interestSeeAll: "Lihat Semua",
    interestChosen: (n: number) => `${n} pilihan tersimpan di perangkat ini`,
    storiesCount: (n: number) => `${n} cerita`,
    countryActive: (label: string, n: number) => `Negara: ${label} · ${n} cerita`,
    clearCountry: "Hapus saringan negara",
    todayLabel: "Hari ini", days7Label: "7 hari", days30Label: "30 hari", pickDateLabel: "Pilih tanggal",
    dateActive: (label: string, n: number) => `Tanggal: ${label} · ${n} cerita`,
    clearDate: "Hapus saringan tanggal",
    dateEmptyTitle: "Tidak ada cerita pada pilihan tanggal ini",
    dateEmptyText: "Tidak ada cerita umpan permanen yang cocok dengan tanggal ini bersama negara dan pencarian yang aktif. Ketuk tombol tanggal aktif lagi atau hapus penanda tanggal untuk memperluas umpan.",
    seeAllStories: "Lihat semua cerita", loadingStories: "Memuat cerita untuk pilihan ini…",
    worldCountries: "Negara yang mempunyai cerita", allCountries: "Semua negara",
    cats: { wildlife: "Satwa liar", environment: "Lingkungan", community: "Komunitas", health: "Kesehatan", innovation: "Inovasi", rescue: "Penyelamatan", yours: "Dari kamu" } as Record<string, string>,
    regions: { id: "Indonesia", sea: "Asia Tenggara", world: "Dunia" } as Record<string, string>,
    like: "Suka", photo: "Foto", comment: "Komentar", save: "Simpan", share: "Bagikan", read: "Baca cerita", source: "Baca di sumbernya",
    home: "Beranda", likedTab: "Disukai", savedTab: "Tersimpan", info: "Tentang", add: "Buat postingan umpan",
    searchPh: "Cari cerita, tempat, sumber…", searchLabel: "Cari cerita",
    count: (n: number, total: number) => `Menampilkan ${n} dari ${total} cerita`,
    emptyTitle: "Belum ada di sini", emptyText: "Tidak ada cerita yang cocok. Coba kata lain, atau kembali ke umpan penuh.", reset: (total: number) => `Tampilkan ${total} cerita`,
    savedEmptyTitle: "Belum ada cerita tersimpan", savedEmptyText: "Ketuk Simpan pada cerita mana pun dan cerita itu menunggu di sini, juga sesudah dimuat ulang.",
    likedEmptyTitle: "Belum ada cerita disukai", likedEmptyText: "Ketuk Suka pada cerita mana pun dan cerita itu menunggu di sini, juga sesudah dimuat ulang.",
    likedPageHand: "kesukaanmu", likedPageTitle: "Umpan yang disukai", likedPageText: "Semua cerita yang kamu sukai, berkumpul di satu halaman. Ketuk Suka lagi pada sebuah cerita untuk mengeluarkannya dari halaman ini.",
    savedPageHand: "disimpan untuk nanti", savedPageTitle: "Umpan yang tersimpan", savedPageText: "Semua cerita yang kamu simpan, berkumpul di satu halaman. Ketuk ikon simpan lagi pada sebuah cerita untuk mengeluarkannya dari halaman ini.",
    backHome: "Kembali ke beranda", pageCount: (n: number) => `${n} cerita`,
    likedEndTitle: "Itu semua yang kamu sukai.", savedEndTitle: "Itu semua yang kamu simpan.", pageEndText: "Kembali ke umpan utama untuk kabar baik berikutnya.",
    endHand: "itulah umpannya", endTitle: (n: number) => `${n} hal baik, sejauh ini — diperbarui secara otomatis.`, endText: "Setiap cerita di atas nyata dan terhubung ke sumbernya yang bernama. Kembali besok untuk kabar baik berikutnya.", endInvite: "Punya kabar baik dari tempatmu? Buat postinganmu sendiri dan bagikan kepada semua pengunjung.", endCreate: "Buat postingan", again: "Kembali ke atas",
    copied: "Tautan cerita disalin", copiedBtn: "Tersalin", copyFailed: "Tautan gagal disalin",
    likedToast: "Disukai", unlikedToast: "Dihapus dari disukai", savedToast: "Tersimpan", unsavedToast: "Dihapus dari tersimpan",
    dlgSource: "Buka sumbernya", dlgCopy: "Salin tautan", dlgClose: "Tutup", shareTitle: "Bagikan cerita ini",
    igCopied: "Tautan tersalin, siap ditempel ke unggahan, cerita, atau pesan Instagram kamu.",
    cmtTitle: "Komentar", cmtEmpty: "Belum ada komentar. Sampaikan sesuatu yang baik.", cmtLabel: "Komentarmu", cmtPh: "Tulis komentar yang baik…", cmtSend: "Kirim komentar", you: "Kamu",
    visitor: "Pengunjung", owner: "Pemilik umpan", visitorPhoto: "Foto pengunjung", cmtDelete: "Hapus",
    deleteCommentTitle: "Hapus komentar ini?",
    deleteCommentText: (body: string) =>
      `Komentar “${body}” akan dihapus untuk semua pengunjung. Tindakan ini tidak dapat dibatalkan.`,
    deleteCommentFailed: "Komentar gagal dihapus. Silakan coba lagi.",
    createTitleLabel: "Judul", createTitlePh: "Ada hal baik yang terjadi…",
    createPlaceLabel: "Tempat", createPlacePh: "Kota, negara", createPlaceListLabel: "Pilih negara",
    createPlaceNone: "Tidak ada negara yang cocok dengan nama itu", createPlaceNeed: "Pilih negaranya dari daftar",
    createBodyLabel: "Apa yang terjadi?", createBodyPhFeed: "Ceritakan kisah lengkapnya…", createBodyPhReel: "Ceritakan dalam satu atau dua kalimat…",
    createBodyHintFeed: "Tulis cerita lengkapnya, paling banyak 20.000 aksara. Kartu menampilkan 30 kata pertama dan Baca cerita menampilkan seluruhnya. Kamu dapat menulis hashtag di dalam isi cerita, contohnya #sungai #gotongroyong; paling banyak empat tampil sebagai keping pada kartu.",
    createBodyHintReel: "Cerita pengunjung 24 jam paling banyak 320 aksara. Kamu dapat menulis hashtag di dalam isi cerita, contohnya #sungai #gotongroyong; paling banyak empat tampil sebagai keping.",
    createPhotoLabel: "Foto", createPhotoBtn: "Pilih foto", createPhotoChange: "Ganti foto", createPhotoRemove: "Hapus foto",
    createTitleRequired: "Judul wajib diisi.",
    createPlaceRequired: "Tempat wajib diisi.",
    createBodyRequired: "Kolom ini wajib diisi — ceritakan apa yang terjadi.",
    createBodyTooLongFeed: "Isi cerita terlalu panjang — batasnya 20.000 aksara. Pendekkan lalu coba lagi; tidak ada tulisan yang dipotong atau tersimpan.",
    createBodyTooLongReel: "Cerita 24 jam terlalu panjang — batasnya 320 aksara. Pendekkan lalu coba lagi; tidak ada tulisan yang dipotong atau tersimpan.",
    createPhotoRequired: "Foto wajib diisi — pilih foto.",
    createSourceRequired: "Tautan sumber wajib diisi.",
    createPhotoHintFeed: "Tampil pada postingan umpan permanen kamu untuk semua pengunjung, dengan sumber foto ditulis otomatis oleh bot.",
    createPhotoHintReel: "Tampil pada cerita kamu untuk semua pengunjung, dengan sumber foto ditulis otomatis oleh bot.",
    photoRuleShort: "Gambar wajib diambil langsung dari tautan sumber ini.",
    photoRuleFull: "Gambar wajib diambil langsung dari tautan sumber berita baik yang kamu masukkan. Jangan menempel gambar dari tempat lain. Bot akan membuka tautan sumbermu, mencocokkan gambar yang kamu tempel dengan gambar pada halaman sumber, dan menulis sumber fotonya secara otomatis. Gambar yang tidak cocok dengan halaman sumber akan ditolak.",
    photoRuleInfoLabel: "Aturan foto: baca penjelasan lengkapnya",
    photoRuleClose: "Tutup penjelasan aturan foto",
    photoMatchFailed: "Bot menolak unggahan ini karena gambar yang kamu tempel tidak cocok dengan gambar mana pun pada tautan sumbernya. Gambar wajib diambil langsung dari tautan sumber berita baik yang kamu masukkan; jangan menempel gambar dari tempat lain. Ambil salah satu gambar pada halaman sumber itu, lalu coba lagi.",
    createPhotoBad: "Berkas itu bukan foto",
    createSourceLabel: "Tautan sumber", createSourcePh: "Tempel tautan sumber berita baik",
    createSourceBad: "⚠ Isi tautan sumber dengan alamat yang benar, contoh https://contoh.com. Tempel tautan sumber berita baik di kolom itu.",
    yourPhoto: "Foto kamu",
    createSending: "Memeriksa tautan sumber dan mencocokkan foto…",
    deletePost: "Hapus unggahanku", deletedToast: "Unggahan dihapus",
    deleteTitle: (title: string) => `Hapus “${title}”?`,
    deleteText: "Postingan ini beserta foto, suka, dan komentarnya akan dihapus untuk semua pengunjung. Tindakan ini tidak dapat dibatalkan.",
    deleteCancel: "Batal", deleteAction: "Hapus", deleting: "Menghapus…",
    deleteFailed: "Postingan gagal dihapus. Silakan coba lagi.",
    createHandle: "Seret ke atas untuk membuka formulir sepenuhnya, seret ke bawah untuk menutupnya",
    reelsTitle: "Cerita pengunjung 24 jam", reelsSub: "Hanya cerita yang dibuat di sini · terpisah dari umpan beranda · terlihat semua pengunjung selama 24 jam",
    createFeedTitle: "Buat postingan umpan beranda",
    createFeedText: "Postingan ini milik umpan beranda permanen. Setiap postingan bersifat publik dan dapat dilihat semua orang di seluruh dunia tanpa masuk akun. Sesudah bot pemeriksa membaca tautan sumber yang wajib diisi, mencocokkan foto kamu dengan gambar pada halaman sumber itu, dan menulis sumber fotonya secara otomatis, postingan langsung tampil sebagai kartu di umpan beranda, masuk hitungan umpan negara asalnya, dan dapat dicari, disukai, dikomentari, dibagikan, serta disimpan. Postingan ini tidak masuk lingkaran cerita pengunjung, tidak mempunyai hitung mundur, dan tidak terhapus sesudah 24 jam. Hanya pembuatnya yang dapat menghapusnya.",
    createFeedSend: "Unggah ke umpan beranda", createFeedToast: "Postingan umpan terunggah — sekarang tampil di umpan beranda",
    createFeedFailedTitle: "Postingan umpan ini gagal diterbitkan",
    createReel: "Buat cerita",
    reelsEmpty: "Belum ada cerita pengunjung 24 jam yang masih hidup. Buat yang pertama — semua pengunjung dapat melihatnya selama 24 jam.",
    reelOpen: (title: string) => `Buka cerita pengunjung: ${title}`,
    reelRemaining: (hours: number, minutes: number) =>
      hours > 0 ? `${hours} jam ${minutes} menit lagi` : minutes > 0 ? `${minutes} menit lagi` : "Kurang dari satu menit lagi",
    createReelTitle: "Buat cerita pengunjung",
    createReelText: "Cerita pengunjung 24 jam ini terpisah dari umpan permanen dan tidak menjadi kartu umpan. Cerita ini publik, semua orang dapat melihatnya tanpa masuk akun, dan terhapus otomatis sesudah tepat 24 jam beserta foto, reaksi, dan komentarnya. Judul dan deskripsi boleh kosong, keping satu ketuk dapat menyatakan maksud baiknya, dan tautan sumber boleh dikosongkan: tanpa tautan cerita berlabel Cerita pengunjung · tanpa tautan sumber; dengan tautan bot memeriksa halaman sumber dan mencocokkan fotonya, lalu cerita berlabel Sumber diperiksa.",
    createReelSend: "Unggah cerita saya", createReelToast: "Cerita terunggah — semua pengunjung dapat melihatnya selama 24 jam",
    createReelFailedTitle: "Cerita ini gagal diterbitkan",
    storyTakePhoto: "Ambil foto", storyPickPhoto: "Pilih foto",
    storyPickText: "Mulai dari foto, atau tulis saja. Ceritamu bersifat publik, semua orang dapat melihatnya tanpa masuk akun, dan cerita itu hilang sendiri sesudah tepat 24 jam.",
    storyCaptionPh: "Deskripsi (boleh kosong)…", storyTitlePh: "Judul (boleh kosong)", storyEmojiLabel: "Tambahkan emoji",
    storyCountryLabel: "Negara asal", storyCountryPh: "Negara, contohnya Indonesia — atau Kota, negara",
    storyCountryRequired: "Pilih negara asalnya dari daftar.",
    storySourceLabel: "Punya tautan sumber? Tempel di sini (boleh kosong)",
    storySourcePh: "Tautan sumber (boleh kosong)",
    storySourceHint: "Dengan tautan, bot memeriksa halaman sumber itu dan mencocokkan fotomu dengannya, lalu cerita berlabel Sumber diperiksa. Tanpa tautan, ini kisah pengunjung sungguhan dari kamu dan berlabel Cerita pengunjung · tanpa tautan sumber.",
    storyShare24: "Bagikan 24 jam", storySharing: "Membagikan…",
    storyChangePhoto: "Ganti foto",
    storyLiveTitle: (time: string, date: string) => `✅ Tayang! Hilang besok jam ${time} (${date})`,
    storyLiveText: "Ceritamu bersifat publik dan dapat dilihat semua orang di seluruh dunia tanpa masuk akun. Cerita itu terhapus otomatis sesudah tepat 24 jam, beserta foto, reaksi, dan komentarnya. Sekarang cerita itu berada di urutan paling atas daftar cerita pengunjung negara asalnya.",
    storyView: "Lihat cerita",
    storyNoSourceLabel: "Cerita pengunjung · tanpa tautan sumber",
    storySourceCheckedLabel: "Sumber diperiksa",
    visitorStoryTitle: "Cerita pengunjung",
    reelMsgPh: "Komentari…",
    reelMsgPublicHint: "Komentar tampil untuk semua pengunjung.",
    reelMsgSend: "Kirim", reelCommentNew: "Baru",
    reelCmtEmpty: "Belum ada komentar. Tulis kabar baik pertamamu.",
    reelCmtFailed: "Komentar belum terkirim. Tulisanmu tetap di kolom; coba kirim lagi.",
    reactionWarmHug: "Peluk hangat", reactionHeart: "Hati", reactionHugSupport: "Berpelukan", reelReactionsLabel: "Reaksi",
    storyClearSource: "Kosongkan tautan dan bagikan sebagai kisah saya",
    storyCaptionCount: (n: number) => `${n}/320 aksara`,
    storyChecking: "Memeriksa sebentar…",
    storyAddSource: "+ Tambah tautan sumber (boleh kosong)",
    storyChooseCountry: "Pilih negara",
    storySearchCountry: "Cari negara…",
    storyCountryNearby: "Terdekat dahulu",
    storyCountryEmpty: "Negara tidak ditemukan. Coba nama lain, misalnya Jepang atau Japan.",
    storyCountryClear: "Hapus ketikan",
    storyChips: [
      { key: "good-moment", label: "Momen baik hari ini" },
      { key: "helping", label: "Membantu sesama" },
      { key: "nature", label: "Alam yang indah" },
      { key: "family", label: "Keluarga dan teman" },
      { key: "animals-plants", label: "Hewan dan tumbuhan" },
      { key: "small-win", label: "Prestasi kecil" },
      { key: "health", label: "Kesehatan dan semangat" },
      { key: "learning", label: "Belajar hal baru" },
      { key: "food-harvest", label: "Makanan dan panen" },
      { key: "places", label: "Tempat dan perjalanan" },
      { key: "creativity", label: "Karya dan kreativitas" },
      { key: "sport", label: "Olahraga dan gerak" },
      { key: "community-teamwork", label: "Komunitas dan gotong royong" },
      { key: "grateful", label: "Syukur hari ini" },
    ] as const,
    storyMoreChips: "Lainnya", storyFewerChips: "Tutup",
    storyWriteOnly: "Tulis saja", storyAddPhoto: "Tambah foto",
    storyBgLabel: "Warna latar",
    storyEmptyText: "Tulis judul, deskripsi, atau pilih satu keping dahulu",
    storyTextPreviewHint: "Tulisanmu di atas warna ini — judul, deskripsi, dan keping semuanya boleh kosong, tetapi cerita tanpa foto memerlukan paling sedikit satu di antaranya.",
    deleteReel: "Hapus cerita saya", deletedReelToast: "Cerita dihapus",
    reportStory: "Laporkan story", reportMenuLabel: "Pilihan story",
    reportTitle: "Laporkan story ini",
    reportText: "Bot memeriksa setiap laporan dan hanya menyembunyikan story bila isinya jelas buruk. Story yang baik atau meragukan tetap tampil.",
    reportReasons: [
      { key: "scam", label: "Penipuan" },
      { key: "spam", label: "Spam" },
      { key: "violence", label: "Kekerasan" },
      { key: "sexual", label: "Seksual" },
      { key: "hate", label: "Ujaran kebencian" },
      { key: "false-info", label: "Informasi palsu" },
      { key: "other", label: "Lainnya" },
    ] as const,
    reportNoteLabel: "Catatan (boleh kosong)", reportNotePh: "Ceritakan sedikit lagi (boleh kosong)…",
    reportSend: "Kirim laporan", reportSending: "Mengirim…",
    reportDone: "Terima kasih, laporanmu sudah diterima",
    reportAlready: "Kamu sudah melaporkan story ini",
    reportFailed: "Laporanmu belum terkirim. Coba lagi.",
    storyHiddenLabel: "Disembunyikan dari pengunjung lain oleh bot laporan",
    deleteReelTitle: (title: string) => `Hapus cerita “${title}”?`,
    deleteReelText: "Cerita ini beserta foto, suka, dan komentarnya akan dihapus untuk semua pengunjung sekarang, sebelum masa 24 jamnya selesai. Tindakan ini tidak dapat dibatalkan.",
    deleteReelFailed: "Cerita gagal dihapus. Silakan coba lagi.",
    reelPhoto: "Foto cerita pengunjung", yourReelPhoto: "Foto cerita kamu",
    prevReel: "Cerita sebelumnya", nextReel: "Cerita berikutnya",
    justNow: "Baru saja",
    infoCloseLabel: "Tutup panel Tentang",
    shareHandle: "Seret ke atas untuk membuka panel bagikan sepenuhnya, seret ke bawah untuk menutupnya",
    infoTitle: "Hanya kabar baik",
    autoLabel: "Ditemukan otomatis", newsLabel: "Berita", postedLabel: "Diposting",
    infoText: (total: number, visitor: number, auto: number) =>
      `Umpan sosial dengan satu aturan: hanya kabar baik. Umpan beranda permanen ini berisi ${total} cerita (akan bertambah secara otomatis), termasuk ${visitor} postingan pengunjung saat ini (angka aktif) dan ${auto} postingan ditemukan otomatis. Angka postingan pengunjung langsung berubah bila postingan pengunjung diterima. Tombol tambah pada navigasi bawah membuat postingan umpan beranda permanen. Tombol Buat cerita pada panel Cerita pengunjung 24 jam membuat cerita pengunjung terpisah yang terlihat semua orang selama 24 jam sebelum terhapus.`,
    infoRuleGood: "Hanya kabar baik.",
    infoRuleGoodText: "Setiap cerita pada umpan beranda permanen adalah hal baik nyata yang terjadi di dunia, diperiksa terhadap sumbernya yang bernama dan dapat dibuka dari kartunya. Postingan umpan pengunjung berlabel kategori yang ditentukan bot dari halaman sumbernya dan wilayah negara asalnya, tampil di umpan beranda dan hitungan umpan negara asalnya, serta tetap tersimpan. Postingan itu tidak pernah masuk lingkaran cerita pengunjung dan tidak mempunyai hitung mundur 24 jam.",
    infoRuleCountry: "Postingan umpan dan cerita pengunjung masuk negaranya secara terpisah.",
    infoRuleCountryText: "Pilih negara tempat kejadiannya. Postingan umpan beranda masuk negara itu pada umpan permanen dan hitungan umpannya, tetapi tidak masuk lingkaran cerita pengunjung negara tersebut. Cerita pengunjung masuk daftar cerita pengunjung negara asalnya selama 24 jam, tetapi tidak menjadi kartu umpan dan tidak masuk hitungan umpan. Suka dan komentar keduanya juga terpisah.",
    infoRuleReview: "Bot pemeriksa memeriksa postingan umpan dan cerita pengunjung.",
    infoRuleReviewText: "Umpan beranda permanen tetap ketat: sebelum postingan umpan pengunjung tampil, bot pemeriksa membuka tautan sumbernya yang wajib ada, memeriksa halaman itu benar kabar baik, mencocokkan foto yang ditempel dengan gambar isi berita pada halaman tersebut, menulis kredit fotonya, dan menentukan kategori dari halaman itu. Cerita pengunjung 24 jam lebih ringan dan berbeda: dimulai dari kamera atau galeri, judul dan deskripsinya boleh kosong, keping satu ketuk dapat menyatakan maksud baiknya, dan tautan sumber boleh dikosongkan. Dengan tautan, pemeriksaan sumber dan foto yang sama berlaku dan cerita berlabel Sumber diperiksa. Tanpa tautan, itu kisah pengunjung sendiri, berlabel Cerita pengunjung · tanpa tautan sumber dan tidak pernah disebut terverifikasi; sebelum tayang bot memeriksa ringan judul, deskripsi, dan kepingnya, dan hanya yang jelas bukan hal baik yang dihentikan. Bot menilai kata-kata itu dan, bila diisi, halaman sumbernya; bot tidak dapat menilai isi foto kamera secara andal. Setiap pengunjung dapat melaporkan story 24 jam dari titik tiga tegak di kanan atasnya; bot memeriksa setiap laporan dan hanya menyembunyikan story dari pengunjung lain bila isinya jelas buruk, sedangkan story yang baik atau meragukan tetap tampil.",
    infoRuleDiscovery: "Bot menemukan kabar baik segar sendiri.",
    infoRuleDiscoveryText: "Sepanjang hari, satu postingan pada satu waktu dengan jeda antarpostingan, bot penemuan membaca sumber tepercaya, memeriksa tautan sumber asli, foto, tanggal, tempat, dan negara, lalu memasukkan paling banyak sepuluh postingan permanen unik sehari berlabel \u201cDitemukan otomatis\u201d. Peristiwa yang sama dari penerbit lain, judul yang mirip, foto yang sama, atau tautan sumber yang sama ditolak sebagai postingan ganda, dan calon yang ragu ditolak, bukan dimasukkan demi mengejar angka. Tombol tanggal mengikuti tanggal postingan pertama dibuat di umpan ini menurut waktu Indonesia Barat, sedangkan tanggal Berita pada kartunya tetap tanggal sumber aslinya. Cerita di bagian ini lulus gerbang sumber, foto, tempat, negara, dan anti-duplikat yang sama. Cara kerjanya: setiap 30 menit bot memeriksa calon baru dari sumber kabar baik tepercaya dengan gerbang ketat \u2014 hasil positif nyata yang sudah terjadi, tautan sumber asli, foto yang diambil langsung dari halaman sumber dengan kredit yang jelas, tempat dan negara yang terbukti, serta tidak ada duplikat sumber, peristiwa, judul, atau foto. Calon yang lulus menunggu dalam antrean siap. Slot penyisipan berjarak kemudian memeriksa ulang calon siap terbaik dan menyisipkan satu cerita pada satu waktu, dengan target sepuluh postingan otomatis unik per hari. Sepuluh adalah target, bukan janji: lebih sedikit yang disisipkan bila lebih sedikit cerita yang layak, dan gerbangnya tidak pernah diturunkan demi mengejar angka. Kamu dapat memeriksa setiap cerita sendiri: setiap kartu menyebut penerbitnya dan tertaut langsung ke berita aslinya.",
    infoRuleReels: "Cerita pengunjung hidup selama 24 jam.",
    infoRuleReelsText: "Cerita pengunjung dibuat dengan tombol Buat cerita: ambil atau pilih foto, atau Tulis saja di atas warna latar pilihan; boleh menambah judul, deskripsi, emoji, atau keping maksud baik satu ketuk, biarkan keping negara yang sudah tertebak atau ketuk untuk mengubahnya, boleh menambah tautan sumber, lalu ketuk Bagikan 24 jam. Jalur foto tercepatnya cukup foto, lalu Bagikan; cerita tanpa foto memerlukan paling sedikit judul, deskripsi, emoji, atau satu keping. Cerita baru tampil paling atas pada daftar cerita pengunjung negara asalnya tanpa memuat ulang, dan lingkaran negara mengikuti cerita terbaru. Semua pengunjung dapat membuka cerita pengunjung yang masih hidup tanpa akun, beserta sisa waktunya, reaksi, komentar, bagikan, dan sumbernya bila tautan diisi; hanya pembuatnya yang dapat menghapusnya lebih awal. Tepat 24 jam sesudah dibuat, cerita terhapus otomatis dan seluruhnya, beserta foto, reaksi, dan komentarnya. Cerita pengunjung tidak pernah menjadi kartu umpan dan tidak pernah masuk hitungan umpan permanen.",
    countLabels: ["Cerita", "Negara", "Postingan pengunjung", "Ditemukan otomatis", "Terkurasi"],
    countLive: "LIVE",
    countNotes: [
      "Jumlah semua kartu di umpan",
      "Negara asal cerita",
      "Dibuat pengunjung; sumber diperiksa bot website ini. Angka aktif: berubah saat postingan diterima.",
      "Dari berita asli di situs sumber; lulus gerbang sumber dan foto website ini",
      "Dibuat oleh pembuat website ini dari berita asli di situs sumber",
    ],
    infoOriginText: "Berita asli ada di situs sumber seperti Mongabay, UNICEF, atau ANTARA, bukan dibuat Good News Feed. Yang dibuat pembuat website ini adalah kartu cerita di umpan, lengkap dengan foto berkredit, tanggal berita, tanggal diposting, dan tautan menuju berita asli itu.",
    sourcesLabel: (n: number) => `${n} sumber dalam umpan ini`, infoClose: "Kembali ke umpan",
    rot: ["baik", "hangat", "cerah", "indah"],
    loadError: "Umpan bersama tidak dapat dimuat.", retry: "Coba lagi",
    viewOnly: "Akses ini dapat membaca umpan tetapi tidak dapat membuat postingan umpan atau cerita pengunjung.",
    prevStory: "Cerita sebelumnya", nextStory: "Cerita berikutnya",
  },
};

// ---- country helpers, same recipe as the old version ----
const COUNTRY_CODES =
  "AW AF AO AI AX AL AD AE AR AM AS AQ TF AG AU AT AZ BI BE BJ BQ BF BD BG BH BS BA BL BY BZ BM BO BR BB BN BT BV BW CF CA CC CH CL CN CI CM CD CG CK CO KM CV CR CU CW CX KY CY CZ DE DJ DM DK DO DZ EC EG ER EH ES EE ET FI FJ FK FR FO FM GA GB GE GG GH GI GN GP GM GW GQ GR GD GL GT GF GU GY HK HM HN HR HT HU ID IM IN IO IE IR IQ IS IL IT JM JE JO JP KZ KE KG KH KI KN KR KW LA LB LR LY LC LI LK LS LT LU LV MO MF MA MC MD MG MV MX MH MK ML MT MM ME MN MP MZ MR MS MQ MU MW MY YT NA NC NE NF NG NI NU NL NO NP NR NZ OM PK PA PN PE PH PW PG PL PR KP PT PY PS PF QA RE RO RU RW SA SD SN SG GS SH SJ SB SL SV SM SO PM RS SS ST SR SK SI SE SZ SX SC SY TC TD TG TH TJ TK TM TL TO TT TN TR TV TW TZ UG UA UM UY US UZ VA VC VE VG VI VN VU WF WS YE ZA ZM ZW XK".split(
    " ",
  );
const COUNTRY_ALIASES: Record<string, string> = {
  US: "usa america amerika", GB: "uk england britain britania inggris", NL: "holland",
  AE: "uae", CI: "ivory coast", CZ: "czech republic", TR: "turkey", PS: "palestine",
  HK: "hongkong", MO: "macau", SZ: "swaziland", CV: "cabo verde",
  TL: "east timor timor timur", CN: "cina", FR: "perancis",
};
const CREATE_COUNTRY_ALIASES: Record<string, string[]> = {
  US: ["usa", "u s a", "america", "amerika", "united states of america"],
  GB: ["uk", "u k", "england", "britain", "britania", "inggris", "great britain", "united kingdom of great britain and northern ireland"],
  NL: ["holland"], AE: ["uae"], CI: ["ivory coast"], CZ: ["czech republic"],
  TR: ["turkey"], PS: ["palestine"], HK: ["hongkong"], MO: ["macau"],
  SZ: ["swaziland"], CV: ["cabo verde", "cape verde"], TL: ["east timor", "timor timur"],
  CN: ["cina"], FR: ["perancis"], KR: ["republic of korea"],
  KP: ["democratic peoples republic of korea"], RU: ["russian federation"],
  VN: ["viet nam"], LA: ["lao"], SY: ["syrian"], VA: ["holy see"],
};
// Countries already in the feed keep their existing circle keys, so a
// visitor's Thailand story joins the Thailand circle and feed.
const COUNTRY_KEY_BY_CODE: Record<string, string> = {
  ID: "indonesia", TH: "thailand", KH: "cambodia", MY: "malaysia", VN: "vietnam",
  BT: "bhutan", NZ: "new-zealand", BW: "botswana", KE: "kenya", US: "united-states",
  FR: "france-europe",
};

interface CountryOption {
  code: string;
  en: string;
  id: string;
  search: string;
  // Only the visitor-reel form sets these: the exact country-of-origin
  // key and names already used by the feed, country circles, and
  // All countries list, plus the plain country names as search
  // variants so “France” still finds “France & Europe”.
  key?: string;
  variants?: string[];
}

function normName(s: string): string {
  return s
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

let countryCache: CountryOption[] | null = null;
function countryList(): CountryOption[] {
  if (countryCache) return countryCache;
  let en: Intl.DisplayNames | null = null;
  let id: Intl.DisplayNames | null = null;
  try {
    en = new Intl.DisplayNames(["en"], { type: "region" });
    id = new Intl.DisplayNames(["id"], { type: "region" });
  } catch {
    en = null;
    id = null;
  }
  countryCache = COUNTRY_CODES.map((code) => {
    let nameEn = code;
    let nameId = code;
    try {
      if (en) nameEn = en.of(code) ?? code;
    } catch { /* keep code */ }
    try {
      if (id) nameId = id.of(code) ?? code;
    } catch { /* keep code */ }
    return {
      code,
      en: nameEn,
      id: nameId,
      search: `${normName(nameEn)}|${normName(nameId)}|${normName(COUNTRY_ALIASES[code] ?? "")}`,
    };
  }).filter((c) => c.en !== c.code || c.id !== c.code);
  return countryCache;
}

function placeSegment(value: string): { prefix: string; term: string } {
  const comma = value.lastIndexOf(",");
  return {
    prefix: comma === -1 ? "" : value.slice(0, comma + 1),
    term: (comma === -1 ? value : value.slice(comma + 1)).trim(),
  };
}

function placeRank(c: CountryOption, q: string): number {
  if (q === c.code.toLowerCase()) return 0;
  let best = -1;
  for (const name of c.search.split("|")) {
    if (!name) continue;
    let at: number;
    if (name === q) at = 0;
    else if (name.indexOf(q) === 0) at = 1;
    else if (name.indexOf(` ${q}`) !== -1) at = 2;
    else if (name.indexOf(q) !== -1) at = 3;
    else continue;
    if (best === -1 || at < best) best = at;
  }
  return best;
}

function normCountryText(s: string): string {
  return normName(s).replace(/[^a-z0-9]+/g, " ").replace(/\s+/g, " ").trim();
}

function countryVariants(c: CountryOption): string[] {
  return [c.en, c.id, ...(c.variants ?? []), ...(CREATE_COUNTRY_ALIASES[c.code] ?? [])]
    .map(normCountryText)
    .filter(Boolean);
}

interface CanonicalCountry {
  code: string;
  key: string;
  en: string;
  id: string;
}

function canonicalCountry(c: CountryOption): CanonicalCountry {
  return {
    code: c.code,
    key: c.key ?? COUNTRY_KEY_BY_CODE[c.code] ?? `country-${c.code.toLowerCase()}`,
    en: c.en,
    id: c.id,
  };
}

function regionForCountry(code: string): "id" | "sea" | "world" {
  if (code === "ID") return "id";
  if (["BN", "KH", "LA", "MY", "MM", "PH", "SG", "TH", "TL", "VN", "BT"].includes(code)) return "sea";
  return "world";
}

/* The country a visitor's story belongs to, read from the Place field:
   the country picked from the list, an exact country name in English or
   Indonesian after the city ("Bogor, Indonesia"), a known alias, or a
   country name standing in the text. Anything unclear returns null so
   the form asks for a country from the list instead of guessing. */
function resolveCreateCountry(
  value: string,
  selected: CountryOption | null,
  options: CountryOption[] = countryList(),
): CanonicalCountry | null {
  const raw = value.trim();
  const whole = normCountryText(raw);
  if (!whole) return null;
  if (selected) {
    for (const name of countryVariants(selected)) {
      if (whole === name || ` ${whole} `.indexOf(` ${name} `) !== -1) {
        return canonicalCountry(selected);
      }
    }
  }
  const countries = options;
  const segments = raw.split(/[,;|]/).map(normCountryText).filter(Boolean);
  for (let j = segments.length - 1; j >= 0; j -= 1) {
    const seg = segments[j] ?? "";
    const exact = countries.filter(
      (c) => seg === c.code.toLowerCase() || countryVariants(c).includes(seg),
    );
    if (exact.length === 1 && exact[0]) return canonicalCountry(exact[0]);
    if (exact.length > 1) return null;
  }
  const exactWhole = countries.filter((c) => countryVariants(c).includes(whole));
  if (exactWhole.length === 1 && exactWhole[0]) return canonicalCountry(exactWhole[0]);
  if (exactWhole.length > 1) return null;
  let best: CountryOption | null = null;
  let bestLength = -1;
  let ambiguous = false;
  for (const c of countries) {
    for (const name of countryVariants(c)) {
      if (name.length < 3 || ` ${whole} `.indexOf(` ${name} `) === -1) continue;
      if (name.length > bestLength) {
        best = c;
        bestLength = name.length;
        ambiguous = false;
      } else if (name.length === bestLength && best && best.code !== c.code) {
        ambiguous = true;
      }
    }
  }
  return best && !ambiguous ? canonicalCountry(best) : null;
}

/* A source link is required; a missing or wrong address blocks posting. */
function parseCreateSource(raw: string): string | null {
  if (!raw) return "";
  if (/\s/.test(raw)) return null;
  try {
    const parsed = new URL(/^[a-z][a-z0-9+.-]*:/i.test(raw) ? raw : `https://${raw}`);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
    const host = parsed.hostname;
    if (!host || host.indexOf(".") === -1) return null;
    const labels = host.split(".");
    for (const label of labels) {
      if (!/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/i.test(label)) return null;
    }
    const isIp =
      labels.length === 4 &&
      labels.every((l) => /^\d+$/.test(l) && parseInt(l, 10) <= 255);
    if (!isIp && !/^[a-z]{2,}$/i.test(labels[labels.length - 1] ?? "")) return null;
    return parsed.href;
  } catch {
    return null;
  }
}

function reducedMotion(): boolean {
  return Boolean(
    window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches,
  );
}

// Where "back home" address rewrites land. The old
// ?eksperimen=tanpa-memudar marker is simply ignored now that
// no-dim is the permanent behaviour for every visitor (Muiz,
// 25 Dec 2026), so that link opens the same feed.
const HOME_PATH = "/";

// Foto-cepat experiment (Muiz, 25 Dec 2026: "Buat eksperimen dulu").
// Only a link carrying ?eksperimen=foto-cepat gets the fast-photo
// behaviour: WebP quality-75 curated photos at exactly the same pixel
// dimensions, a tiny blurred placeholder instead of the geometric
// mosaic, earlier photo loading, and gentler visitor-photo
// compression. Without the marker every visitor keeps the current
// photos, lazy loading, and mosaic exactly as before. The marker is
// read once here and never written into canonical, share, sitemap, or
// metadata addresses.
const FOTO_CEPAT =
  typeof window !== "undefined" &&
  new URLSearchParams(window.location.search).get("eksperimen") ===
    "foto-cepat";

function experimentPhotoUrl(story: Story): string {
  return story.kind === "curated"
    ? `/assets/exp/story-${story.idNum}.webp`
    : (story.photoUrl ?? "");
}

function experimentBlurUrl(story: Story): string {
  return `/assets/exp/story-${story.idNum}-blur.webp`;
}

// The ownership proof for a guest's posts: a random token kept only in
// this browser. The server stores just its hash, so no other visitor can
// see or guess it, and only this browser can delete the posts it made.
// It is always freshly random — never a fixed value another visitor
// could present as their own.
function freshBrowserToken(): string {
  if (typeof crypto.randomUUID === "function") {
    return `${crypto.randomUUID()}-${crypto.randomUUID()}`;
  }
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

function browserToken(): string {
  const KEY = "good-news-feed-token-v1";
  try {
    // Feed owner only: if the owner has stored the server OWNER_TOKEN in
    // this browser (see README), present it so the server recognises the
    // owner for comment moderation and owner-labelled posts. Visitors
    // never have this key and simply use their random guest token.
    const ownerToken = window.localStorage.getItem("good-news-feed-owner-token-v1");
    if (ownerToken && ownerToken.length >= 32) return ownerToken;
    const existing = window.localStorage.getItem(KEY);
    if (existing && existing.length >= 32) return existing;
    const fresh = freshBrowserToken();
    window.localStorage.setItem(KEY, fresh);
    return fresh;
  } catch {
    // Without storage the token lasts only for this page view, so posts
    // made now can still be deleted now, but not after a reload.
    return freshBrowserToken();
  }
}

async function resizePhoto(
  file: File,
): Promise<{ dataBase64: string; mimeType: string; preview: string }> {
  const bitmap = await createImageBitmap(file);
  // The photo is stored as a blob in the one shared D1 database, whose
  // row limit is 2,000,000 bytes. Compress in steps (smaller, then
  // lower quality) until the JPEG is about 1.4 MB or less, so the
  // stored row always stays safely below that limit. Ordinary photos
  // pass on the first step, exactly as before.
  // Main site: about 1.4 MB ceiling as before. Foto-cepat experiment:
  // aim under 350 KB, but never below quality 75 and never below a
  // 1024-pixel longest side for an originally large photo, so a
  // detailed photo may stay 400-500 KB rather than turn blurry. The
  // server still rejects anything over 1,500,000 bytes.
  const maxBase64Length = FOTO_CEPAT ? 466_666 : 1_866_666;
  const steps: { maxSide: number; quality: number }[] = FOTO_CEPAT
    ? [
        { maxSide: 1280, quality: 0.82 },
        { maxSide: 1280, quality: 0.78 },
        { maxSide: 1280, quality: 0.75 },
        { maxSide: 1152, quality: 0.75 },
        { maxSide: 1024, quality: 0.75 },
      ]
    : [
        { maxSide: 1280, quality: 0.82 },
        { maxSide: 1280, quality: 0.7 },
        { maxSide: 1024, quality: 0.62 },
        { maxSide: 800, quality: 0.55 },
        { maxSide: 640, quality: 0.48 },
      ];
  let dataUrl = "";
  for (const step of steps) {
    const scale = Math.min(1, step.maxSide / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const context = canvas.getContext("2d");
    if (!context) throw new Error("canvas unavailable");
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    dataUrl = canvas.toDataURL("image/jpeg", step.quality);
    if ((dataUrl.split(",")[1] ?? "").length <= maxBase64Length) break;
  }
  return {
    dataBase64: dataUrl.split(",")[1] ?? "",
    mimeType: "image/jpeg",
    preview: dataUrl,
  };
}

function curatedStory(s: (typeof CURATED)[number]): Story {
  const y = Math.floor(s.d / 10000);
  const m = Math.floor(s.d / 100) % 100;
  const d = s.d % 100;
  const posted = curatedPostedMoment(s.id);
  return {
    key: `curated:${s.id}`,
    kind: "curated",
    idNum: s.id,
    postId: null,
    region: s.region,
    cat: s.cat,
    color: s.color,
    sortMs: posted.ms,
    newsSortMs: Date.UTC(y, m - 1, d),
    postedMs: posted.ms,
    postedDateKey: posted.dateKey,
    dateEn: s.dateEn,
    dateId: s.dateId,
    placeEn: s.placeEn,
    placeId: s.placeId,
    titleEn: s.tEn,
    titleId: s.tId,
    summaryEn: s.xEn,
    summaryId: s.xId,
    contextEn: CURATED_CONTEXT[s.id]?.en ?? [],
    contextId: CURATED_CONTEXT[s.id]?.id ?? [],
    sourceName: s.src,
    sourceUrl: s.url,
    sharePath: `/story/curated-${s.id}`,
    photoUrl: s.photo,
    photoCredit: PHOTO_CREDIT[s.id] ?? s.src,
    posterBig: s.posterBig,
    posterSubEn: s.posterSubEn,
    posterSubId: s.posterSubId,
    countryKey: s.countryKey,
    countryEn: s.countryEn,
    countryId: s.countryId,
    countryCode: null,
    authorName: null,
    authorKind: "source",
    canDelete: false,
    originKind: "curated",
    publisher: s.src,
  };
}

const BOT_CATEGORIES = [
  "wildlife",
  "environment",
  "community",
  "health",
  "innovation",
  "rescue",
] as const;

// Muiz, 25 Dec 2026: the first card label is the category the bot
// decided from the source page; old posts without one keep
// "From you / Dari kamu". The region label stays automatic from
// the country of origin and is never typed by the visitor.
function botCategory(value: string | null | undefined): string {
  return value && (BOT_CATEGORIES as readonly string[]).includes(value)
    ? value
    : "yours";
}

// An http/https address a visitor wrote inside a story description
// becomes a tappable link (Muiz's Kemenag test story, 26 Dec 2026).
// Segments render as React text and anchors only, so visitor
// writing can never become page HTML; the story's own checked
// source link stays the separate Source button.
function linkedDescription(text: string): ReactNode {
  return splitDescriptionLinks(text).map((segment, index) =>
    segment.href ? (
      <a
        key={index}
        className="reel-desc-link"
        href={segment.href}
        target="_blank"
        rel="noopener noreferrer"
      >
        {segment.text}
      </a>
    ) : (
      <span key={index}>{segment.text}</span>
    ),
  );
}

function visitorStory(p: VisitorPost): Story {
  const isAuto = p.originKind === "auto";
  const created = new Date(p.createdAt);
  // The News date is the source story date when the server proved
  // one (automatic posts). Visitor posts have no stored source date,
  // so their card shows place and Posted date without inventing a
  // News date. Date filters always read the Posted moment below.
  const storyMoment = p.storyDate ? new Date(p.storyDate) : null;
  const fmt = (locale: string) => {
    try {
      return new Intl.DateTimeFormat(locale, {
        day: "numeric",
        month: "short",
        year: "numeric",
        timeZone: "Asia/Jakarta",
      }).format(storyMoment ?? created);
    } catch {
      return "";
    }
  };
  return {
    key: `post:${p.id}`,
    kind: "post",
    idNum: p.id,
    postId: p.id,
    region: p.region,
    cat: botCategory(p.category),
    color: isAuto ? "#bce6fa" : "#e0f661",
    sortMs: created.getTime(),
    newsSortMs: storyMoment?.getTime() ?? created.getTime(),
    postedMs: created.getTime(),
    postedDateKey: jakartaDateKey(created),
    dateEn: storyMoment ? fmt("en-GB") : "",
    dateId: storyMoment ? fmt("id-ID") : "",
    placeEn: p.placeEn ?? p.place,
    placeId: p.placeId ?? p.place,
    titleEn: p.titleEn ?? p.title,
    titleId: p.titleId ?? p.title,
    summaryEn: p.bodyEn ?? p.body,
    summaryId: p.bodyId ?? p.body,
    contextEn: [],
    contextId: [],
    sourceName: isAuto ? p.publisher ?? p.authorName ?? "" : p.authorName ?? "",
    sourceUrl: p.sourceUrl,
    sharePath: `/story/post-${p.id}`,
    photoUrl: p.photoUrl,
    photoCredit: p.photoCredit ?? "",
    posterBig: "",
    posterSubEn: "",
    posterSubId: "",
    countryKey: p.countryKey,
    countryEn: p.countryEn,
    countryId: p.countryId,
    countryCode: p.countryCode,
    authorName: p.authorName,
    authorKind: p.authorKind,
    canDelete: p.canDelete,
    originKind: isAuto ? "auto" : "visitor",
    publisher: p.publisher,
  };
}
function isKind(s: Story): boolean {
  return s.cat === "community" || s.cat === "health";
}

/* Mosaic band tiles, same seeded recipe as the old version. */
function mosaicTiles(): { shape: string; color: string }[] {
  let seed = 7;
  const rnd = () => {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  };
  return Array.from({ length: 42 }, () => ({
    color: PALETTE[Math.floor(rnd() * PALETTE.length)] ?? "#c4f041",
    shape: SHAPES[Math.floor(rnd() * SHAPES.length)] ?? "",
  }));
}

/* Ticker band: the 195 officially recognised countries only — the 193
   United Nations member states plus Vatican City and Palestine — each by
   its full official name, with no city or other place names.
   Each entry is [English official name, Indonesian official name]. */
const TICKER_COUNTRIES: ReadonlyArray<readonly [string, string]> = [
  ["Islamic Republic of Afghanistan", "Republik Islam Afganistan"],
  ["Republic of Albania", "Republik Albania"],
  ["People's Democratic Republic of Algeria", "Republik Demokratik Rakyat Aljazair"],
  ["Principality of Andorra", "Kepangeranan Andorra"],
  ["Republic of Angola", "Republik Angola"],
  ["Antigua and Barbuda", "Antigua dan Barbuda"],
  ["Argentine Republic", "Republik Argentina"],
  ["Republic of Armenia", "Republik Armenia"],
  ["Commonwealth of Australia", "Persemakmuran Australia"],
  ["Republic of Austria", "Republik Austria"],
  ["Republic of Azerbaijan", "Republik Azerbaijan"],
  ["Commonwealth of The Bahamas", "Persemakmuran Bahama"],
  ["Kingdom of Bahrain", "Kerajaan Bahrain"],
  ["People's Republic of Bangladesh", "Republik Rakyat Bangladesh"],
  ["Barbados", "Barbados"],
  ["Republic of Belarus", "Republik Belarus"],
  ["Kingdom of Belgium", "Kerajaan Belgia"],
  ["Belize", "Belize"],
  ["Republic of Benin", "Republik Benin"],
  ["Kingdom of Bhutan", "Kerajaan Bhutan"],
  ["Plurinational State of Bolivia", "Negara Plurinasional Bolivia"],
  ["Bosnia and Herzegovina", "Bosnia dan Herzegovina"],
  ["Republic of Botswana", "Republik Botswana"],
  ["Federative Republic of Brazil", "Republik Federatif Brasil"],
  ["Brunei Darussalam", "Brunei Darussalam"],
  ["Republic of Bulgaria", "Republik Bulgaria"],
  ["Burkina Faso", "Burkina Faso"],
  ["Republic of Burundi", "Republik Burundi"],
  ["Republic of Cabo Verde", "Republik Cabo Verde"],
  ["Kingdom of Cambodia", "Kerajaan Kamboja"],
  ["Republic of Cameroon", "Republik Kamerun"],
  ["Canada", "Kanada"],
  ["Central African Republic", "Republik Afrika Tengah"],
  ["Republic of Chad", "Republik Chad"],
  ["Republic of Chile", "Republik Chili"],
  ["People's Republic of China", "Republik Rakyat Tiongkok"],
  ["Republic of Colombia", "Republik Kolombia"],
  ["Union of the Comoros", "Persatuan Komoro"],
  ["Republic of the Congo", "Republik Kongo"],
  ["Democratic Republic of the Congo", "Republik Demokratik Kongo"],
  ["Republic of Costa Rica", "Republik Kosta Rika"],
  ["Republic of Côte d'Ivoire", "Republik Côte d'Ivoire"],
  ["Republic of Croatia", "Republik Kroasia"],
  ["Republic of Cuba", "Republik Kuba"],
  ["Republic of Cyprus", "Republik Siprus"],
  ["Czech Republic", "Republik Ceko"],
  ["Kingdom of Denmark", "Kerajaan Denmark"],
  ["Republic of Djibouti", "Republik Jibuti"],
  ["Commonwealth of Dominica", "Persemakmuran Dominika"],
  ["Dominican Republic", "Republik Dominika"],
  ["Republic of Ecuador", "Republik Ekuador"],
  ["Arab Republic of Egypt", "Republik Arab Mesir"],
  ["Republic of El Salvador", "Republik El Salvador"],
  ["Republic of Equatorial Guinea", "Republik Guinea Khatulistiwa"],
  ["State of Eritrea", "Negara Eritrea"],
  ["Republic of Estonia", "Republik Estonia"],
  ["Kingdom of Eswatini", "Kerajaan Eswatini"],
  ["Federal Democratic Republic of Ethiopia", "Republik Demokratik Federal Etiopia"],
  ["Republic of Fiji", "Republik Fiji"],
  ["Republic of Finland", "Republik Finlandia"],
  ["French Republic", "Republik Prancis"],
  ["Gabonese Republic", "Republik Gabon"],
  ["Republic of The Gambia", "Republik Gambia"],
  ["Georgia", "Georgia"],
  ["Federal Republic of Germany", "Republik Federal Jerman"],
  ["Republic of Ghana", "Republik Ghana"],
  ["Hellenic Republic", "Republik Hellenik"],
  ["Grenada", "Grenada"],
  ["Republic of Guatemala", "Republik Guatemala"],
  ["Republic of Guinea", "Republik Guinea"],
  ["Republic of Guinea-Bissau", "Republik Guinea-Bissau"],
  ["Co-operative Republic of Guyana", "Republik Kooperatif Guyana"],
  ["Republic of Haiti", "Republik Haiti"],
  ["Republic of Honduras", "Republik Honduras"],
  ["Hungary", "Hungaria"],
  ["Iceland", "Islandia"],
  ["Republic of India", "Republik India"],
  ["Republic of Indonesia", "Republik Indonesia"],
  ["Islamic Republic of Iran", "Republik Islam Iran"],
  ["Republic of Iraq", "Republik Irak"],
  ["Ireland", "Irlandia"],
  ["State of Israel", "Negara Israel"],
  ["Italian Republic", "Republik Italia"],
  ["Jamaica", "Jamaika"],
  ["Japan", "Jepang"],
  ["Hashemite Kingdom of Jordan", "Kerajaan Hasyimiyah Yordania"],
  ["Republic of Kazakhstan", "Republik Kazakhstan"],
  ["Republic of Kenya", "Republik Kenya"],
  ["Republic of Kiribati", "Republik Kiribati"],
  ["Democratic People's Republic of Korea", "Republik Demokratik Rakyat Korea"],
  ["Republic of Korea", "Republik Korea"],
  ["State of Kuwait", "Negara Kuwait"],
  ["Kyrgyz Republic", "Republik Kirgizstan"],
  ["Lao People's Democratic Republic", "Republik Demokratik Rakyat Laos"],
  ["Republic of Latvia", "Republik Latvia"],
  ["Lebanese Republic", "Republik Lebanon"],
  ["Kingdom of Lesotho", "Kerajaan Lesotho"],
  ["Republic of Liberia", "Republik Liberia"],
  ["State of Libya", "Negara Libya"],
  ["Principality of Liechtenstein", "Kepangeranan Liechtenstein"],
  ["Republic of Lithuania", "Republik Lituania"],
  ["Grand Duchy of Luxembourg", "Keharyapatihan Luksemburg"],
  ["Republic of Madagascar", "Republik Madagaskar"],
  ["Republic of Malawi", "Republik Malawi"],
  ["Malaysia", "Malaysia"],
  ["Republic of Maldives", "Republik Maladewa"],
  ["Republic of Mali", "Republik Mali"],
  ["Republic of Malta", "Republik Malta"],
  ["Republic of the Marshall Islands", "Republik Kepulauan Marshall"],
  ["Islamic Republic of Mauritania", "Republik Islam Mauritania"],
  ["Republic of Mauritius", "Republik Mauritius"],
  ["United Mexican States", "Negara-Negara Meksiko Serikat"],
  ["Federated States of Micronesia", "Negara Federasi Mikronesia"],
  ["Republic of Moldova", "Republik Moldova"],
  ["Principality of Monaco", "Kepangeranan Monako"],
  ["Mongolia", "Mongolia"],
  ["Montenegro", "Montenegro"],
  ["Kingdom of Morocco", "Kerajaan Maroko"],
  ["Republic of Mozambique", "Republik Mozambik"],
  ["Republic of the Union of Myanmar", "Republik Persatuan Myanmar"],
  ["Republic of Namibia", "Republik Namibia"],
  ["Republic of Nauru", "Republik Nauru"],
  ["Federal Democratic Republic of Nepal", "Republik Demokratik Federal Nepal"],
  ["Kingdom of the Netherlands", "Kerajaan Belanda"],
  ["New Zealand", "Selandia Baru"],
  ["Republic of Nicaragua", "Republik Nikaragua"],
  ["Republic of the Niger", "Republik Niger"],
  ["Federal Republic of Nigeria", "Republik Federal Nigeria"],
  ["Republic of North Macedonia", "Republik Makedonia Utara"],
  ["Kingdom of Norway", "Kerajaan Norwegia"],
  ["Sultanate of Oman", "Kesultanan Oman"],
  ["Islamic Republic of Pakistan", "Republik Islam Pakistan"],
  ["Republic of Palau", "Republik Palau"],
  ["State of Palestine", "Negara Palestina"],
  ["Republic of Panama", "Republik Panama"],
  ["Independent State of Papua New Guinea", "Negara Merdeka Papua Nugini"],
  ["Republic of Paraguay", "Republik Paraguay"],
  ["Republic of Peru", "Republik Peru"],
  ["Republic of the Philippines", "Republik Filipina"],
  ["Republic of Poland", "Republik Polandia"],
  ["Portuguese Republic", "Republik Portugal"],
  ["State of Qatar", "Negara Qatar"],
  ["Romania", "Rumania"],
  ["Russian Federation", "Federasi Rusia"],
  ["Republic of Rwanda", "Republik Rwanda"],
  ["Federation of Saint Kitts and Nevis", "Federasi Saint Kitts dan Nevis"],
  ["Saint Lucia", "Saint Lucia"],
  ["Saint Vincent and the Grenadines", "Saint Vincent dan Grenadines"],
  ["Independent State of Samoa", "Negara Merdeka Samoa"],
  ["Republic of San Marino", "Republik San Marino"],
  ["Democratic Republic of São Tomé and Príncipe", "Republik Demokratik São Tomé dan Príncipe"],
  ["Kingdom of Saudi Arabia", "Kerajaan Arab Saudi"],
  ["Republic of Senegal", "Republik Senegal"],
  ["Republic of Serbia", "Republik Serbia"],
  ["Republic of Seychelles", "Republik Seychelles"],
  ["Republic of Sierra Leone", "Republik Sierra Leone"],
  ["Republic of Singapore", "Republik Singapura"],
  ["Slovak Republic", "Republik Slowakia"],
  ["Republic of Slovenia", "Republik Slovenia"],
  ["Solomon Islands", "Kepulauan Solomon"],
  ["Federal Republic of Somalia", "Republik Federal Somalia"],
  ["Republic of South Africa", "Republik Afrika Selatan"],
  ["Republic of South Sudan", "Republik Sudan Selatan"],
  ["Kingdom of Spain", "Kerajaan Spanyol"],
  ["Democratic Socialist Republic of Sri Lanka", "Republik Sosialis Demokratik Sri Lanka"],
  ["Republic of the Sudan", "Republik Sudan"],
  ["Republic of Suriname", "Republik Suriname"],
  ["Kingdom of Sweden", "Kerajaan Swedia"],
  ["Swiss Confederation", "Konfederasi Swiss"],
  ["Syrian Arab Republic", "Republik Arab Suriah"],
  ["Republic of Tajikistan", "Republik Tajikistan"],
  ["United Republic of Tanzania", "Republik Persatuan Tanzania"],
  ["Kingdom of Thailand", "Kerajaan Thailand"],
  ["Democratic Republic of Timor-Leste", "Republik Demokratik Timor Leste"],
  ["Togolese Republic", "Republik Togo"],
  ["Kingdom of Tonga", "Kerajaan Tonga"],
  ["Republic of Trinidad and Tobago", "Republik Trinidad dan Tobago"],
  ["Republic of Tunisia", "Republik Tunisia"],
  ["Republic of Türkiye", "Republik Turki"],
  ["Turkmenistan", "Turkmenistan"],
  ["Tuvalu", "Tuvalu"],
  ["Republic of Uganda", "Republik Uganda"],
  ["Ukraine", "Ukraina"],
  ["United Arab Emirates", "Uni Emirat Arab"],
  ["United Kingdom of Great Britain and Northern Ireland", "Kerajaan Bersatu Britania Raya dan Irlandia Utara"],
  ["United States of America", "Amerika Serikat"],
  ["Oriental Republic of Uruguay", "Republik Oriental Uruguay"],
  ["Republic of Uzbekistan", "Republik Uzbekistan"],
  ["Republic of Vanuatu", "Republik Vanuatu"],
  ["Vatican City State", "Negara Kota Vatikan"],
  ["Bolivarian Republic of Venezuela", "Republik Bolivarian Venezuela"],
  ["Socialist Republic of Viet Nam", "Republik Sosialis Vietnam"],
  ["Republic of Yemen", "Republik Yaman"],
  ["Republic of Zambia", "Republik Zambia"],
  ["Republic of Zimbabwe", "Republik Zimbabwe"],
];

/* The pastel art behind every post photo, same seeded recipe. */
function PhotoArt({
  story,
  big,
  sub,
}: {
  story: Story;
  big: string;
  sub: string;
}) {
  const tiles = useMemo(() => {
    let seed = story.idNum * 13 + 5;
    const rnd = () => {
      seed = (seed * 16807) % 2147483647;
      return seed / 2147483647;
    };
    return Array.from({ length: 6 }, (_, i) => ({
      color: PALETTE[Math.floor(rnd() * PALETTE.length)] ?? "#c4f041",
      shape: SHAPES[Math.floor(rnd() * SHAPES.length)] ?? "",
      left: `${i * 17 - 4}%`,
      top: i % 2 ? 38 : -18,
    }));
  }, [story.idNum]);
  return (
    <div
      className="photo-art"
      aria-hidden="true"
      style={{ background: story.color }}
    >
      {tiles.map((tile, i) => (
        <div
          key={i}
          className={`tile ${tile.shape}`}
          style={{ width: 150, height: 150, left: tile.left, top: tile.top }}
        >
          <i style={{ background: tile.color, ["--c" as string]: tile.color } as CSSProperties} />
        </div>
      ))}
      <span className="art-hand">{sub}</span>
      <span
        className="big-no"
        style={{ "--big-chars": Math.max(big.length, 1) } as CSSProperties}
      >
        {big}
      </span>
    </div>
  );
}

/* A native dialog, like the old version's sheets. */
function SheetDialog({
  id,
  open,
  onClose,
  onCancel,
  label,
  closeOnRelease,
  nonModal,
  children,
}: {
  id?: string;
  open: boolean;
  onClose: () => void;
  onCancel?: () => void;
  label: string;
  // Muiz, 25 Dec 2026: closing About felt very delayed on his phone.
  // A backdrop tap that only acts on the click event waits for the
  // browser to deliver that click after release (measured locally
  // 20-216ms late under 8x CPU throttling, and a tap whose finger
  // rolls a little becomes a scroll, pointercancel fires, and no
  // click ever arrives). With closeOnRelease the backdrop acts on
  // pointer release with the same 44px drift tolerance as the
  // bottom navigation, and the trailing click is suppressed. The
  // release must belong to a press that started on the backdrop
  // itself, so the trailing events of the tap that opened the
  // dialog can never close it.
  closeOnRelease?: boolean;
  // Muiz, 25 Dec 2026, same report: even with instant close code,
  // the About panel's movement lagged badly in desktop view on his
  // phone. Measured locally at 980px touch with 8x CPU throttling,
  // closing ANY native modal dialog forced about 205ms of style
  // and layout because the whole 3,396-node page flips between
  // inert and live; with the page hidden the same close cost 0ms.
  // About therefore renders as a plain fixed overlay instead of a
  // modal dialog: same dim backdrop, same sheet, Escape and Tab
  // handling below, but opening and closing only restyle the
  // overlay subtree. Other sheets keep the native dialog.
  nonModal?: boolean;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement & HTMLDivElement>(null);
  const openedAtRef = useRef(0);
  const backdropPressRef = useRef<{ x: number; y: number; t: number } | null>(
    null,
  );
  const backdropHandledAtRef = useRef(0);
  const onCancelRef = useRef(onCancel);
  onCancelRef.current = onCancel;
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  // Layout effect: the dialog opens before paint, so the sheet never
  // flashes at its previous scroll position on reopen.
  useLayoutEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open) openedAtRef.current = performance.now();
    if (nonModal) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open, nonModal]);
  // Non-modal overlay: Escape closes, Tab stays inside, and the
  // wheel over the backdrop does not scroll the page behind.
  useEffect(() => {
    if (!nonModal || !open) return;
    const overlay = ref.current;
    overlay?.focus({ preventScroll: true });
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        (onCancelRef.current ?? onCloseRef.current)();
        return;
      }
      if (event.key !== "Tab" || !overlay) return;
      const focusable = overlay.querySelectorAll<HTMLElement>(
        'a[href],button:not([disabled]),[tabindex]:not([tabindex="-1"])',
      );
      if (!focusable.length) return;
      const first = focusable[0]!;
      const last = focusable[focusable.length - 1]!;
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    const onWheel = (event: WheelEvent) => {
      if (event.target === overlay) event.preventDefault();
    };
    document.addEventListener("keydown", onKey, true);
    overlay?.addEventListener("wheel", onWheel, { passive: false });
    return () => {
      document.removeEventListener("keydown", onKey, true);
      overlay?.removeEventListener("wheel", onWheel);
    };
  }, [nonModal, open]);
  const backdropHandlers = {
    onPointerDown: (event: ReactPointerEvent<HTMLElement>) => {
      if (!closeOnRelease) return;
      backdropPressRef.current =
        event.target === ref.current
          ? { x: event.clientX, y: event.clientY, t: performance.now() }
          : null;
    },
    onPointerUp: (event: ReactPointerEvent<HTMLElement>) => {
      if (!closeOnRelease) return;
      const start = backdropPressRef.current;
      backdropPressRef.current = null;
      if (!start || event.target !== ref.current) return;
      backdropHandledAtRef.current = performance.now();
      if (performance.now() - start.t > 700) return;
      if (Math.hypot(event.clientX - start.x, event.clientY - start.y) > 44)
        return;
      onClose();
    },
    onPointerCancel: () => {
      backdropPressRef.current = null;
    },
    onClick: (event: ReactMouseEvent<HTMLElement>) => {
      // The release above already acted; its trailing click must
      // not act a second time.
      if (performance.now() - backdropHandledAtRef.current < 400) return;
      // Ghost-click guard: bottom-nav buttons act on pointer
      // release, so the trailing click of the very tap that opened
      // this dialog hit-tests against the still-rising sheet and
      // can land on the backdrop, closing the dialog in the same
      // tap (measured locally: exact tap on the plus button opened
      // and instantly closed Create). A backdrop click within
      // 450ms of opening is that trailing click, not a deliberate
      // close; the next backdrop tap closes normally.
      if (performance.now() - openedAtRef.current < 450) return;
      if (event.target === ref.current) onClose();
    },
  };
  if (nonModal) {
    return (
      <div
        id={id}
        ref={ref}
        className={open ? "sheet-overlay open" : "sheet-overlay"}
        role="dialog"
        aria-modal="true"
        aria-label={label}
        aria-hidden={!open}
        tabIndex={-1}
        {...backdropHandlers}
      >
        {children}
      </div>
    );
  }
  return (
    <dialog
      id={id}
      ref={ref}
      aria-label={label}
      onClose={onClose}
      onCancel={(event) => {
        if (!onCancel) return;
        event.preventDefault();
        onCancel();
      }}
      {...backdropHandlers}
    >
      {children}
    </dialog>
  );
}

// The server explains a rejected post in Indonesian; in English mode the
// known reasons are shown in English instead. Unknown reasons pass through.
const CREATE_ERROR_EN: Record<string, string> = {
  "Cerita ini belum dapat tayang karena keterangannya jelas bukan hal baik. Ubah keterangannya menjadi momen baik, lalu ketuk Bagikan 24 jam lagi — foto dan isianmu tetap utuh.":
    "This story cannot go live yet because its caption is clearly not a good thing. Change the caption to a good moment, then tap Share for 24 hours again — your photo and entries stay intact.",
  "Bot pemeriksa menolak postingan ini karena tautan sumbernya kosong. Isi tautan sumber berita baik lalu coba lagi.":
    "The checker bot rejected this post because its source link is empty. Add a good-news source link and try again.",
  "Alamat tautan sumber salah. Perbaiki alamatnya lalu coba lagi.":
    "The source link address is wrong. Fix the address and try again.",
  "Bot pemeriksa menolak postingan ini karena tautannya mencurigakan. Periksa tautan sumbernya lalu coba lagi.":
    "The checker bot rejected this post because its link looks suspicious. Check the source link and try again.",
  "Bot pemeriksa menolak postingan ini karena halaman tautan sumbernya tidak dapat dibaca. Periksa tautannya, gunakan halaman sumber yang dapat dibuka, lalu coba lagi.":
    "The checker bot rejected this post because the source link page could not be read. Check the link, use a source page that opens, and try again.",
  "Bot pemeriksa menolak postingan ini karena halaman tautan sumbernya jelas bukan kabar baik. Gunakan tautan sumber yang benar-benar kabar baik lalu coba lagi.":
    "The checker bot rejected this post because the source link page is clearly not good news. Use a source link that is truly good news and try again.",
  "Bot pemeriksa menolak postingan ini karena halaman tautan sumbernya terlihat seperti kiriman sampah atau penipuan. Gunakan tautan sumber kabar baik yang sebenarnya lalu coba lagi.":
    "The checker bot rejected this post because the source link page looks like spam or a scam. Use a real good-news source link and try again.",
  "Terlalu banyak postingan dalam satu jam. Coba lagi nanti.":
    "Too many posts within one hour. Try again later.",
  "Foto harus berupa gambar JPG, PNG, atau WebP.": "The photo must be a JPG, PNG, or WebP image.",
  "Foto terlalu besar.": "The photo is too large.",
  "Isi cerita terlalu panjang — batasnya 20.000 aksara. Pendekkan lalu coba lagi; tidak ada tulisan yang dipotong atau tersimpan.":
    "Your story is too long — the limit is 20,000 characters. Shorten it and try again; nothing was cut or saved.",
  "Cerita 24 jam terlalu panjang — batasnya 320 aksara. Pendekkan lalu coba lagi; tidak ada tulisan yang dipotong atau tersimpan.":
    "Your 24-hour story is too long — the limit is 320 characters. Shorten it and try again; nothing was cut or saved.",
  "Akses ini hanya untuk melihat, tidak dapat menulis.": "This access is view-only and cannot post.",
  "Bot pemeriksa belum dapat dipakai di server ini, jadi postingan tidak diterbitkan. Pemilik umpan harus memeriksa pengaturan bot pemeriksa di server terlebih dahulu.":
    "The checker bot cannot be used on this server yet, so the post was not published. The feed owner must check the checker bot settings on the server first.",
  "Bot pemeriksa tidak dapat menilai tautan sumber saat ini, jadi postingan tidak diterbitkan. Coba lagi nanti.":
    "The checker bot cannot judge the source link right now, so the post was not published. Try again later.",
  "Bot menolak unggahan ini karena gambar yang kamu tempel tidak cocok dengan gambar mana pun pada tautan sumbernya. Gambar wajib diambil langsung dari tautan sumber berita baik yang kamu masukkan; jangan menempel gambar dari tempat lain. Ambil salah satu gambar pada halaman sumber itu, lalu coba lagi.":
    "The bot rejected this upload because the image you attached does not match any image on its source link. The image must be taken directly from the good-news source link you entered; do not attach an image from anywhere else. Take one of the images on that source page, then try again.",
  "Bot menolak unggahan ini karena halaman tautan sumbernya tidak mempunyai gambar isi berita yang dapat dibaca bot. Gambar wajib diambil langsung dari tautan sumber berita baik yang kamu masukkan, jadi gunakan tautan sumber yang gambar beritanya tampil pada halamannya, lalu coba lagi.":
    "The bot rejected this upload because the source-link page has no article image the bot can read. The image must be taken directly from the good-news source link you entered, so use a source link whose news image appears on its page, then try again.",
  "Bot menolak unggahan ini karena gambar pada tautan sumbernya tidak dapat diperiksa saat ini. Gambar wajib diambil langsung dari tautan sumber berita baik yang kamu masukkan. Periksa tautannya, gunakan halaman sumber yang dapat dibuka, lalu coba lagi.":
    "The bot rejected this upload because the images on its source link cannot be checked right now. The image must be taken directly from the good-news source link you entered. Check the link, use a source page that opens, then try again.",
};

function createErrorReason(message: string, lang: Lang): string {
  return lang === "en" ? (CREATE_ERROR_EN[message] ?? message) : message;
}

// Effortless country chip (Muiz, 26 Dec 2026): remember the last
// country this visitor chose on their own device, otherwise guess
// from the browser time zone or language. No precise-location
// permission is ever asked; the chip is one tap to change.
const STORY_COUNTRY_KEY = "gnf-story-country";
const TIMEZONE_COUNTRY: Record<string, string> = {
  "Asia/Jakarta": "ID", "Asia/Makassar": "ID", "Asia/Jayapura": "ID",
  "Asia/Pontianak": "ID", "Asia/Kuala_Lumpur": "MY", "Asia/Kuching": "MY",
  "Asia/Singapore": "SG", "Asia/Bangkok": "TH", "Asia/Manila": "PH",
  "Asia/Ho_Chi_Minh": "VN", "Asia/Phnom_Penh": "KH", "Asia/Vientiane": "LA",
  "Asia/Yangon": "MM", "Asia/Brunei": "BN", "Asia/Dili": "TL",
  "Asia/Tokyo": "JP", "Asia/Seoul": "KR", "Asia/Shanghai": "CN",
  "Asia/Kolkata": "IN", "Asia/Dhaka": "BD", "Asia/Karachi": "PK",
  "Asia/Dubai": "AE", "Europe/London": "GB", "Europe/Paris": "FR",
  "Europe/Berlin": "DE", "Europe/Madrid": "ES", "Europe/Rome": "IT",
  "Europe/Amsterdam": "NL", "America/New_York": "US",
  "America/Chicago": "US", "America/Denver": "US",
  "America/Los_Angeles": "US", "America/Toronto": "CA",
  "America/Sao_Paulo": "BR", "America/Mexico_City": "MX",
  "Australia/Sydney": "AU", "Australia/Perth": "AU",
  "Pacific/Auckland": "NZ", "Africa/Lagos": "NG", "Africa/Nairobi": "KE",
  "Africa/Johannesburg": "ZA", "Africa/Cairo": "EG",
};
function flagEmoji(code: string): string {
  return [...code.toUpperCase()]
    .map((ch) => String.fromCodePoint(0x1f1e6 + ch.charCodeAt(0) - 65))
    .join("");
}

export function App() {
  const queryClient = useQueryClient();
  const [token] = useState(browserToken);
  // The old version always opens in English; the toggle switches in
  // place. A shared story address may carry ?lang=id so the recipient
  // lands in Indonesian; the canonical address itself stays clean.
  const [lang, setLang] = useState<Lang>(() =>
    new URLSearchParams(window.location.search).get("lang") === "id"
      ? "id"
      : "en",
  );
  const t = STR[lang];
  const pageText = PAGE[lang];
  const [page, setPage] = useState<Page>("home");
  // Muiz's final filter layout: row one All | Indonesia, row two
  // All countries across the full filter width, then the simple
  // Today | 7 days | 30 days row, Pick a date across the full width,
  // and search below. No New or World tab, no second All button, and
  // no stacked calendar. Date state starts empty on every load, so a
  // stacked-calendar choice from an old page can never filter this
  // version invisibly.
  const [countryKey, setCountryKey] = useState<string | null>(null);
  const [dateFilter, setDateFilter] = useState<DateFilter | null>(null);
  const [countryOpen, setCountryOpen] = useState(false);
  // One-button interests (Muiz, 26 Dec 2026): exactly one
  // "\u2665 Minat saya" button in the filter row. Choices are saved
  // only in this device's browser storage, never sent to the
  // server, and only narrow the permanent home feed. Changing a
  // choice saves it at once; closing the panel never throws a
  // choice away, and All turns the interest view off without
  // erasing the saved choices.
  const [interests, setInterests] = useState<InterestChoice>(() => {
    try {
      const raw = window.localStorage.getItem(INTERESTS_STORAGE_KEY);
      return sanitizeInterests(raw ? JSON.parse(raw) : null);
    } catch {
      return { cats: [], countries: [] };
    }
  });
  const [interestActive, setInterestActive] = useState(false);
  const [interestOpen, setInterestOpen] = useState(false);
  const [interestQuery, setInterestQuery] = useState("");
  const [interestNew, setInterestNew] = useState(false);
  const [interestPulse, setInterestPulse] = useState(false);
  useEffect(() => {
    try {
      window.localStorage.setItem(
        INTERESTS_STORAGE_KEY,
        JSON.stringify(interests),
      );
    } catch {
      // Saving interests is a convenience on this device only.
    }
  }, [interests]);
  const [countryAnim, setCountryAnim] = useState(false);
  // Full cards fetched by id for permanent posts outside the latest
  // 200, when a search or country choice shows an older post.
  const [extraPosts, setExtraPosts] = useState<VisitorPost[]>([]);
  const requestedPostIdsRef = useRef<Set<number>>(new Set());
  const [query, setQuery] = useState("");
  const [saved, setSaved] = useState<Set<string>>(() => {
    try {
      const raw = window.localStorage.getItem("good-news-feed-saved-v2");
      const parsed: unknown = raw ? JSON.parse(raw) : [];
      return new Set(
        Array.isArray(parsed)
          ? parsed.filter((x): x is string => typeof x === "string")
          : [],
      );
    } catch {
      return new Set();
    }
  });
  const [toast, setToast] = useState("");
  const toastTimer = useRef<number | undefined>(undefined);
  const [detail, setDetail] = useState<Story | null>(null);
  // True while the open story address was pushed by opening a card, so
  // closing can step back in history instead of stacking a home entry.
  const detailPushedRef = useRef(false);
  // Read story drag handle: transform only, never body variables or
  // sheet height, so the sheet follows the finger 1:1 (Muiz,
  // 25 Dec 2026: scrolling Read story ghosted and was not smooth).
  const detailSheetRef = useRef<HTMLDivElement>(null);
  const detailDragRef = useRef<{
    startY: number;
    dy: number;
    lastY: number;
    lastT: number;
    velocity: number;
  } | null>(null);
  const [detailDragging, setDetailDragging] = useState(false);
  // Permanent-story Comments grab handle (the grey bar Muiz circled):
  // dragging it scrolls the comment sheet directly with the finger,
  // and moves the panel itself when the scroll cannot consume the
  // drag. No animation, snap, fade, dim, or zoom.
  const commentSheetRef = useRef<HTMLDivElement>(null);
  const commentGrabDragRef = useRef<{
    startY: number;
    startScroll: number;
    dy: number;
    translate: number;
    lastY: number;
    lastT: number;
    velocity: number;
  } | null>(null);
  // While Read story is open the page behind pauses its animations
  // (ticker, orbit, LIVE dot, cards) so nothing behind the dim
  // steals frames from the story scroll.
  useEffect(() => {
    if (!detail) return;
    document.body.classList.add("detail-open");
    return () => document.body.classList.remove("detail-open");
  }, [detail]);
  const [shareStoryState, setShareStoryState] = useState<Story | null>(null);
  // When the share sheet was opened from a 24-hour story, its id:
  // only a share choice actually started (or a copy that
  // succeeds) records one share for this visitor on that story.
  const [shareReelId, setShareReelId] = useState<number | null>(null);
  const [shareNote, setShareNote] = useState("");
  const [shareCopied, setShareCopied] = useState(false);
  // The share sheet's drag handle, working like the About sheet's:
  // drag up to open it fully, drag down to shrink and close it, with
  // the page behind it and the sheet's own contents moving at
  // different depths (parallax scroll).
  const [shareExpanded, setShareExpanded] = useState(false);
  const [shareDragging, setShareDragging] = useState(false);
  const shareSheetRef = useRef<HTMLDivElement>(null);
  const shareDragRef = useRef<{
    startY: number;
    dy: number;
    expanded: boolean;
    normalHeight: number;
    fullHeight: number;
    lastY: number;
    lastT: number;
    velocity: number;
  } | null>(null);
  const shareTargetExpandedRef = useRef(false);
  // The share contents are shorter than the screen, so once the sheet
  // is fully open its scroll height no longer says how tall it rests;
  // remember the resting height measured before it grew.
  const shareNormalHeightRef = useRef<number | null>(null);
  const shareClosingRef = useRef(false);
  const shareSettleTimer = useRef<number | undefined>(undefined);
  const shareCloseCleanupRef = useRef<(() => void) | null>(null);
  useLayoutEffect(() => {
    if (!shareStoryState) return;
    if (shareSheetRef.current) shareSheetRef.current.scrollTop = 0;
    document.body.classList.add("share-sheet-active");
    document.body.style.setProperty("--share-parallax", "-12px");
    document.body.style.setProperty("--share-dim", "0.55");
    document.body.style.setProperty("--share-blur", "3px");
    return () => {
      document.body.classList.remove("share-sheet-active", "share-sheet-dragging");
      document.body.style.removeProperty("--share-parallax");
      document.body.style.removeProperty("--share-dim");
      document.body.style.removeProperty("--share-blur");
    };
  }, [shareStoryState]);
  useEffect(
    () => () => {
      window.clearTimeout(shareSettleTimer.current);
    },
    [],
  );
  const [commentStory, setCommentStory] = useState<Story | null>(null);
  const [commentDraft, setCommentDraft] = useState("");
  // Two separate creation paths share the form fields but never the
  // destination: the bottom plus creates a permanent home-feed post,
  // while Create reel in the reels panel creates a 24-hour reel.
  const [createOpen, setCreateOpen] = useState(false);
  const [createKind, setCreateKind] = useState<"feed" | "reel">("feed");
  const [infoOpen, setInfoOpen] = useState(false);
  // Muiz, 25 Dec 2026: the About panel has no grey drag handle any
  // more. One clear x button at the top right closes it instantly;
  // backdrop tap and Escape keep the same instant close.
  const infoSheetRef = useRef<HTMLDivElement>(null);
  const infoScrollRef = useRef<HTMLDivElement>(null);
  const infoClosingRef = useRef(false);
  const infoCloseCleanupRef = useRef<(() => void) | null>(null);
  // Muiz, 25 Dec 2026: closing About felt very delayed, including in
  // desktop view on his phone (980px wide, touch). Measured locally
  // at 980px with 8x CPU throttling: every drag move wrote CSS
  // variables on <body> plus the sheet height, forcing a style
  // recalculation of the whole 3,396-node document (223-434ms per
  // move), and closing forced 301-356ms of style/layout, on top of
  // a full-screen backdrop blur repaint. Touch devices therefore
  // get no parallax, no body variables, and no backdrop blur at any
  // width (theme.css mirrors this under pointer:coarse); a mouse
  // desktop keeps the previous parallax and blur exactly.
  function coarsePointer() {
    return window.matchMedia("(pointer: coarse)").matches;
  }
  // While the About sheet is open, the background sits slightly shifted
  // and follows the sheet at a fraction of its movement (parallax); the
  // offset itself is updated from the drag, in the handlers below.
  useLayoutEffect(() => {
    if (!infoOpen) return;
    if (infoSheetRef.current) infoSheetRef.current.scrollTop = 0;
    if (infoScrollRef.current) infoScrollRef.current.scrollTop = 0;
    document.body.classList.add("info-sheet-active");
    if (!coarsePointer()) {
      document.body.style.setProperty("--info-parallax", "-12px");
      document.body.style.setProperty("--info-dim", "0.55");
      document.body.style.setProperty("--info-blur", "3px");
    }
    return () => {
      document.body.classList.remove("info-sheet-active", "info-sheet-dragging");
      document.body.style.removeProperty("--info-parallax");
      document.body.style.removeProperty("--info-dim");
      document.body.style.removeProperty("--info-blur");
    };
  }, [infoOpen]);
  // Visitor reels: the open reel is tracked by id and always read from
  // the shared server list, so every visitor sees the same live reels
  // and an expired or deleted reel closes instead of lingering.
  const [reelViewerState, setReelViewerState] = useState<{ countryKey: string; index: number } | null>(null);
  const [reelCommentOpen, setReelCommentOpen] = useState(false);
  const [reelCommentDraft, setReelCommentDraft] = useState("");
  const [reelMsgFocused, setReelMsgFocused] = useState(false);
  const [reelCommentError, setReelCommentError] = useState(false);
  const [reelEmojiOpen, setReelEmojiOpen] = useState(false);
  // Report menu on a 24-hour story (Muiz, 26 Dec 2026): the
  // vertical three dots at the top right, after the close button,
  // open a small menu with "Report story"; choosing it opens the
  // reasons. Only visitor 24-hour stories can be reported.
  const [reelReportMenuOpen, setReelReportMenuOpen] = useState(false);
  const [reelReportOpen, setReelReportOpen] = useState(false);
  const [reelReportReason, setReelReportReason] = useState<
    "scam" | "spam" | "violence" | "sexual" | "hate" | "false-info" | "other"
  >("scam");
  const [reelReportNote, setReelReportNote] = useState("");
  const [reelReportFailed, setReelReportFailed] = useState(false);
  // Live bottom-row life (Muiz, 26 Dec 2026): a "Baru" marker on
  // the Komentar pill when another visitor's comment arrives
  // while the list is closed, and a one-shot gentle pulse on the
  // pill or emoticon whose real count just changed.
  const [reelCommentNew, setReelCommentNew] = useState(false);
  const [reelPulse, setReelPulse] = useState<string[]>([]);
  const reelLivePrevRef = useRef<{
    reelId: number;
    comments: number;
    reactions: Record<string, number>;
    shares: number;
  } | null>(null);
  const reelCommentNearBottomRef = useRef(true);
  const reelCommentListRef = useRef<HTMLUListElement | null>(null);
  const reelMsgInputRef = useRef<HTMLInputElement | null>(null);
  const [reelDeleteTarget, setReelDeleteTarget] = useState<VisitorReel | null>(null);
  const [reelDeleteFailed, setReelDeleteFailed] = useState(false);
  const reelDeleteTargetRef = useRef<VisitorReel | null>(null);
  useEffect(() => {
    reelDeleteTargetRef.current = reelDeleteTarget;
  }, [reelDeleteTarget]);
  const [nowMs, setNowMs] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNowMs(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);
  // The visitor post whose creator pressed delete, waiting for the
  // confirmation that names its title before anything is removed.
  const [deleteTarget, setDeleteTarget] = useState<Story | null>(null);
  const [deleteFailed, setDeleteFailed] = useState(false);
  const deleteTargetRef = useRef<Story | null>(null);
  useEffect(() => {
    deleteTargetRef.current = deleteTarget;
  }, [deleteTarget]);
  // The comment whose Delete/Hapus was pressed, waiting for the
  // confirmation that names it. One target serves all three comment
  // panels: permanent feed cards, visitor reels, and the pre-existing
  // Indonesia/Bhutan reel lists. Pressing Delete never deletes at once.
  const [commentDeleteTarget, setCommentDeleteTarget] = useState<{
    kind: "feed" | "reel" | "legacy";
    id: number;
    body: string;
  } | null>(null);
  const [commentDeleteFailed, setCommentDeleteFailed] = useState(false);
  const commentDeleteTargetRef = useRef<typeof commentDeleteTarget>(null);
  useEffect(() => {
    commentDeleteTargetRef.current = commentDeleteTarget;
  }, [commentDeleteTarget]);
  const [openFaq, setOpenFaq] = useState<number | null>(null);
  const [rotIndex, setRotIndex] = useState(0);
  const [burstKey, setBurstKey] = useState<string | null>(null);
  const [loadedPhotos, setLoadedPhotos] = useState<Set<string>>(new Set());
  const [failedPhotos, setFailedPhotos] = useState<Set<string>>(new Set());
  // Foto-cepat experiment only: cards whose sharp photo may start
  // loading because the card is within the measured early distance.
  const [expNearPhotos, setExpNearPhotos] = useState<Set<string>>(new Set());
  const expPrefetchedRef = useRef<Set<string>>(new Set());

  // Create-post form state.
  const [formTitle, setFormTitle] = useState("");
  const [formPlace, setFormPlace] = useState("");
  const [selectedCountry, setSelectedCountry] = useState<CountryOption | null>(null);
  const [placeMatches, setPlaceMatches] = useState<CountryOption[]>([]);
  const [placeListOpen, setPlaceListOpen] = useState(false);
  const [placeActive, setPlaceActive] = useState(-1);
  const [formBody, setFormBody] = useState("");
  const [formSource, setFormSource] = useState("");
  const [sourceErrorShown, setSourceErrorShown] = useState(false);
  // Every field is required. After the post button is pressed with a field
  // still empty, red text under that field says it must be filled in; the
  // note clears by itself as soon as the field is filled.
  const [createAttempted, setCreateAttempted] = useState(false);
  // Why the last post failed (for example the checker bot rejected its
  // source link). Shown in red inside the form, above the post button:
  // the toast sits behind the modal sheet, so it cannot carry this.
  const [createError, setCreateError] = useState("");
  const [photoRuleOpen, setPhotoRuleOpen] = useState(false);
  // Camera-first 24-hour visitor story composer (Muiz, 26 Dec 2026),
  // deliberately separate from the permanent feed form above: photo
  // first, full preview, caption + emoji, optional source link, then
  // Share for 24 hours and a friendly live confirmation.
  const [storyOpen, setStoryOpen] = useState(false);
  const [storyStep, setStoryStep] = useState<"pick" | "preview" | "done">("pick");
  const [storyError, setStoryError] = useState("");
  const [storyEmojiOpen, setStoryEmojiOpen] = useState(false);
  const [storyAttempted, setStoryAttempted] = useState(false);
  const [storyIntent, setStoryIntent] = useState<string | null>(null);
  const [storySourceOpen, setStorySourceOpen] = useState(false);
  const [storyCountryOpen, setStoryCountryOpen] = useState(false);
  const [storyCountryQuery, setStoryCountryQuery] = useState("");
  const [storyChipsOpen, setStoryChipsOpen] = useState(false);
  const [storyTextOnly, setStoryTextOnly] = useState(false);
  const [storyBg, setStoryBg] = useState<
    "green" | "blue" | "yellow" | "pink" | "purple" | "cream"
  >("green");
  const [storyDone, setStoryDone] = useState<{
    id: number;
    expiresAt: string;
    countryKey: string;
    sourceChecked: boolean;
  } | null>(null);
  const storyCameraRef = useRef<HTMLInputElement>(null);
  const storyGalleryRef = useRef<HTMLInputElement>(null);
  const storyCaptionRef = useRef<HTMLTextAreaElement>(null);
  const storyTitleRef = useRef<HTMLInputElement>(null);
  const [storyFieldFocus, setStoryFieldFocus] = useState<"title" | "caption">(
    "caption",
  );
  const storyPlaceRef = useRef<HTMLInputElement>(null);
  const [photoMatching, setPhotoMatching] = useState(false);
  const createErrorRef = useRef<HTMLDivElement>(null);

  // Bring the red failure note fully into view inside the sheet, so the
  // whole reason is readable without hunting for it.
  useEffect(() => {
    if (createError) {
      createErrorRef.current?.scrollIntoView({ block: "center", behavior: "smooth" });
    }
  }, [createError]);
  const [formPhoto, setFormPhoto] = useState<{
    dataBase64: string;
    mimeType: string;
    preview: string;
  } | null>(null);

  const progressRef = useRef<HTMLElement>(null);
  const navShellRef = useRef<HTMLDivElement>(null);
  const navIslandStateRef = useRef<"expanded" | "compact" | "hidden">(
    "expanded",
  );
  const navIslandLastYRef = useRef<number | null>(null);
  const navIslandUpRef = useRef(0);
  const navIslandDownRef = useRef(0);
  const feedListRef = useRef<HTMLDivElement>(null);
  const likedListRef = useRef<HTMLDivElement>(null);
  const savedListRef = useRef<HTMLDivElement>(null);
  const storiesRowRef = useRef<HTMLDivElement>(null);
  const orbitRef = useRef<HTMLDivElement>(null);
  const tickerRef = useRef<HTMLDivElement>(null);
  const heroDotRef = useRef<HTMLElement>(null);
  const titleInputRef = useRef<HTMLInputElement>(null);
  const placeInputRef = useRef<HTMLInputElement>(null);
  const bodyInputRef = useRef<HTMLTextAreaElement>(null);
  const photoInputRef = useRef<HTMLInputElement>(null);
  const photoPickRef = useRef<HTMLLabelElement>(null);
  const sourceInputRef = useRef<HTMLInputElement>(null);
  const createSheetRef = useRef<HTMLFormElement>(null);
  const createScrollRef = useRef<HTMLDivElement>(null);
  const createClosingRef = useRef(false);
  const createSettleTimer = useRef<number | undefined>(undefined);
  const createCloseCleanupRef = useRef<(() => void) | null>(null);
  const createCloseDoneRef = useRef<(() => void) | null>(null);
  useLayoutEffect(() => {
    if (createOpen) {
      if (createSheetRef.current) createSheetRef.current.scrollTop = 0;
      if (createScrollRef.current) createScrollRef.current.scrollTop = 0;
    }
  }, [createOpen]);

  const feed = useQuery({
    queryKey: ["feed", token],
    queryFn: () => api.listFeed({ token }),
    // The numbers are truly live on the open page: one shared
    // database, checked every 20 seconds while the page is visible
    // and again at once when the tab becomes visible or the window
    // regains focus, so a post the discovery bot or another visitor
    // adds raises the hero count, the About counts, and every filter
    // count without a manual reload. Polling pauses while the tab is
    // hidden. A failed check keeps the last correct data on screen
    // and the next check tries again; the count never falls back to
    // the curated-only number.
    refetchInterval: 20_000,
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: true,
    refetchOnReconnect: true,
    retry: 4,
  });
  const data = feed.data;
  // Live visitor reels are shared with every visitor, account or not.
  // The periodic refetch also lets the server delete a reel the moment
  // its 24 hours are over, even while this page stays open.
  const reelsQuery = useQuery({
    queryKey: ["reels", token],
    queryFn: () => api.listReels({ token }),
    // While a 24-hour story is open its bottom row stays alive:
    // comment and reaction counts are rechecked every 10 seconds
    // (20 seconds otherwise), only while the page is visible, and
    // at once when the tab becomes visible or regains focus. A
    // failed check keeps the last correct numbers on screen.
    refetchInterval: reelViewerState ? 10_000 : 20_000,
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: true,
    refetchOnReconnect: true,
  });
  const reelData = reelsQuery.data;
  const liveReels = useMemo(
    () =>
      (reelData?.reels ?? []).filter(
        (reel) => new Date(reel.expiresAt).getTime() > nowMs,
      ),
    [reelData, nowMs],
  );
  // Wake exactly when the next reel (or legacy list) reaches zero, so
  // an open viewer moves off the expired reel or closes at once and
  // its country circle disappears, instead of showing ghost content
  // until the next periodic refetch. The server purge deletes the
  // expired reel itself; this only keeps the open page in step.
  useEffect(() => {
    if (!reelData) return;
    const now = Date.now();
    const expiries = [
      ...reelData.reels.map((reel) => new Date(reel.expiresAt).getTime()),
      ...reelData.legacyCountries.map((legacy) =>
        new Date(legacy.expiresAt).getTime(),
      ),
    ].filter((expiresAt) => expiresAt > now);
    if (expiries.length === 0) return;
    const delay = Math.min(...expiries) - now + 250;
    const timer = window.setTimeout(() => {
      setNowMs(Date.now());
      void queryClient.invalidateQueries({ queryKey: ["reels"] });
    }, delay);
    return () => window.clearTimeout(timer);
  }, [reelData, queryClient]);
  const canWrite = data?.viewer.canWrite ?? reelData?.viewer.canWrite ?? true;
  const isOwnerViewer = data?.viewer.isOwner ?? false;
  const hostName = data?.viewer.name ?? null;

  // Full cards currently loaded: the 36 curated stories, the latest
  // 200 visitor posts, and any older visitor posts fetched by id for
  // a search or country choice.
  const stories = useMemo<Story[]>(() => {
    const byKey = new Map<string, Story>();
    for (const story of CURATED.map(curatedStory)) byKey.set(story.key, story);
    for (const post of [...(data?.posts ?? []), ...extraPosts]) {
      byKey.set(`post:${post.id}`, visitorStory(post));
    }
    return [...byKey.values()].sort(compareFeedStories);
  }, [data, extraPosts]);
  const storyByKey = useMemo(
    () => new Map(stories.map((story) => [story.key, story])),
    [stories],
  );

  // One index entry for EVERY permanent-feed story: curated stories
  // plus visitor posts from the server permanent-post index (never
  // only the latest 200 cards). Country counts, search matching, the
  // All count, statistics, and the SHOWING numbers all read this same
  // index, so they cannot disagree with each other.
  interface FeedEntry {
    key: string;
    kind: "curated" | "post";
    idNum: number;
    sortMs: number;
    newsSortMs: number;
    dateKey: string;
    cat: string;
    countryKey: string;
    countryEn: string;
    countryId: string;
    sourceName: string;
    sourceUrl: string | null;
    titleEn: string;
    titleId: string;
    searchText: string;
  }
  const feedEntries = useMemo<FeedEntry[]>(() => {
    const curatedEntries = CURATED.map(curatedStory).map((story) => ({
      key: story.key,
      kind: story.kind,
      idNum: story.idNum,
      sortMs: story.sortMs,
      newsSortMs: story.newsSortMs,
      dateKey: story.postedDateKey ?? "",
      cat: story.cat,
      countryKey: story.countryKey,
      countryEn: story.countryEn,
      countryId: story.countryId,
      sourceName: story.sourceName,
      sourceUrl: story.sourceUrl,
      titleEn: story.titleEn,
      titleId: story.titleId,
      originKind: "curated" as const,
      searchText: [
        story.titleEn, story.titleId, story.summaryEn, story.summaryId,
        story.placeEn, story.placeId, story.sourceName, story.cat,
        STR.en.cats[story.cat] ?? "", STR.id.cats[story.cat] ?? "",
        story.countryEn, story.countryId,
        isKind(story) ? "kindness kebaikan" : "",
      ]
        .join(" ")
        .toLowerCase(),
    }));
    const visitorEntries = (data?.calendarPosts ?? []).map((post) => {
      const isAuto = post.originKind === "auto";
      const postedMoment = new Date(post.createdAt);
      const newsMoment = post.storyDate ? new Date(post.storyDate) : postedMoment;
      return {
        key: `post:${post.id}`,
        kind: "post" as const,
        idNum: post.id,
        sortMs: postedMoment.getTime(),
        newsSortMs: newsMoment.getTime(),
        dateKey: jakartaDateKey(postedMoment),
        cat:
          post.category &&
          (INTEREST_CATS as readonly string[]).includes(post.category)
            ? post.category
            : "yours",
        countryKey: post.countryKey,
        countryEn: post.countryEn,
        countryId: post.countryId,
        sourceName: isAuto ? post.publisher ?? post.authorName ?? "" : post.authorName ?? "",
        sourceUrl: post.sourceUrl,
        titleEn: post.titleEn ?? post.title,
        titleId: post.titleId ?? post.title,
        originKind: isAuto ? "auto" as const : "visitor" as const,
        searchText: [
          post.titleEn ?? post.title, post.titleId ?? "",
          post.bodyEn ?? post.body, post.bodyId ?? "",
          post.placeEn ?? post.place, post.placeId ?? "",
          post.sourceUrl ?? "", post.publisher ?? "",
          isAuto ? "automatically discovered ditemukan otomatis" : visitorHashtagSearchText(post.body),
          post.category ? `${STR.en.cats[post.category] ?? ""} ${STR.id.cats[post.category] ?? ""}` : `${STR.en.cats.yours} ${STR.id.cats.yours}`,
          post.countryEn, post.countryId, post.countryCode,
        ]
          .join(" ")
          .toLowerCase(),
      };
    });
    return [...visitorEntries, ...curatedEntries].sort(compareFeedStories);
  }, [data]);
  const totalStories = feedEntries.length;
  // Correct first paint: the Worker counts every permanent post in
  // the shared database (automatically discovered and visitor posts
  // alike) and writes curated + posts into the page head, so the
  // hero never opens on the curated-only 36 while the first feed
  // check is still travelling or has failed once. Once feed data is
  // here the live index above is the count, and it keeps rising on
  // the open page through the 20-second checks.
  const serverFeedTotal = useMemo(() => {
    const raw = document
      .querySelector('meta[name="gnf-feed-total"]')
      ?.getAttribute("content");
    const parsed = raw ? Number(raw) : NaN;
    return Number.isInteger(parsed) && parsed >= CURATED.length
      ? parsed
      : null;
  }, []);
  const heroTotalStories = data ? totalStories : serverFeedTotal;
  // A brief green glow when the live hero number changes on the open
  // page, then back to normal. The number itself never blinks; only
  // the dot beside LIVE pulses continuously.
  const [heroCountChanged, setHeroCountChanged] = useState(false);
  const heroTotalRef = useRef<number | null>(null);
  useEffect(() => {
    if (heroTotalStories === null) return;
    const previous = heroTotalRef.current;
    heroTotalRef.current = heroTotalStories;
    if (previous === null || previous === heroTotalStories) return;
    setHeroCountChanged(true);
    const timer = window.setTimeout(() => setHeroCountChanged(false), 1400);
    return () => window.clearTimeout(timer);
  }, [heroTotalStories]);
  const visitorPostCount =
    data?.calendarPosts.filter((post) => post.originKind !== "auto").length ?? 0;
  const autoPostCount =
    data?.calendarPosts.filter((post) => post.originKind === "auto").length ?? 0;

  // Unique story addresses: opening a permanent feed story puts its
  // /story/... address in the bar, a direct visit to that address
  // opens the same Read story panel, and the browser back button
  // closes it again. Reels have no sharePath and never enter here.
  function openDetail(story: Story) {
    setDetail(story);
    if (story.sharePath && window.location.pathname !== story.sharePath) {
      detailPushedRef.current = true;
      window.history.pushState({ gnfStory: story.key }, "", story.sharePath);
    }
  }
  function closeDetail() {
    const wasPushed = detailPushedRef.current;
    detailPushedRef.current = false;
    setDetail(null);
    if (window.location.pathname.startsWith("/story/")) {
      if (wasPushed) window.history.back();
      else window.history.replaceState(null, "", HOME_PATH);
    }
  }
  useEffect(() => {
    const syncFromAddress = () => {
      const match = /^\/story\/(curated|post)-([0-9]{1,10})$/.exec(
        window.location.pathname,
      );
      if (match) {
        const key = `${match[1]}:${match[2]}`;
        const found = storyByKey.get(key);
        if (found) {
          setDetail((previous) => (previous?.key === key ? previous : found));
        } else if (
          data &&
          detail?.key === key &&
          !feedEntries.some((entry) => entry.key === key)
        ) {
          // The creator deleted this post while it was open here: the
          // panel closes and the address returns home, with no ghost
          // story left on screen.
          detailPushedRef.current = false;
          setDetail(null);
          window.history.replaceState(null, "", HOME_PATH);
        }
      } else {
        detailPushedRef.current = false;
        setDetail((previous) => (previous?.sharePath ? null : previous));
      }
    };
    syncFromAddress();
    window.addEventListener("popstate", syncFromAddress);
    return () => window.removeEventListener("popstate", syncFromAddress);
  }, [storyByKey, feedEntries, data]);
  useEffect(() => {
    document.title = detail
      ? `${storyTitle(detail)} — Good News Feed`
      : "Good News Feed — only the good stuff happening in the world";
  }, [detail, lang]);

  const countries = useMemo(() => {
    const byKey = new Map<
      string,
      { key: string; en: string; id: string; stories: Story[] }
    >();
    for (const entry of feedEntries) {
      const loaded = storyByKey.get(entry.key);
      const existing = byKey.get(entry.countryKey);
      if (existing) {
        if (loaded) existing.stories.push(loaded);
      } else
        byKey.set(entry.countryKey, {
          key: entry.countryKey,
          en: entry.countryEn,
          id: entry.countryId,
          stories: loaded ? [loaded] : [],
        });
    }
    return [...byKey.values()].sort((a, b) => {
      if (a.key === "indonesia") return -1;
      if (b.key === "indonesia") return 1;
      return (lang === "id" ? a.id : a.en).localeCompare(lang === "id" ? b.id : b.en);
    });
  }, [feedEntries, storyByKey, lang]);

  // The create forms' country list: every country already in the feed
  // carries the exact
  // country-of-origin key and names the feed, country circles, and
  // All countries list use (for example “France & Europe” /
  // “Prancis dan Eropa”), in the active language. The chosen country
  // is stored as that same origin country, never as free place text.
  const reelCountryOptions = useMemo<CountryOption[]>(() => {
    const codeByKey = new Map<string, string>();
    for (const [code, key] of Object.entries(COUNTRY_KEY_BY_CODE)) {
      codeByKey.set(key, code);
    }
    const originByCode = new Map<string, { key: string; en: string; id: string }>();
    for (const country of countries) {
      const code =
        codeByKey.get(country.key) ??
        (country.key.startsWith("country-")
          ? country.key.slice("country-".length).toUpperCase()
          : null);
      if (code) originByCode.set(code, country);
    }
    return countryList().map((option) => {
      const origin = originByCode.get(option.code);
      if (!origin) return option;
      const variants = [option.en, option.id, origin.en, origin.id];
      return {
        ...option,
        en: origin.en,
        id: origin.id,
        key: origin.key,
        variants,
        search: [
          ...variants.map(normName),
          normName(COUNTRY_ALIASES[option.code] ?? ""),
        ].join("|"),
      };
    });
  }, [countries]);

  // Country circles are the 24-hour reel lists by country of origin.
  // A circle shows only while a live visitor reel remains for that
  // country — plus, during their own 24-hour countdown from this
  // change, the pre-existing Indonesia and Bhutan lists. Feed stories
  // are permanent and never expire with a reel list.
  // There is deliberately no country-level expiry: every visitor reel
  // carries its own expiresAt from its own creation time and is deleted
  // on its own, and only the pre-existing Indonesia/Bhutan lists share
  // their legacyExpiresAt. The countdown therefore lives inside each
  // reel in the viewer, never under the country circle.
  interface ReelCountry {
    key: string;
    en: string;
    id: string;
    reels: VisitorReel[];
    legacyStories: Story[];
    legacyExpiresAt: number | null;
  }
  const reelCountries = useMemo<ReelCountry[]>(() => {
    const byKey = new Map<string, ReelCountry>();
    for (const legacy of reelData?.legacyCountries ?? []) {
      const expiresAt = new Date(legacy.expiresAt).getTime();
      if (expiresAt <= nowMs) continue;
      const country = countries.find((item) => item.key === legacy.countryKey);
      byKey.set(legacy.countryKey, {
        key: legacy.countryKey,
        en: legacy.countryEn,
        id: legacy.countryId,
        reels: [],
        legacyStories: (country?.stories ?? []).filter(
          (story) => story.kind === "curated",
        ),
        legacyExpiresAt: expiresAt,
      });
    }
    for (const reel of liveReels) {
      const existing = byKey.get(reel.countryKey);
      if (existing) {
        existing.reels.push(reel);
      } else {
        byKey.set(reel.countryKey, {
          key: reel.countryKey,
          en: reel.countryEn,
          id: reel.countryId,
          reels: [reel],
          legacyStories: [],
          legacyExpiresAt: null,
        });
      }
    }
    // Newest story first (Muiz, 26 Dec 2026): a just-shared story's
    // country circle moves to the front, and inside each country the
    // server list is already newest first, so the new story is the
    // first one opened.
    const latestMs = (country: ReelCountry) =>
      Math.max(
        0,
        ...country.reels.map((reel) => new Date(reel.createdAt).getTime()),
        country.legacyExpiresAt !== null
          ? country.legacyExpiresAt - 24 * 60 * 60 * 1000
          : 0,
      );
    return [...byKey.values()].sort((a, b) => {
      const byLatest = latestMs(b) - latestMs(a);
      if (byLatest !== 0) return byLatest;
      return (lang === "id" ? a.id : a.en).localeCompare(lang === "id" ? b.id : b.en);
    });
  }, [countries, liveReels, reelData, nowMs, lang]);

  // Search, source country, and the simple date choice narrow one
  // shared permanent-feed index. Date-button counts are read from
  // the active country plus search base, without the active date
  // choice, so every date choice shows its true result before it is
  // pressed. Country-list counts are read from the active search
  // plus date base. Visible cards and the first SHOWING number read
  // search plus country plus date together; the second SHOWING
  // number is always the whole permanent feed. The index carries
  // every permanent visitor post, so an old post outside the latest
  // 200 cards is still found by its date and fetched by id below.
  const todayKey = jakartaDateKey(new Date(nowMs));
  // The live interest count reads the whole permanent-feed index,
  // the same entries the cards read, so the number on the one
  // interest button always equals the matching stories. Other
  // filters narrow the interest result further below; they never
  // change what the button number means.
  const interestChoiceHas = hasInterests(interests);
  const interestCount = useMemo(
    () => countInterests(feedEntries, interests),
    [feedEntries, interests],
  );
  const interestBaseEntries = useMemo(
    () =>
      interestActive && interestChoiceHas
        ? feedEntries.filter((entry) => matchesInterests(entry, interests))
        : feedEntries,
    [feedEntries, interests, interestActive, interestChoiceHas],
  );
  const searchEntries = useMemo(() => {
    const q = query.trim().toLowerCase();
    return q
      ? interestBaseEntries.filter((entry) => entry.searchText.includes(q))
      : interestBaseEntries;
  }, [interestBaseEntries, query]);
  // The All, Indonesia, country, and date button numbers keep their
  // global meaning while the interest view is on: they count the
  // whole permanent feed narrowed only by search, country, and date
  // as before, never by the visitor's interests. Only the visible
  // cards and Showing narrow to the interest result.
  const globalSearchEntries = useMemo(() => {
    const q = query.trim().toLowerCase();
    return q
      ? feedEntries.filter((entry) => entry.searchText.includes(q))
      : feedEntries;
  }, [feedEntries, query]);
  // Tombol hidup (Muiz, 26 Dec 2026: "Pastikan tombol nya hidup"):
  // the 20-second live feed check above already brings new bot and
  // visitor posts into feedEntries without a reload, so the
  // interest number rises and falls by itself. A rise while the
  // interest view is off pulses the button once and leaves a small
  // Baru marker until the visitor opens it; a failed check keeps
  // the last correct data, so the number never empties or invents
  // itself. Changing choices resets the baseline silently, and the
  // first data arrival after load is a baseline, not news.
  const interestLiveRef = useRef<{
    count: number;
    sig: string;
    ready: boolean;
  } | null>(null);
  useEffect(() => {
    const sig = interestsSignature(interests);
    const previous = interestLiveRef.current;
    if (!data) {
      interestLiveRef.current = { count: interestCount, sig, ready: false };
      return;
    }
    if (!previous || !previous.ready || previous.sig !== sig) {
      interestLiveRef.current = { count: interestCount, sig, ready: true };
      return;
    }
    if (previous.count === interestCount) return;
    const increased = interestCount > previous.count;
    interestLiveRef.current = { count: interestCount, sig, ready: true };
    setInterestPulse(true);
    if (increased && !interestActive && interestChoiceHas) {
      setInterestNew(true);
    }
    const timer = window.setTimeout(() => setInterestPulse(false), 950);
    return () => window.clearTimeout(timer);
  }, [data, interestCount, interests, interestActive, interestChoiceHas]);
  // While the interest view is active and the reader is deep in the
  // feed, a newly arrived matching card is added above without
  // throwing the reader's place away: the scroll position moves by
  // exactly the feed height the new card added, before paint.
  const interestScrollRef = useRef<{ keys: string; height: number } | null>(
    null,
  );
  const dateBaseEntries = useMemo(
    () =>
      countryKey
        ? globalSearchEntries.filter(
            (entry) => entry.countryKey === countryKey,
          )
        : globalSearchEntries,
    [globalSearchEntries, countryKey],
  );
  const dateCounts = useMemo(
    () => ({
      today: dateBaseEntries.filter((entry) =>
        matchesDateFilter(entry.dateKey, { kind: "today" }, todayKey),
      ).length,
      days7: dateBaseEntries.filter((entry) =>
        matchesDateFilter(entry.dateKey, { kind: "7" }, todayKey),
      ).length,
      days30: dateBaseEntries.filter((entry) =>
        matchesDateFilter(entry.dateKey, { kind: "30" }, todayKey),
      ).length,
    }),
    [dateBaseEntries, todayKey],
  );
  const countryBaseEntries = useMemo(
    () =>
      dateFilter
        ? globalSearchEntries.filter((entry) =>
            matchesDateFilter(entry.dateKey, dateFilter, todayKey),
          )
        : globalSearchEntries,
    [globalSearchEntries, dateFilter, todayKey],
  );
  const visibleEntries = useMemo(() => {
    let entries = dateFilter
      ? searchEntries.filter((entry) =>
          matchesDateFilter(entry.dateKey, dateFilter, todayKey),
        )
      : searchEntries;
    if (countryKey) {
      entries = entries.filter((entry) => entry.countryKey === countryKey);
    }
    return entries;
  }, [searchEntries, dateFilter, todayKey, countryKey]);
  const visible = useMemo(
    () =>
      visibleEntries
        .map((entry) => storyByKey.get(entry.key))
        .filter((story): story is Story => Boolean(story)),
    [visibleEntries, storyByKey],
  );
  const missingVisibleCount = visibleEntries.length - visible.length;
  useLayoutEffect(() => {
    const list = feedListRef.current;
    if (!list) return;
    const keys = visibleEntries.map((entry) => entry.key).join(",");
    const previous = interestScrollRef.current;
    const height = list.offsetHeight;
    interestScrollRef.current = { keys, height };
    if (!previous || interestOpen || page !== "home") return;
    const previousKeys = new Set(previous.keys.split(",").filter(Boolean));
    const currentKeys = new Set(visibleEntries.map((entry) => entry.key));
    const added = visibleEntries.filter(
      (entry) => !previousKeys.has(entry.key),
    ).length;
    const removed = [...previousKeys].filter(
      (key) => !currentKeys.has(key),
    ).length;
    const delta = height - previous.height;
    // A fresh card arriving above a deep reader (interest view or
    // not) must not throw their place away: move by exactly the
    // height the new card added, before paint. Filter changes,
    // which remove many keys at once, never take this path.
    if (
      added > 0 &&
      added <= 10 &&
      removed === 0 &&
      delta > 0 &&
      window.scrollY > 700
    ) {
      window.scrollTo(0, window.scrollY + delta);
    }
  }, [visibleEntries, interestOpen, page]);

  // Foto-cepat experiment only. The first three visible cards load
  // eagerly in renderPost; the next six are prefetched one by one
  // while the browser is idle (a single photo over about 600 KB is
  // left to the early-distance observer below so one huge photo does
  // not burden the first opening), and every later card starts its
  // sharp photo 2400 px before it reaches the screen. Filter or
  // order changes rerun this with the list actually shown.
  useEffect(() => {
    if (!FOTO_CEPAT) return;
    let cancelled = false;
    const queue = visible
      .slice(3, 9)
      .map((story) => experimentPhotoUrl(story))
      // Story 31's experiment photo is about 949 KB even after
      // compression at unchanged dimensions; it loads through the
      // early-distance observer instead of the idle queue.
      .filter(
        (url) =>
          url &&
          !url.endsWith("/exp/story-31.webp") &&
          !expPrefetchedRef.current.has(url),
      );
    const prefetch = async () => {
      for (const url of queue) {
        if (cancelled) return;
        expPrefetchedRef.current.add(url);
        await new Promise<void>((resolve) => {
          const img = new Image();
          img.fetchPriority = "low";
          const done = () => resolve();
          img.onload = done;
          img.onerror = done;
          window.setTimeout(done, 20000);
          img.src = url;
        });
      }
    };
    let idleId = 0;
    let timerId = 0;
    if ("requestIdleCallback" in window) {
      idleId = window.requestIdleCallback(() => void prefetch(), {
        timeout: 2500,
      });
    } else {
      timerId = globalThis.setTimeout(() => void prefetch(), 1200);
    }
    const observer =
      "IntersectionObserver" in window
        ? new IntersectionObserver(
            (entries) => {
              const keys = entries
                .filter((entry) => entry.isIntersecting)
                .map((entry) =>
                  (entry.target as HTMLElement).dataset.expKey ?? "",
                )
                .filter(Boolean);
              if (!keys.length) return;
              setExpNearPhotos((previous) => {
                const next = new Set(previous);
                let changed = false;
                for (const key of keys) {
                  if (!next.has(key)) {
                    next.add(key);
                    changed = true;
                  }
                }
                return changed ? next : previous;
              });
            },
            { rootMargin: "2400px 0px 2400px 0px" },
          )
        : null;
    if (observer) {
      document
        .querySelectorAll<HTMLElement>("[data-exp-key]")
        .forEach((node) => observer.observe(node));
    } else {
      setExpNearPhotos(new Set(visible.map((story) => story.key)));
    }
    return () => {
      cancelled = true;
      if (idleId && "cancelIdleCallback" in window) {
        window.cancelIdleCallback(idleId);
      }
      if (timerId) window.clearTimeout(timerId);
      observer?.disconnect();
    };
  }, [visible]);

  const likedStories = useMemo(
    () =>
      feedEntries
        .filter((entry) => (data?.myLikes ?? []).includes(entry.key))
        .map((entry) => storyByKey.get(entry.key))
        .filter((story): story is Story => Boolean(story)),
    [feedEntries, storyByKey, data],
  );
  const savedStories = useMemo(
    () =>
      feedEntries
        .filter((entry) => saved.has(entry.key))
        .map((entry) => storyByKey.get(entry.key))
        .filter((story): story is Story => Boolean(story)),
    [feedEntries, storyByKey, saved],
  );

  // Fetch full cards for old permanent posts a choice is showing
  // (search, country, liked, saved, or a direct story address) when
  // they sit outside the latest 200.
  useEffect(() => {
    if (!data) return;
    const wanted = new Set<number>();
    const consider = (key: string) => {
      if (!key.startsWith("post:") || storyByKey.has(key)) return;
      const id = Number(key.slice("post:".length));
      if (id > 0 && !requestedPostIdsRef.current.has(id)) wanted.add(id);
    };
    for (const entry of visibleEntries) consider(entry.key);
    for (const key of data.myLikes) consider(key);
    for (const key of saved) consider(key);
    const addressMatch = /^\/story\/post-([0-9]{1,10})$/.exec(
      window.location.pathname,
    );
    if (addressMatch) consider(`post:${addressMatch[1]}`);
    if (wanted.size === 0) return;
    const ids = [...wanted].slice(0, 1000);
    for (const id of ids) requestedPostIdsRef.current.add(id);
    let cancelled = false;
    api
      .listFeedPosts({ token, ids })
      .then((result) => {
        if (cancelled || result.posts.length === 0) return;
        setExtraPosts((previous) => {
          const byId = new Map(previous.map((post) => [post.id, post]));
          for (const post of result.posts) byId.set(post.id, post);
          return [...byId.values()];
        });
      })
      .catch(() => {
        for (const id of ids) requestedPostIdsRef.current.delete(id);
      });
    return () => {
      cancelled = true;
    };
  }, [data, visibleEntries, saved, storyByKey, token]);

  // All countries choices: every country in the permanent feed
  // (Indonesia included), with counts from the search plus date base.
  // Countries with no story on that base are not listed.
  const countryChips = useMemo(() => {
    const byKey = new Map<string, { key: string; en: string; id: string; n: number }>();
    for (const entry of feedEntries) {
      if (!byKey.has(entry.countryKey)) {
        byKey.set(entry.countryKey, {
          key: entry.countryKey,
          en: entry.countryEn,
          id: entry.countryId,
          n: 0,
        });
      }
    }
    for (const entry of countryBaseEntries) {
      const chip = byKey.get(entry.countryKey);
      if (chip) chip.n += 1;
    }
    return [...byKey.values()]
      .filter((chip) => chip.n > 0 || chip.key === countryKey)
      .sort((a, b) => {
        if (a.key === "indonesia") return -1;
        if (b.key === "indonesia") return 1;
        return (lang === "id" ? a.id : a.en).localeCompare(lang === "id" ? b.id : b.en);
      });
  }, [feedEntries, countryBaseEntries, countryKey, lang]);
  const selectedCountryChip = countryKey
    ? countryChips.find((chip) => chip.key === countryKey) ?? null
    : null;

  const showToast = useCallback((message: string) => {
    setToast(message);
    window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(""), 1900);
  }, []);

  // Rotating hero word: one cycle, then still.
  useEffect(() => {
    setRotIndex(0);
    if (reducedMotion()) return;
    let step = 0;
    const timer = window.setInterval(() => {
      step += 1;
      setRotIndex(step % 4);
      if (step >= 4) window.clearInterval(timer);
    }, 2400);
    return () => window.clearInterval(timer);
  }, [lang]);

  useEffect(() => {
    document.documentElement.lang = lang;
  }, [lang]);

  // Orbit and ticker: pause off-screen, so no animation behind or
  // far from the current scroll position steals frames (Muiz,
  // 25 Dec 2026: the whole home page ghosted and was not smooth).
  useEffect(() => {
    if (!("IntersectionObserver" in window)) return;
    const io = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          entry.target.classList.toggle("motion-paused", !entry.isIntersecting);
        }
      },
      { threshold: 0.05 },
    );
    if (orbitRef.current) io.observe(orbitRef.current);
    if (tickerRef.current) io.observe(tickerRef.current);
    if (heroDotRef.current) io.observe(heroDotRef.current);
    return () => io.disconnect();
  }, [page]);

  const invalidate = useCallback(
    () => queryClient.invalidateQueries({ queryKey: ["feed"] }),
    [queryClient],
  );
  const invalidateReels = useCallback(
    () => queryClient.invalidateQueries({ queryKey: ["reels"] }),
    [queryClient],
  );

  const likeMutation = useMutation({
    mutationFn: (storyKey: string) => api.toggleLike({ token, storyKey }),
    onSuccess: (result) => {
      showToast(result.liked ? t.likedToast : t.unlikedToast);
      void invalidate();
    },
    onError: (error) => showToast(error instanceof Error ? error.message : t.loadError),
  });

  const deletePostMutation = useMutation({
    mutationFn: (id: number) => api.deletePost({ token, id }),
    onSuccess: (_result, id) => {
      const key = `post:${id}`;
      setDeleteTarget(null);
      setDeleteFailed(false);
      // The story viewer closes with its post; any other panel still
      // showing the deleted post closes too.
      setReelViewerState(null);
      if (detail?.key === key) setDetail(null);
      if (window.location.pathname === `/story/post-${id}`) {
        detailPushedRef.current = false;
        window.history.replaceState(null, "", HOME_PATH);
      }
      if (commentStory?.key === key) setCommentStory(null);
      if (shareStoryState?.key === key) setShareStoryState(null);
      setSaved((previous) => {
        if (!previous.has(key)) return previous;
        const next = new Set(previous);
        next.delete(key);
        try {
          window.localStorage.setItem(
            "good-news-feed-saved-v2",
            JSON.stringify([...next]),
          );
        } catch {
          // Saved stories are a browser preference; failing to persist
          // the removal only leaves a key no story matches any more.
        }
        return next;
      });
      showToast(t.deletedToast);
      void invalidate();
    },
    onError: () => setDeleteFailed(true),
  });

  function openDelete(story: Story) {
    setDeleteFailed(false);
    setDeleteTarget(story);
  }

  function cancelDelete() {
    if (deletePostMutation.isPending) return;
    setDeleteFailed(false);
    setDeleteTarget(null);
  }

  const commentMutation = useMutation({
    mutationFn: (args: { storyKey: string; body: string }) =>
      api.addComment({ token, storyKey: args.storyKey, body: args.body }),
    onSuccess: () => {
      setCommentDraft("");
      void invalidate();
    },
    onError: (error) => showToast(error instanceof Error ? error.message : t.loadError),
  });

  const deleteCommentMutation = useMutation({
    mutationFn: (id: number) => api.deleteComment({ token, id }),
    onSuccess: () => {
      setCommentDeleteTarget(null);
      setCommentDeleteFailed(false);
      void invalidate();
    },
    onError: () => setCommentDeleteFailed(true),
  });

  const createPostMutation = useMutation({
    mutationFn: (args: Parameters<typeof api.createPost>[0]) => api.createPost(args),
    onSuccess: async () => {
      animateCreateClose(() => {
        setFormTitle("");
        setFormPlace("");
        setSelectedCountry(null);
        setFormBody("");
        setFormSource("");
        setSourceErrorShown(false);
        setCreateAttempted(false);
        setCreateError("");
        setFormPhoto(null);
        setQuery("");
        setCountryKey(null);
        setCountryOpen(false);
        setPage("home");
        showToast(t.createFeedToast);
        void invalidate().then(() => {
          window.setTimeout(() => {
            scrollToFeedStart();
          }, 60);
        });
      });
    },
    onError: (error) =>
      setCreateError(error instanceof Error ? error.message : t.loadError),
  });

  const createReelMutation = useMutation({
    mutationFn: (args: Parameters<typeof api.createReel>[0]) => api.createReel(args),
    onSuccess: async (result, args) => {
      setStoryError("");
      setStoryDone({
        id: result.id,
        expiresAt: result.expiresAt,
        countryKey: args.countryKey,
        sourceChecked: result.sourceChecked,
      });
      setStoryStep("done");
      void invalidateReels();
    },
    onError: (error) =>
      setStoryError(error instanceof Error ? error.message : t.loadError),
  });

  const deleteReelMutation = useMutation({
    mutationFn: (id: number) => api.deleteReel({ token, id }),
    onSuccess: (_result, id) => {
      setReelDeleteTarget(null);
      setReelDeleteFailed(false);
      setReelViewerState(null);
      setReelCommentOpen(false);
      showToast(t.deletedReelToast);
      void invalidateReels();
    },
    onError: () => setReelDeleteFailed(true),
  });

  function openReelDelete(reel: VisitorReel) {
    setReelDeleteFailed(false);
    setReelDeleteTarget(reel);
  }

  function cancelReelDelete() {
    if (deleteReelMutation.isPending) return;
    setReelDeleteFailed(false);
    setReelDeleteTarget(null);
  }

  // Warm hug / heart / hug support on a 24-hour story:
  // one active reaction
  // per visitor, tapping another moves it, tapping the same one
  // cancels it. Counts and the chosen mark come back from the
  // shared server list, so every visitor sees the same numbers.
  const reelReactionMutation = useMutation({
    mutationFn: (args: { reelId: number; reaction: ReelReaction }) =>
      api.reactReel({ token, reelId: args.reelId, reaction: args.reaction }),
    onSuccess: () => {
      void invalidateReels();
    },
    onError: (error) => showToast(error instanceof Error ? error.message : t.loadError),
  });

  const reelShareMutation = useMutation({
    mutationFn: (args: {
      reelId: number;
      channel: "facebook" | "x" | "instagram" | "farcaster" | "copy";
    }) => api.shareReel({ token, reelId: args.reelId, channel: args.channel }),
    onSuccess: () => void invalidateReels(),
    // A failed recording never blocks the share itself; the next
    // live recheck simply keeps the last correct count.
    onError: () => undefined,
  });
  const reelReportMutation = useMutation({
    mutationFn: (args: {
      reelId: number;
      reason: "scam" | "spam" | "violence" | "sexual" | "hate" | "false-info" | "other";
      note: string;
    }) =>
      api.reportReel({
        token,
        reelId: args.reelId,
        reason: args.reason,
        note: args.note,
      }),
    onSuccess: (result) => {
      setReelReportOpen(false);
      setReelReportMenuOpen(false);
      setReelReportNote("");
      setReelReportFailed(false);
      showToast(result.already ? t.reportAlready : t.reportDone);
      void invalidateReels();
    },
    onError: () => setReelReportFailed(true),
  });

  function recordReelShare(
    channel: "facebook" | "x" | "instagram" | "farcaster" | "copy",
  ) {
    if (shareReelId === null) return;
    reelShareMutation.mutate({ reelId: shareReelId, channel });
  }

  const reelCommentMutation = useMutation({
    mutationFn: (args: { reelId: number; body: string }) =>
      api.addReelComment({ token, reelId: args.reelId, body: args.body }),
    onSuccess: () => {
      setReelCommentDraft("");
      setReelCommentError(false);
      setReelEmojiOpen(false);
      setReelCommentOpen(true);
      void invalidateReels();
    },
    // A failed send keeps the visitor's words in the column and
    // shows a clear inline message; the column is never cleared
    // as if the comment had been accepted.
    onError: () => setReelCommentError(true),
  });

  const deleteReelCommentMutation = useMutation({
    mutationFn: (id: number) => api.deleteReelComment({ token, id }),
    onSuccess: () => {
      setCommentDeleteTarget(null);
      setCommentDeleteFailed(false);
      void invalidateReels();
    },
    onError: () => setCommentDeleteFailed(true),
  });

  // Comments on the pre-existing Indonesia/Bhutan reel-list items use
  // their own server table, separate from permanent feed card comments.
  const legacyReelCommentMutation = useMutation({
    mutationFn: (args: { countryKey: string; storyKey: string; body: string }) =>
      api.addLegacyReelComment({
        token,
        countryKey: args.countryKey,
        storyKey: args.storyKey,
        body: args.body,
      }),
    onSuccess: () => {
      setReelCommentDraft("");
      void invalidateReels();
    },
    onError: (error) => showToast(error instanceof Error ? error.message : t.loadError),
  });

  const deleteLegacyReelCommentMutation = useMutation({
    mutationFn: (id: number) => api.deleteLegacyReelComment({ token, id }),
    onSuccess: () => {
      setCommentDeleteTarget(null);
      setCommentDeleteFailed(false);
      void invalidateReels();
    },
    onError: () => setCommentDeleteFailed(true),
  });

  const commentDeletePending =
    deleteCommentMutation.isPending ||
    deleteReelCommentMutation.isPending ||
    deleteLegacyReelCommentMutation.isPending;

  function openCommentDelete(
    kind: "feed" | "reel" | "legacy",
    comment: { id: number; body: string },
  ) {
    setCommentDeleteFailed(false);
    setCommentDeleteTarget({ kind, id: comment.id, body: comment.body });
  }

  function cancelCommentDelete() {
    if (commentDeletePending) return;
    setCommentDeleteFailed(false);
    setCommentDeleteTarget(null);
  }

  function confirmCommentDelete() {
    if (!commentDeleteTarget || commentDeletePending) return;
    setCommentDeleteFailed(false);
    if (commentDeleteTarget.kind === "feed") {
      deleteCommentMutation.mutate(commentDeleteTarget.id);
    } else if (commentDeleteTarget.kind === "reel") {
      deleteReelCommentMutation.mutate(commentDeleteTarget.id);
    } else {
      deleteLegacyReelCommentMutation.mutate(commentDeleteTarget.id);
    }
  }

  function isMine(story: Story): boolean {
    return story.kind === "post" && story.canDelete && !isOwnerViewer;
  }

  function authorLabel(story: Story): string {
    if (story.kind === "curated") return story.sourceName;
    if (story.originKind === "auto") return story.publisher ?? story.sourceName;
    if (isMine(story)) return t.you;
    if (story.authorName) return story.authorName;
    if (story.authorKind === "owner") return hostName ?? t.owner;
    return t.visitor;
  }

  function storyTitle(story: Story): string {
    return lang === "id" ? story.titleId : story.titleEn;
  }
  function storySummary(story: Story): string {
    return lang === "id" ? story.summaryId : story.summaryEn;
  }
  function storyContext(story: Story): string[] {
    return lang === "id" ? story.contextId : story.contextEn;
  }
  function storyBodyParagraphs(story: Story): string[] {
    return storySummary(story)
      .split(/\n\s*\n/)
      .map((paragraph) => paragraph.trim())
      .filter(Boolean);
  }
  function storyPlace(story: Story): string {
    if (story.originKind === "auto") {
      return lang === "id" ? story.placeId : story.placeEn;
    }
    return story.kind === "post"
      ? story.placeEn
      : lang === "id"
        ? story.placeId
        : story.placeEn;
  }
  function storyDate(story: Story): string {
    return lang === "id" ? story.dateId : story.dateEn;
  }
  function postedDate(story: Story): string {
    return story.postedDateKey
      ? formatPostedDateKey(story.postedDateKey, lang)
      : "";
  }
  // Second card label is the region, automatic from the country of
  // origin for curated and visitor cards alike (Muiz, 25 Dec 2026:
  // bot decides the category, region follows the country). The
  // country itself stays on the place line of the card.
  function countryLabel(story: Story): string {
    return t.regions[story.region] ?? story.region;
  }
  function posterFor(story: Story): { big: string; sub: string } {
    if (story.kind === "post") {
      return {
        big: lang === "id" ? "Baru" : "New",
        sub: isMine(story)
          ? lang === "id"
            ? "kabar baik dari kamu"
            : "good news from you"
          : story.originKind === "auto"
            ? lang === "id"
              ? "kabar baik ditemukan otomatis"
              : "good news, automatically discovered"
            : lang === "id"
              ? "kabar baik dari pengunjung"
              : "good news from a visitor",
      };
    }
    return {
      big: story.posterBig,
      sub: lang === "id" ? story.posterSubId : story.posterSubEn,
    };
  }

  function toggleSaved(story: Story) {
    setSaved((previous) => {
      const next = new Set(previous);
      if (next.has(story.key)) {
        next.delete(story.key);
        showToast(t.unsavedToast);
      } else {
        next.add(story.key);
        showToast(t.savedToast);
      }
      try {
        window.localStorage.setItem("good-news-feed-saved-v2", JSON.stringify([...next]));
      } catch {
        /* saves simply will not persist */
      }
      return next;
    });
  }

  function reelAuthorLabel(reel: VisitorReel): string {
    if (reel.canDelete && !isOwnerViewer) return t.you;
    if (reel.authorName) return reel.authorName;
    if (reel.authorKind === "owner") return hostName ?? t.owner;
    return t.visitor;
  }

  function reelCountryLabel(reel: VisitorReel): string {
    return lang === "id" ? reel.countryId : reel.countryEn;
  }

  // The reel header already names the country and remaining time.
  // Caption metadata therefore shows the place without repeating the
  // country suffix (never "Bogor, Indonesia · Indonesia") and does
  // not repeat the countdown.
  function placeWithoutCountry(place: string, country: string): string {
    const cleanPlace = place.trim();
    const cleanCountry = country.trim();
    if (!cleanPlace || !cleanCountry) return cleanPlace;
    if (cleanPlace.toLowerCase() === cleanCountry.toLowerCase()) return "";
    for (const separator of [", ", " · ", " - "]) {
      const suffix = `${separator}${cleanCountry}`;
      if (cleanPlace.toLowerCase().endsWith(suffix.toLowerCase())) {
        return cleanPlace.slice(0, -suffix.length).trim();
      }
    }
    return cleanPlace;
  }

  function remainingLabel(expiresAtMs: number): string {
    const remainingMs = Math.max(0, expiresAtMs - nowMs);
    const totalMinutes = Math.floor(remainingMs / 60_000);
    return t.reelRemaining(Math.floor(totalMinutes / 60), totalMinutes % 60);
  }

  function reelRemainingLabel(reel: VisitorReel): string {
    return remainingLabel(new Date(reel.expiresAt).getTime());
  }

  // Sharing a 24-hour visitor story reuses the existing share
  // sheet (Facebook, X, Instagram, Farcaster, copy link). A story
  // whose source link passed the checker shares that source
  // address with the story title. A story without a source link
  // has no unique address of its own, so it shares the Good News
  // Feed home page and says plainly that the visitor story is
  // gone within 24 hours (Muiz, 26 Dec 2026).
  function reelAsStory(reel: VisitorReel): Story {
    const checkedSource =
      reel.sourceChecked && reel.sourceUrl ? reel.sourceUrl : null;
    const plainTitle = reel.title.trim() || reel.body.trim().slice(0, 80);
    const shareTitle = checkedSource
      ? plainTitle
      : `${plainTitle || (lang === "id" ? "Cerita pengunjung" : "Visitor story")} · ${
          lang === "id"
            ? "cerita pengunjung 24 jam, hilang dalam 24 jam"
            : "24-hour visitor story, gone within 24 hours"
        }`;
    return {
      key: `reel:${reel.id}`,
      kind: "post",
      idNum: reel.id,
      postId: null,
      region: reel.region,
      cat: botCategory(reel.category),
      color: "#e0f661",
      sortMs: new Date(reel.createdAt).getTime(),
      newsSortMs: new Date(reel.createdAt).getTime(),
      postedMs: new Date(reel.createdAt).getTime(),
      postedDateKey: jakartaDateKey(new Date(reel.createdAt)),
      dateEn: "",
      dateId: "",
      placeEn: reel.place,
      placeId: reel.place,
      titleEn: shareTitle,
      titleId: shareTitle,
      summaryEn: reel.body,
      summaryId: reel.body,
      contextEn: [],
      contextId: [],
      sourceName: reel.authorName ?? "",
      sourceUrl: checkedSource,
      sharePath: checkedSource ? null : "/#feed",
      photoUrl: reel.photoUrl,
      photoCredit: reel.photoCredit ?? "Visitor photo",
      posterBig: "",
      posterSubEn: "",
      posterSubId: "",
      countryKey: reel.countryKey,
      countryEn: reel.countryEn,
      countryId: reel.countryId,
      countryCode: reel.countryCode,
      authorName: reel.authorName,
      authorKind: reel.authorKind,
      canDelete: false,
      originKind: "visitor",
      publisher: null,
    };
  }

  function legacyCopy(text: string): boolean {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.setAttribute("readonly", "");
    ta.style.position = "fixed";
    ta.style.top = "0";
    ta.style.left = "0";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.focus();
    ta.select();
    try {
      ta.setSelectionRange(0, text.length);
    } catch { /* selection is best-effort */ }
    let ok = false;
    try {
      ok = document.execCommand("copy");
    } catch {
      ok = false;
    }
    document.body.removeChild(ta);
    return ok;
  }

  function copyText(text: string, message: string, markCopied?: () => void) {
    const done = () => {
      showToast(message);
      markCopied?.();
    };
    const failed = () => {
      if (!legacyCopy(text)) {
        showToast(t.copyFailed);
        return;
      }
      done();
    };
    if (navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(text).then(done, failed);
    } else if (legacyCopy(text)) done();
    else showToast(t.copyFailed);
  }

  function scrollToFeed() {
    const feedEl = document.getElementById("feed");
    if (feedEl) window.scrollTo({ top: feedEl.offsetTop - 70, behavior: "smooth" });
  }

  // All is the reset for the country and date choices: every
  // permanent story on the active search base, with the country
  // panel closed and the search kept. The empty-state way back and
  // the brand/home reset also clear search.
  function chooseAll(scroll = false, clearSearch = false) {
    if (clearSearch) setQuery("");
    setCountryKey(null);
    setDateFilter(null);
    setCountryOpen(false);
    // All returns to the whole feed; saved interest choices stay.
    setInterestActive(false);
    setPage("home");
    if (scroll) window.setTimeout(scrollToFeed, 40);
  }

  // Bottom navigation first-tap responsiveness (Muiz, 25 Dec 2026:
  // the buttons felt unresponsive on the first tap and seemed to need
  // two taps). Exact-centre taps already worked; what the browser
  // silently cancels is a thumb tap that rolls a little before release
  // (measured locally: a 16-28px roll turned the tap into a small page
  // scroll and no click ever fired), and the buttons gave no press
  // feedback at all, so a cancelled or slow tap looked dead. The nav
  // buttons therefore act on pointer release with a small movement
  // tolerance, the click that follows a handled release is suppressed
  // so one touch never acts twice, and CSS gives instant :active
  // feedback with touch-action:none so the browser cannot steal the
  // gesture for scrolling. Keyboard activation still arrives as a
  // plain click and works unchanged. A press held longer than 700ms
  // or slid more than 44px is treated as a deliberate slide-off and
  // does nothing.
  const navPressStartRef = useRef<{
    id: string;
    x: number;
    y: number;
    t: number;
  } | null>(null);
  const navHandledAtRef = useRef(0);
  function navPress(id: string, action: () => void) {
    return {
      onPointerDown: (event: ReactPointerEvent<HTMLButtonElement>) => {
        if (event.pointerType === "mouse" && event.button !== 0) return;
        navPressStartRef.current = {
          id,
          x: event.clientX,
          y: event.clientY,
          t: performance.now(),
        };
      },
      onPointerUp: (event: ReactPointerEvent<HTMLButtonElement>) => {
        const start = navPressStartRef.current;
        navPressStartRef.current = null;
        if (!start || start.id !== id) return;
        // The click that follows this release is always suppressed:
        // either the release already acted, or the press was a long
        // press / slide-off that must not act through the click.
        navHandledAtRef.current = performance.now();
        if (performance.now() - start.t > 700) return;
        if (
          Math.hypot(event.clientX - start.x, event.clientY - start.y) > 44
        )
          return;
        action();
      },
      onPointerCancel: () => {
        navPressStartRef.current = null;
      },
      onClick: () => {
        if (performance.now() - navHandledAtRef.current < 400) return;
        action();
      },
    };
  }

  // Read story grab handle: drag down past the threshold (or flick)
  // closes instantly with no closing animation; a short drag settles
  // back. Only the sheet transform moves during the drag.
  function onDetailGrabPointerDown(event: ReactPointerEvent<HTMLDivElement>) {
    if (!detailSheetRef.current) return;
    detailDragRef.current = {
      startY: event.clientY,
      dy: 0,
      lastY: event.clientY,
      lastT: event.timeStamp,
      velocity: 0,
    };
    setDetailDragging(true);
    event.currentTarget.setPointerCapture(event.pointerId);
  }
  function onDetailGrabPointerMove(event: ReactPointerEvent<HTMLDivElement>) {
    const drag = detailDragRef.current;
    const sheet = detailSheetRef.current;
    if (!drag || !sheet) return;
    const dt = Math.max(1, event.timeStamp - drag.lastT);
    drag.velocity = (event.clientY - drag.lastY) / dt;
    drag.lastY = event.clientY;
    drag.lastT = event.timeStamp;
    drag.dy = Math.max(0, event.clientY - drag.startY);
    sheet.style.transform = `translateY(${drag.dy}px)`;
  }
  function onDetailGrabPointerEnd(
    cancelled: boolean,
    event: ReactPointerEvent<HTMLDivElement>,
  ) {
    const drag = detailDragRef.current;
    detailDragRef.current = null;
    setDetailDragging(false);
    const sheet = detailSheetRef.current;
    if (!drag) return;
    const velocity = event.timeStamp - drag.lastT > 80 ? 0 : drag.velocity;
    if (!cancelled && (drag.dy > 110 || (drag.dy > 40 && velocity > 0.6))) {
      // Instant close: no slide-out, no fade, panel gone this frame.
      if (sheet) sheet.style.transform = "";
      closeDetail();
      return;
    }
    if (sheet) sheet.style.transform = "";
  }

  // Comments grab handle: the grey bar Muiz circled must work.
  // Dragging it moves the comment content directly with the finger
  // (drag up goes to the next comments, drag down goes back). When
  // the scroll cannot consume the drag — pulling down at the top or
  // pushing up at the bottom — the panel itself follows the finger;
  // a long pull down (or a flick) closes instantly, a short pull
  // settles straight back. No animation, snap, fade, dim, or zoom.
  function onCommentGrabPointerDown(event: ReactPointerEvent<HTMLDivElement>) {
    const sheet = commentSheetRef.current;
    if (!sheet) return;
    commentGrabDragRef.current = {
      startY: event.clientY,
      startScroll: sheet.scrollTop,
      dy: 0,
      translate: 0,
      lastY: event.clientY,
      lastT: event.timeStamp,
      velocity: 0,
    };
    event.currentTarget.setPointerCapture(event.pointerId);
  }
  function onCommentGrabPointerMove(event: ReactPointerEvent<HTMLDivElement>) {
    const drag = commentGrabDragRef.current;
    const sheet = commentSheetRef.current;
    if (!drag || !sheet) return;
    const dt = Math.max(1, event.timeStamp - drag.lastT);
    drag.velocity = (event.clientY - drag.lastY) / dt;
    drag.lastY = event.clientY;
    drag.lastT = event.timeStamp;
    drag.dy = event.clientY - drag.startY;
    const maxScroll = Math.max(0, sheet.scrollHeight - sheet.clientHeight);
    const target = Math.min(maxScroll, Math.max(0, drag.startScroll - drag.dy));
    sheet.scrollTop = target;
    const consumed = drag.startScroll - target;
    const rest = drag.dy - consumed;
    drag.translate = Math.min(180, Math.max(-60, rest));
    sheet.style.transform = drag.translate ? `translateY(${drag.translate}px)` : "";
  }
  function onCommentGrabPointerEnd(
    cancelled: boolean,
    event: ReactPointerEvent<HTMLDivElement>,
  ) {
    const drag = commentGrabDragRef.current;
    commentGrabDragRef.current = null;
    const sheet = commentSheetRef.current;
    if (sheet) sheet.style.transform = "";
    if (!drag || cancelled) return;
    const velocity = event.timeStamp - drag.lastT > 80 ? 0 : drag.velocity;
    if (drag.translate > 110 || (drag.translate > 40 && velocity > 0.6)) {
      setCommentStory(null);
    }
  }

  function showPage(next: Page) {
    setPage(next);
    window.scrollTo(0, 0);
  }

  function goHome() {
    chooseAll(false, true);
    showPage("home");
  }

  // Pressing a source-country choice goes straight to
  // that choice's feed: once the filtered list is in
  // its final place, scroll the element that actually scrolls (the
  // generated space root, not the window) so the first resulting card
  // — or the empty message when there is no card — starts just
  // below the floating header. The feed container's natural position
  // is measured through the offset chain, so neither the first card's
  // sticky pin nor its rise-in transform can throw the destination
  // off, and the stack is re-measured in the same moment so no
  // covered card can linger as a ghost during the move. The glide is
  // smooth unless the visitor prefers reduced motion.
  function scrollToFeedStart(minClearTop = 0) {
    const feed = feedListRef.current;
    if (!feed?.querySelector(".post, .empty-card")) return;
    layoutStackRef.current();
    const scroller = resolveScroller(feed);
    let feedTop = 0;
    let reachedScroller = false;
    let node: HTMLElement | null = feed;
    while (node) {
      feedTop += node.offsetTop;
      const parent = node.offsetParent as HTMLElement | null;
      if (scroller && parent === scroller) {
        reachedScroller = true;
        break;
      }
      node = parent;
    }
    if (scroller && !reachedScroller) {
      // The offset chain skipped the scroller (it is not positioned),
      // so feedTop is in document coordinates; convert it into the
      // scroller's own content coordinates.
      let scrollerTop = 0;
      let ancestor: HTMLElement | null = scroller;
      while (ancestor) {
        scrollerTop += ancestor.offsetTop;
        ancestor = ancestor.offsetParent as HTMLElement | null;
      }
      feedTop -= scrollerTop + scroller.clientTop;
    }
    const nav = document.querySelector(".nav");
    // minClearTop keeps a safe gap even while the Dynamic Island
    // capsule is shrunk away: it returns as a compact capsule on the
    // way up, and the first card must not end up underneath it.
    const clearTop = Math.max(
      minClearTop,
      (nav ? nav.getBoundingClientRect().bottom + 14 : 96) -
        (scroller ? scroller.getBoundingClientRect().top : 0),
    );
    const maxScroll = scroller
      ? scroller.scrollHeight - scroller.clientHeight
      : document.documentElement.scrollHeight - window.innerHeight;
    const target = Math.max(0, Math.min(feedTop - clearTop, Math.max(0, maxScroll)));
    const behavior = reducedMotion() ? "auto" : "smooth";
    if (scroller) scroller.scrollTo({ top: target, behavior });
    else window.scrollTo({ top: target, behavior });
  }

  function glideToFeedStart() {
    requestAnimationFrame(() =>
      requestAnimationFrame(() => scrollToFeedStart(92)),
    );
  }

  // All countries opens or closes the country list under the two
  // filter rows. Closing it never clears the country already chosen.
  function toggleCountries() {
    setCountryOpen((open) => !open);
  }

  // Choosing a country (the Indonesia button or a name in the
  // All countries list) narrows the same feed search is already
  // narrowing, closes the panel, and glides to the first resulting
  // card (or the empty message).
  function chooseCountry(chosen: string | null) {
    setCountryKey(chosen);
    setCountryOpen(false);
    setCountryAnim(true);
    window.setTimeout(() => setCountryAnim(false), 360 + 5 * 95 + 620);
    glideToFeedStart();
  }

  function clearCountry() {
    setCountryKey(null);
    glideToFeedStart();
  }

  // Interest panel country search: the same per-letter ranking as
  // the 24-hour story country search, nearby countries first when
  // nothing is typed, Indonesian and English names and aliases
  // matching without case or accents. Suggestions expand inside
  // the panel flow, never over the choices below them.
  const interestCountryResults = (() => {
    const q = normName(interestQuery);
    const nameOf = (c: CountryOption) => (lang === "id" ? c.id : c.en);
    const NEARBY = ["ID", "MY", "SG", "TH", "VN", "PH", "BN", "KH", "LA", "MM", "TL"];
    const nearbyRank = (c: CountryOption) => {
      const at = NEARBY.indexOf(c.code);
      return at === -1 ? NEARBY.length : at;
    };
    if (!q) {
      return [...reelCountryOptions].sort((a, b) => {
        const byNearby = nearbyRank(a) - nearbyRank(b);
        if (byNearby !== 0) return byNearby;
        return nameOf(a).localeCompare(nameOf(b), lang);
      });
    }
    const rankIn = (name: string) => {
      const n = normName(name);
      if (n === q) return 0;
      if (n.startsWith(q)) return 1;
      if (n.includes(` ${q}`)) return 2;
      if (n.includes(q)) return 3;
      return -1;
    };
    return reelCountryOptions
      .map((c) => {
        const displayRank = rankIn(nameOf(c));
        const otherRank = Math.min(
          ...[c.en, c.id, COUNTRY_ALIASES[c.code] ?? ""]
            .map(rankIn)
            .filter((r) => r !== -1),
          99,
        );
        return {
          c,
          rank: Math.min(displayRank === -1 ? 99 : displayRank, otherRank),
          displayRank: displayRank === -1 ? 99 : displayRank,
        };
      })
      .filter((m) => m.rank !== 99)
      .sort((a, b) => {
        if (a.rank !== b.rank) return a.rank - b.rank;
        if (a.displayRank !== b.displayRank)
          return a.displayRank - b.displayRank;
        const byNearby = nearbyRank(a.c) - nearbyRank(b.c);
        if (byNearby !== 0) return byNearby;
        return nameOf(a.c).localeCompare(nameOf(b.c), lang);
      })
      .map((m) => m.c);
  })();
  function highlightInterestCountry(name: string) {
    const q = normName(interestQuery);
    if (!q) return name;
    const at = normName(name).indexOf(q);
    if (at === -1 || at + q.length > name.length) return name;
    return (
      <>
        {name.slice(0, at)}
        <mark className="story-country-mark">
          {name.slice(at, at + q.length)}
        </mark>
        {name.slice(at + q.length)}
      </>
    );
  }
  function toggleInterestCat(cat: string) {
    setInterests((previous) => ({
      ...previous,
      cats: previous.cats.includes(cat)
        ? previous.cats.filter((saved) => saved !== cat)
        : INTEREST_CATS.filter(
            (known) => known === cat || previous.cats.includes(known),
          ),
    }));
  }
  function toggleInterestCountry(option: CountryOption) {
    const country = canonicalCountry(option);
    setInterests((previous) => ({
      ...previous,
      countries: previous.countries.some((saved) =>
        sameInterestCountry(saved, country),
      )
        ? previous.countries.filter(
            (saved) => !sameInterestCountry(saved, country),
          )
        : [...previous.countries, country],
    }));
  }
  function removeInterestCountry(key: string) {
    setInterests((previous) => ({
      ...previous,
      countries: previous.countries.filter((saved) => saved.key !== key),
    }));
  }
  function clearInterests() {
    setInterests({ cats: [], countries: [] });
    setInterestActive(false);
    setInterestNew(false);
  }
  // The one interest button: no choices yet opens the panel;
  // choices saved but the view off turns the view on; tapping the
  // active button opens the panel to change the choices.
  function pressInterestButton() {
    if (!interestChoiceHas || interestActive) {
      setInterestQuery("");
      setInterestOpen(true);
      return;
    }
    setInterestNew(false);
    setInterestActive(true);
    glideToFeedStart();
  }
  function seeInterestStories() {
    if (!interestChoiceHas) return;
    setInterestOpen(false);
    setInterestNew(false);
    setInterestActive(true);
    glideToFeedStart();
  }

  // Tapping the active Today, 7 days, or 30 days button clears only
  // the date choice; country and search stay exactly as they were.
  // Every date choice glides to the first resulting card, or to the
  // clear empty message when the result is zero.
  function chooseDateFilter(kind: "today" | "7" | "30") {
    setDateFilter((previous) =>
      previous?.kind === kind ? null : { kind },
    );
    glideToFeedStart();
  }

  function choosePickedDate(value: string) {
    if (!value) {
      setDateFilter(null);
      glideToFeedStart();
      return;
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || value > todayKey) return;
    setDateFilter({ kind: "date", date: value });
    glideToFeedStart();
  }

  function clearDateFilter() {
    setDateFilter(null);
    glideToFeedStart();
  }

  // The two entrances are deliberately separate. The plus button in
  // the bottom navigation creates a permanent home-feed post; only
  // Create reel in the Visitor reels panel creates a 24-hour reel.
  function openCreate(kind: "feed" | "reel") {
    if (!canWrite) {
      showToast(t.viewOnly);
      return;
    }
    window.clearTimeout(createSettleTimer.current);
    createCloseCleanupRef.current?.();
    createCloseCleanupRef.current = null;
    createCloseDoneRef.current = null;
    createClosingRef.current = false;
    const sheet = createSheetRef.current;
    if (createScrollRef.current) createScrollRef.current.scrollTop = 0;
    document.body.classList.add("create-form-open");
    if (sheet) {
      sheet.scrollTop = 0;
      sheet.classList.remove("create-sheet-dragging");
      sheet.style.transform = "";
      sheet.style.transition = "";
      sheet.style.visibility = "";
    }
    document.body.style.removeProperty("--create-dim");
    document.body.style.removeProperty("--create-blur");
    setCreateKind(kind);
    setCreateAttempted(false);
    setCreateError("");
    setCreateOpen(true);
  }

  // Camera-first 24-hour visitor story (Muiz, 26 Dec 2026). Opening
  // goes straight to Take a photo / Choose a photo, never an empty
  // form. Closing is instant, with no closing animation speed.
  function guessStoryCountry(): CountryOption | null {
    try {
      const remembered = window.localStorage.getItem(STORY_COUNTRY_KEY);
      if (remembered) {
        const hit = reelCountryOptions.find((c) => c.code === remembered);
        if (hit) return hit;
      }
    } catch {
      // Device storage unavailable; fall through to the guess.
    }
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone ?? "";
    const byZone = TIMEZONE_COUNTRY[zone];
    const language = (navigator.language ?? "").toLowerCase();
    const byLanguage = language.startsWith("id")
      ? "ID"
      : language.startsWith("ms")
        ? "MY"
        : null;
    const code = byZone ?? byLanguage;
    return code
      ? (reelCountryOptions.find((c) => c.code === code) ?? null)
      : null;
  }

  function openStoryComposer() {
    if (!canWrite) {
      showToast(t.viewOnly);
      return;
    }
    const guessed = guessStoryCountry();
    setFormTitle("");
    setFormPlace(guessed ? (lang === "id" ? guessed.id : guessed.en) : "");
    setSelectedCountry(guessed);
    setPlaceMatches([]);
    setPlaceListOpen(false);
    setFormBody("");
    setFormSource("");
    setFormPhoto(null);
    setStoryError("");
    setStoryEmojiOpen(false);
    setStoryIntent(null);
    setStoryChipsOpen(false);
    setStoryTextOnly(false);
    setStoryBg("green");
    setStorySourceOpen(false);
    setStoryCountryOpen(false);
    setStoryCountryQuery("");
    setStoryAttempted(false);
    setStoryDone(null);
    setStoryStep("pick");
    setStoryOpen(true);
  }

  function closeStoryComposer() {
    if (createReelMutation.isPending || photoMatching) return;
    setStoryOpen(false);
    setStoryEmojiOpen(false);
  }

  async function onStoryPhotoPicked(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    try {
      setFormPhoto(await resizePhoto(file));
      setStoryTextOnly(false);
      setStoryError("");
      setStoryStep("preview");
    } catch {
      setStoryError(t.createPhotoBad);
    }
  }

  function insertStoryEmoji(emoji: string) {
    // Emoji lands in whichever optional field is focused: the title
    // or the description. Both may stay empty on the fastest path.
    const inTitle = storyFieldFocus === "title";
    const field = inTitle ? storyTitleRef.current : storyCaptionRef.current;
    const value = inTitle ? formTitle : formBody;
    const limit = inTitle ? 110 : 320;
    const start = field?.selectionStart ?? value.length;
    const end = field?.selectionEnd ?? value.length;
    const next = `${value.slice(0, start)}${emoji}${value.slice(end)}`.slice(0, limit);
    if (inTitle) setFormTitle(next);
    else setFormBody(next);
    window.setTimeout(() => {
      field?.focus();
      const at = Math.min(start + emoji.length, next.length);
      field?.setSelectionRange(at, at);
    }, 0);
  }

  // ---- stacked cards, like the old version ----
  // The page does not scroll the window: the generated space root is
  // a fixed, overflow:auto element, so window.scrollY stays 0 and
  // window scroll events never fire while the feed moves inside that
  // root. Reading the window was the root cause of the ghost cards —
  // covering progress was always computed for scroll position 0, so
  // covered cards were never shrunk, hidden, or made
  // untappable. The stack therefore reads and listens to the element
  // that actually scrolls.
  // Scroll mechanism: one source of truth. layoutStack measures each
  // card's natural position and height once and pins EVERY card
  // by one shared sticky bottom (per-card top = sharedBottom -
  // height, so every pinned bottom edge and black button stops
  // on the same screen line; see layoutStack); updateStack then
  // derives the covered card's
  // shrink and covered state purely from the current scroll
  // position. This is the geometry Muiz chose again on 24 Dec 2026:
  // the effect as it was that morning at 08.00 WIB, where the old
  // card stays pinned behind at the shared bottom, full width, while
  // the next card rises over it like a sheet with a long overlap —
  // summary, hashtags, and Like/Comment/Share stay visible above
  // the covering card during that rise, and scrolling back up
  // lowers the covering card so Read story / Read at the source
  // show again. The covered card shrinks from its centre-top
  // origin to scale 0.945 and, per Muiz on 25 Dec 2026, disappears
  // completely once covered — the moment the covering card pins,
  // its top reaches the covered card's top, or covering reaches
  // 98.5% — and reappears in order when scrolled back, so older
  // cards never pile up behind the active card. It does not dim: Muiz tried the
  // no-dim experiment on 25 Dec 2026, judged it better without
  // the gradual black overlay, and ordered it permanent for
  // every visitor with the shrink kept, so there is no dim
  // layer and no per-frame opacity write at all. A
  // bottom-aligned per-card pin with the covered card clipped at
  // the covering card's top edge was tried at 11.56 and Muiz
  // rejected it: it killed the long overlap. What is NOT restored
  // is the 08.00 code's defects: it toggled will-change on exactly
  // when covering started, which repainted a frame behind the
  // scroll on Muiz's phone and showed the covered card's text
  // doubled and jumping; and a taller card behind a shorter one
  // protruded below the shorter card's bottom edge, painting a
  // dark strip into the gap. Here the card's compositor layer is
  // prepared well before covering starts (the stack-ready class,
  // only for the two or three cards near the pin), scale is a
  // compositor property on that prepared layer, and a covered
  // card is clipped ONLY
  // below its direct covering card's bottom edge — never at the
  // covering card's top edge — so the long overlap above that edge
  // behaves exactly as at 08.00 while nothing paints into the gap
  // below the covering card. The clip line sits a lag margin above
  // that bottom edge, behind the covering card where it cannot be
  // seen: on Muiz's phone the compositor scrolls ahead of the main
  // thread, so a clip computed for the exact bottom edge was
  // applied one frame late and the covered card's "Read at
  // the source" button painted as a second strip in the gap
  // (17.5px in his 24 Dec 2026 22.35 WIB screenshot, reproduced
  // locally as 17.75px of protrusion one frame behind the scroll
  // and -0.23px at rest). As a backstop that does not rely on
  // clip-path painting at all, a covered card is also hidden once
  // the covering card's top edge has risen above the viewport:
  // the only part of it not behind the covering card is then the
  // sliver above that top edge, which is already off-screen, so
  // hiding it removes nothing visible and scrolling back brings it
  // back under the header capsule. A fully covered card is hidden
  // and removed from hit testing, so it can neither show through
  // nor be tapped.
  interface StackCard {
    el: HTMLElement;
    top: number;
    h: number;
    docTop: number;
    // Last values actually written to this card's DOM. updateStack
    // compares against these instead of reading styles back from
    // the DOM for every card on every frame: those reads, repeated
    // for the whole list inside the scroll handler, cost main-
    // thread time on Muiz's phone and frames were missed while
    // the covering card kept moving on the compositor. Cards far
    // from the stack whose desired state already matches the
    // cache are not touched at all.
    wTransform: string;
    wScale: number;
    wFilter: string;
    wClip: string;
    wVisibility: string;
    wPointerEvents: string;
    wReady: boolean;
    // Latched once this card is fully covered. While latched the
    // card stays painted behind its covering card, clipped at the
    // covering card's pinned top edge, instead of being removed
    // with visibility:hidden — see the white-gap note in
    // updateStack. Cleared when the reveal on the way back up has
    // opened the clip to this card's own top edge again.
    coveredLatch: boolean;
  }
  const stackMeta = useRef<StackCard[]>([]);
  // Scroll position the stack state was last applied for. The
  // state is a pure function of position + measurements, so a
  // repeat call at the same position (scroll event plus animation
  // frame, or the window and scroller both firing) is a no-op.
  // layoutStack resets this after re-measuring.
  const stackLastY = useRef(Number.NaN);
  const stackEndTop = useRef<number | null>(null);
  const stackObserver = useRef<ResizeObserver | null>(null);
  const stackContainerH = useRef(0);
  // Viewport size the current sticky tops were derived from. On a
  // phone the browser chrome hides and returns while scrolling,
  // changing innerHeight by the address-bar height; re-deriving the
  // tops from that moving height shifted every pinned card by the
  // same amount mid-scroll and its text visibly jumped (Muiz's
  // Bangladesh -> Peru video, 24 Dec 2026). Height-only changes of
  // browser-chrome size therefore keep the previous layout height;
  // a real resize (width change, rotation, split screen) re-derives.
  const stackLayoutW = useRef(0);
  const stackLayoutH = useRef(0);
  const layoutStackRef = useRef<() => void>(() => undefined);
  // The element that actually scrolls the page, or null when the
  // window itself scrolls. Resolved in layoutStack from the feed's
  // ancestors; undefined until the first layout.
  const stackScroller = useRef<HTMLElement | null | undefined>(undefined);

  const resolveScroller = useCallback(
    (from: HTMLElement | null): HTMLElement | null => {
      let node: HTMLElement | null = from;
      while (node && node !== document.body) {
        const overflowY = getComputedStyle(node).overflowY;
        if (overflowY === "auto" || overflowY === "scroll") return node;
        node = node.parentElement;
      }
      const root = document.querySelector<HTMLElement>(
        "[data-generated-space-root]",
      );
      if (root) {
        const overflowY = getComputedStyle(root).overflowY;
        if (overflowY === "auto" || overflowY === "scroll") return root;
      }
      return null;
    },
    [],
  );

  const scrollPosition = useCallback((): number => {
    if (stackScroller.current === undefined) {
      stackScroller.current = resolveScroller(null);
    }
    return stackScroller.current
      ? stackScroller.current.scrollTop
      : window.scrollY;
  }, [resolveScroller]);

  // Dynamic Island header: only the floating capsule changes shape.
  // At the top it is wide. Scrolling down first springs it into a
  // narrower centered capsule, then continued downward travel shrinks
  // it away completely. A deliberate upward scroll brings it back as
  // the compact capsule; further upward travel or reaching the top
  // expands it again. Accumulated direction thresholds prevent flicker
  // during slow scrolling, sudden stops, and direction reversals.
  const updateIsland = useCallback(
    (y = scrollPosition()) => {
      const lastY = navIslandLastYRef.current;
      navIslandLastYRef.current = y;
      let state = navIslandStateRef.current;

      if (lastY === null) {
        state = y > 96 ? "compact" : "expanded";
      } else if (y <= 32) {
        state = "expanded";
        navIslandUpRef.current = 0;
        navIslandDownRef.current = 0;
      } else {
        const delta = y - lastY;
        if (delta > 0) {
          navIslandDownRef.current += delta;
          navIslandUpRef.current = 0;
          if (y > 96 && state === "expanded") state = "compact";
          if (y > 180 && navIslandDownRef.current > 90) state = "hidden";
        } else if (delta < 0) {
          navIslandUpRef.current += -delta;
          navIslandDownRef.current = 0;
          if (state === "hidden" && navIslandUpRef.current > 18) {
            state = "compact";
          } else if (
            state === "compact" &&
            (y < 180 || navIslandUpRef.current > 150)
          ) {
            state = "expanded";
            navIslandUpRef.current = 0;
          }
        }
      }

      if (state === navIslandStateRef.current && lastY !== null) return;
      navIslandStateRef.current = state;
      navShellRef.current?.classList.toggle(
        "island-compact",
        state === "compact",
      );
      navShellRef.current?.classList.toggle(
        "island-hidden",
        state === "hidden",
      );
    },
    [scrollPosition],
  );

  const updateStack = useCallback((force = false) => {
    const meta = stackMeta.current;
    if (!meta.length) return;
    const y = scrollPosition();
    if (!force && y === stackLastY.current) return;
    stackLastY.current = y;
    const viewH = stackLayoutH.current || window.innerHeight;
    // Far below the feed (black band / FAQ / closing card), the
    // whole sticky card stack is above the viewport: hiding the
    // list container lets the compositor skip its 37 sticky
    // layers while those sections scroll. The buffer is a full
    // viewport, so scrolling back up repaints the stack long
    // before any card can enter the screen; geometry, order and
    // the cover behaviour are untouched.
    const feedEl = feedListRef.current;
    if (feedEl && stackEndTop.current !== null) {
      const offscreen = y > stackEndTop.current + viewH;
      if (offscreen !== feedEl.classList.contains("stack-offscreen")) {
        feedEl.classList.toggle("stack-offscreen", offscreen);
        if (offscreen) {
          // content-visibility:auto with the measured height as
          // intrinsic size: the browser skips rendering the whole
          // sticky stack while it is far above the viewport (the
          // black band / FAQ / closing-card scroll), and the page
          // height and scroll place do not move. Measured locally
          // at CPU 8x, idle frame gap at the FAQ fell from about
          // 333ms to 16.7ms; visibility:hidden alone did not help.
          feedEl.style.containIntrinsicSize = `auto ${feedEl.offsetHeight}px`;
          feedEl.style.contentVisibility = "auto";
        } else {
          feedEl.style.contentVisibility = "";
          feedEl.style.containIntrinsicSize = "";
        }
      }
    }
    // First pass: covering progress for every card, purely from the
    // scroll position, with the 08.00 formula. Every card pins at
    // the same shared top (m.top is identical for the whole list);
    // the next card rises until it pins at that same top, and p is
    // how much of this card's height the next card's top edge has
    // travelled past this card's bottom edge. For the last card the
    // end card is not sticky and keeps rising over it. At 98.5%
    // covered only a sliver of the stack edge remains; hiding there
    // keeps the edge visible for the whole rise while guaranteeing
    // a covered card never lingers into the next frame.
    const progress: number[] = [];
    const nextTops: number[] = [];
    for (let i = 0; i < meta.length; i += 1) {
      const m = meta[i];
      if (!m) {
        progress.push(0);
        nextTops.push(Number.POSITIVE_INFINITY);
        continue;
      }
      const next = meta[i + 1];
      const nextDocTop = next ? next.docTop : stackEndTop.current;
      let p = 0;
      let nextTop = Number.POSITIVE_INFINITY;
      if (nextDocTop !== null && m.h > 0) {
        nextTop = next ? Math.max(next.top, nextDocTop - y) : nextDocTop - y;
        const nextPinTop = next ? next.top : m.top;
        const coverTravel = m.top + m.h - nextPinTop;
        // The covering journey itself is the denominator on
        // every viewport: progress is 0 when the covering top
        // reaches this card's pinned bottom line and 1 when the
        // covering card pins (or the end card's top reaches this
        // card's top), so the shrink reaches exactly 0.945 at
        // the moment the covered card disappears, taller or
        // shorter than its covering card. The previous
        // denominator (this card's own height) stopped at
        // scale 0.955 on transitions where the covering card
        // was shorter, measured 25 Dec 2026.
        const denom = Math.max(1, coverTravel);
        p = Math.max(0, Math.min(1, (m.top + m.h - nextTop) / denom));
      }
      progress.push(p);
      nextTops.push(nextTop);
    }
    for (let i = 0; i < meta.length; i += 1) {
      const m = meta[i];
      if (!m) continue;
      const p = progress[i] ?? 0;
      const covered = p >= 0.985;
      // No zoom in either direction (Muiz, 25 Dec 2026: "Hilangkan
      // saja Muse efek zoom nya", "Zoom in zoom out"): the covered
      // card keeps scale 1 while being covered and while being
      // revealed again, so its content neither shrinks away nor
      // grows back. It is only covered by the next sheet.
      const scale = 1;
      // Anti-dark-strip clip, and nothing more: if this card is
      // taller than the card directly covering it, its bottom can
      // protrude below the covering card's bottom edge into the
      // gap before the following card, where its
      // "Read at the source" button read as a second strip
      // on Muiz's phone (the gap below the blue LCA1 card, 24 Dec
      // 2026 22.35 WIB, on almost every card while scrolling
      // slowly). At rest the exact clip was already correct
      // (measured protrusion -0.23px); the strip appeared because
      // the phone's compositor scrolls ahead of the main thread,
      // so the clip for the exact bottom edge landed one frame
      // late, 17.75px behind the painted scroll position in local
      // reproduction. The clip line therefore sits a 72px lag
      // margin above the covering card's bottom edge: that line
      // is behind the opaque covering card, so moving it up is
      // invisible (the long overlap above the covering card's top
      // edge is untouched, and the covering card's bottom corners
      // simply show the page background instead of this card),
      // while a frame of scroll lag up to 72px can no longer
      // paint anything into the gap. The clip is expressed in
      // this card's own unscaled coordinates so the clipped edge
      // lands on that line after the shrink from the centre-top
      // origin.
      let clipBottom = 0;
      const next = meta[i + 1];
      const nextTop = nextTops[i] ?? Number.POSITIVE_INFINITY;
      if (next && p > 0 && Number.isFinite(nextTop)) {
        const nextScale = 1;
        const coverBottom = nextTop + next.h * nextScale;
        const ownTop = Math.max(m.top, m.docTop - y);
        clipBottom = Math.max(
          0,
          Math.min(m.h, m.h - (coverBottom - 72 - ownTop) / scale),
        );
      }
      // Covered state. Muiz, 25 Dec 2026: "Kartu lama harus
      // hilang sepenuhnya saat tertutup" — and when scrolled back
      // it is there again, with no older layers stacked behind
      // the active card (measured before that fix on his tall
      // desktop viewport, about 980x1880: 26 of 36 active
      // positions with two or more older layers, up to 14, the
      // worst strip 223px above the active card, because the
      // covering card pins below the viewport top and a shorter
      // covering card never reached 98.5% progress). A card is
      // therefore covered the moment its covering card reaches
      // its pin (nextTop at next.top) or its top edge reaches
      // this card's top edge, whichever comes first.
      //
      // How it disappears changed later the same day. Removing it
      // with visibility:hidden at the pin made scrolling back up
      // show a beat of empty page background — Muiz's numbered
      // screenshots: 1 the green UNICEF Kenya card active, 2 a
      // large empty white area above it, 3 the blue Cambodia card
      // finally appearing above it; he confirmed it happens on
      // every card. The covering card descends on the compositor
      // with the finger while this card stays hidden until the
      // main thread's next animation frame unhides and repaints
      // it, so the space the covering card opens shows background
      // first and the old card arrives late. Measured with the
      // animation frame held back one lag distance: at 54px of
      // lag on his desktop viewport 16 of 35 transitions showed
      // white, up to 26.3px; at 300px of lag (a fast fling whose
      // repaint lands late) 35 of 35 showed white, up to
      // 272.3px, and on the phone 25 of 35, up to 187.4px, the
      // blue-to-Kenya transition 150.5px.
      //
      // So a covered card is no longer removed. It latches
      // covered and stays painted behind its covering card,
      // clipped at the covering card's pinned top edge: above
      // that edge nothing of it can show (no stacked strip, the
      // card has still disappeared completely), and below it the
      // opaque covering card hides it. When the covering card
      // descends on the way back up, the band it opens above its
      // top edge is already filled by this card's painted body in
      // the same frame, however far the main thread lags — stage
      // 1 goes straight to stage 3, with no white stage 2. The
      // clip edge then travels up to this card's own top edge
      // over the first 48px of descent (faster when the covered
      // sliver was taller), so the card's header is fully
      // revealed almost immediately, and the latch clears. The
      // 98.5% state still only ends the last card under the
      // non-sticky end card, which keeps the old visibility hide:
      // the end card is shorter than the last card, so a painted
      // last card would show below it.
      const coveringPinned =
        next !== undefined && p > 0 && nextTop <= next.top + 0.5;
      const coveringTopReached =
        p > 0 && Number.isFinite(nextTop) && nextTop <= m.top + 0.5;
      const coveredNow =
        coveringPinned ||
        coveringTopReached ||
        (next !== undefined && p > 0 && nextTop <= 0);
      if (next !== undefined && coveredNow) m.coveredLatch = true;
      if (p <= 0) m.coveredLatch = false;
      const descent =
        next !== undefined && Number.isFinite(nextTop)
          ? Math.max(0, nextTop - next.top)
          : 0;
      const sliver =
        next !== undefined ? Math.max(0, next.top - m.top) : 0;
      let clipEdge = m.top;
      if (m.coveredLatch && next !== undefined) {
        const revealRate = Math.max(3, sliver / 48);
        clipEdge = Math.max(m.top, next.top - revealRate * descent);
        if (descent > 0 && clipEdge <= m.top + 0.5) {
          m.coveredLatch = false;
          clipEdge = m.top;
        }
      }
      const ownTopNow = Math.max(m.top, m.docTop - y);
      const clipTop = m.coveredLatch
        ? Math.max(0, (clipEdge - ownTopNow) / scale)
        : 0;
      // Far past the cover point the latched card is finally
      // removed with visibility:hidden, so only the cards near
      // the active one stay painted and clipped, never all 36.
      // The boundary sits a good half viewport of scroll past
      // the cover end: scrolling back up, the card is repainted
      // (still clipped behind its pinned covering card, so the
      // repaint itself shows nothing) that whole distance before
      // the covering card can start descending and reveal it.
      const pinY = m.docTop - m.top;
      const nextDocTop = next ? next.docTop : stackEndTop.current;
      const coverEndY =
        nextDocTop !== null
          ? nextDocTop - (m.top + 0.015 * m.h)
          : pinY + m.h;
      const farDistance = Math.min(960, Math.max(420, viewH * 0.6));
      const farHidden =
        next !== undefined && y > coverEndY + farDistance;
      const hiddenBehind =
        next === undefined ? covered || coveredNow : farHidden;
      // Prepare the compositor layer long before covering starts:
      // from one and a half viewports before the card pins until
      // it is far-hidden after covering. Toggling will-change
      // at the moment covering began was one of the 08.00 defects;
      // here nothing about the layer changes while the card is
      // shrinking, and only the cards near the pin carry
      // a layer, never all 36 at once. Covering itself starts one
      // card-gap after the pin, so the layer is always ready first.
      const ready = y >= pinY - viewH * 1.5 && y <= coverEndY + farDistance;
      if (m.wReady !== ready) {
        m.wReady = ready;
        m.el.classList.toggle("stack-ready", ready);
      }
      // Scale is written as a continuous value with six
      // decimals, never quantised, so the shrink moves in step
      // with the finger's rate in both directions. The end scale
      // stays exactly 0.945. There is no dim overlay and no
      // per-frame opacity write (removed permanently at Muiz's
      // order, 25 Dec 2026, after the no-dim experiment).
      const style = m.el.style;
      // No transform is ever written for the stack: scale stays 1
      // in both scroll directions (no zoom out, no zoom in).
      if (m.wTransform !== "") {
        m.wTransform = "";
        m.wScale = 1;
        style.transform = "";
      }
      // Colour-strength compensation, Muiz 25 Dec 2026: "warna
      // kartu di belakang harus tetap sama pekatnya" — the card
      // behind must stay as strong in colour as when active, on
      // every card, while scrolling. Measured before this change
      // on all 35 transitions at four viewport sizes, the covered
      // card's background colour, opacity (1) and filter (none)
      // never changed at all, and Muiz's own two screenshots of
      // the orange Peru card, active and behind the blue
      // Buddhistdoor card, carry the identical dominant pixel
      // #fa8e67 in both: there is no residual dim layer, opacity
      // or filter left to remove. The paler look is the smaller
      // visible band of the shrunken card sitting against the
      // pale covering card and the white page edges, plus motion.
      // So the covered card's saturation rises with the same
      // covering progress as the shrink, to saturate(1.08) at
      // full cover, offsetting that perceived weakening; black
      // text and white chips are unaffected by saturation. The
      // value is written in 0.01 steps, at most nine writes per
      // transition, and returns to no filter at all the moment
      // the card is active again (p = 0), so the active card's
      // colour is exactly its own colour, unchanged.
      // Colour compensation removed together with the shrink it
      // offset: the covered card keeps its own exact colour.
      const filter = "";
      if (m.wFilter !== filter) {
        m.wFilter = filter;
        style.filter = filter;
      }
      const visibility = hiddenBehind ? "hidden" : "";
      if (m.wVisibility !== visibility) {
        m.wVisibility = visibility;
        style.visibility = visibility;
      }
      const pointerEvents = hiddenBehind ? "none" : "";
      if (m.wPointerEvents !== pointerEvents) {
        m.wPointerEvents = pointerEvents;
        style.pointerEvents = pointerEvents;
      }
      // One clip-path carries both edges: the latched top clip at
      // the covering card's pinned top edge (1px steps, it is the
      // visible boundary against the covering card while the
      // reveal travels) and the anti-strip bottom clip (8px
      // steps: that line is behind the covering card, so a step
      // is invisible, and writing it only every 8px of scroll
      // avoids repaint cost). A far-hidden card needs no clip;
      // scrolling back recomputes it in the same frame that
      // repaints the card, still behind its covering card.
      // Fractional clip edge, not whole pixels: after the shrink
      // (which used to absorb the rounding) was removed, rounding
      // the top clip to whole pixels either left up to 2.09px of
      // page background at the very top edge on Muiz's tall
      // desktop (round up) or a sub-pixel sliver of the covered
      // card above its covering card (round down). A hundredth-
      // pixel edge sits exactly on the covering card's top: no
      // white line beyond the pin offset itself, no residue.
      const clipTopPx = Math.round(clipTop * 100) / 100;
      const clipBottomPx = Math.round(clipBottom / 8) * 8;
      const clipPath =
        (clipTopPx > 0 || clipBottomPx > 0) && !hiddenBehind
          ? `inset(${clipTopPx}px 0 ${clipBottomPx}px 0)`
          : "";
      if (m.wClip !== clipPath) {
        m.wClip = clipPath;
        style.clipPath = clipPath;
      }
    }
  }, [scrollPosition]);

  const layoutStack = useCallback(() => {
    const container =
      page === "liked"
        ? likedListRef.current
        : page === "saved"
          ? savedListRef.current
          : feedListRef.current;
    const cards = container
      ? Array.from(container.querySelectorAll<HTMLElement>(".post"))
      : [];
    stackScroller.current = resolveScroller(container);
    stackMeta.current = [];
    stackEndTop.current = null;
    stackLastY.current = Number.NaN;
    if (reducedMotion()) {
      stackObserver.current?.disconnect();
      stackObserver.current = null;
      for (const card of cards) {
        card.style.top = "";
        card.style.transform = "";
        card.style.visibility = "";
        card.style.pointerEvents = "";
        card.style.clipPath = "";
        card.style.filter = "";
        card.classList.remove("stack-ready");
      }
      return;
    }
    // The 08.00 clearances, kept stable: topClear was the top nav's
    // bottom edge plus 14px (96px when no nav was found) and
    // botClear the distance from the bottom nav's top edge to the
    // viewport bottom plus 36px (116px fallback). Measuring the
    // live capsule would move the shared pin whenever a re-measure
    // happened while it was shrunk or hidden, and measuring the
    // bottom nav against a moving innerHeight would shift it with
    // the phone's address bar, so topClear is the expanded
    // capsule's bottom plus 14px as a fixed value (76px phone:
    // 10px offset + 52px capsule + 14px; 88px desktop: 14 + 60 +
    // 14) and botClear is the bottom nav's height plus the gap
    // under it plus 36px — the same quantity the 08.00 formula
    // computed, in a form the address bar cannot move.
    const topClear = window.innerWidth <= 820 ? 76 : 88;
    const bottomNav = document.querySelector(".bottom-nav");
    const botRect = bottomNav?.getBoundingClientRect();
    const botClear = botRect
      ? Math.round(
          botRect.height + (window.innerHeight - botRect.bottom),
        ) + 36
      : 116;
    let layoutH = window.innerHeight;
    if (
      stackLayoutW.current === window.innerWidth &&
      stackLayoutH.current > 0 &&
      Math.abs(layoutH - stackLayoutH.current) <= 160
    ) {
      layoutH = stackLayoutH.current;
    } else {
      stackLayoutW.current = window.innerWidth;
      stackLayoutH.current = layoutH;
    }
    // Clear every card first, then measure: no read/write interleaving,
    // and no paint can slip in between because this runs in one task.
    for (const card of cards) {
      card.style.transform = "";
      card.style.visibility = "";
      card.style.pointerEvents = "";
      card.style.clipPath = "";
        card.style.filter = "";
      card.classList.remove("stack-ready");
    }
    // Fractional used heights, not rounded offsetHeight: rounding each
    // card would accumulate into a stale position for the later cards.
    // Computed height is also unaffected by the shrink transform or
    // the country-in animation, unlike a bounding rect.
    const computed = cards.map((card) => getComputedStyle(card));
    const heights = cards.map(
      (card, i) => parseFloat(computed[i]?.height ?? "") || card.offsetHeight,
    );
    const margins = computed.map(
      (style) => parseFloat(style.marginBottom) || 0,
    );
    // Short screen, tall cards (Muiz, 26 Dec 2026, his recording
    // of desktop view on his phone, about 980x441): a card there
    // is about 1,130px tall, roughly 2.6 times the screen height,
    // so the pinned old card's title and summary stayed on screen
    // for a whole card-height of scroll while the next card's
    // head rose into the same screen area — both cards' text
    // collided and read as ghosting, and the content lagged then
    // jumped when he scrolled a little and stopped. Muiz chose
    // fixing only this overlap. When the tallest card is more
    // than 1.9 times the layout height, the sticky stack is
    // therefore switched off and the cards scroll normally one
    // after another with their usual gap: no overlap at all, so
    // no colliding text, on that surface only. Normal surfaces
    // are untouched — phone portrait (card about 1.5x the screen)
    // and desktop keep the long-overlap stack exactly as before.
    // No fade, dim, zoom, or saturation change is restored.
    const tallestCard = Math.max(0, ...heights);
    if (cards.length && tallestCard > layoutH * 1.9) {
      stackObserver.current?.disconnect();
      stackObserver.current = null;
      const feedEl = feedListRef.current;
      if (feedEl) {
        feedEl.classList.remove("stack-offscreen");
        feedEl.style.contentVisibility = "";
        feedEl.style.containIntrinsicSize = "";
      }
      for (const card of cards) {
        card.style.position = "relative";
        card.style.top = "auto";
      }
      return;
    }
    for (const card of cards) {
      card.style.position = "";
    }
    // One shared sticky BOTTOM for the whole visible list. The
    // 08.00 geometry pinned every card at one shared top derived
    // from the tallest card, so a pinned card's bottom edge — and
    // its black "Read at the source" button — stopped at a screen
    // height that depended on that card's own height: measured
    // 25 Dec 2026 at 360x800, pinned bottoms ranged from 377px to
    // 681px down the screen (304px apart, exactly the card-height
    // range), so the covering card's top edge met the button at a
    // different height on every transition and Muiz called the
    // cover inconsistent ("tidak konsisten... harusnya sejajar",
    // on all cards, scrolling up and down). Pinning each card by
    // its bottom instead — top = sharedBottom - height, with
    // sharedBottom botClear above the viewport bottom, clear of
    // the floating bottom nav — puts every pinned bottom edge and
    // black button on the same screen line, so the cover line
    // passes the button at the same height and after the same
    // scroll distance on all 35 transitions, in both directions.
    // Everything else from 08.00 is unchanged during the rise: the
    // old card stays pinned behind at full width while the next
    // rises over it like a sheet with the long overlap (summary,
    // hashtags, and buttons visible above the covering card),
    // shrinking from its centre-top origin to 0.945 with no dim
    // overlay, clipped only 72px above the covering card's bottom
    // edge, then disappearing completely once covered (Muiz,
    // 25 Dec 2026) and reappearing when scrolled back. This is
    // not the rejected 11.22/11.56 variants: no clip at the
    // covering card's top edge and no centre transform origin,
    // which were what killed the long overlap then.
    // Cap the effective height behind the shared bottom at
    // 1150px (Muiz, 25 Dec 2026). Uncapped, his tall desktop
    // viewport (about 980x1880 in desktop mode on his phone)
    // put the shared bottom near the bottom of that very tall
    // screen, so every card's pin top sat 621-880px below the
    // viewport top: the first card froze in the middle of the
    // screen while the Hero and filter panel still moved above
    // it — measured 0-2 physical pixels of card movement in his
    // video while the filter panel swung 52 — instead of moving
    // with the Hero until the stack point near the top of the
    // screen, and older cards piled up under a third of a screen
    // of empty space. Capping the effective height keeps ONE
    // shared bottom for the whole list (the closing line stays
    // aligned on every transition) while bringing the pin tops
    // to about -109..150px on his viewport. Viewports at or
    // below 1150px tall, including the phone he judged correct,
    // are unchanged.
    const sharedBottom = Math.min(layoutH, 1150) - botClear;
    void topClear;
    // Natural document position of the feed from the offset chain.
    // Unlike a bounding rect this is not shifted by an ancestor's
    // transform (page-in or sheet parallax) or by how far the page
    // happens to be scrolled while measuring.
    let docTop = 0;
    let node: HTMLElement | null = container;
    while (node) {
      docTop += node.offsetTop;
      node = node.offsetParent as HTMLElement | null;
    }
    cards.forEach((card, i) => {
      const h = heights[i] ?? 0;
      const pinTop = sharedBottom - h;
      card.style.top = `${pinTop}px`;
      stackMeta.current.push({
        el: card,
        top: pinTop,
        h,
        docTop,
        // The clear loop above just reset the card to exactly
        // this state, so the write cache starts truthful.
        wTransform: "",
        wScale: 1,
        wFilter: "",
        wClip: "",
        wVisibility: "",
        wPointerEvents: "",
        wReady: false,
        coveredLatch: false,
      });
      docTop += h + (margins[i] ?? 0);
    });
    // After the loop docTop is the end card's natural position.
    const end =
      container?.querySelector(".end-card:not(.empty-card)") ?? null;
    stackEndTop.current = end ? docTop : null;
    // Real height changes (comments opening inside a card, fonts
    // arriving) re-measure the stack so the positions above never go
    // stale. Scrolling alone never changes the container height, so
    // this stays quiet while scrolling, slow or fast.
    if (container && "ResizeObserver" in window) {
      stackContainerH.current = container.getBoundingClientRect().height;
      stackObserver.current?.disconnect();
      const observer = new ResizeObserver((entries) => {
        const h = entries[0]?.contentRect.height ?? 0;
        if (Math.abs(h - stackContainerH.current) <= 0.5) return;
        // Re-measure in the observer callback itself, before the next
        // paint, so no frame is drawn from stale card positions.
        layoutStackRef.current();
      });
      observer.observe(container);
      stackObserver.current = observer;
    }
    updateStack(true);
  }, [page, resolveScroller, updateStack]);
  layoutStackRef.current = layoutStack;

  useEffect(
    () => () => {
      stackObserver.current?.disconnect();
    },
    [],
  );

  useEffect(() => {
    // Measure and apply right away, in the same task as the commit, so
    // the first frame after a filter/page/language change already has
    // the correct card states; the timer re-measures once fonts and
    // photos have settled.
    layoutStack();
    const timer = window.setTimeout(layoutStack, 350);
    return () => {
      window.clearTimeout(timer);
    };
  }, [layoutStack, visible, likedStories, savedStories, lang, countryAnim]);

  useEffect(() => {
    // The stack state is applied once per animation frame, from
    // the live scroll position, in the same rendering update that
    // paints that position — so the covered card's scale moves
    // in the same frame as the covering card, in both scroll
    // directions, and a fast fling never paints a frame where a
    // covered card is still visible. It used to also run
    // synchronously inside every scroll event (and read/write the
    // whole list's styles there): on Muiz's phone that main-thread
    // work missed frames while the covering card kept moving.
    // Scroll events now
    // only schedule the frame; the loop keeps running while the
    // position moves (momentum included, where scroll events can
    // be throttled) and stops a few frames after it settles, with
    // the final state exact for the resting position. No
    // transition or damping is added: at rest the scale is still,
    // and reversing direction reverses it in the same frame.
    let raf = 0;
    let lastY = Number.NaN;
    let stillFrames = 0;
    let lastProgress = "";
    const applyFrame = () => {
      const y = scrollPosition();
      if (y === lastY) return false;
      lastY = y;
      updateIsland(y);
      updateStack();
      if (progressRef.current) {
        const scroller = stackScroller.current;
        const max = scroller
          ? scroller.scrollHeight - scroller.clientHeight
          : document.documentElement.scrollHeight - window.innerHeight;
        const width = `${max > 0 ? Math.min(1, y / max) : 0}`;
        if (width !== lastProgress) {
          lastProgress = width;
          progressRef.current.style.transform = `scaleX(${width})`;
        }
      }
      return true;
    };
    const scheduleUpdate = () => {
      if (raf) return;
      raf = requestAnimationFrame(() => {
        raf = 0;
        if (applyFrame()) {
          stillFrames = 0;
        } else {
          stillFrames += 1;
        }
        if (stillFrames < 3) scheduleUpdate();
      });
    };
    const onScroll = () => {
      stillFrames = 0;
      scheduleUpdate();
    };
    const onScrollEnd = () => {
      stillFrames = 0;
      scheduleUpdate();
    };
    // Size or orientation changes re-measure synchronously, before
    // the resized frame paints, instead of one frame later.
    let lastW = window.innerWidth;
    let lastH = window.innerHeight;
    const onResize = () => {
      if (window.innerWidth === lastW && window.innerHeight === lastH) return;
      lastW = window.innerWidth;
      lastH = window.innerHeight;
      layoutStack();
    };
    const onOrientation = () => {
      // Dimensions may not have settled yet; the resize that follows
      // must not be skipped as "unchanged".
      lastW = 0;
      lastH = 0;
      layoutStack();
    };
    const motionQuery =
      typeof window.matchMedia === "function"
        ? window.matchMedia("(prefers-reduced-motion: reduce)")
        : null;
    const onMotionChange = () => {
      layoutStack();
    };
    // Listen to the element that actually scrolls (the generated
    // space root), and to the window as a fallback for environments
    // where the window scrolls instead. Both handlers are idempotent:
    // the state is derived from the current position and diffed
    // against the DOM, so a duplicate event writes nothing.
    if (stackScroller.current === undefined) {
      stackScroller.current = resolveScroller(null);
    }
    const scroller = stackScroller.current;
    updateIsland();
    scroller?.addEventListener("scroll", onScroll, { passive: true });
    scroller?.addEventListener("scrollend", onScrollEnd, { passive: true });
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("scrollend", onScrollEnd, { passive: true });
    window.addEventListener("resize", onResize);
    window.addEventListener("orientationchange", onOrientation);
    window.visualViewport?.addEventListener("resize", onResize);
    motionQuery?.addEventListener?.("change", onMotionChange);
    if (document.fonts?.ready) void document.fonts.ready.then(layoutStack);
    return () => {
      if (raf) cancelAnimationFrame(raf);
      scroller?.removeEventListener("scroll", onScroll);
      scroller?.removeEventListener("scrollend", onScrollEnd);
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("scrollend", onScrollEnd);
      window.removeEventListener("resize", onResize);
      window.removeEventListener("orientationchange", onOrientation);
      window.visualViewport?.removeEventListener("resize", onResize);
      motionQuery?.removeEventListener?.("change", onMotionChange);
    };
  }, [layoutStack, resolveScroller, scrollPosition, updateIsland, updateStack]);

  // ---- full-screen visitor-reel viewer ----
  // One country's reel list: live visitor reels first, then — only
  // during their 24-hour countdown — the pre-existing Indonesia or
  // Bhutan list. Those legacy items are permanent feed stories shown
  // in the reel list until the countdown ends; expiry removes them
  // from this list only, never from the feed.
  type ReelSequenceItem =
    | { kind: "reel"; reel: VisitorReel }
    | { kind: "legacy"; story: Story };
  const reelViewerCountry = reelViewerState
    ? reelCountries.find((country) => country.key === reelViewerState.countryKey)
    : undefined;
  const reelSequence: ReelSequenceItem[] = reelViewerCountry
    ? [
        ...reelViewerCountry.reels.map((reel) => ({ kind: "reel" as const, reel })),
        ...(reelViewerCountry.legacyExpiresAt !== null
          ? reelViewerCountry.legacyStories.map((story) => ({
              kind: "legacy" as const,
              story,
            }))
          : []),
      ]
    : [];
  const reelViewerIndex = reelViewerState?.index ?? -1;
  const reelSequenceItem =
    reelViewerIndex >= 0 ? reelSequence[reelViewerIndex] : undefined;
  const reelViewer =
    reelSequenceItem?.kind === "reel" ? reelSequenceItem.reel : undefined;
  const legacyViewerStory =
    reelSequenceItem?.kind === "legacy" ? reelSequenceItem.story : undefined;

  const reelViewerGo = useCallback(
    (dir: number) => {
      setReelReportMenuOpen(false);
      setReelReportOpen(false);
      setReelCommentOpen(false);
      setReelCommentDraft("");
      setReelViewerState((current) => {
        if (!current) return current;
        const next = current.index + dir;
        if (next < 0) return current;
        if (next >= reelSequence.length) return null;
        return { ...current, index: next };
      });
    },
    [reelSequence.length],
  );

  // A reel list that expires while open closes at once; the server
  // has already removed the expired reels completely. Permanent feed
  // stories behind a legacy list are untouched.
  useEffect(() => {
    if (!reelViewerState || !reelData) return;
    if (reelSequence.length === 0) {
      setReelViewerState(null);
      setReelCommentOpen(false);
    } else if (reelViewerState.index >= reelSequence.length) {
      setReelViewerState({
        countryKey: reelViewerState.countryKey,
        index: reelSequence.length - 1,
      });
    }
  }, [reelViewerState, reelData, reelSequence.length]);

  useEffect(() => {
    if (!reelSequenceItem) return;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = "";
    };
  }, [reelSequenceItem]);

  useEffect(() => {
    if (!reelSequenceItem) return;
    const onKey = (event: KeyboardEvent) => {
      // Typing in the Komentari column (or any field) must never
      // move to the next story with the arrow keys.
      const target = event.target as HTMLElement | null;
      if (target?.closest("input, textarea, select, [contenteditable]")) return;
      // While the share sheet is open, its drag handle owns the arrow
      // keys and Escape; the reel behind it must not move or close.
      if (shareStoryState) return;
      if (commentDeleteTargetRef.current) {
        if (event.key === "Escape") cancelCommentDelete();
        return;
      }
      if (reelDeleteTargetRef.current) {
        if (event.key === "Escape") cancelReelDelete();
        return;
      }
      if (deleteTargetRef.current) {
        if (event.key === "Escape") cancelDelete();
        return;
      }
      if (event.key === "Escape") setReelViewerState(null);
      else if (event.key === "ArrowRight" || event.key === "ArrowDown") reelViewerGo(1);
      else if (event.key === "ArrowLeft" || event.key === "ArrowUp") reelViewerGo(-1);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [reelSequenceItem, reelViewerGo, shareStoryState]);

  // ---- create form: place suggestions ----
  function refreshPlaceMatches(value: string) {
    const q = normName(placeSegment(value).term);
    if (!q) {
      setPlaceMatches([]);
      setPlaceListOpen(false);
      setPlaceActive(-1);
      return;
    }
    const matches = reelCountryOptions
      .map((c) => ({ c, rank: placeRank(c, q) }))
      .filter((m) => m.rank !== -1)
      .sort((a, b) => {
        if (a.rank !== b.rank) return a.rank - b.rank;
        const an = lang === "id" ? a.c.id : a.c.en;
        const bn = lang === "id" ? b.c.id : b.c.en;
        return an < bn ? -1 : an > bn ? 1 : 0;
      })
      .slice(0, 8)
      .map((m) => m.c);
    setPlaceMatches(matches);
    setPlaceListOpen(true);
    setPlaceActive(matches.length ? 0 : -1);
  }

  function pickPlace(index: number) {
    const c = placeMatches[index];
    if (!c) return;
    const seg = placeSegment(formPlace);
    const name = lang === "id" ? c.id : c.en;
    setFormPlace(seg.prefix ? `${seg.prefix} ${name}` : name);
    setSelectedCountry(c);
    setPlaceListOpen(false);
    setPlaceMatches([]);
    setPlaceActive(-1);
    placeInputRef.current?.focus();
  }

  function onPlaceKeyDown(event: ReactKeyboardEvent<HTMLInputElement>) {
    if (!placeListOpen || !placeMatches.length) {
      if (event.key === "Escape") setPlaceListOpen(false);
      return;
    }
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      setPlaceActive(
        (placeActive + (event.key === "ArrowDown" ? 1 : -1) + placeMatches.length) %
          placeMatches.length,
      );
    } else if (event.key === "Enter") {
      if (placeActive >= 0) {
        event.preventDefault();
        pickPlace(placeActive);
      }
    } else if (event.key === "Escape") {
      event.preventDefault();
      setPlaceListOpen(false);
    }
  }

  const sourceParsed = parseCreateSource(formSource.trim());
  const sourceInvalid = !sourceParsed;
  // Required-field state for the create form: all five fields must be
  // filled, photo included. The red notes derive from the live values, so
  // filling a field removes its note right away.
  const titleMissing = !formTitle.trim();
  const placeMissing = !formPlace.trim();
  const createCountry = placeMissing
    ? null
    : resolveCreateCountry(
        formPlace.trim(),
        selectedCountry,
        reelCountryOptions,
      );
  const placeCountryMissing = !placeMissing && !createCountry;
  const bodyMissing = !formBody.trim();
  const bodyLimit = createKind === "feed" ? 20_000 : 320;
  const bodyTooLong = formBody.trim().length > bodyLimit;
  const photoMissing = !formPhoto;
  const sourceMissing = !formSource.trim();
  const showTitleError = createAttempted && titleMissing;
  const showPlaceError = createAttempted && (placeMissing || placeCountryMissing);
  const showBodyError = createAttempted && (bodyMissing || bodyTooLong);
  const showPhotoError = createAttempted && photoMissing;
  const showSourceError =
    (createAttempted || sourceErrorShown) && sourceInvalid;

  async function onPhotoPicked(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    try {
      setFormPhoto(await resizePhoto(file));
    } catch {
      showToast(t.createPhotoBad);
    }
  }

  async function submitPost(event: FormEvent) {
    event.preventDefault();
    if (createPostMutation.isPending || createReelMutation.isPending || photoMatching) return;
    // All fields are required: pressing post with any field empty shows
    // the red "required" note under each empty field and moves to the
    // first one, instead of posting.
    setCreateAttempted(true);
    const firstMissingKind = titleMissing
      ? "title"
      : placeMissing || placeCountryMissing
        ? "place"
        : bodyMissing || bodyTooLong
          ? "body"
          : photoMissing
            ? "photo"
            : sourceInvalid
              ? "source"
              : null;
    if (firstMissingKind || !createCountry || !formPhoto || !sourceParsed) {
      if (placeCountryMissing) refreshPlaceMatches(formPlace);
      if (sourceInvalid) setSourceErrorShown(true);
      const target =
        firstMissingKind === "title"
          ? titleInputRef.current
          : firstMissingKind === "place"
            ? placeInputRef.current
            : firstMissingKind === "body"
              ? bodyInputRef.current
              : firstMissingKind === "photo"
                ? photoPickRef.current
                : sourceInputRef.current;
      target?.scrollIntoView({ block: "center", behavior: "smooth" });
      if (firstMissingKind === "photo") photoInputRef.current?.focus();
      else target?.focus();
      return;
    }
    setCreateError("");
    // Photo-source bot (Muiz, 25 Dec 2026): the attached photo must
    // come from the entered source page. The server collects that
    // page's article images; this browser fingerprints the attached
    // photo against them. No match means a visible rejection in the
    // form and nothing is sent for storage. On a match the server
    // stores the source image it fetches itself, with the credit it
    // writes from the source page.
    setPhotoMatching(true);
    try {
      const session = await api.photoCandidates({ token, sourceUrl: sourceParsed });
      const match = await matchAttachedPhoto(formPhoto.preview, session.candidates);
      if (!match || match.score < PHOTO_MATCH_THRESHOLD) {
        setCreateError(t.photoMatchFailed);
        return;
      }
      const args = {
        token,
        title: formTitle.trim(),
        body: formBody.trim(),
        place: formPlace.trim(),
        countryCode: createCountry.code,
        countryKey: createCountry.key,
        countryEn: createCountry.en,
        countryId: createCountry.id,
        region: regionForCountry(createCountry.code),
        sourceUrl: sourceParsed,
        photoMatch: {
          sessionId: session.sessionId,
          candidateIndex: match.candidateIndex,
          score: match.score,
        },
      };
      createPostMutation.mutate(args);
    } catch (error) {
      setCreateError(error instanceof Error ? error.message : t.loadError);
    } finally {
      setPhotoMatching(false);
    }
  }

  // Light country search panel (Muiz, 26 Dec 2026): nearby countries
  // first, then alphabetical in the display language; searching
  // accepts Indonesian and English names and partial words, ignoring
  // case and accents. One tap picks, remembers on this device, and
  // closes instantly; cancelling changes nothing.
  const STORY_NEARBY = ["ID", "MY", "SG", "TH", "VN", "PH", "BN", "KH", "LA", "MM", "TL"];
  const storyCountryResults = (() => {
    const q = normName(storyCountryQuery);
    const nameOf = (c: CountryOption) => (lang === "id" ? c.id : c.en);
    const nearbyRank = (c: CountryOption) => {
      const at = STORY_NEARBY.indexOf(c.code);
      return at === -1 ? STORY_NEARBY.length : at;
    };
    if (!q) {
      return [...reelCountryOptions].sort((a, b) => {
        const byNearby = nearbyRank(a) - nearbyRank(b);
        if (byNearby !== 0) return byNearby;
        return nameOf(a).localeCompare(nameOf(b), lang);
      });
    }
    // Live suggestions per letter (Muiz, 26 Dec 2026): names
    // starting with the typed letters first, then names containing
    // them; inside a group, a display-language match and nearby
    // countries come first. Indonesian, English, and aliases such
    // as usa all match, ignoring case and accents.
    const rankIn = (name: string) => {
      const n = normName(name);
      if (n === q) return 0;
      if (n.startsWith(q)) return 1;
      if (n.includes(` ${q}`)) return 2;
      if (n.includes(q)) return 3;
      return -1;
    };
    return reelCountryOptions
      .map((c) => {
        const displayRank = rankIn(nameOf(c));
        const otherRank = Math.min(
          ...[c.en, c.id, COUNTRY_ALIASES[c.code] ?? ""]
            .map(rankIn)
            .filter((r) => r !== -1),
          99,
        );
        return {
          c,
          // Names and aliases decide, not the two-letter code:
          // typing "in" toward Indonesia must not put India (code
          // IN) above nearby Indonesia.
          rank: Math.min(displayRank === -1 ? 99 : displayRank, otherRank),
          displayRank: displayRank === -1 ? 99 : displayRank,
        };
      })
      .filter((m) => m.rank !== 99)
      .sort((a, b) => {
        if (a.rank !== b.rank) return a.rank - b.rank;
        if (a.displayRank !== b.displayRank)
          return a.displayRank - b.displayRank;
        const byNearby = nearbyRank(a.c) - nearbyRank(b.c);
        if (byNearby !== 0) return byNearby;
        return nameOf(a.c).localeCompare(nameOf(b.c), lang);
      })
      .map((m) => m.c);
  })();
  function highlightCountryName(name: string) {
    const q = normName(storyCountryQuery);
    if (!q) return name;
    const at = normName(name).indexOf(q);
    if (at === -1 || at + q.length > name.length) return name;
    return (
      <>
        {name.slice(0, at)}
        <mark className="story-country-mark">{name.slice(at, at + q.length)}</mark>
        {name.slice(at + q.length)}
      </>
    );
  }
  function pickStoryCountry(c: CountryOption) {
    setSelectedCountry(c);
    setFormPlace(lang === "id" ? c.id : c.en);
    try {
      window.localStorage.setItem(STORY_COUNTRY_KEY, c.code);
    } catch {
      // Remembering is a convenience only.
    }
    setStoryCountryOpen(false);
    setStoryCountryQuery("");
    setStoryError("");
  }

  // Share the 24-hour visitor story from the camera-first preview.
  // With a source link, the same checker + photo-match path as the
  // permanent feed must pass; a failure stays on the preview with the
  // photo, caption, country, and link intact, and clearing the link
  // is the visitor's own conscious choice. Without a link, the
  // visitor's own compressed photo is sent and the story is labelled
  // as having no source link, never as verified.
  async function submitStory() {
    if (createReelMutation.isPending || photoMatching) return;
    setStoryAttempted(true);
    if (!formPhoto && !formTitle.trim() && !formBody.trim() && !storyIntent) {
      // A text-only story cannot be completely empty; colour,
      // country, and link choices stay exactly as they are.
      setStoryError(t.storyEmptyText);
      storyTitleRef.current?.focus();
      return;
    }
    if (!createCountry) {
      setStoryError(t.storyCountryRequired);
      setStoryCountryOpen(true);
      return;
    }
    if (formBody.trim().length > 320) {
      setStoryError(t.createBodyTooLongReel);
      storyCaptionRef.current?.focus();
      return;
    }
    const rawSource = formSource.trim();
    const parsedSource = rawSource ? parseCreateSource(rawSource) : "";
    if (rawSource && !parsedSource) {
      setStoryError(t.createSourceBad);
      return;
    }
    setStoryError("");
    try {
      window.localStorage.setItem(STORY_COUNTRY_KEY, createCountry.code);
    } catch {
      // Remembering is a convenience only.
    }
    const chip = t.storyChips.find((c) => c.key === storyIntent);
    const base = {
      token,
      title: formTitle.trim().slice(0, 110),
      body: formBody.trim(),
      intent: chip?.key,
      intentLabel: chip?.label ?? "",
      place: formPlace.trim(),
      countryCode: createCountry.code,
      countryKey: createCountry.key,
      countryEn: createCountry.en,
      countryId: createCountry.id,
      region: regionForCountry(createCountry.code),
    };
    if (!parsedSource) {
      createReelMutation.mutate({
        ...base,
        sourceUrl: "",
        ...(formPhoto
          ? {
              photoData: {
                dataBase64: formPhoto.dataBase64,
                mimeType: formPhoto.mimeType,
              },
            }
          : { bgColor: storyBg }),
      });
      return;
    }
    if (!formPhoto) {
      // Text-only with a link: the bot checks the source page
      // itself; there is no photo to match.
      createReelMutation.mutate({
        ...base,
        sourceUrl: parsedSource,
        bgColor: storyBg,
      });
      return;
    }
    setPhotoMatching(true);
    try {
      const session = await api.photoCandidates({ token, sourceUrl: parsedSource });
      const match = await matchAttachedPhoto(formPhoto.preview, session.candidates);
      if (!match || match.score < PHOTO_MATCH_THRESHOLD) {
        setStoryError(t.photoMatchFailed);
        return;
      }
      createReelMutation.mutate({
        ...base,
        sourceUrl: parsedSource,
        photoMatch: {
          sessionId: session.sessionId,
          candidateIndex: match.candidateIndex,
          score: match.score,
        },
      });
    } catch (error) {
      setStoryError(error instanceof Error ? error.message : t.loadError);
    } finally {
      setPhotoMatching(false);
    }
  }

  // Drag the create sheet's handle down to close it, like the old form.
  // Closing is one-way: the sheet slides fully out while the backdrop
  // dim and blur fade to zero, the native dialog is closed only after
  // that movement, and inline styles are cleared only once the dialog
  // is closed, so clearing the transform can never animate the sheet
  // back up into view.
  const dragState = useRef<{ startY: number; dy: number } | null>(null);
  function finishCreateClose() {
    window.clearTimeout(createSettleTimer.current);
    createCloseCleanupRef.current?.();
    createCloseCleanupRef.current = null;
    const sheet = createSheetRef.current;
    if (sheet) {
      sheet.classList.remove("create-sheet-dragging");
      sheet.style.transition = "none";
      sheet.style.visibility = "hidden";
      const dialog = sheet.closest("dialog");
      // Keep the closing flag set while dialog.close() fires its close
      // event, so that event cannot restart the closing animation.
      if (dialog?.open) dialog.close();
      sheet.style.transform = "";
    }
    setCreateOpen(false);
    document.body.classList.remove("create-form-open");
    createClosingRef.current = false;
    const done = createCloseDoneRef.current;
    createCloseDoneRef.current = null;
    done?.();
    document.body.style.removeProperty("--create-dim");
    document.body.style.removeProperty("--create-blur");
    if (sheet) {
      requestAnimationFrame(() => {
        if (!sheet.closest("dialog")?.open) {
          sheet.style.transition = "";
          sheet.style.visibility = "";
        }
      });
    }
  }
  function animateCreateClose(onDone?: () => void) {
    if (onDone) createCloseDoneRef.current = onDone;
    if (!createOpen) {
      const done = createCloseDoneRef.current;
      createCloseDoneRef.current = null;
      done?.();
      return;
    }
    if (createClosingRef.current) return;
    createClosingRef.current = true;
    const sheet = createSheetRef.current;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (!sheet || reduced) {
      finishCreateClose();
      return;
    }
    sheet.classList.remove("create-sheet-dragging");
    window.clearTimeout(createSettleTimer.current);
    createCloseCleanupRef.current?.();
    const onTransitionEnd = (event: TransitionEvent) => {
      if (event.target === sheet && event.propertyName === "transform") {
        finishCreateClose();
      }
    };
    sheet.addEventListener("transitionend", onTransitionEnd);
    createCloseCleanupRef.current = () =>
      sheet.removeEventListener("transitionend", onTransitionEnd);
    requestAnimationFrame(() => {
      if (!createClosingRef.current) return;
      sheet.style.transform = `translateY(${infoViewportHeight()}px)`;
      document.body.style.setProperty("--create-dim", "0");
      document.body.style.setProperty("--create-blur", "0px");
      // Safety net only, started with the transition itself: the
      // 0.38s slide has fully finished before this can fire.
      createSettleTimer.current = window.setTimeout(finishCreateClose, 430);
    });
  }
  function onGrabPointerDown(event: ReactPointerEvent<HTMLDivElement>) {
    if (createClosingRef.current) return;
    dragState.current = { startY: event.clientY, dy: 0 };
    createSheetRef.current?.classList.add("create-sheet-dragging");
    event.currentTarget.setPointerCapture(event.pointerId);
  }
  function onGrabPointerMove(event: ReactPointerEvent<HTMLDivElement>) {
    if (!dragState.current || !createSheetRef.current) return;
    const dy = Math.max(0, event.clientY - dragState.current.startY);
    dragState.current.dy = dy;
    createSheetRef.current.style.transform = `translateY(${dy}px)`;
  }
  function onGrabPointerUp() {
    const dy = dragState.current?.dy ?? 0;
    dragState.current = null;
    createSheetRef.current?.classList.remove("create-sheet-dragging");
    if (dy > 110) animateCreateClose();
    else if (createSheetRef.current) createSheetRef.current.style.transform = "";
  }

  // Shared viewport height for the create/share sheet drags.
  function infoViewportHeight() {
    return window.visualViewport?.height ?? window.innerHeight;
  }
  function finishInfoClose() {
    infoCloseCleanupRef.current?.();
    infoCloseCleanupRef.current = null;
    const sheet = infoSheetRef.current;
    if (sheet) {
      // Hide first and close the native dialog before clearing the
      // inline transform. Clearing it while the dialog was still open
      // animated the sheet back up from below the screen (the jolt in
      // Muiz's video); with the dialog closed it cannot be seen.
      sheet.style.transition = "none";
      sheet.style.visibility = "hidden";
      // About is a plain overlay now, not a modal dialog (closing
      // a modal dialog restyled the whole inert page, measured
      // about 205ms at 980px touch with 8x CPU throttling).
      // Removing the open class hides panel and backdrop in this
      // same task, before React re-renders the closed state.
      sheet.closest("#info-dialog")?.classList.remove("open");
      sheet.style.height = "";
      sheet.style.maxHeight = "";
      sheet.style.transform = "";
    }
    setInfoOpen(false);
    infoClosingRef.current = false;
    if (sheet) {
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          document.body.classList.remove("info-close-instant");
          if (!sheet.closest("#info-dialog")?.classList.contains("open")) {
            sheet.style.transition = "";
            sheet.style.visibility = "";
          }
        });
      });
    }
  }
  function closeInfoInstant() {
    if (!infoOpen || infoClosingRef.current) return;
    const sheet = infoSheetRef.current;
    const overlay = sheet?.closest("#info-dialog");
    // Every real close path (button, backdrop, Escape, drag
    // release, handle key) starts while the overlay is open; a
    // trailing event after the close must not run this again.
    if (overlay && !overlay.classList.contains("open")) return;
    infoClosingRef.current = true;
    document.body.classList.remove("info-sheet-dragging");
    // Muiz, 25 Dec 2026: no closing animation at all. The About card
    // and its blurred backdrop disappear in this same task, and the
    // page behind returns from its parallax offset without its .35s
    // transition, so nothing keeps moving or stays blurred after
    // the close command. Opening About is unchanged. Touch has no
    // parallax offset to return from, so it also skips this class
    // toggle and its whole-document style recalculation.
    if (!coarsePointer()) document.body.classList.add("info-close-instant");
    finishInfoClose();
  }
  function openInfo() {
    document.body.classList.remove("info-close-instant");
    infoCloseCleanupRef.current?.();
    infoCloseCleanupRef.current = null;
    infoClosingRef.current = false;
    const sheet = infoSheetRef.current;
    if (sheet) {
      sheet.scrollTop = 0;
      if (infoScrollRef.current) infoScrollRef.current.scrollTop = 0;
      sheet.style.height = "";
      sheet.style.maxHeight = "";
      sheet.style.transform = "";
      sheet.style.transition = "";
      sheet.style.visibility = "";
    }
    setInfoOpen(true);
  }
  // The share sheet's circled handle, with the same behaviour as the
  // About sheet's: dragging up grows the sheet to the full height of
  // the screen, dragging down from there shrinks it back, and dragging
  // down further slides it away and closes it. Three depths move
  // together while it is dragged (parallax scroll): the sheet itself
  // follows the finger, its contents lag behind it, and the page
  // behind moves in the same direction at about a third of the
  // sheet's travel while the dim lightens or deepens with the sheet.
  function setShareParallax(offset: number) {
    const parallax = Math.max(-36, Math.min(48, -12 + offset * 0.35));
    const dim = Math.max(0.12, Math.min(0.7, 0.55 - offset * 0.0012));
    document.body.style.setProperty("--share-parallax", `${parallax}px`);
    document.body.style.setProperty("--share-dim", `${dim}`);
    document.body.style.setProperty(
      "--share-blur",
      `${Math.max(0, Math.min(3, (dim / 0.55) * 3))}px`,
    );
  }
  // Places the sheet for a drag of dy px from the given resting state,
  // exactly like the About sheet: dragging up grows its height until
  // it fills the screen, dragging down from full shrinks it back, and
  // dragging down further slides the whole sheet down under the
  // finger. The contents move against the sheet's travel, so they
  // seem to sit deeper inside it.
  function applyShareDrag(
    dy: number,
    expanded: boolean,
    normalHeight: number,
    fullHeight: number,
  ) {
    const sheet = shareSheetRef.current;
    if (!sheet) return;
    const grow = fullHeight - normalHeight;
    let height = expanded ? fullHeight : normalHeight;
    let translate = 0;
    let offset = expanded ? -grow : 0;
    if (!expanded) {
      if (dy < 0) {
        const g = Math.min(-dy, grow);
        const extra = Math.max(0, -dy - grow);
        height = normalHeight + g;
        translate = Math.max(-extra * 0.25, -12);
        offset = -g + translate;
      } else {
        translate = dy;
        offset = dy;
      }
    } else if (dy > 0) {
      const s = Math.min(dy, grow);
      height = fullHeight - s;
      translate = Math.max(0, dy - grow);
      offset = -grow + dy;
    } else {
      translate = Math.max(dy * 0.25, -12);
      offset = -grow + translate;
    }
    sheet.style.height = `${height}px`;
    sheet.style.maxHeight = `${fullHeight}px`;
    sheet.style.transform = `translateY(${translate}px)`;
    const content = Math.max(-30, Math.min(30, -offset * 0.16));
    sheet.style.setProperty("--share-content-parallax", `${content}px`);
    setShareParallax(offset);
  }
  // Animates the sheet to its resting state (normal or fully open),
  // brings its contents back into place, then hands its size back to
  // the stylesheet.
  function settleShare(expanded: boolean, normalHeight: number, fullHeight: number) {
    const sheet = shareSheetRef.current;
    if (!sheet) return;
    shareTargetExpandedRef.current = expanded;
    shareNormalHeightRef.current = normalHeight;
    window.clearTimeout(shareSettleTimer.current);
    requestAnimationFrame(() => {
      applyShareDrag(
        expanded ? -(fullHeight - normalHeight) : 0,
        false,
        normalHeight,
        fullHeight,
      );
      sheet.style.setProperty("--share-content-parallax", "0px");
      setShareExpanded(expanded);
      shareSettleTimer.current = window.setTimeout(() => {
        sheet.style.height = "";
        sheet.style.maxHeight = "";
        sheet.style.transform = "";
        sheet.style.removeProperty("--share-content-parallax");
      }, 430);
    });
  }
  function finishShareClose() {
    window.clearTimeout(shareSettleTimer.current);
    shareCloseCleanupRef.current?.();
    shareCloseCleanupRef.current = null;
    shareTargetExpandedRef.current = false;
    const sheet = shareSheetRef.current;
    if (sheet) {
      // Same one-way order as the About sheet: hide, close the native
      // dialog, and only then clear the inline transform, so clearing
      // it can never animate the sheet back up into view.
      sheet.style.transition = "none";
      sheet.style.visibility = "hidden";
      const dialog = sheet.closest("dialog");
      if (dialog?.open) dialog.close();
      sheet.style.height = "";
      sheet.style.maxHeight = "";
      sheet.style.transform = "";
      sheet.style.removeProperty("--share-content-parallax");
    }
    setShareExpanded(false);
    setShareDragging(false);
    setShareStoryState(null);
    shareClosingRef.current = false;
    if (sheet) {
      requestAnimationFrame(() => {
        if (!sheet.closest("dialog")?.open) {
          sheet.style.transition = "";
          sheet.style.visibility = "";
        }
      });
    }
  }
  function animateShareClose() {
    if (!shareStoryState || shareClosingRef.current) return;
    shareClosingRef.current = true;
    const sheet = shareSheetRef.current;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (!sheet || reduced) {
      finishShareClose();
      return;
    }
    setShareDragging(false);
    document.body.classList.remove("share-sheet-dragging");
    window.clearTimeout(shareSettleTimer.current);
    shareCloseCleanupRef.current?.();
    const onTransitionEnd = (event: TransitionEvent) => {
      if (event.target === sheet && event.propertyName === "transform") {
        finishShareClose();
      }
    };
    sheet.addEventListener("transitionend", onTransitionEnd);
    shareCloseCleanupRef.current = () =>
      sheet.removeEventListener("transitionend", onTransitionEnd);
    requestAnimationFrame(() => {
      if (!shareClosingRef.current) return;
      sheet.style.transform = `translateY(${infoViewportHeight()}px)`;
      sheet.style.setProperty("--share-content-parallax", "-30px");
      document.body.style.setProperty("--share-parallax", "0px");
      document.body.style.setProperty("--share-dim", "0");
      document.body.style.setProperty("--share-blur", "0px");
      shareSettleTimer.current = window.setTimeout(finishShareClose, 430);
    });
  }
  function openShare(story: Story, reelId: number | null = null) {
    setShareReelId(reelId);
    window.clearTimeout(shareSettleTimer.current);
    shareCloseCleanupRef.current?.();
    shareCloseCleanupRef.current = null;
    shareClosingRef.current = false;
    shareTargetExpandedRef.current = false;
    setShareExpanded(false);
    setShareDragging(false);
    const sheet = shareSheetRef.current;
    if (sheet) {
      sheet.scrollTop = 0;
      sheet.style.height = "";
      sheet.style.maxHeight = "";
      sheet.style.transform = "";
      sheet.style.transition = "";
      sheet.style.visibility = "";
      sheet.style.removeProperty("--share-content-parallax");
    }
    setShareStoryState(story);
    setShareNote("");
    setShareCopied(false);
  }
  function onShareGrabPointerDown(event: ReactPointerEvent<HTMLDivElement>) {
    const sheet = shareSheetRef.current;
    if (!sheet || shareClosingRef.current) return;
    window.clearTimeout(shareSettleTimer.current);
    const fullHeight = infoViewportHeight();
    const expanded = shareTargetExpandedRef.current;
    const normalHeight = expanded
      ? (shareNormalHeightRef.current ??
        Math.min(sheet.scrollHeight, fullHeight * 0.88))
      : sheet.getBoundingClientRect().height;
    if (!expanded) shareNormalHeightRef.current = normalHeight;
    shareDragRef.current = {
      startY: event.clientY,
      dy: 0,
      expanded,
      normalHeight,
      fullHeight,
      lastY: event.clientY,
      lastT: event.timeStamp,
      velocity: 0,
    };
    setShareDragging(true);
    document.body.classList.add("share-sheet-dragging");
    event.currentTarget.setPointerCapture(event.pointerId);
  }
  function onShareGrabPointerMove(event: ReactPointerEvent<HTMLDivElement>) {
    const drag = shareDragRef.current;
    if (!drag) return;
    const dt = Math.max(1, event.timeStamp - drag.lastT);
    drag.velocity = (event.clientY - drag.lastY) / dt;
    drag.lastY = event.clientY;
    drag.lastT = event.timeStamp;
    drag.dy = event.clientY - drag.startY;
    applyShareDrag(drag.dy, drag.expanded, drag.normalHeight, drag.fullHeight);
  }
  function onShareGrabPointerEnd(
    cancelled: boolean,
    event: ReactPointerEvent<HTMLDivElement>,
  ) {
    const drag = shareDragRef.current;
    shareDragRef.current = null;
    setShareDragging(false);
    document.body.classList.remove("share-sheet-dragging");
    if (!drag) return;
    const { dy, expanded, normalHeight, fullHeight } = drag;
    // A finger that paused before lifting is not a flick.
    const velocity = event.timeStamp - drag.lastT > 80 ? 0 : drag.velocity;
    const grow = fullHeight - normalHeight;
    if (cancelled) {
      settleShare(expanded, normalHeight, fullHeight);
    } else if (!expanded) {
      if (dy > 110 || (dy > 40 && velocity > 0.6)) animateShareClose();
      else if (dy < -70 || (dy < -30 && velocity < -0.5)) {
        settleShare(true, normalHeight, fullHeight);
      } else settleShare(false, normalHeight, fullHeight);
    } else if (dy > grow + 110 || (dy > grow + 40 && velocity > 0.6)) {
      animateShareClose();
    } else if (dy > 70 || (dy > 30 && velocity > 0.5)) {
      settleShare(false, normalHeight, fullHeight);
    } else {
      settleShare(true, normalHeight, fullHeight);
    }
  }
  function onShareGrabKeyDown(event: ReactKeyboardEvent<HTMLDivElement>) {
    const sheet = shareSheetRef.current;
    if (!sheet) return;
    const fullHeight = infoViewportHeight();
    const expanded = shareTargetExpandedRef.current;
    const normalHeight = expanded
      ? (shareNormalHeightRef.current ??
        Math.min(sheet.scrollHeight, fullHeight * 0.88))
      : sheet.getBoundingClientRect().height;
    if (!expanded) shareNormalHeightRef.current = normalHeight;
    if (event.key === "ArrowUp") {
      event.preventDefault();
      if (!expanded) settleShare(true, normalHeight, fullHeight);
    } else if (event.key === "ArrowDown") {
      event.preventDefault();
      if (expanded) settleShare(false, normalHeight, fullHeight);
      else animateShareClose();
    } else if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      settleShare(!expanded, normalHeight, fullHeight);
    }
  }

  const commentCount = (key: string) =>
    (data?.comments ?? []).filter((comment) => comment.storyKey === key).length;
  const storyComments: FeedComment[] = commentStory
    ? (data?.comments ?? []).filter((comment) => comment.storyKey === commentStory.key)
    : [];

  function commentAuthor(comment: FeedComment): string {
    if (comment.canDelete && !isOwnerViewer) return t.you;
    if (comment.authorName) return comment.authorName;
    if (comment.authorKind === "owner") return hostName ?? t.owner;
    return t.visitor;
  }

  const reelComments: ReelComment[] = reelViewer
    ? (reelData?.comments ?? []).filter((comment) => comment.reelId === reelViewer.id)
    : [];

  // Opening the comment list scrolls to the newest comment at the
  // bottom. A comment arriving live while the list is open only
  // follows to the bottom when the reader is already near it, so
  // reading older comments never jumps; the draft is untouched.
  useEffect(() => {
    if (!reelCommentOpen) return;
    const list = reelCommentListRef.current;
    if (!list || !reelCommentNearBottomRef.current) return;
    const frame = window.requestAnimationFrame(() => {
      list.scrollTop = list.scrollHeight;
    });
    return () => window.cancelAnimationFrame(frame);
  }, [reelCommentOpen, reelComments.length, reelViewer?.id]);

  // Live counts on the bottom row: when the periodic recheck
  // brings a changed comment or reaction count for the open
  // story, the Komentar pill or that emoticon pulses once, and a
  // comment arriving while the list is closed leaves a "Baru"
  // marker until the list is opened. First sight of a story
  // never pulses.
  const reelViewerReactionCounts = reelViewer
    ? reelData?.reactionCounts[String(reelViewer.id)]
    : undefined;
  const reelViewerShareCount = reelViewer
    ? (reelData?.shareCounts[String(reelViewer.id)] ?? 0)
    : 0;
  useEffect(() => {
    if (!reelViewer) {
      reelLivePrevRef.current = null;
      setReelCommentNew(false);
      return;
    }
    const reactions: Record<string, number> = {
      "warm-hug": reelViewerReactionCounts?.["warm-hug"] ?? 0,
      heart: reelViewerReactionCounts?.heart ?? 0,
      "hug-support": reelViewerReactionCounts?.["hug-support"] ?? 0,
    };
    const prev = reelLivePrevRef.current;
    reelLivePrevRef.current = {
      reelId: reelViewer.id,
      comments: reelComments.length,
      reactions,
      shares: reelViewerShareCount,
    };
    if (!prev || prev.reelId !== reelViewer.id) {
      setReelCommentNew(false);
      return;
    }
    const changed: string[] = [];
    if (reelComments.length !== prev.comments) {
      changed.push("comment");
      if (reelComments.length > prev.comments && !reelCommentOpen) {
        setReelCommentNew(true);
      }
    }
    for (const key of Object.keys(reactions)) {
      if (reactions[key] !== prev.reactions[key]) changed.push(key);
    }
    if (reelViewerShareCount !== prev.shares) changed.push("share");
    if (changed.length === 0) return;
    setReelPulse(changed);
    const timer = window.setTimeout(() => setReelPulse([]), 650);
    return () => window.clearTimeout(timer);
  }, [
    reelViewer?.id,
    reelComments.length,
    reelViewerReactionCounts?.["warm-hug"],
    reelViewerReactionCounts?.heart,
    reelViewerReactionCounts?.["hug-support"],
    reelViewerShareCount,
    reelCommentOpen,
  ]);

  const legacyReelComments: LegacyReelComment[] =
    legacyViewerStory && reelViewerCountry
      ? (reelData?.legacyComments ?? []).filter(
          (comment) =>
            comment.countryKey === reelViewerCountry.key &&
            comment.storyKey === legacyViewerStory.key,
        )
      : [];

  function reelCommentAuthor(comment: ReelComment | LegacyReelComment): string {
    if (comment.canDelete && !isOwnerViewer) return t.you;
    if (comment.authorName) return comment.authorName;
    if (comment.authorKind === "owner") return hostName ?? t.owner;
    return t.visitor;
  }

  // Parallax press for the Comment and Share buttons only: the point
  // where the finger or mouse lands sets the direction, and the CSS
  // moves each layer a different distance (icon furthest, label and
  // badge less, back plate the opposite way). Releasing clears the
  // offset so every layer settles back into place.
  function parallaxPress(event: ReactPointerEvent<HTMLButtonElement>) {
    const button = event.currentTarget;
    const rect = button.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return;
    const clamp = (value: number) => Math.max(-1, Math.min(1, value));
    button.style.setProperty(
      "--parallax-x",
      String(clamp(((event.clientX - rect.left) / rect.width) * 2 - 1)),
    );
    button.style.setProperty(
      "--parallax-y",
      String(clamp(((event.clientY - rect.top) / rect.height) * 2 - 1)),
    );
    button.classList.add("is-parallax-pressed");
  }

  function parallaxRelease(event: ReactPointerEvent<HTMLButtonElement>) {
    const button = event.currentTarget;
    button.classList.remove("is-parallax-pressed");
    button.style.removeProperty("--parallax-x");
    button.style.removeProperty("--parallax-y");
  }

  function renderPost(
    story: Story,
    index: number,
    listName: string,
    position: number,
  ) {
    const liked = (data?.myLikes ?? []).includes(story.key);
    const likes = data?.likeCounts[story.key] ?? 0;
    const comments = commentCount(story.key);
    const label = countryLabel(story);
    const author = authorLabel(story);
    const poster = posterFor(story);
    const photoFailed = failedPhotos.has(story.key);
    const loaded = loadedPhotos.has(story.key) && !photoFailed;
    // Visitor posts show only the hashtags the visitor wrote in the
    // story body, as chips, with those hashtags taken out of the
    // card summary so they are not shown twice. Curated stories keep
    // their existing category, kindness, region, and #goodnews tags
    // until Muiz decides on hand-written tags for the 36 stories.
    const ownTags =
      story.kind === "post" && story.originKind !== "auto"
        ? visitorHashtags(storySummary(story))
        : null;
    // Muiz, 25 Dec 2026: the card front shows at most 30 words for
    // visitor and curated stories alike. Visitor chip hashtags are
    // already out of ownTags.cleaned, so they do not count; a fifth
    // hashtag left as an ordinary word counts like any other word.
    // Read story keeps the full stored text, and no writing bot is
    // involved in either place.
    const cardSummary = truncateCardSummary(
      ownTags ? ownTags.cleaned : storySummary(story),
    );
    return (
      <article
        className={countryAnim && listName === "home" ? "post country-in" : "post"}
        key={`${listName}-${story.key}`}
        id={`post-${listName}-${story.idNum}`}
        style={
          {
            "--c": story.color,
            "--country-i": Math.min(index, 5),
            // Paint order strictly by feed position, visitor posts
            // included, so a later card always covers the earlier
            // ones in the stack and never the other way round.
            zIndex: position + 1,
          } as CSSProperties
        }
      >
        <div
          className={
            story.originKind === "auto" ? "post-head auto-head" : "post-head"
          }
        >
          <span className="avatar" aria-hidden="true">
            {author.charAt(0)}
          </span>
          <div className="who">
            <div className="name-row">
              <span className="name">{author}</span>
              {story.originKind !== "auto" && (
                <span className="cat-label">{t.cats[story.cat] ?? story.cat}</span>
              )}
            </div>
            {story.originKind === "auto" && (
              <>
                <div className="auto-label-row">
                  <span className="cat-label">{t.cats[story.cat] ?? story.cat}</span>
                  <span className="count-pill">{label}</span>
                </div>
                <span className="cat-label auto-label">{t.autoLabel}</span>
              </>
            )}
            <div className="meta">
              {storyDate(story)
                ? `${t.newsLabel} ${storyDate(story)} · ${storyPlace(story)}`
                : storyPlace(story)}
            </div>
            {postedDate(story) && (
              <div className="meta posted-meta">
                {t.postedLabel} {postedDate(story)}
              </div>
            )}
          </div>
          {story.kind === "post" && story.originKind !== "auto" && (
            <span className="count-pill">{label}</span>
          )}
        </div>
        <div
          data-exp-key={FOTO_CEPAT ? story.key : undefined}
          className={loaded ? "photo loaded" : photoFailed ? "photo failed" : "photo"}
          onDoubleClick={() => {
            setBurstKey(story.key);
            window.setTimeout(() => setBurstKey(null), 700);
            if (!liked && canWrite) likeMutation.mutate(story.key);
          }}
        >
          {FOTO_CEPAT && story.kind === "curated" && !photoFailed ? (
            // Experiment placeholder: a tiny blurred copy of the same
            // photo (about 100 bytes) instead of the geometric mosaic.
            // The big poster number disappears with the mosaic here so
            // it never collides with the photo; the main site keeps
            // both. If the sharp photo fails, PhotoArt returns below.
            <img
              className="photo-blur"
              src={experimentBlurUrl(story)}
              alt=""
              aria-hidden="true"
              loading={position < 9 ? "eager" : "lazy"}
              decoding="async"
            />
          ) : (
            <PhotoArt story={story} big={poster.big} sub={poster.sub} />
          )}
          {story.photoUrl &&
            !photoFailed &&
            (!FOTO_CEPAT ||
              listName !== "home" ||
              position < 3 ||
              expNearPhotos.has(story.key)) && (
            <>
              <img
                className={
                  FOTO_CEPAT ? "photo-img exp-fade" : "photo-img"
                }
                src={
                  FOTO_CEPAT ? experimentPhotoUrl(story) : story.photoUrl
                }
                alt={storyTitle(story)}
                loading={
                  FOTO_CEPAT || position < 2 ? "eager" : "lazy"
                }
                referrerPolicy="no-referrer"
                fetchPriority={
                  FOTO_CEPAT
                    ? listName === "home" && position < 3
                      ? "high"
                      : "low"
                    : listName === "home" && position === 0
                      ? "high"
                      : "auto"
                }
                decoding="async"
                ref={(node) => {
                  if (!node || loaded || photoFailed || !node.complete) return;
                  if (node.naturalWidth > 0) {
                    setLoadedPhotos((previous) =>
                      previous.has(story.key)
                        ? previous
                        : new Set(previous).add(story.key),
                    );
                  } else {
                    setFailedPhotos((previous) =>
                      previous.has(story.key)
                        ? previous
                        : new Set(previous).add(story.key),
                    );
                  }
                }}
                onLoad={() =>
                  setLoadedPhotos((previous) =>
                    previous.has(story.key) ? previous : new Set(previous).add(story.key),
                  )
                }
                onError={() => {
                  setLoadedPhotos((previous) => {
                    if (!previous.has(story.key)) return previous;
                    const next = new Set(previous);
                    next.delete(story.key);
                    return next;
                  });
                  setFailedPhotos((previous) =>
                    previous.has(story.key) ? previous : new Set(previous).add(story.key),
                  );
                }}
              />
              <div className="photo-shade img-only" aria-hidden="true" />
            </>
          )}
          <div className="photo-top" aria-hidden="true">
            <span className="pchip">{t.cats[story.cat] ?? story.cat}</span>
            <span className="pchip dark">{label}</span>
          </div>
          {story.photoUrl && !photoFailed && (
            <p className="photo-credit img-only">
              {story.kind === "post" && !story.photoCredit
                ? isMine(story)
                  ? t.yourPhoto
                  : t.visitorPhoto
                : `${t.photo}: ${story.photoCredit}`}
            </p>
          )}
          <div className={burstKey === story.key ? "burst go" : "burst"} aria-hidden="true">
            <Motif name="heart" />
          </div>
        </div>
        <div className="caption">
          <h3>
            <button type="button" onClick={() => openDetail(story)}>
              {storyTitle(story)}
            </button>
          </h3>
          {cardSummary && <p className="summary">{cardSummary}</p>}
          {ownTags ? (
            ownTags.tags.length > 0 && (
              <div className="tags">
                {ownTags.tags.map((tag) => (
                  <span className="tag" key={tag.toLowerCase()}>
                    #{tag}
                  </span>
                ))}
              </div>
            )
          ) : (
            <div className="tags">
              <span className="tag">
                #{(t.cats[story.cat] ?? story.cat).toLowerCase().replace(/\s+/g, "")}
              </span>
              {isKind(story) && (
                <span className="tag">#{lang === "id" ? "kebaikan" : "kindness"}</span>
              )}
              <span className="tag">#{label.toLowerCase().replace(/[^a-z0-9]+/g, "")}</span>
              <span className="tag">#goodnews</span>
            </div>
          )}
        </div>
        <div className="actions">
          <button
            type="button"
            className={liked ? "liked" : ""}
            aria-label={`${t.like}: ${likes}`}
            aria-pressed={liked}
            disabled={!canWrite || likeMutation.isPending}
            onClick={() => likeMutation.mutate(story.key)}
          >
            <Icon name="heart" />
            {t.like}
            <span className="cbadge">{likes}</span>
          </button>
          <button
            type="button"
            className="parallax-btn parallax-comment"
            onPointerDown={parallaxPress}
            onPointerMove={(event) => {
              if (event.buttons > 0) parallaxPress(event);
            }}
            onPointerUp={parallaxRelease}
            onPointerCancel={parallaxRelease}
            onPointerLeave={parallaxRelease}
            onClick={() => {
              setCommentStory(story);
              setCommentDraft("");
            }}
          >
            <span className="parallax-icon" aria-hidden="true">
              <Icon name="comment" />
            </span>
            <span className="parallax-label">{t.comment}</span>
            {comments > 0 && <span className="cbadge">{comments}</span>}
          </button>
          <button
            type="button"
            className="parallax-btn parallax-share"
            onPointerDown={parallaxPress}
            onPointerMove={(event) => {
              if (event.buttons > 0) parallaxPress(event);
            }}
            onPointerUp={parallaxRelease}
            onPointerCancel={parallaxRelease}
            onPointerLeave={parallaxRelease}
            onClick={() => openShare(story)}
          >
            <span className="parallax-icon" aria-hidden="true">
              <Icon name="share" />
            </span>
            <span className="parallax-label">{t.share}</span>
          </button>
          <span className="spacer" />
          {story.canDelete && story.postId !== null && (
            <button
              type="button"
              aria-label={t.deletePost}
              title={t.deletePost}
              disabled={deletePostMutation.isPending}
              onClick={() => openDelete(story)}
            >
              <Icon name="trash" />
            </button>
          )}
          <button
            type="button"
            className={saved.has(story.key) ? "saved" : ""}
            aria-pressed={saved.has(story.key)}
            aria-label={t.save}
            onClick={() => toggleSaved(story)}
          >
            <Icon name="bookmark" />
          </button>
        </div>
        <div className="source-row">
          <button type="button" className="btn white" onClick={() => openDetail(story)}>
            {t.read}
          </button>
          {story.sourceUrl && (
            <a
              className="btn dark"
              href={story.sourceUrl}
              target="_blank"
              rel="noopener noreferrer"
            >
              {t.source} ↗
            </a>
          )}
        </div>
      </article>
    );
  }

  function renderFeedList(list: Story[], listName: string) {
    let idx = 0;
    return list.map((story, position) =>
      renderPost(story, story.kind === "post" ? 0 : idx++, listName, position),
    );
  }

  function endCard(kind: "home" | "liked" | "saved") {
    if (kind === "liked" || kind === "saved") {
      const likedPage = kind === "liked";
      return (
        <section className="end-card">
          <p className="hand">{likedPage ? t.likedPageHand : t.savedPageHand}</p>
          <h3>{likedPage ? t.likedEndTitle : t.savedEndTitle}</h3>
          <p>{t.pageEndText}</p>
          <button type="button" className="btn dark" onClick={goHome}>
            ← {t.backHome}
          </button>
        </section>
      );
    }
    return (
      <section className="end-card">
        <p className="hand">{t.endHand}</p>
        <h3>{t.endTitle(totalStories)}</h3>
        <p>{t.endText}</p>
        <p>{t.endInvite}</p>
        <div className="end-actions">
          <button
            type="button"
            className="btn dark"
            onClick={() => openCreate("feed")}
          >
            {t.endCreate}
          </button>
          <button
            type="button"
            className="btn white"
            onClick={() => window.scrollTo({ top: 0, behavior: "smooth" })}
          >
            {t.again} ↑
          </button>
        </div>
      </section>
    );
  }

  function emptyCard(kind: "home" | "liked" | "saved") {
    const interestEmpty =
      kind === "home" && interestActive && interestCount === 0;
    const dateEmpty = kind === "home" && Boolean(dateFilter) && !interestEmpty;
    const title = interestEmpty
      ? t.interestEmptyTitle
      : dateEmpty
        ? t.dateEmptyTitle
        : kind === "liked" ? t.likedEmptyTitle : kind === "saved" ? t.savedEmptyTitle : t.emptyTitle;
    const text = interestEmpty
      ? t.interestEmptyText
      : dateEmpty
        ? t.dateEmptyText
        : kind === "liked" ? t.likedEmptyText : kind === "saved" ? t.savedEmptyText : t.emptyText;
    return (
      <section className="end-card empty-card">
        <p className="hand">good news</p>
        <h3>{title}</h3>
        <p>{text}</p>
        {interestEmpty ? (
          <div className="empty-actions">
            <button
              type="button"
              className="btn"
              onClick={() => {
                setInterestQuery("");
                setInterestOpen(true);
              }}
            >
              {t.interestEdit}
            </button>
            <button
              type="button"
              className="btn ghost"
              onClick={() => {
                chooseAll(false, true);
                showPage("home");
              }}
            >
              {t.interestSeeAll}
            </button>
          </div>
        ) : (
          <button
            type="button"
            className="btn"
            onClick={() => {
              chooseAll(false, true);
              showPage("home");
            }}
          >
            {t.reset(totalStories)}
          </button>
        )}
      </section>
    );
  }

  function collectionPage(kind: "liked" | "saved") {
    const likedPage = kind === "liked";
    const list = likedPage ? likedStories : savedStories;
    return (
      <main className="page collection-page" aria-label={likedPage ? t.likedPageTitle : t.savedPageTitle}>
        <div className="wrap">
          <div className="feed-shell">
            <div className="collection-head">
              <span
                className={`page-ic ${likedPage ? "liked-ic" : "saved-ic"}`}
                aria-hidden="true"
              >
                <Icon name={likedPage ? "heart" : "bookmark"} />
              </span>
              <span className="hand">{likedPage ? t.likedPageHand : t.savedPageHand}</span>
              <h2 className="sec" tabIndex={-1}>
                {likedPage ? t.likedPageTitle : t.savedPageTitle}
              </h2>
              <p>{likedPage ? t.likedPageText : t.savedPageText}</p>
              <div className="collection-meta">
                <span className="label">{t.pageCount(list.length)}</span>
                <button type="button" className="btn ghost" onClick={goHome}>
                  ← {t.backHome}
                </button>
              </div>
            </div>
            <div className="feed" ref={likedPage ? likedListRef : savedListRef}>
              {renderFeedList(list, kind)}
              {list.length ? endCard(kind) : emptyCard(kind)}
            </div>
          </div>
        </div>
      </main>
    );
  }

  const mosaic = useMemo(mosaicTiles, []);
  const allActive = !countryKey && !dateFilter && !interestActive;
  const dateFilterLabel = !dateFilter
    ? ""
    : dateFilter.kind === "today"
      ? t.todayLabel
      : dateFilter.kind === "7"
        ? t.days7Label
        : dateFilter.kind === "30"
          ? t.days30Label
          : formatDateKey(dateFilter.date, lang);
  const indonesiaActive = countryKey === "indonesia";
  const indonesiaCount = feedEntries.filter(
    (entry) => entry.countryKey === "indonesia",
  ).length;
  // Live region counts for the closing card and region sentences:
  // the same feed index the hero and About count, so the words can
  // never lag behind the number (thirty-six while the feed held 37).
  const liveTotalStories = heroTotalStories ?? totalStories;
  const createPending =
    createPostMutation.isPending || createReelMutation.isPending || photoMatching;

  function feedAnchor(event: React.MouseEvent) {
    if (page === "home") return;
    event.preventDefault();
    showPage("home");
    window.setTimeout(scrollToFeed, 60);
  }

  return (
    <div>
      <a className="skip" href="#feed">
        {pageText.skip}
      </a>
      <div className="progress" aria-hidden="true">
        <i ref={progressRef} />
      </div>

      <div className="nav-shell" ref={navShellRef}>
        <nav className="nav" aria-label="Main">
          <a
            className="brand"
            href="#top"
            onClick={(event) => {
              event.preventDefault();
              goHome();
            }}
          >
            <span className="sun" aria-hidden="true" />
            Good&nbsp;News&nbsp;Feed
          </a>
          <div className="nav-links">
            <button
              type="button"
              className={page === "home" && allActive ? "on" : ""}
              aria-pressed={page === "home" && allActive}
              onClick={() => chooseAll(true)}
            >
              {t.allLabel}
            </button>
          </div>
          <div className="lang" role="group" aria-label="Language">
            <button
              type="button"
              className={lang === "en" ? "on" : ""}
              aria-pressed={lang === "en"}
              onClick={() => setLang("en")}
            >
              EN
            </button>
            <button
              type="button"
              className={lang === "id" ? "on" : ""}
              aria-pressed={lang === "id"}
              onClick={() => setLang("id")}
            >
              ID
            </button>
          </div>
          <a className="btn" href="#feed" onClick={feedAnchor}>
            <span>{pageText.navCta}</span>
            <span aria-hidden="true">↗</span>
          </a>
        </nav>
      </div>

      {page === "home" && (
        <div className="page">
          <header className="hero" id="top">
            <div className="wrap">
              <div className="hero-grid">
                <div>
                  <a
                    className="hand poidh-link"
                    href="https://poidh.xyz/base/bounty/1627"
                    target="_blank"
                    rel="noreferrer"
                    aria-label="built for poidh Base Bounty 1627"
                  >
                    built for poidh bounty 1627
                    <span aria-hidden="true">↗</span>
                  </a>
                  <span className="hand hero-note">{pageText.heroNote}</span>
                  <h1>
                    <span>{pageText.heroH1a}</span>
                    <br />
                    <span className="sr-only">{pageText.heroRotSr}</span>
                    <span className="rot notranslate" translate="no" aria-hidden="true">
                      {t.rot.map((word, i) => (
                        <span key={word} className={i === rotIndex ? "on" : ""}>
                          {word}
                        </span>
                      ))}
                    </span>
                    <br />
                    <span>{pageText.heroH1b}</span>
                  </h1>
                </div>
                <div className="hero-side">
                  <p>{pageText.heroP}</p>
                  <div className="hero-ctas">
                    <a className="btn" href="#feed">
                      <span>{pageText.heroCta1}</span>
                      <span aria-hidden="true">↓</span>
                    </a>
                    <button
                      type="button"
                      className="btn ghost"
                      onClick={() =>
                        document
                          .getElementById("about")
                          ?.scrollIntoView({ behavior: "smooth" })
                      }
                    >
                      {pageText.heroCta2}
                    </button>
                  </div>
                  <div className="hero-meta">
                    <div
                      role="group"
                      aria-live="polite"
                      aria-label={
                        lang === "id" ? "Statistik live" : "Live statistics"
                      }
                    >
                      <b className="hero-live">
                        <span>{pageText.hm2}</span>
                        <span className="hero-live-word">LIVE</span>
                        <i className="hero-live-dot" ref={heroDotRef} aria-hidden="true" />
                      </b>
                    </div>
                    <div>
                      <b
                        className={
                          heroCountChanged ? "hero-count-changed" : undefined
                        }
                      >
                        {heroTotalStories ?? "…"}
                      </b>
                      <span>{pageText.hm1}</span>
                    </div>
                    <div>
                      <b>100%</b>
                      <span>{pageText.hm3}</span>
                    </div>
                    <div>
                      <b>0</b>
                      <span>{pageText.hm4}</span>
                    </div>
                  </div>
                </div>
              </div>

              <div className="mosaic-frame" aria-hidden="true">
                <span className="corner tl">{pageText.c1}</span>
                <span className="corner tr">{pageText.c2}</span>
                <span className="corner bl">{pageText.c3}</span>
                <span className="corner br">{pageText.c4}</span>
                <div className="mosaic">
                  {mosaic.map((tile, i) => (
                    <div key={i} className={`tile ${tile.shape}`}>
                      <i
                        style={
                          {
                            background: tile.color,
                            "--c": tile.color,
                          } as CSSProperties
                        }
                      />
                    </div>
                  ))}
                </div>
              </div>
            </div>
            <div className="ticker" ref={tickerRef} aria-hidden="true">
              <div className="ticker-track">
                {[...TICKER_COUNTRIES, ...TICKER_COUNTRIES].map((country, i) => (
                  <span key={`${country[0]}-${i}`}>
                    {lang === "id" ? country[1] : country[0]}
                  </span>
                ))}
              </div>
            </div>
          </header>

          <main>
            <section id="feed">
              <div className="wrap">
                <div className="sec-head">
                  <div>
                    <span className="hand">{pageText.feedHand}</span>
                    <h2 className="sec">{pageText.feedH2}</h2>
                  </div>
                  <p>{pageText.feedP}</p>
                </div>

                <div className="feed-shell">
                  <div className="app-panel">
                    <section className="reels-panel" aria-label={t.reelsTitle}>
                      <div className="reels-head">
                        <div>
                          <h3>{t.reelsTitle}</h3>
                          <p>{t.reelsSub}</p>
                        </div>
                        <button
                          type="button"
                          className="btn reels-create"
                          onClick={openStoryComposer}
                        >
                          <Icon name="plus" />
                          {t.createReel}
                        </button>
                      </div>
                      <div className="stories reels-stories" ref={storiesRowRef} aria-label={t.reelsTitle}>
                        {reelCountries.map((country) => {
                          const latestReel = country.reels[0];
                          const legacyFace =
                            country.legacyStories.find((story) => story.kind === "curated") ??
                            country.legacyStories[0];
                          const name = lang === "id" ? country.id : country.en;
                          const count =
                            country.reels.length +
                            (country.legacyExpiresAt !== null
                              ? country.legacyStories.length
                              : 0);
                          return (
                            <button
                              key={country.key}
                              type="button"
                              className="story"
                              data-story-country={country.key}
                              aria-label={`${name}: ${t.pageCount(count)}`}
                              onClick={() =>
                                setReelViewerState({ countryKey: country.key, index: 0 })
                              }
                            >
                              <span className="ring">
                                <span
                                  className="face"
                                  style={{ "--c": legacyFace?.color ?? "#e0f661" } as CSSProperties}
                                >
                                  {latestReel?.photoUrl ? (
                                    <img src={latestReel.photoUrl} alt="" loading="lazy" decoding="async" />
                                  ) : latestReel ? (
                                    <span
                                      className={`face-text story-bg-${latestReel.bgColor ?? "green"}`}
                                      aria-hidden="true"
                                    >
                                      {(latestReel.title || latestReel.body || "✍️").slice(0, 18)}
                                    </span>
                                  ) : legacyFace?.photoUrl ? (
                                    <img src={legacyFace.photoUrl} alt="" loading="lazy" decoding="async" />
                                  ) : (
                                    <Motif name={CAT_MOTIF[legacyFace?.cat ?? "yours"] ?? "heart"} />
                                  )}
                                </span>
                              </span>
                              <span>{name}</span>
                            </button>
                          );
                        })}
                      </div>
                      {reelCountries.length === 0 && (
                        <p className="reels-empty">{t.reelsEmpty}</p>
                      )}
                      {reelsQuery.isError && (
                        <p className="field-hint">
                          {t.loadError}{" "}
                          <button
                            type="button"
                            className="comment-delete"
                            onClick={() => void reelsQuery.refetch()}
                          >
                            {t.retry}
                          </button>
                        </p>
                      )}
                    </section>

                    {/* Filter counts wait for the server feed: before
                        it arrives the index holds only the 36 curated
                        stories, so the numbers show … instead of a
                        curated-only count, and each number node is
                        notranslate so Chrome translation on Muiz's
                        phone cannot hold the first-paint value while
                        the label still translates as before. */}
                    <div className="feed-filter" role="group" aria-label={t.filterGroup}>
                      <div className="feed-filter-row feed-filter-row-main">
                        <button
                          type="button"
                          className={allActive ? "all-button on" : "all-button"}
                          aria-pressed={allActive}
                          onClick={() => chooseAll(false)}
                        >
                          {t.allLabel}
                          <span className="n notranslate" translate="no">{data ? totalStories : "…"}</span>
                        </button>
                        {/* Exactly one interest button (Muiz, 26 Dec
                            2026): no category chips filling the page,
                            no second button in the bottom navigation.
                            Its number is the live matching count and
                            zero is never written. */}
                        <button
                          type="button"
                          className={`interest-button${interestActive ? " on" : ""}${interestPulse ? " pulse" : ""}`}
                          aria-pressed={interestActive}
                          aria-haspopup="dialog"
                          aria-expanded={interestOpen}
                          onClick={pressInterestButton}
                        >
                          <span className="interest-heart" aria-hidden="true">
                            ♥
                          </span>
                          <span>
                            {interestChoiceHas
                              ? t.interestForMe
                              : t.interestBtn}
                          </span>
                          {interestChoiceHas && (!data || interestCount > 0) && (
                            <span className="n notranslate" translate="no">
                              {data ? interestCount : "…"}
                            </span>
                          )}
                          {interestNew && !interestActive && (
                            <span className="interest-new">{t.interestNew}</span>
                          )}
                        </button>
                        <button
                          type="button"
                          className={indonesiaActive ? "indonesia-button on" : "indonesia-button"}
                          aria-pressed={indonesiaActive}
                          onClick={() => chooseCountry("indonesia")}
                        >
                          {t.indonesiaLabel}
                          <span className="n notranslate" translate="no">{data ? indonesiaCount : "…"}</span>
                        </button>
                      </div>
                      <div className="feed-filter-row feed-filter-row-wide">
                        <button
                          type="button"
                          className={countryOpen || (countryKey && countryKey !== "indonesia") ? "all-countries on" : "all-countries"}
                          aria-expanded={countryOpen}
                          aria-controls="all-countries"
                          onClick={toggleCountries}
                        >
                          <svg
                            viewBox="0 0 24 24"
                            fill="none"
                            stroke="currentColor"
                            strokeWidth="2"
                            strokeLinecap="round"
                            strokeLinejoin="round"
                            aria-hidden="true"
                          >
                            <circle cx="12" cy="12" r="8.5" />
                            <path d="M3.5 12h17M12 3.5c2.4 2.3 3.6 5.2 3.6 8.5s-1.2 6.2-3.6 8.5c-2.4-2.3-3.6-5.2-3.6-8.5s1.2-6.2 3.6-8.5Z" />
                          </svg>
                          <span>{countryOpen ? t.hideCountries : t.allCountries}</span>
                          <span
                            className={countryOpen ? "filter-chevron open" : "filter-chevron"}
                            aria-hidden="true"
                          >
                            ⌄
                          </span>
                        </button>
                      </div>
                      {countryOpen && (
                        <div
                          className="world-countries"
                          id="all-countries"
                          role="group"
                          aria-label={t.worldCountries}
                        >
                          <span className="label wc-label">{t.worldCountries}</span>
                          <div className="wc-chips">
                            <button
                              type="button"
                              className={!countryKey ? "on" : ""}
                              aria-pressed={!countryKey}
                              onClick={() => chooseCountry(null)}
                            >
                              {t.allCountries}
                              <span className="n notranslate" translate="no">{data ? countryBaseEntries.length : "…"}</span>
                            </button>
                            {countryChips.map((chip) => (
                              <button
                                key={chip.key}
                                type="button"
                                className={countryKey === chip.key ? "on" : ""}
                                aria-pressed={countryKey === chip.key}
                                onClick={() => chooseCountry(chip.key)}
                              >
                                {lang === "id" ? chip.id : chip.en}
                                <span className="n notranslate" translate="no">{data ? chip.n : "…"}</span>
                              </button>
                            ))}
                          </div>
                        </div>
                      )}
                      <div className="feed-filter-row feed-filter-row-date">
                        <button
                          type="button"
                          className={dateFilter?.kind === "today" ? "date-button date-today on" : "date-button date-today"}
                          aria-pressed={dateFilter?.kind === "today"}
                          onClick={() => chooseDateFilter("today")}
                        >
                          {t.todayLabel}
                          <span className="n notranslate" translate="no"> {data ? dateCounts.today : "…"}</span>
                        </button>
                        <button
                          type="button"
                          className={dateFilter?.kind === "7" ? "date-button date-7 on" : "date-button date-7"}
                          aria-pressed={dateFilter?.kind === "7"}
                          onClick={() => chooseDateFilter("7")}
                        >
                          {t.days7Label}
                          <span className="n notranslate" translate="no"> {data ? dateCounts.days7 : "…"}</span>
                        </button>
                        <button
                          type="button"
                          className={dateFilter?.kind === "30" ? "date-button date-30 on" : "date-button date-30"}
                          aria-pressed={dateFilter?.kind === "30"}
                          onClick={() => chooseDateFilter("30")}
                        >
                          {t.days30Label}
                          <span className="n notranslate" translate="no"> {data ? dateCounts.days30 : "…"}</span>
                        </button>
                      </div>
                      <div className="feed-filter-row feed-filter-row-wide">
                        <label
                          className={dateFilter?.kind === "date" ? "pick-date-button on" : "pick-date-button"}
                        >
                          <svg
                            viewBox="0 0 24 24"
                            fill="none"
                            stroke="currentColor"
                            strokeWidth="2"
                            strokeLinecap="round"
                            strokeLinejoin="round"
                            aria-hidden="true"
                          >
                            <rect x="3.5" y="5" width="17" height="15.5" rx="2.5" />
                            <path d="M3.5 10h17M8 3v4M16 3v4" />
                          </svg>
                          <span>
                            {dateFilter?.kind === "date" ? (
                              <>
                                {formatDateKey(dateFilter.date, lang)} ·{" "}
                                <span className="notranslate" translate="no">
                                  {data ? visibleEntries.length : "…"}
                                </span>
                              </>
                            ) : (
                              t.pickDateLabel
                            )}
                          </span>
                          <input
                            className="date-picker-input"
                            type="date"
                            aria-label={t.pickDateLabel}
                            max={todayKey}
                            value={dateFilter?.kind === "date" ? dateFilter.date : ""}
                            onChange={(event) => choosePickedDate(event.target.value)}
                          />
                        </label>
                      </div>
                    </div>

                    <label className="search">
                      <svg
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="2.4"
                        strokeLinecap="round"
                        aria-hidden="true"
                      >
                        <circle cx="11" cy="11" r="7" />
                        <path d="m20 20-3.8-3.8" />
                      </svg>
                      <input
                        type="search"
                        autoComplete="off"
                        placeholder={t.searchPh}
                        aria-label={t.searchLabel}
                        value={query}
                        onChange={(event) => setQuery(event.target.value)}
                      />
                    </label>
                    {!canWrite && <p className="field-hint">{t.viewOnly}</p>}
                    {feed.isError && (
                      <p className="field-hint">
                        {t.loadError}{" "}
                        <button
                          type="button"
                          className="comment-delete"
                          onClick={() => void feed.refetch()}
                        >
                          {t.retry}
                        </button>
                      </p>
                    )}
                  </div>

                  {(selectedCountryChip || dateFilter || interestActive) && (
                    <div className="active-filters">
                      {interestActive && (
                        <>
                          <span className="active-filter interest-active-filter">
                            ♥ {t.interestForMe}
                            {!data || interestCount > 0 ? (
                              <>
                                {" · "}
                                <span className="notranslate" translate="no">
                                  {data ? interestCount : "…"}
                                </span>{" "}
                                {lang === "id"
                                  ? "cerita"
                                  : interestCount === 1
                                    ? "story"
                                    : "stories"}
                              </>
                            ) : (
                              ""
                            )}
                            <button
                              type="button"
                              aria-label={t.interestSeeAll}
                              onClick={() => setInterestActive(false)}
                            >
                              ×
                            </button>
                          </span>
                          <span className="interest-hint">
                            {t.interestActiveHint}
                          </span>
                        </>
                      )}
                      {selectedCountryChip && (
                        <span className="active-filter country-active-filter">
                          {lang === "id" ? "Negara: " : "Country: "}
                          {lang === "id"
                            ? selectedCountryChip.id
                            : selectedCountryChip.en}
                          {" · "}
                          <span className="notranslate" translate="no">
                            {data ? visibleEntries.length : "…"}
                          </span>{" "}
                          {lang === "id"
                            ? "cerita"
                            : visibleEntries.length === 1
                              ? "story"
                              : "stories"}
                          <button
                            type="button"
                            aria-label={t.clearCountry}
                            onClick={clearCountry}
                          >
                            ×
                          </button>
                        </span>
                      )}
                      {dateFilter && (
                        <span className="active-filter date-active-filter">
                          {lang === "id" ? "Tanggal: " : "Date: "}
                          {dateFilterLabel}
                          {" · "}
                          <span className="notranslate" translate="no">
                            {data ? visibleEntries.length : "…"}
                          </span>{" "}
                          {lang === "id"
                            ? "cerita"
                            : visibleEntries.length === 1
                              ? "story"
                              : "stories"}
                          <button
                            type="button"
                            aria-label={t.clearDate}
                            onClick={clearDateFilter}
                          >
                            ×
                          </button>
                        </span>
                      )}
                    </div>
                  )}

                  <div className="feed-count">
                    <span className="label" id="count-label">
                      {t.count(visibleEntries.length, totalStories)}
                    </span>
                    <span className="hand">{pageText.feedNote}</span>
                  </div>

                  <div className="feed" ref={feedListRef}>
                    {renderFeedList(visible, "home")}
                    {visibleEntries.length === 0 ? (
                      emptyCard("home")
                    ) : missingVisibleCount > 0 ? (
                      <section className="end-card empty-card" aria-live="polite">
                        <p className="hand">good news</p>
                        <h3>{t.loadingStories}</h3>
                      </section>
                    ) : (
                      endCard("home")
                    )}
                  </div>
                </div>
              </div>
            </section>

            <section id="about">
              <div className="wrap">
                <div className="sec-head">
                  <div>
                    <span className="hand">{pageText.aboutHand}</span>
                    <h2 className="sec">{pageText.aboutH2}</h2>
                  </div>
                  <p>{pageText.aboutP}</p>
                </div>
                <div className="orbit-grid">
                  <div className="orbit" ref={orbitRef} aria-hidden="true">
                    <div className="ring" />
                    <div className="core">{pageText.orbitCore}</div>
                    <div className="orbit-rotor">
                      {[
                        ["50%", "10%", "var(--blue2)", "c"],
                        ["78.3%", "21.7%", "var(--lime)", "c"],
                        ["90%", "50%", "var(--peach)", "s"],
                        ["78.3%", "78.3%", "var(--blue)", "s"],
                        ["50%", "90%", "var(--lime2)", "c"],
                        ["21.7%", "78.3%", "var(--sage)", "s"],
                        ["10%", "50%", "var(--peach)", "s"],
                        ["21.7%", "21.7%", "var(--blue)", "c"],
                      ].map(([left, top, background, shape], i) => (
                        <div
                          key={i}
                          className={`sat ${shape}`}
                          style={{ left, top, background }}
                        >
                          {pageText.sats[i]}
                        </div>
                      ))}
                    </div>
                  </div>
                  <div>
                    <div className="principle">
                      <span className="no">01</span>
                      <div>
                        <h3>{pageText.pr1h}</h3>
                        <p>{pageText.pr1p}</p>
                      </div>
                    </div>
                    <div className="principle">
                      <span className="no">02</span>
                      <div>
                        <h3>{pageText.pr2h}</h3>
                        <p>{pageText.pr2p}</p>
                      </div>
                    </div>
                    <div className="principle">
                      <span className="no">03</span>
                      <div>
                        <h3>{pageText.pr3h}</h3>
                        <p>{pageText.pr3p}</p>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </section>

            <section>
              <div className="wrap">
                <div className="blackband">
                  <span className="hand">{pageText.bbHand}</span>
                  <h2>{pageText.bbH2}</h2>
                  <div className="doom-pills" aria-hidden="true">
                    {pageText.dooms.map((doom) => (
                      <span key={doom}>{doom}</span>
                    ))}
                  </div>
                  <div className="swap">
                    <span className="hand">{pageText.bbSwap}</span>
                    <a className="btn" href="#feed">
                      <span>{pageText.bbCta}</span>
                      <span aria-hidden="true">↗</span>
                    </a>
                  </div>
                </div>
              </div>
            </section>

            <section id="faq">
              <div className="wrap">
                <div className="faq-grid">
                  <div>
                    <span
                      className="hand"
                      style={{ fontSize: 28, transform: "rotate(-2deg)", display: "inline-block" }}
                    >
                      {pageText.faqHand}
                    </span>
                    <h2 className="sec">{pageText.faqH2}</h2>
                    <p style={{ color: "var(--ink2)", fontSize: 16.5, maxWidth: "38ch" }}>
                      {pageText.faqP}
                    </p>
                  </div>
                  <div>
                    {pageText.faq.map(([question, answer], index) => (
                      <FaqItem
                        key={question}
                        question={question}
                        answer={answer}
                        linkBounty={
                          question === "What is this for?" ||
                          question === "Untuk apa halaman ini?"
                        }
                        open={openFaq === index}
                        onToggle={() => setOpenFaq(openFaq === index ? null : index)}
                      />
                    ))}
                  </div>
                </div>
              </div>
            </section>

            <section>
              <div className="wrap">
                <div className="cta">
                  <div>
                    <span className="hand">{pageText.ctaHand}</span>
                    <h2>{pageText.ctaH2}</h2>
                  </div>
                  <div>
                    <p>{ctaText(lang, liveTotalStories)}</p>
                    <a className="btn dark" href="#feed">
                      <span>{pageText.ctaBtn}</span>
                      <span aria-hidden="true">↑</span>
                    </a>
                  </div>
                </div>
              </div>
            </section>
          </main>

          <footer>
            <div className="wrap">
              <p className="foot-big">{pageText.footBig}</p>
              <div className="foot-note">
                <span>
                  {pageText.footNote1Pre}
                  <a
                    href="https://poidh.xyz/base/bounty/1627"
                    target="_blank"
                    rel="noreferrer"
                  >
                    poidh Base Bounty 1627
                  </a>
                  {pageText.footNote1Post}
                </span>
              </div>
            </div>
          </footer>
        </div>
      )}

      {page === "liked" && collectionPage("liked")}
      {page === "saved" && collectionPage("saved")}

      <nav className="bottom-nav" aria-label="Main">
        <button
          type="button"
          className={page === "home" ? "on" : ""}
          aria-current={page === "home" ? "page" : undefined}
          {...navPress("home", goHome)}
        >
          <Icon name="home" />
          {t.home}
        </button>
        <button
          type="button"
          className={page === "liked" ? "on" : ""}
          aria-current={page === "liked" ? "page" : undefined}
          {...navPress("liked", () => showPage("liked"))}
        >
          <span className="badge">
            <Icon name="heart" />
          </span>
          {t.likedTab}
        </button>
        <button
          type="button"
          className="plus"
          aria-label={t.add}
          {...navPress("create", () => openCreate("feed"))}
        >
          <Icon name="plus" />
        </button>
        <button
          type="button"
          className={page === "saved" ? "on" : ""}
          aria-current={page === "saved" ? "page" : undefined}
          {...navPress("saved", () => showPage("saved"))}
        >
          <span className="badge">
            <Icon name="bookmark" />
          </span>
          {t.savedTab}
        </button>
        <button type="button" {...navPress("info", openInfo)}>
          <Icon name="info" />
          {t.info}
        </button>
      </nav>

      <SheetDialog
        id="interest-dialog"
        open={interestOpen}
        onClose={() => setInterestOpen(false)}
        onCancel={() => setInterestOpen(false)}
        label={t.interestTitle}
        closeOnRelease
        nonModal
      >
        {interestOpen && (
          <div className="sheet interest-sheet">
            <div className="interest-head">
              <h3>♥ {t.interestTitle}</h3>
              <button
                type="button"
                className="interest-close"
                aria-label={t.interestClose}
                onClick={() => setInterestOpen(false)}
              >
                ×
              </button>
            </div>
            <div className="interest-scroll">
              <p>{t.interestIntro}</p>
              <p className="interest-rule">{t.interestRule}</p>
              <span className="label interest-label">
                {t.interestCatsLabel}
              </span>
              <div className="interest-chips" role="group" aria-label={t.interestCatsLabel}>
                {INTEREST_CATS.filter(
                  (cat) =>
                    cat !== "yours" ||
                    feedEntries.some((entry) => entry.cat === "yours"),
                ).map((cat) => {
                  const chosen = interests.cats.includes(cat);
                  const n = feedEntries.filter(
                    (entry) => entry.cat === cat,
                  ).length;
                  return (
                    <button
                      key={cat}
                      type="button"
                      className={chosen ? "interest-chip on" : "interest-chip"}
                      aria-pressed={chosen}
                      onClick={() => toggleInterestCat(cat)}
                    >
                      {t.cats[cat] ?? cat}
                      {chosen ? " ✓" : ""}
                      {(!data || n > 0) && (
                        <span className="n notranslate" translate="no">
                          {data ? n : "…"}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
              <span className="label interest-label">
                {t.interestCountriesLabel}
              </span>
              {interests.countries.length > 0 && (
                <div className="interest-chips interest-chosen-countries">
                  {interests.countries.map((country) => (
                    <button
                      key={country.key}
                      type="button"
                      className="interest-chip on"
                      aria-label={t.interestRemoveCountry(
                        lang === "id" ? country.id : country.en,
                      )}
                      onClick={() => removeInterestCountry(country.key)}
                    >
                      {lang === "id" ? country.id : country.en} ×
                    </button>
                  ))}
                </div>
              )}
              <label className="search interest-search">
                <svg
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.4"
                  strokeLinecap="round"
                  aria-hidden="true"
                >
                  <circle cx="11" cy="11" r="7" />
                  <path d="m20 20-3.8-3.8" />
                </svg>
                <input
                  type="search"
                  autoComplete="off"
                  placeholder={t.interestCountryPh}
                  aria-label={t.interestCountryPh}
                  value={interestQuery}
                  onFocus={(event) => {
                    // Bring the country search and its results into
                    // view inside the panel, so typing "indo" shows
                    // Indonesia at once instead of below the fold.
                    const input = event.currentTarget;
                    window.setTimeout(() => {
                      const scroller = input.closest(".interest-scroll");
                      const label = input.closest(".interest-search");
                      if (scroller instanceof HTMLElement && label instanceof HTMLElement) {
                        const delta =
                          label.getBoundingClientRect().top -
                          scroller.getBoundingClientRect().top -
                          10;
                        scroller.scrollTo({
                          top: Math.max(0, scroller.scrollTop + delta),
                          behavior: "smooth",
                        });
                      }
                    }, 60);
                  }}
                  onChange={(event) => setInterestQuery(event.target.value)}
                />
              </label>
              <div
                className="interest-country-list"
                role="group"
                aria-label={t.interestCountriesLabel}
              >
                {interestCountryResults.slice(0, 30).map((option) => {
                  const country = canonicalCountry(option);
                  const chosen = interests.countries.some((saved) =>
                    sameInterestCountry(saved, country),
                  );
                  const n = feedEntries.filter((entry) =>
                    matchesInterests(entry, {
                      cats: [],
                      countries: [country],
                    }),
                  ).length;
                  return (
                    <button
                      key={option.code}
                      type="button"
                      className={
                        chosen
                          ? "interest-country on"
                          : "interest-country"
                      }
                      aria-pressed={chosen}
                      onClick={() => toggleInterestCountry(option)}
                    >
                      <span>
                        {highlightInterestCountry(
                          lang === "id" ? option.id : option.en,
                        )}
                        {chosen ? " ✓" : ""}
                      </span>
                      {(!data || n > 0) && (
                        <span className="n notranslate" translate="no">
                          {data ? n : "…"}
                        </span>
                      )}
                    </button>
                  );
                })}
                {interestCountryResults.length === 0 && (
                  <p className="interest-none">{t.interestCountryNone}</p>
                )}
              </div>
              {data && interestChoiceHas && interestCount === 0 && (
                <p className="interest-none-match">{t.interestNoneMatch}</p>
              )}
              {interestChoiceHas && (
                <p className="interest-chosen-note">
                  {t.interestChosen(
                    interests.cats.length + interests.countries.length,
                  )}
                </p>
              )}
            </div>
            <div className="sheet-actions interest-actions">
              <button
                type="button"
                className="btn interest-see"
                disabled={!interestChoiceHas}
                onClick={seeInterestStories}
              >
                {data && interestCount > 0 ? (
                  <>
                    {lang === "id" ? "Lihat " : "See "}
                    <span className="notranslate" translate="no">
                      {interestCount}
                    </span>{" "}
                    {lang === "id"
                      ? "cerita untuk saya"
                      : interestCount === 1
                        ? "story for me"
                        : "stories for me"}
                  </>
                ) : (
                  t.interestSee(0)
                )}
              </button>
              <button
                type="button"
                className="btn ghost"
                disabled={!interestChoiceHas}
                onClick={clearInterests}
              >
                {t.interestClear}
              </button>
            </div>
          </div>
        )}
      </SheetDialog>

      <SheetDialog
        id="detail-dialog"
        open={detail !== null}
        onClose={closeDetail}
        onCancel={closeDetail}
        label={detail ? storyTitle(detail) : t.read}
        closeOnRelease
        nonModal
      >
        {detail && (
          <div
            className={`sheet detail-sheet${detailDragging ? " detail-dragging" : ""}`}
            ref={detailSheetRef}
          >
            <div
              className="grab detail-grab"
              aria-hidden="true"
              onPointerDown={onDetailGrabPointerDown}
              onPointerMove={onDetailGrabPointerMove}
              onPointerUp={(event) => onDetailGrabPointerEnd(false, event)}
              onPointerCancel={(event) => onDetailGrabPointerEnd(true, event)}
            />
            <div className="detail-scroll" tabIndex={0}>
              <span className="pchip">
                {t.cats[detail.cat] ?? detail.cat} · {countryLabel(detail)}
                {detail.originKind === "auto" ? ` · ${t.autoLabel}` : ""}
              </span>
              <h3>{storyTitle(detail)}</h3>
              <div className="detail-body">
                {storyBodyParagraphs(detail).map((paragraph, index) => (
                  <p key={`summary-${index}`}>{paragraph}</p>
                ))}
                {storyContext(detail).map((paragraph, index) => (
                  <p key={`context-${index}`}>{paragraph}</p>
                ))}
              </div>
              <p className="meta">
                {storyDate(detail)
                  ? `${t.newsLabel} ${storyDate(detail)} · ${storyPlace(detail)}`
                  : storyPlace(detail)}
                {postedDate(detail)
                  ? ` · ${t.postedLabel} ${postedDate(detail)}`
                  : ""}
                {` · ${authorLabel(detail)}`}
              </p>
            </div>
            <div className="sheet-actions detail-actions">
              {detail.sourceUrl && (
                <a
                  className="btn"
                  href={detail.sourceUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  {t.dlgSource} ↗
                </a>
              )}
              <button
                type="button"
                className="btn ghost"
                onClick={() =>
                  copyText(
                    storyShareUrl({
                      title: storyTitle(detail),
                      sharePath: detail.sharePath,
                      sourceUrl: detail.sourceUrl,
                      origin: window.location.origin,
                    }) || `${storyTitle(detail)} — ${storySummary(detail)}`,
                    t.copied,
                  )
                }
              >
                {t.dlgCopy}
              </button>
              <button
                type="button"
                className="btn ghost"
                {...navPress("detail-close", closeDetail)}
              >
                {t.dlgClose}
              </button>
            </div>
          </div>
        )}
      </SheetDialog>

      <SheetDialog
        id="share-dialog"
        open={shareStoryState !== null}
        onClose={animateShareClose}
        onCancel={animateShareClose}
        label={t.shareTitle}
      >
        {shareStoryState &&
          (() => {
            const story = shareStoryState;
            const text = storyTitle(story);
            const destinations = shareDestinations({
              title: text,
              sharePath: story.sharePath,
              sourceUrl: story.sourceUrl,
              origin: window.location.origin,
            });
            const options: {
              key: string;
              name: string;
              bg: string;
              href?: string;
            }[] = [
              {
                key: "facebook", name: "Facebook", bg: "#1877f2",
                href: destinations.facebook,
              },
              {
                key: "x", name: "X", bg: "#000",
                href: destinations.x,
              },
              { key: "instagram", name: "Instagram", bg: "linear-gradient(45deg,#f9ce34,#ee2a7b,#6228d7)" },
              {
                key: "farcaster", name: "Farcaster", bg: "#855dcd",
                href: destinations.farcaster,
              },
              { key: "copy", name: shareCopied ? t.copiedBtn : t.dlgCopy, bg: "#333" },
            ];
            return (
              <div
                className={`sheet share-sheet${shareExpanded ? " share-sheet-full" : ""}${
                  shareDragging ? " share-sheet-dragging" : ""
                }`}
                ref={shareSheetRef}
              >
                <div
                  className="grab share-grab"
                  role="button"
                  tabIndex={0}
                  aria-expanded={shareExpanded}
                  aria-label={t.shareHandle}
                  onPointerDown={onShareGrabPointerDown}
                  onPointerMove={onShareGrabPointerMove}
                  onPointerUp={(event) => onShareGrabPointerEnd(false, event)}
                  onPointerCancel={(event) => onShareGrabPointerEnd(true, event)}
                  onKeyDown={onShareGrabKeyDown}
                />
                <div className="share-sheet-content">
                <h3>{t.shareTitle}</h3>
                <p className="share-story">{text}</p>
                <div className="share-grid">
                  {options.map((option) => {
                    const inner = (
                      <>
                        <span className="share-ic" style={{ background: option.bg }}>
                          <ShareIcon name={option.key} />
                        </span>
                        <span>{option.name}</span>
                      </>
                    );
                    return option.href ? (
                      <a
                        key={option.key}
                        href={option.href}
                        target="_blank"
                        rel="noopener noreferrer"
                        onClick={() => {
                          recordReelShare(
                            option.key as "facebook" | "x" | "farcaster",
                          );
                          animateShareClose();
                        }}
                      >
                        {inner}
                      </a>
                    ) : (
                      <button
                        key={option.key}
                        type="button"
                        onClick={() => {
                          if (option.key === "copy") {
                            // Recorded only when the copy succeeds;
                            // a failed copy adds nothing.
                            copyText(destinations.copyText || `${text} — ${storySummary(story)}`, t.copied, () => {
                              setShareCopied(true);
                              recordReelShare("copy");
                            });
                          } else {
                            const openInstagram = () =>
                              window.open("https://www.instagram.com/", "_blank", "noopener");
                            if (navigator.clipboard?.writeText) {
                              navigator.clipboard
                                .writeText(destinations.instagramCopyText)
                                .then(
                                  () => {
                                    setShareNote(t.igCopied);
                                    recordReelShare("instagram");
                                  },
                                  () => {
                                    if (legacyCopy(destinations.instagramCopyText)) {
                                      setShareNote(t.igCopied);
                                      recordReelShare("instagram");
                                    } else {
                                      setShareNote(t.copyFailed);
                                    }
                                  },
                                );
                            } else if (legacyCopy(destinations.instagramCopyText)) {
                              setShareNote(t.igCopied);
                              recordReelShare("instagram");
                            } else {
                              setShareNote(t.copyFailed);
                            }
                            openInstagram();
                          }
                        }}
                      >
                        {inner}
                      </button>
                    );
                  })}
                </div>
                <p className="meta" role="status" style={{ margin: "14px 2px 0" }}>
                  {shareNote}
                </p>
                <div className="sheet-actions">
                  <button
                    type="button"
                    className="btn ghost"
                    onClick={animateShareClose}
                  >
                    {t.dlgClose}
                  </button>
                </div>
                </div>
              </div>
            );
          })()}
      </SheetDialog>

      <SheetDialog
        id="comment-dialog"
        open={commentStory !== null}
        onClose={() => setCommentStory(null)}
        label={t.cmtTitle}
      >
        {commentStory && (
          <div className="sheet comment-sheet" ref={commentSheetRef}>
            <div
              className="grab comment-grab"
              aria-hidden="true"
              onPointerDown={onCommentGrabPointerDown}
              onPointerMove={onCommentGrabPointerMove}
              onPointerUp={(event) => onCommentGrabPointerEnd(false, event)}
              onPointerCancel={(event) => onCommentGrabPointerEnd(true, event)}
            />
            <h3>{t.cmtTitle}</h3>
            <ul className="comment-list">
              {storyComments.map((comment) => {
                const author = commentAuthor(comment);
                return (
                  <li key={comment.id}>
                    <span className="avatar" aria-hidden="true">
                      {author.charAt(0)}
                    </span>
                    <span className="bubble">
                      <b>{author}</b>
                      {comment.body}
                      {comment.canDelete && (
                        <>
                          <br />
                          <button
                            type="button"
                            className="comment-delete"
                            disabled={deleteCommentMutation.isPending}
                            onClick={() => openCommentDelete("feed", comment)}
                          >
                            {t.cmtDelete}
                          </button>
                        </>
                      )}
                    </span>
                  </li>
                );
              })}
            </ul>
            {storyComments.length === 0 && <p className="comment-empty">{t.cmtEmpty}</p>}
            <form
              onSubmit={(event) => {
                event.preventDefault();
                const value = commentDraft.trim();
                if (!value || !canWrite) return;
                commentMutation.mutate({ storyKey: commentStory.key, body: value });
              }}
            >
              <div className="field">
                <label htmlFor="cmt-input">{t.cmtLabel}</label>
                <textarea
                  maxLength={500} required
                  id="cmt-input"
                  rows={2}
                  placeholder={t.cmtPh}
                  value={commentDraft}
                  onChange={(event) => setCommentDraft(event.target.value)}
                />
              </div>
              <div className="sheet-actions">
                <button type="submit" className="btn" disabled={!canWrite || commentMutation.isPending}>
                  {t.cmtSend}
                </button>
                <button
                  type="button"
                  className="btn ghost"
                  onClick={() => setCommentStory(null)}
                >
                  {t.dlgClose}
                </button>
              </div>
            </form>
          </div>
        )}
      </SheetDialog>

      <SheetDialog
        open={reelCommentOpen && legacyViewerStory !== undefined}
        onClose={() => setReelCommentOpen(false)}
        label={t.cmtTitle}
      >
        {(reelViewer || legacyViewerStory) &&
          (() => {
            // One panel for every reel item: a visitor reel's own
            // comments, or a pre-existing Indonesia/Bhutan list item's
            // reel comments (never the permanent feed card comments).
            const comments: (ReelComment | LegacyReelComment)[] = reelViewer
              ? reelComments
              : legacyReelComments;
            const deletePending = reelViewer
              ? deleteReelCommentMutation.isPending
              : deleteLegacyReelCommentMutation.isPending;
            const sendPending = reelViewer
              ? reelCommentMutation.isPending
              : legacyReelCommentMutation.isPending;
            return (
              <div className="sheet">
                <div className="grab" aria-hidden="true" />
                <h3>{t.cmtTitle}</h3>
                <ul className="comment-list">
                  {comments.map((comment) => {
                    const author = reelCommentAuthor(comment);
                    return (
                      <li key={comment.id}>
                        <span className="avatar" aria-hidden="true">
                          {author.charAt(0)}
                        </span>
                        <span className="bubble">
                          <b>{author}</b>
                          {comment.body}
                          {comment.canDelete && (
                            <>
                              <br />
                              <button
                                type="button"
                                className="comment-delete"
                                disabled={deletePending}
                                onClick={() =>
                                  openCommentDelete(
                                    reelViewer ? "reel" : "legacy",
                                    comment,
                                  )
                                }
                              >
                                {t.cmtDelete}
                              </button>
                            </>
                          )}
                        </span>
                      </li>
                    );
                  })}
                </ul>
                {comments.length === 0 && <p className="comment-empty">{t.cmtEmpty}</p>}
                <form
                  onSubmit={(event) => {
                    event.preventDefault();
                    const value = reelCommentDraft.trim();
                    if (!value || !canWrite) return;
                    if (reelViewer) {
                      reelCommentMutation.mutate({ reelId: reelViewer.id, body: value });
                    } else if (legacyViewerStory && reelViewerCountry) {
                      legacyReelCommentMutation.mutate({
                        countryKey: reelViewerCountry.key,
                        storyKey: legacyViewerStory.key,
                        body: value,
                      });
                    }
                  }}
                >
                  <div className="field">
                    <label htmlFor="reel-cmt-input">{t.cmtLabel}</label>
                    <textarea
                      maxLength={500} required
                      id="reel-cmt-input"
                      rows={2}
                      placeholder={t.cmtPh}
                      value={reelCommentDraft}
                      onChange={(event) => setReelCommentDraft(event.target.value)}
                    />
                  </div>
                  <div className="sheet-actions">
                    <button
                      type="submit"
                      className="btn"
                      disabled={!canWrite || sendPending}
                    >
                      {t.cmtSend}
                    </button>
                    <button
                      type="button"
                      className="btn ghost"
                      onClick={() => setReelCommentOpen(false)}
                    >
                      {t.dlgClose}
                    </button>
                  </div>
                </form>
              </div>
            );
          })()}
      </SheetDialog>

      <SheetDialog
        id="story-dialog"
        open={storyOpen}
        onClose={closeStoryComposer}
        onCancel={closeStoryComposer}
        label={t.createReelTitle}
        closeOnRelease
        nonModal
      >
        <div className="sheet story-sheet">
          <input
            ref={storyCameraRef}
            type="file"
            accept="image/*"
            capture="environment"
            hidden
            aria-label={t.storyTakePhoto}
            onChange={(event) => void onStoryPhotoPicked(event)}
          />
          <input
            ref={storyGalleryRef}
            type="file"
            accept="image/*"
            hidden
            aria-label={t.storyPickPhoto}
            onChange={(event) => void onStoryPhotoPicked(event)}
          />
          <div className="story-head">
            <h3>{t.createReelTitle}</h3>
            <button
              type="button"
              className="story-close"
              aria-label={t.dlgClose}
              onClick={closeStoryComposer}
            >
              <span aria-hidden="true">×</span>
            </button>
          </div>
          <div className="story-scroll">
            {storyStep === "pick" && (
              <div className="story-pick">
                <p>{t.storyPickText}</p>
                <button
                  type="button"
                  className="btn story-pick-btn"
                  onClick={() => storyCameraRef.current?.click()}
                >
                  📷 {t.storyTakePhoto}
                </button>
                <button
                  type="button"
                  className="btn ghost story-pick-btn"
                  onClick={() => storyGalleryRef.current?.click()}
                >
                  🖼️ {t.storyPickPhoto}
                </button>
                <button
                  type="button"
                  className="btn ghost story-pick-btn"
                  onClick={() => {
                    setFormPhoto(null);
                    setStoryTextOnly(true);
                    setStoryError("");
                    setStoryStep("preview");
                  }}
                >
                  ✍️ {t.storyWriteOnly}
                </button>
                {storyError && (
                  <div className="create-error" role="alert">
                    <b>{t.createReelFailedTitle}</b>
                    <span>{createErrorReason(storyError, lang)}</span>
                  </div>
                )}
              </div>
            )}
            {storyStep === "preview" && (formPhoto || storyTextOnly) && (
              <div className="story-preview-wrap">
                {formPhoto ? (
                <div className="story-photo-full">
                  <img src={formPhoto.preview} alt="" />
                  <div className="story-photo-actions">
                    <button
                      type="button"
                      onClick={() => storyCameraRef.current?.click()}
                    >
                      📷 {t.storyTakePhoto}
                    </button>
                    <button
                      type="button"
                      onClick={() => storyGalleryRef.current?.click()}
                    >
                      {t.storyChangePhoto}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setFormPhoto(null);
                        setStoryTextOnly(true);
                      }}
                    >
                      ✍️ {t.storyWriteOnly}
                    </button>
                  </div>
                </div>
                ) : (
                  <div className={`story-text-full story-bg-${storyBg}`}>
                    <div className="story-text-words">
                      {(formTitle.trim() ||
                        t.storyChips.find((c) => c.key === storyIntent)?.label) && (
                        <p className="story-text-title">
                          {formTitle.trim() ||
                            t.storyChips.find((c) => c.key === storyIntent)?.label}
                        </p>
                      )}
                      {formBody.trim() && (
                        <p className="story-text-body">{formBody.trim()}</p>
                      )}
                      {!formTitle.trim() && !formBody.trim() && !storyIntent && (
                        <p className="story-text-hint">{t.storyTextPreviewHint}</p>
                      )}
                    </div>
                    <div className="story-bg-row" role="group" aria-label={t.storyBgLabel}>
                      {(
                        [
                          ["green", "Hijau / Green"],
                          ["blue", "Biru / Blue"],
                          ["yellow", "Kuning / Yellow"],
                          ["pink", "Merah muda / Pink"],
                          ["purple", "Ungu / Purple"],
                          ["cream", "Krem / Cream"],
                        ] as const
                      ).map(([key, label]) => (
                        <button
                          key={key}
                          type="button"
                          className={`story-bg-chip story-bg-${key}${
                            storyBg === key ? " selected" : ""
                          }`}
                          aria-label={label}
                          aria-pressed={storyBg === key}
                          onClick={() => setStoryBg(key)}
                        />
                      ))}
                      <button
                        type="button"
                        className="story-add-photo"
                        onClick={() => storyGalleryRef.current?.click()}
                      >
                        🖼️ {t.storyAddPhoto}
                      </button>
                    </div>
                  </div>
                )}
                <div className="field story-caption-field">
                  <input
                    ref={storyTitleRef}
                    className="story-title-input"
                    type="text"
                    maxLength={110}
                    placeholder={t.storyTitlePh}
                    aria-label={t.storyTitlePh}
                    value={formTitle}
                    onFocus={() => setStoryFieldFocus("title")}
                    onChange={(event) => setFormTitle(event.target.value)}
                  />
                  <div className="story-caption-row">
                    <textarea
                      ref={storyCaptionRef}
                      rows={1}
                      maxLength={320}
                      placeholder={t.storyCaptionPh}
                      aria-label={t.storyCaptionPh}
                      value={formBody}
                      onFocus={() => setStoryFieldFocus("caption")}
                      onChange={(event) => setFormBody(event.target.value)}
                    />
                    <button
                      type="button"
                      className="story-emoji-btn"
                      aria-label={t.storyEmojiLabel}
                      aria-expanded={storyEmojiOpen}
                      onClick={() => setStoryEmojiOpen((open) => !open)}
                    >
                      😊
                    </button>
                  </div>
                  {storyEmojiOpen && (
                    <div className="story-emoji-row" role="group" aria-label={t.storyEmojiLabel}>
                      {["😊", "🌱", "❤️", "🎉", "🙏", "🌈", "☀️", "🐾", "🌊", "🏡", "🤝", "✨"].map(
                        (emoji) => (
                          <button
                            key={emoji}
                            type="button"
                            aria-label={emoji}
                            onClick={() => insertStoryEmoji(emoji)}
                          >
                            {emoji}
                          </button>
                        ),
                      )}
                    </div>
                  )}
                  <p className="field-hint">{t.storyCaptionCount(formBody.length)}</p>
                  <div className="story-chip-row">
                    {t.storyChips
                      .filter(
                        (chip, index) =>
                          index < 6 || storyChipsOpen || chip.key === storyIntent,
                      )
                      .map((chip) => (
                      <button
                        key={chip.key}
                        type="button"
                        className={
                          storyIntent === chip.key
                            ? "story-chip selected"
                            : "story-chip"
                        }
                        aria-pressed={storyIntent === chip.key}
                        onClick={() =>
                          setStoryIntent(
                            storyIntent === chip.key ? null : chip.key,
                          )
                        }
                      >
                          {chip.label}
                        </button>
                      ))}
                    <button
                      type="button"
                      className="story-chip story-chip-more"
                      aria-expanded={storyChipsOpen}
                      onClick={() => setStoryChipsOpen((open) => !open)}
                    >
                      {storyChipsOpen ? t.storyFewerChips : t.storyMoreChips}
                    </button>
                  </div>
                </div>
                <div className="field create-field-place">
                  <button
                    type="button"
                    className="story-country-chip"
                    aria-expanded={storyCountryOpen}
                    aria-label={`${t.storyCountryLabel}: ${
                      createCountry
                        ? lang === "id"
                          ? createCountry.id
                          : createCountry.en
                        : t.storyChooseCountry
                    }`}
                    onClick={() => setStoryCountryOpen((open) => !open)}
                  >
                    {createCountry
                      ? `${flagEmoji(createCountry.code)} ${
                          lang === "id" ? createCountry.id : createCountry.en
                        }`
                      : `🌍 ${t.storyChooseCountry}`}
                    <span aria-hidden="true"> ▾</span>
                  </button>
                  {storyCountryOpen && (
                    <div className="story-country-panel">
                      <div className="story-country-search-row">
                        <input
                          ref={storyPlaceRef}
                          type="search"
                          autoFocus
                          autoComplete="off"
                          spellCheck={false}
                          placeholder={t.storySearchCountry}
                          aria-label={t.storySearchCountry}
                          value={storyCountryQuery}
                          onChange={(event) =>
                            setStoryCountryQuery(event.target.value)
                          }
                        />
                        <button
                          type="button"
                          className="story-country-cancel"
                          aria-label={t.dlgClose}
                          onClick={() => {
                            setStoryCountryOpen(false);
                            setStoryCountryQuery("");
                          }}
                        >
                          <span aria-hidden="true">×</span>
                        </button>
                      </div>
                      {!storyCountryQuery.trim() && (
                        <p className="story-country-nearby">{t.storyCountryNearby}</p>
                      )}
                      {storyCountryResults.length === 0 ? (
                        <div className="story-country-empty-wrap">
                          <p className="story-country-empty">{t.storyCountryEmpty}</p>
                          <button
                            type="button"
                            className="story-country-clear"
                            onClick={() => {
                              setStoryCountryQuery("");
                              storyPlaceRef.current?.focus();
                            }}
                          >
                            {t.storyCountryClear}
                          </button>
                        </div>
                      ) : (
                        <ul className="story-country-list">
                          {storyCountryResults.map((c) => (
                            <li key={c.code}>
                              <button
                                type="button"
                                className={
                                  createCountry?.code === c.code
                                    ? "story-country-option selected"
                                    : "story-country-option"
                                }
                                aria-pressed={createCountry?.code === c.code}
                                onClick={() => pickStoryCountry(c)}
                              >
                                <span className="story-country-flag" aria-hidden="true">
                                  {flagEmoji(c.code)}
                                </span>
                                <span>
                                  {highlightCountryName(lang === "id" ? c.id : c.en)}
                                </span>
                                <span className="story-country-other">
                                  {highlightCountryName(lang === "id" ? c.en : c.id)}
                                </span>
                              </button>
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  )}
                  {storyAttempted && !createCountry && (
                    <p className="field-error" role="alert">
                      {t.storyCountryRequired}
                    </p>
                  )}
                </div>
                {!storySourceOpen && !formSource.trim() ? (
                  <button
                    type="button"
                    className="story-add-source"
                    onClick={() => setStorySourceOpen(true)}
                  >
                    {t.storyAddSource}
                  </button>
                ) : (
                  <div className="field">
                    <label htmlFor="story-input-source">{t.storySourceLabel}</label>
                    <input
                      maxLength={500}
                      id="story-input-source"
                      type="url"
                      inputMode="url"
                      autoComplete="url"
                      spellCheck={false}
                      placeholder={t.storySourcePh}
                      value={formSource}
                      onChange={(event) => setFormSource(event.target.value)}
                    />
                    <p className="field-hint">{t.storySourceHint}</p>
                  </div>
                )}
                {storyError && (
                  <div className="create-error" role="alert">
                    <b>{t.createReelFailedTitle}</b>
                    <span>{createErrorReason(storyError, lang)}</span>
                    {formSource.trim() && (
                      <button
                        type="button"
                        className="story-clear-source"
                        onClick={() => {
                          setFormSource("");
                          setStoryError("");
                        }}
                      >
                        {t.storyClearSource}
                      </button>
                    )}
                  </div>
                )}
                <div className="sheet-actions story-actions">
                  <button
                    type="button"
                    className={
                      createReelMutation.isPending || photoMatching
                        ? "btn is-loading"
                        : "btn"
                    }
                    disabled={createReelMutation.isPending || photoMatching}
                    aria-busy={
                      createReelMutation.isPending || photoMatching || undefined
                    }
                    onClick={() => void submitStory()}
                  >
                    {createReelMutation.isPending || photoMatching ? (
                      <>
                        <span className="btn-spinner" aria-hidden="true" />
                        {t.storyChecking}
                      </>
                    ) : (
                      t.storyShare24
                    )}
                  </button>
                  <button
                    type="button"
                    className="btn ghost"
                    onClick={closeStoryComposer}
                  >
                    {t.dlgClose}
                  </button>
                </div>
              </div>
            )}
            {storyStep === "done" && storyDone && (
              <div className="story-done">
                <p className="story-done-title">
                  {(() => {
                    const expires = new Date(storyDone.expiresAt);
                    const time = new Intl.DateTimeFormat(
                      lang === "id" ? "id-ID" : "en-GB",
                      { hour: "2-digit", minute: "2-digit", hour12: false },
                    )
                      .format(expires)
                      .replace(":", lang === "id" ? "." : ":");
                    const date = new Intl.DateTimeFormat(
                      lang === "id" ? "id-ID" : "en-GB",
                      { day: "numeric", month: "short" },
                    ).format(expires);
                    return t.storyLiveTitle(time, date);
                  })()}
                </p>
                <p>{t.storyLiveText}</p>
                <p className="story-done-label">
                  {storyDone.sourceChecked
                    ? t.storySourceCheckedLabel
                    : t.storyNoSourceLabel}
                </p>
                <div className="sheet-actions story-actions">
                  <button
                    type="button"
                    className="btn"
                    onClick={() => {
                      const countryKey = storyDone.countryKey;
                      setStoryOpen(false);
                      void invalidateReels().then(() => {
                        setReelViewerState({ countryKey, index: 0 });
                      });
                    }}
                  >
                    {t.storyView}
                  </button>
                  <button
                    type="button"
                    className="btn ghost"
                    onClick={() => setStoryOpen(false)}
                  >
                    {t.dlgClose}
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      </SheetDialog>

      <SheetDialog
        id="create-dialog"
        open={createOpen}
        onClose={animateCreateClose}
        onCancel={animateCreateClose}
        label={createKind === "feed" ? t.createFeedTitle : t.createReelTitle}
      >
        <form className="sheet create-sheet" ref={createSheetRef} onSubmit={submitPost} noValidate>
          <div className="create-scroll" ref={createScrollRef}>
          <div
            className="grab create-grab"
            role="button"
            tabIndex={0}
            aria-expanded="false"
            aria-label={t.createHandle}
            onPointerDown={onGrabPointerDown}
            onPointerMove={onGrabPointerMove}
            onPointerUp={onGrabPointerUp}
            onPointerCancel={onGrabPointerUp}
          />
          <h3>{createKind === "feed" ? t.createFeedTitle : t.createReelTitle}</h3>
          <p>{createKind === "feed" ? t.createFeedText : t.createReelText}</p>
          {/* Permanent feed body: 20,000 characters. 24-hour story body: 320. */}
          <div className="field">
            <label htmlFor="create-input-title">{t.createTitleLabel}</label>
            <input
              maxLength={110} required
              id="create-input-title"
              ref={titleInputRef}
              type="text"
              placeholder={t.createTitlePh}
              aria-invalid={showTitleError ? true : undefined}
              aria-describedby={showTitleError ? "create-title-error" : undefined}
              value={formTitle}
              onChange={(event) => setFormTitle(event.target.value)}
            />
            {showTitleError && (
              <p className="field-error" id="create-title-error" role="alert">
                {t.createTitleRequired}
              </p>
            )}
          </div>
          <div className="field create-field-place">
            <label htmlFor="create-input-place">{t.createPlaceLabel}</label>
            <div className="place-wrap">
              <input
                maxLength={60} required
                id="create-input-place"
                ref={placeInputRef}
                type="text"
                autoComplete="off"
                spellCheck={false}
                role="combobox"
                aria-autocomplete="list"
                aria-invalid={showPlaceError ? true : undefined}
                aria-describedby={showPlaceError ? "create-place-error" : undefined}
                aria-expanded={placeListOpen}
                aria-controls="create-place-list"
                aria-activedescendant={
                  placeListOpen && placeActive >= 0
                    ? `create-place-opt-${placeActive}`
                    : undefined
                }
                placeholder={t.createPlacePh}
                value={formPlace}
                onChange={(event) => {
                  setFormPlace(event.target.value);
                  setSelectedCountry(null);
                  refreshPlaceMatches(event.target.value);
                }}
                onFocus={() => {
                  if (placeSegment(formPlace).term) refreshPlaceMatches(formPlace);
                }}
                onBlur={() => {
                  window.setTimeout(() => setPlaceListOpen(false), 120);
                }}
                onKeyDown={onPlaceKeyDown}
              />
              {placeListOpen && (
                <ul
                  className="place-list"
                  id="create-place-list"
                  role="listbox"
                  aria-label={t.createPlaceListLabel}
                >
                  {placeMatches.length === 0 ? (
                    <li className="place-empty">{t.createPlaceNone}</li>
                  ) : (
                    placeMatches.map((c, i) => {
                      const name = lang === "id" ? c.id : c.en;
                      const q = normName(placeSegment(formPlace).term);
                      const at = normName(name).indexOf(q);
                      return (
                        <li
                          key={c.code}
                          className={i === placeActive ? "place-option active" : "place-option"}
                          role="option"
                          id={`create-place-opt-${i}`}
                          aria-selected={i === placeActive}
                          onPointerDown={(event) => {
                            event.preventDefault();
                            pickPlace(i);
                          }}
                        >
                          {at === -1 ? (
                            name
                          ) : (
                            <>
                              {name.slice(0, at)}
                              <b>{name.slice(at, at + q.length)}</b>
                              {name.slice(at + q.length)}
                            </>
                          )}
                        </li>
                      );
                    })
                  )}
                </ul>
              )}
            </div>
            {showPlaceError && (
              <p className="field-error" id="create-place-error" role="alert">
                {placeMissing ? t.createPlaceRequired : t.createPlaceNeed}
              </p>
            )}
          </div>
          <div className="field">
            <label htmlFor="create-input-body">{t.createBodyLabel}</label>
            <textarea
              required
              id="create-input-body"
              ref={bodyInputRef}
              placeholder={createKind === "feed" ? t.createBodyPhFeed : t.createBodyPhReel}
              aria-invalid={showBodyError ? true : undefined}
              aria-describedby={showBodyError ? "create-body-error" : undefined}
              value={formBody}
              onChange={(event) => setFormBody(event.target.value)}
            />
            <p className="field-hint">{createKind === "feed" ? t.createBodyHintFeed : t.createBodyHintReel}</p>
            {showBodyError && (
              <p className="field-error" id="create-body-error" role="alert">
                {bodyTooLong
                  ? createKind === "feed"
                    ? t.createBodyTooLongFeed
                    : t.createBodyTooLongReel
                  : t.createBodyRequired}
              </p>
            )}
          </div>
          <div className="field">
            <label htmlFor="create-input-photo">{t.createPhotoLabel}</label>
            <div style={{ position: "relative" }}>
            <label
              className={showPhotoError ? "photo-pick is-invalid" : "photo-pick"}
              ref={photoPickRef}
              style={{
                display: "flex",
                flexDirection: "column",
                alignItems: "center",
                gap: 6,
                // Symmetric side padding (Muiz, 25 Dec 2026: the photo
                // box text looked untidy). The old 56px right padding
                // pushed the centred text left of the box centre; equal
                // padding keeps icon, title, and rule truly centred
                // while still clearing the smaller exclamation button.
                padding: "16px 44px",
                textAlign: "center",
              }}
            >
              <input
                id="create-input-photo"
                ref={photoInputRef}
                type="file"
                accept="image/*"
                required
                aria-invalid={showPhotoError ? true : undefined}
                aria-describedby={showPhotoError ? "create-photo-error" : undefined}
                onChange={(event) => void onPhotoPicked(event)}
              />
              <span
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  gap: 8,
                  lineHeight: 1.25,
                }}
              >
                <svg
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <rect x="3" y="5" width="18" height="15" rx="3" />
                  <circle cx="8.5" cy="10" r="1.6" />
                  <path d="m5 19 5-5 3.5 3.5L17 14l2 2.5" />
                </svg>
                <span>{formPhoto ? t.createPhotoChange : t.createPhotoBtn}</span>
              </span>
              <span
                style={{
                  display: "block",
                  maxWidth: 330,
                  fontSize: 12.5,
                  fontWeight: 600,
                  lineHeight: 1.45,
                  color: "var(--muted)",
                  textWrap: "balance",
                }}
              >
                {t.photoRuleShort}
              </span>
            </label>
            <button
              type="button"
              aria-label={t.photoRuleInfoLabel}
              aria-expanded={photoRuleOpen}
              onClick={() => setPhotoRuleOpen((open) => !open)}
              style={{
                // 44px touch target, 30px visible circle (Muiz,
                // 25 Dec 2026: the exclamation circle was too big).
                // The button itself is transparent; the small white
                // circle inside is what the eye sees, tucked into the
                // corner with balanced edge distance.
                position: "absolute",
                top: 3,
                right: 3,
                width: 44,
                height: 44,
                borderRadius: "50%",
                border: 0,
                background: "transparent",
                color: "#000",
                cursor: "pointer",
                display: "grid",
                placeItems: "center",
                padding: 0,
                touchAction: "manipulation",
                WebkitTapHighlightColor: "transparent",
              }}
            >
              <span
                aria-hidden="true"
                style={{
                  width: 30,
                  height: 30,
                  borderRadius: "50%",
                  border: "1.5px solid #000",
                  background: "#fff",
                  fontSize: 16,
                  fontWeight: 800,
                  lineHeight: 1,
                  display: "grid",
                  placeItems: "center",
                  pointerEvents: "none",
                }}
              >
                !
              </span>
            </button>
            </div>
            {photoRuleOpen && (
              <div
                role="note"
                style={{
                  position: "relative",
                  marginTop: 10,
                  background: "#fff",
                  border: "1.5px solid #000",
                  borderRadius: 16,
                  padding: "14px 52px 14px 16px",
                  fontSize: 14,
                  lineHeight: 1.55,
                }}
              >
                <p style={{ margin: 0 }}>{t.photoRuleFull}</p>
                <button
                  type="button"
                  aria-label={t.photoRuleClose}
                  onClick={() => setPhotoRuleOpen(false)}
                  style={{
                    position: "absolute",
                    top: 6,
                    right: 6,
                    width: 44,
                    height: 44,
                    borderRadius: "50%",
                    border: "1.5px solid #000",
                    background: "#fff",
                    color: "#000",
                    fontSize: 20,
                    fontWeight: 700,
                    lineHeight: 1,
                    cursor: "pointer",
                    display: "grid",
                    placeItems: "center",
                    padding: 0,
                  }}
                >
                  ×
                </button>
              </div>
            )}
            {formPhoto && (
              <div className="photo-preview">
                <img src={formPhoto.preview} alt="" />
                <div className="photo-preview-actions">
                  <button type="button" onClick={() => setFormPhoto(null)}>
                    {t.createPhotoRemove}
                  </button>
                </div>
              </div>
            )}
            {showPhotoError && (
              <p className="field-error" id="create-photo-error" role="alert">
                {t.createPhotoRequired}
              </p>
            )}
            <p className="field-hint">{createKind === "feed" ? t.createPhotoHintFeed : t.createPhotoHintReel}</p>
          </div>
          <div className="field">
            <label htmlFor="create-input-source">{t.createSourceLabel}</label>
            <input
              maxLength={500} required
              id="create-input-source"
              ref={sourceInputRef}
              type="url"
              inputMode="url"
              autoComplete="url"
              spellCheck={false}
              placeholder={t.createSourcePh}
              aria-invalid={showSourceError ? true : undefined}
              aria-describedby={showSourceError ? "create-source-error" : undefined}
              value={formSource}
              onChange={(event) => setFormSource(event.target.value)}
              onBlur={() => setSourceErrorShown(sourceInvalid)}
            />
            {showSourceError && (
              <p className="field-error" id="create-source-error" role="alert">
                {sourceMissing ? t.createSourceRequired : t.createSourceBad}
              </p>
            )}
          </div>
          {createError && (
            <div className="create-error" role="alert" ref={createErrorRef}>
              <b>{createKind === "feed" ? t.createFeedFailedTitle : t.createReelFailedTitle}</b>
              <span>{createErrorReason(createError, lang)}</span>
            </div>
          )}
          <div className="sheet-actions">
            <button
              type="submit"
              className={createPending ? "btn is-loading" : "btn"}
              disabled={createPending}
              aria-busy={createPending || undefined}
            >
              {createPending ? (
                <>
                  <span className="btn-spinner" aria-hidden="true" />
                  {t.createSending}
                </>
              ) : createKind === "feed" ? (
                t.createFeedSend
              ) : (
                t.createReelSend
              )}
            </button>
            <button
              type="button"
              className="btn ghost"
              onClick={() => animateCreateClose()}
            >
              {t.dlgClose}
            </button>
          </div>
          </div>
        </form>
      </SheetDialog>

      <SheetDialog
        id="info-dialog"
        open={infoOpen}
        onClose={closeInfoInstant}
        onCancel={closeInfoInstant}
        label={t.infoTitle}
        closeOnRelease
        nonModal
      >
        <div className="sheet info-sheet" ref={infoSheetRef}>
          <div className="info-header">
            <h3>{t.infoTitle}</h3>
            <button
              type="button"
              className="info-close-x"
              aria-label={t.infoCloseLabel}
              {...navPress("info-close-x", closeInfoInstant)}
            >
              <span aria-hidden="true">×</span>
            </button>
          </div>
          <div className="info-scroll" ref={infoScrollRef}>
          <p>{t.infoText(totalStories, visitorPostCount, autoPostCount)}</p>
          <div className="counts">
            {t.countLabels.map((label, i) => (
              <div key={label}>
                <span
                  className="count-live"
                  role="status"
                  aria-label={`${label}: LIVE`}
                >
                  <i className="count-live-dot" aria-hidden="true" />
                  {t.countLive}
                </span>
                <b>
                  {[totalStories, countries.length, visitorPostCount, autoPostCount, CURATED.length][i]}
                </b>
                <span>{label}</span>
                <small className="count-note">{t.countNotes[i]}</small>
              </div>
            ))}
          </div>
          <p className="info-origin">{t.infoOriginText}</p>
          <p style={{ marginTop: 16 }}>
            <b style={{ color: "var(--ink)" }}>{t.infoRuleGood}</b> {t.infoRuleGoodText}
          </p>
          <p>
            <b style={{ color: "var(--ink)" }}>{t.infoRuleCountry}</b> {t.infoRuleCountryText}
          </p>
          <p>
            <b style={{ color: "var(--ink)" }}>{t.infoRuleReview}</b> {t.infoRuleReviewText}
          </p>
          <p>
            <b style={{ color: "var(--ink)" }}>{t.infoRuleDiscovery}</b> {t.infoRuleDiscoveryText}
          </p>
          <p>
            <b style={{ color: "var(--ink)" }}>{t.infoRuleReels}</b> {t.infoRuleReelsText}
          </p>
          <p className="meta" style={{ marginTop: 16 }}>
            {t.sourcesLabel(totalStories)}
          </p>
          <ul className="src-list">
            {feedEntries.map((entry) => {
              const loaded = storyByKey.get(entry.key);
              const name =
                entry.kind === "curated"
                  ? entry.sourceName
                  : loaded
                    ? authorLabel(loaded)
                    : entry.sourceName || t.visitor;
              const title = lang === "id" ? entry.titleId : entry.titleEn;
              return (
                <li key={entry.key}>
                  {entry.sourceUrl ? (
                    <a href={entry.sourceUrl} target="_blank" rel="noopener noreferrer">
                      <span>{title}</span>
                      <span className="src-name">{name} ↗</span>
                    </a>
                  ) : (
                    <div className="src-row">
                      <span>{title}</span>
                      <span className="src-name">{name}</span>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
          <div className="sheet-actions">
            <button
              type="button"
              className="btn"
              {...navPress("info-close", closeInfoInstant)}
            >
              {t.infoClose}
            </button>
          </div>
          </div>
        </div>
      </SheetDialog>

      {legacyViewerStory && reelViewerCountry && (
        <div
          className="viewer open reel-viewer"
          role="dialog"
          aria-modal="true"
          aria-label={storyTitle(legacyViewerStory)}
        >
          <div
            className={`viewer-card reel-card reel-full ${
              legacyViewerStory.photoUrl ? "reel-has-photo" : ""
            }`}
            style={
              {
                "--c": legacyViewerStory.color,
                backgroundColor: legacyViewerStory.photoUrl
                  ? undefined
                  : legacyViewerStory.color,
              } as CSSProperties
            }
          >
            {legacyViewerStory.photoUrl && (
              <>
                <img
                  className="reel-img reel-full-img"
                  src={legacyViewerStory.photoUrl}
                  alt={storyTitle(legacyViewerStory)}
                />
                <div className="viewer-shade reel-full-shade" aria-hidden="true" />
              </>
            )}
            <div className="reel-photo reel-stage">
              <div className="segments">
                {reelSequence.map((item, i) => (
                  <i
                    key={item.kind === "reel" ? `reel-${item.reel.id}` : item.story.key}
                    className={i === reelViewerIndex ? "on" : ""}
                  >
                    <b style={{ width: i <= reelViewerIndex ? "100%" : "0%" }} />
                  </i>
                ))}
              </div>
              <div className="viewer-head">
                <span className="avatar" aria-hidden="true">
                  {authorLabel(legacyViewerStory).charAt(0)}
                </span>
                <div className="who">
                  <div className="name-row">
                    <span className="name">{authorLabel(legacyViewerStory)}</span>
                    <span className="cat-label">
                      {t.cats[legacyViewerStory.cat] ?? legacyViewerStory.cat}
                    </span>
                  </div>
                  {/* Inside the reel viewer every item shows its own
                      remaining time: a legacy Indonesia/Bhutan item
                      shows its list's countdown (those lists started
                      together, so they end together), while a visitor
                      reel shows the countdown from its own creation.
                      The same story in the permanent home feed carries
                      no countdown. */}
                  <div className="meta">
                    {lang === "id" ? reelViewerCountry.id : reelViewerCountry.en}
                    {reelViewerCountry.legacyExpiresAt !== null &&
                      ` · ${remainingLabel(reelViewerCountry.legacyExpiresAt)}`}
                  </div>
                </div>
                {legacyViewerStory.kind === "post" &&
                  legacyViewerStory.canDelete &&
                  legacyViewerStory.postId !== null && (
                    <button
                      type="button"
                      className="viewer-delete"
                      aria-label={t.deletePost}
                      title={t.deletePost}
                      disabled={deletePostMutation.isPending}
                      onClick={() => openDelete(legacyViewerStory)}
                    >
                      <Icon name="trash" />
                    </button>
                  )}
                <button
                  type="button"
                  className="viewer-close"
                  aria-label={t.dlgClose}
                  onClick={() => setReelViewerState(null)}
                >
                  <svg
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2.6"
                    strokeLinecap="round"
                    aria-hidden="true"
                  >
                    <path d="M6 6l12 12M18 6L6 18" />
                  </svg>
                </button>
              </div>
              <div className="reel-stage-spacer" aria-hidden="true" />
              <button
                type="button"
                className="tap-zone prev"
                aria-label={t.prevReel}
                disabled={reelViewerIndex <= 0}
                onClick={() => reelViewerGo(-1)}
              />
              <button
                type="button"
                className="tap-zone next"
                aria-label={t.nextReel}
                onClick={() => reelViewerGo(1)}
              />
            </div>
            <div className="viewer-caption reel-caption reel-caption-full">
              <div className="reel-caption-scroll">
              {legacyViewerStory.photoUrl && (
                <p className="viewer-credit">
                  {legacyViewerStory.kind === "post"
                    ? isMine(legacyViewerStory)
                      ? t.yourPhoto
                      : t.visitorPhoto
                    : `${t.photo}: ${legacyViewerStory.photoCredit}`}
                </p>
              )}
              <h3>{storyTitle(legacyViewerStory)}</h3>
              {legacyViewerStory.kind === "post" ? (
                (() => {
                  const own = visitorHashtags(storySummary(legacyViewerStory));
                  return (
                    <>
                      {own.cleaned && <p className="reel-desc">{linkedDescription(own.cleaned)}</p>}
                      {own.tags.length > 0 && (
                        <div className="tags reel-tags">
                          {own.tags.map((tag) => (
                            <span className="tag" key={tag.toLowerCase()}>
                              #{tag}
                            </span>
                          ))}
                        </div>
                      )}
                    </>
                  );
                })()
              ) : (
                <p className="reel-desc">{linkedDescription(storySummary(legacyViewerStory))}</p>
              )}
              <p className="reel-meta">
                {storyDate(legacyViewerStory)}
                {placeWithoutCountry(
                  storyPlace(legacyViewerStory),
                  lang === "id" ? reelViewerCountry.id : reelViewerCountry.en,
                )
                  ? ` · ${placeWithoutCountry(
                      storyPlace(legacyViewerStory),
                      lang === "id"
                        ? reelViewerCountry.id
                        : reelViewerCountry.en,
                    )}`
                  : ""}
              </p>
              </div>
              <div className="viewer-actions reel-actions">
                {legacyViewerStory.sourceUrl ? (
                  <a
                    className="btn"
                    href={legacyViewerStory.sourceUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    {t.source} ↗
                  </a>
                ) : (
                  <button
                    type="button"
                    className="btn"
                    onClick={() => setReelViewerState(null)}
                  >
                    {t.dlgClose}
                  </button>
                )}
                <button
                  type="button"
                  className={
                    (data?.myLikes ?? []).includes(legacyViewerStory.key)
                      ? "viewer-like liked"
                      : "viewer-like"
                  }
                  aria-label={`${t.like}: ${data?.likeCounts[legacyViewerStory.key] ?? 0}`}
                  aria-pressed={(data?.myLikes ?? []).includes(legacyViewerStory.key)}
                  disabled={!canWrite || likeMutation.isPending}
                  onClick={() => likeMutation.mutate(legacyViewerStory.key)}
                >
                  <Icon name="heart" />
                  <span>{data?.likeCounts[legacyViewerStory.key] ?? 0}</span>
                </button>
              </div>
              <div className="reel-action-row">
                <button
                  type="button"
                  aria-label={`${t.comment}: ${legacyReelComments.length}`}
                  onClick={() => setReelCommentOpen(true)}
                >
                  <Icon name="comment" />
                  {t.comment} {legacyReelComments.length}
                </button>
                <button
                  type="button"
                  aria-label={t.share}
                  onClick={() => openShare(legacyViewerStory)}
                >
                  <Icon name="share" />
                  {t.share}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {reelViewer &&
        (() => {
          // Muiz, 26 Dec 2026, from his own test screenshot: no black
          // panel under the story. The chosen colour (or the photo)
          // fills the whole viewer and every word sits on that same
          // transparent background, dark on the light colours and
          // light over a photo. Title and description each show
          // once; metadata repeats nothing.
          const own = visitorHashtags(reelViewer.body);
          const plan = reelDisplayPlan({
            hasPhoto: Boolean(reelViewer.photoUrl),
            title: reelViewer.title,
            body: own.cleaned,
          });
          const categoryKey = botCategory(reelViewer.category);
          const bigText =
            plan.bigText ??
            (!reelViewer.photoUrl
              ? categoryKey !== "yours"
                ? (t.cats[categoryKey] ?? t.visitorStoryTitle)
                : t.visitorStoryTitle
              : null);
          const metaParts = reelMetaParts({
            place: reelViewer.place,
            country: reelCountryLabel(reelViewer),
            // Muiz, 26 Dec 2026: "From you yang di bawah ini" —
            // delete that label from the story viewer's lower
            // caption only, leaving just the country. A real
            // category (Environment, Community, …) still shows.
            categoryLabel:
              categoryKey === "yours" ? "" : (t.cats[categoryKey] ?? ""),
            regionLabel: t.regions[reelViewer.region] ?? "",
          });
          return (
            <div
              className="viewer open reel-viewer"
              role="dialog"
              aria-modal="true"
              aria-label={reelViewer.title || own.cleaned || t.visitorStoryTitle}
            >
              <div
                className={`viewer-card reel-card reel-full ${
                  reelViewer.photoUrl
                    ? "reel-has-photo"
                    : `story-bg-${reelViewer.bgColor ?? "green"}`
                }${reelCommentOpen ? " comments-open" : ""}`}
              >
                {reelViewer.photoUrl && (
                  <>
                    <img
                      className="reel-img reel-full-img"
                      src={reelViewer.photoUrl}
                      alt={reelViewer.title || t.visitorStoryTitle}
                    />
                    <div className="viewer-shade reel-full-shade" aria-hidden="true" />
                  </>
                )}
                <div className="reel-photo reel-stage">
                  <div className="segments">
                    {reelSequence.map((item, i) => (
                      <i
                        key={item.kind === "reel" ? `reel-${item.reel.id}` : item.story.key}
                        className={i === reelViewerIndex ? "on" : ""}
                      >
                        <b style={{ width: i <= reelViewerIndex ? "100%" : "0%" }} />
                      </i>
                    ))}
                  </div>
                  <div className="viewer-head">
                    <span className="avatar" aria-hidden="true">
                      {reelAuthorLabel(reelViewer).charAt(0)}
                    </span>
                    <div className="who">
                      <div className="name-row">
                        <span className="name">{reelAuthorLabel(reelViewer)}</span>
                        <span className="cat-label reel-source-label">
                          {reelViewer.sourceChecked
                            ? t.storySourceCheckedLabel
                            : t.storyNoSourceLabel}
                        </span>
                      </div>
                      <div className="meta">
                        {reelCountryLabel(reelViewer)} · {reelRemainingLabel(reelViewer)}
                      </div>
                    </div>
                    {reelViewer.canDelete && (
                      <button
                        type="button"
                        className="viewer-delete"
                        aria-label={t.deleteReel}
                        title={t.deleteReel}
                        disabled={deleteReelMutation.isPending}
                        onClick={() => openReelDelete(reelViewer)}
                      >
                        <Icon name="trash" />
                      </button>
                    )}
                    <button
                      type="button"
                      className="viewer-close"
                      aria-label={t.dlgClose}
                      onClick={() => {
                        setReelReportMenuOpen(false);
                        setReelReportOpen(false);
                        setReelViewerState(null);
                      }}
                    >
                      <svg
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="2.6"
                        strokeLinecap="round"
                        aria-hidden="true"
                      >
                        <path d="M6 6l12 12M18 6L6 18" />
                      </svg>
                    </button>
                    {/* Muiz, 26 Dec 2026: [×] [⋮] — close on the
                        left, vertical three dots at the far right
                        corner. Clicking the dots opens a small menu
                        with "Report story". The creator never sees
                        it on their own story; they keep delete. */}
                    {!reelViewer.canDelete && (
                      <span className="reel-report-wrap">
                        <button
                          type="button"
                          className="viewer-close reel-report-dots"
                          aria-label={t.reportMenuLabel}
                          aria-haspopup="menu"
                          aria-expanded={reelReportMenuOpen}
                          onClick={() => {
                            setReelReportOpen(false);
                            setReelReportMenuOpen((open) => !open);
                          }}
                        >
                          <svg
                            viewBox="0 0 24 24"
                            fill="currentColor"
                            aria-hidden="true"
                          >
                            <circle cx="12" cy="5" r="2.1" />
                            <circle cx="12" cy="12" r="2.1" />
                            <circle cx="12" cy="19" r="2.1" />
                          </svg>
                        </button>
                        {reelReportMenuOpen && (
                          <span className="reel-report-menu" role="menu">
                            {(reelData?.myReports ?? []).includes(reelViewer.id) ? (
                              <span className="reel-report-menu-note">
                                {t.reportAlready}
                              </span>
                            ) : (
                              <button
                                type="button"
                                role="menuitem"
                                onClick={() => {
                                  setReelReportMenuOpen(false);
                                  setReelReportFailed(false);
                                  setReelReportOpen(true);
                                }}
                              >
                                {t.reportStory}
                              </button>
                            )}
                          </span>
                        )}
                      </span>
                    )}
                  </div>
                  {reelViewer.hidden && (
                    <p className="reel-hidden-note">{t.storyHiddenLabel}</p>
                  )}
                  {reelReportOpen && !reelViewer.canDelete && (
                    <div
                      className="reel-report-panel"
                      role="dialog"
                      aria-label={t.reportTitle}
                    >
                      <div className="reel-report-head">
                        <b>{t.reportTitle}</b>
                        <button
                          type="button"
                          className="reel-comments-close"
                          aria-label={t.dlgClose}
                          onClick={() => setReelReportOpen(false)}
                        >
                          ×
                        </button>
                      </div>
                      <p className="reel-report-text">{t.reportText}</p>
                      <div className="reel-report-reasons" role="radiogroup" aria-label={t.reportTitle}>
                        {t.reportReasons.map((reason) => (
                          <button
                            key={reason.key}
                            type="button"
                            role="radio"
                            aria-checked={reelReportReason === reason.key}
                            className={
                              reelReportReason === reason.key
                                ? "reel-report-reason selected"
                                : "reel-report-reason"
                            }
                            onClick={() => setReelReportReason(reason.key)}
                          >
                            {reason.label}
                          </button>
                        ))}
                      </div>
                      <label className="reel-report-note-label" htmlFor="reel-report-note">
                        {t.reportNoteLabel}
                      </label>
                      <textarea
                        id="reel-report-note"
                        rows={2}
                        maxLength={500}
                        placeholder={t.reportNotePh}
                        value={reelReportNote}
                        onChange={(event) => setReelReportNote(event.target.value)}
                      />
                      {reelReportFailed && (
                        <p className="reel-report-error" role="alert">
                          {t.reportFailed}
                        </p>
                      )}
                      <div className="reel-report-actions">
                        <button
                          type="button"
                          className="btn"
                          disabled={reelReportMutation.isPending}
                          onClick={() =>
                            reelReportMutation.mutate({
                              reelId: reelViewer.id,
                              reason: reelReportReason,
                              note: reelReportNote.trim(),
                            })
                          }
                        >
                          {reelReportMutation.isPending
                            ? t.reportSending
                            : t.reportSend}
                        </button>
                        <button
                          type="button"
                          className="btn ghost"
                          onClick={() => setReelReportOpen(false)}
                        >
                          {t.dlgClose}
                        </button>
                      </div>
                    </div>
                  )}
                  {bigText ? (
                    <div className="reel-big-wrap">
                      <p className={reelBigTextClass(bigText)}>{bigText}</p>
                    </div>
                  ) : (
                    <div className="reel-stage-spacer" aria-hidden="true" />
                  )}
                  <button
                    type="button"
                    className="tap-zone prev"
                    aria-label={t.prevReel}
                    disabled={reelViewerIndex <= 0 && !reelCommentOpen}
                    onClick={() =>
                      reelCommentOpen ? setReelCommentOpen(false) : reelViewerGo(-1)
                    }
                  />
                  <button
                    type="button"
                    className="tap-zone next"
                    aria-label={t.nextReel}
                    onClick={() =>
                      reelCommentOpen ? setReelCommentOpen(false) : reelViewerGo(1)
                    }
                  />
                </div>
                <div className="viewer-caption reel-caption reel-caption-full">
                  <div className="reel-caption-scroll">
                    {reelViewer.photoUrl && (
                      <p className="viewer-credit">
                        {reelViewer.sourceChecked && reelViewer.photoCredit
                          ? `${t.photo}: ${reelViewer.photoCredit}`
                          : t.visitorPhoto}
                      </p>
                    )}
                    {plan.captionTitle && <h3>{plan.captionTitle}</h3>}
                    {plan.captionBody && (
                      <p className="reel-desc">{linkedDescription(plan.captionBody)}</p>
                    )}
                    {own.tags.length > 0 && (
                      <div className="tags reel-tags">
                        {own.tags.map((tag) => (
                          <span className="tag" key={tag.toLowerCase()}>
                            #{tag}
                          </span>
                        ))}
                      </div>
                    )}
                    <p className="reel-meta">{metaParts.join(" · ")}</p>
                  </div>
                  {reelViewer.sourceUrl && (
                    <a
                      className="reel-source-link"
                      href={reelViewer.sourceUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      {t.source} ↗
                    </a>
                  )}
                  {/* Muiz, 26 Dec 2026 final, Good News Feed's own
                      story bottom row (explicitly not the Facebook
                      reference he sent earlier): three emoticon
                      bubbles at the left (warm hug, heart, hug
                      support), the blue labelled Komentar pill in
                      the middle, the green labelled Bagikan pill
                      at the right. No Saved button: the story is
                      gone in 24 hours. The Komentari writing
                      column lives only inside the comment list
                      that the Komentar pill opens, where other
                      visitors' comments appear before typing. */}
                  {reelCommentOpen && (
                    <div className="reel-comments-panel" role="region" aria-label={t.cmtTitle}>
                      <div className="reel-comments-head">
                        <b>
                          {t.cmtTitle} {reelComments.length > 0 ? `· ${reelComments.length}` : ""}
                        </b>
                        <button
                          type="button"
                          className="reel-comments-close"
                          aria-label={t.dlgClose}
                          onClick={() => {
                            setReelCommentOpen(false);
                            setReelEmojiOpen(false);
                          }}
                        >
                          ×
                        </button>
                      </div>
                      <p className="reel-comments-hint">{t.reelMsgPublicHint}</p>
                      {reelEmojiOpen && (
                        <div
                          className="reel-emoji-row"
                          role="group"
                          aria-label={t.storyEmojiLabel}
                        >
                          {["😊", "🌱", "❤️", "🎉", "🙏", "🌈", "☀️", "🐾", "🌊", "🏡", "🤝", "✨"].map(
                            (emoji) => (
                              <button
                                key={emoji}
                                type="button"
                                aria-label={emoji}
                                onClick={() => {
                                  setReelCommentDraft((draft) =>
                                    `${draft}${emoji}`.slice(0, 500),
                                  );
                                  setReelCommentError(false);
                                  reelMsgInputRef.current?.focus();
                                }}
                              >
                                {emoji}
                              </button>
                            ),
                          )}
                        </div>
                      )}
                      <ul
                        className="comment-list reel-comment-list"
                        ref={reelCommentListRef}
                        onScroll={(event) => {
                          const list = event.currentTarget;
                          reelCommentNearBottomRef.current =
                            list.scrollHeight - list.scrollTop - list.clientHeight < 160;
                        }}
                      >
                        {reelComments.map((comment) => {
                          const author = reelCommentAuthor(comment);
                          return (
                            <li key={comment.id}>
                              <span className="avatar" aria-hidden="true">
                                {author.charAt(0)}
                              </span>
                              <span className="bubble">
                                <b>{author}</b>
                                <span className="reel-comment-time">
                                  {new Intl.DateTimeFormat(
                                    lang === "id" ? "id-ID" : "en-GB",
                                    { hour: "2-digit", minute: "2-digit" },
                                  ).format(new Date(comment.createdAt))}
                                </span>
                                <br />
                                {comment.body}
                                {comment.canDelete && (
                                  <>
                                    <br />
                                    <button
                                      type="button"
                                      className="comment-delete"
                                      disabled={deleteReelCommentMutation.isPending}
                                      onClick={() =>
                                        openCommentDelete("reel", comment)
                                      }
                                    >
                                      {t.cmtDelete}
                                    </button>
                                  </>
                                )}
                              </span>
                            </li>
                          );
                        })}
                      </ul>
                      {reelComments.length === 0 && (
                        <p className="comment-empty reel-comment-empty">{t.reelCmtEmpty}</p>
                      )}
                      {reelCommentError && (
                        <p className="reel-msg-error" role="alert">
                          {t.reelCmtFailed}
                        </p>
                      )}
                      <form
                        className="reel-comment-form"
                        onSubmit={(event) => {
                          event.preventDefault();
                          const value = reelCommentDraft.trim();
                          if (!value || !canWrite || reelCommentMutation.isPending) return;
                          setReelCommentError(false);
                          reelCommentMutation.mutate({
                            reelId: reelViewer.id,
                            body: value,
                          });
                        }}
                      >
                        <div
                          className={`reel-msg-wrap${
                            reelCommentDraft.trim().length > 0 ? " has-send" : ""
                          }`}
                        >
                          <button
                            type="button"
                            className="reel-msg-emoji"
                            aria-label={t.storyEmojiLabel}
                            aria-expanded={reelEmojiOpen}
                            disabled={!canWrite}
                            onClick={() => setReelEmojiOpen((open) => !open)}
                          >
                            😊
                          </button>
                          <input
                            ref={reelMsgInputRef}
                            className="reel-msg-input"
                            type="text"
                            maxLength={500}
                            placeholder={t.reelMsgPh}
                            aria-label={t.reelMsgPh}
                            value={reelCommentDraft}
                            disabled={!canWrite}
                            enterKeyHint="send"
                            onChange={(event) => {
                              setReelCommentDraft(event.target.value);
                              setReelCommentError(false);
                            }}
                            onFocus={() => setReelMsgFocused(true)}
                            onBlur={() => setReelMsgFocused(false)}
                          />
                          {reelCommentDraft.trim().length > 0 && (
                            <button
                              type="submit"
                              className="reel-msg-send"
                              aria-label={t.reelMsgSend}
                              title={t.reelMsgSend}
                              disabled={!canWrite || reelCommentMutation.isPending}
                            >
                              <svg
                                viewBox="0 0 24 24"
                                fill="currentColor"
                                aria-hidden="true"
                              >
                                <path d="M3.4 20.4 21.8 12 3.4 3.6l-.01 6.53L14 12 3.39 13.87z" />
                              </svg>
                            </button>
                          )}
                        </div>
                      </form>
                    </div>
                  )}
                  <div className="reel-bottom-controls">
                    <div className="reel-reactions" role="group" aria-label={t.reelReactionsLabel}>
                      {(
                        [
                          { key: "warm-hug", label: t.reactionWarmHug },
                          { key: "heart", label: t.reactionHeart },
                          { key: "hug-support", label: t.reactionHugSupport },
                        ] as { key: ReelReaction; label: string }[]
                      ).map(({ key, label }) => {
                        const counts =
                          reelData?.reactionCounts[String(reelViewer.id)] ??
                          { "warm-hug": 0, heart: 0, "hug-support": 0 };
                        const mine =
                          reelData?.myReactions[String(reelViewer.id)] === key;
                        return (
                          <button
                            key={key}
                            type="button"
                            className={`reel-reaction reel-reaction-${key}${mine ? " on" : ""}${reelPulse.includes(key) ? " pulse" : ""}`}
                            aria-label={`${label}: ${counts[key]}`}
                            aria-pressed={mine}
                            title={label}
                            disabled={!canWrite || reelReactionMutation.isPending}
                            onClick={() =>
                              reelReactionMutation.mutate({
                                reelId: reelViewer.id,
                                reaction: key,
                              })
                            }
                          >
                            <ReactionIcon reaction={key} />
                            {counts[key] > 0 && (
                              <span className="reel-reaction-count">{counts[key]}</span>
                            )}
                          </button>
                        );
                      })}
                    </div>
                    <button
                      type="button"
                      className={`reel-comment-pill${reelCommentOpen ? " open" : ""}${reelPulse.includes("comment") ? " pulse" : ""}`}
                      aria-label={`${t.comment}: ${reelComments.length}`}
                      aria-expanded={reelCommentOpen}
                      onClick={() => {
                        if (!reelCommentOpen) {
                          reelCommentNearBottomRef.current = true;
                          setReelCommentNew(false);
                        }
                        setReelCommentOpen((open) => !open);
                        if (reelCommentOpen) setReelEmojiOpen(false);
                      }}
                    >
                      <Icon name="comment" />
                      <span className="reel-pill-label">{t.comment}</span>
                      {reelComments.length > 0 && (
                        <span className="reel-pill-count">{reelComments.length}</span>
                      )}
                      {reelCommentNew && !reelCommentOpen && (
                        <span className="reel-pill-new">{t.reelCommentNew}</span>
                      )}
                    </button>
                    <button
                      type="button"
                      className={`reel-share-pill${reelPulse.includes("share") ? " pulse" : ""}`}
                      aria-label={
                        reelViewerShareCount > 0
                          ? `${t.share}: ${reelViewerShareCount}`
                          : t.share
                      }
                      title={t.share}
                      onClick={() => openShare(reelAsStory(reelViewer), reelViewer.id)}
                    >
                      <SproutShareIcon />
                      <span className="reel-pill-label">{t.share}</span>
                      {reelViewerShareCount > 0 && (
                        <span className="reel-pill-count reel-pill-count-share">
                          {reelViewerShareCount}
                        </span>
                      )}
                    </button>
                  </div>
                </div>
              </div>
            </div>
          );
        })()}

      {reelDeleteTarget && (
        <div
          className="delete-dialog-backdrop"
          onClick={(event) => {
            if (event.target === event.currentTarget) cancelReelDelete();
          }}
        >
          <div
            className="delete-dialog"
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="reel-delete-dialog-title"
            aria-describedby="reel-delete-dialog-text"
          >
            <h3 id="reel-delete-dialog-title">{t.deleteReelTitle(reelDeleteTarget.title || t.visitorStoryTitle)}</h3>
            <p id="reel-delete-dialog-text">{t.deleteReelText}</p>
            {reelDeleteFailed && (
              <p className="delete-dialog-error" role="alert">
                {t.deleteReelFailed}
              </p>
            )}
            <div className="delete-dialog-actions">
              <button
                type="button"
                className="btn white"
                autoFocus
                disabled={deleteReelMutation.isPending}
                onClick={cancelReelDelete}
              >
                {t.deleteCancel}
              </button>
              <button
                type="button"
                className="btn delete-dialog-confirm"
                disabled={deleteReelMutation.isPending}
                aria-busy={deleteReelMutation.isPending}
                onClick={() => {
                  setReelDeleteFailed(false);
                  deleteReelMutation.mutate(reelDeleteTarget.id);
                }}
              >
                {deleteReelMutation.isPending ? t.deleting : t.deleteAction}
              </button>
            </div>
          </div>
        </div>
      )}

      {deleteTarget && deleteTarget.postId !== null && (
        <div
          className="delete-dialog-backdrop"
          onClick={(event) => {
            if (event.target === event.currentTarget) cancelDelete();
          }}
        >
          <div
            className="delete-dialog"
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="delete-dialog-title"
            aria-describedby="delete-dialog-text"
          >
            <h3 id="delete-dialog-title">{t.deleteTitle(storyTitle(deleteTarget))}</h3>
            <p id="delete-dialog-text">{t.deleteText}</p>
            {deleteFailed && (
              <p className="delete-dialog-error" role="alert">
                {t.deleteFailed}
              </p>
            )}
            <div className="delete-dialog-actions">
              <button
                type="button"
                className="btn white"
                autoFocus
                disabled={deletePostMutation.isPending}
                onClick={cancelDelete}
              >
                {t.deleteCancel}
              </button>
              <button
                type="button"
                className="btn delete-dialog-confirm"
                disabled={deletePostMutation.isPending}
                aria-busy={deletePostMutation.isPending}
                onClick={() => {
                  if (deleteTarget.postId !== null) {
                    setDeleteFailed(false);
                    deletePostMutation.mutate(deleteTarget.postId);
                  }
                }}
              >
                {deletePostMutation.isPending ? t.deleting : t.deleteAction}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Comment deletion confirmation. It is its own modal dialog so it
          stacks above the comment sheet (also a modal dialog) instead of
          hiding behind it; Cancel keeps the comment and returns to the
          panel, Delete is what actually removes it. */}
      <SheetDialog
        id="comment-delete-dialog"
        open={commentDeleteTarget !== null}
        onClose={cancelCommentDelete}
        label={t.deleteCommentTitle}
      >
        {commentDeleteTarget && (
          <div
            className="delete-dialog"
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="comment-delete-dialog-title"
            aria-describedby="comment-delete-dialog-text"
          >
            <h3 id="comment-delete-dialog-title">{t.deleteCommentTitle}</h3>
            <p id="comment-delete-dialog-text">
              {t.deleteCommentText(commentDeleteTarget.body)}
            </p>
            {commentDeleteFailed && (
              <p className="delete-dialog-error" role="alert">
                {t.deleteCommentFailed}
              </p>
            )}
            <div className="delete-dialog-actions">
              <button
                type="button"
                className="btn white"
                autoFocus
                disabled={commentDeletePending}
                onClick={cancelCommentDelete}
              >
                {t.deleteCancel}
              </button>
              <button
                type="button"
                className="btn delete-dialog-confirm"
                disabled={commentDeletePending}
                aria-busy={commentDeletePending}
                onClick={confirmCommentDelete}
              >
                {commentDeletePending ? t.deleting : t.deleteAction}
              </button>
            </div>
          </div>
        )}
      </SheetDialog>

      <div className={toast ? "toast show" : "toast"} role="status">
        {toast}
      </div>
    </div>
  );
}

function FaqItem({
  question,
  answer,
  linkBounty = false,
  open,
  onToggle,
}: {
  question: string;
  answer: string;
  linkBounty?: boolean;
  open: boolean;
  onToggle: () => void;
}) {
  const panelRef = useRef<HTMLDivElement>(null);
  const [height, setHeight] = useState(0);
  useEffect(() => {
    if (open && panelRef.current) setHeight(panelRef.current.scrollHeight);
  }, [open, answer]);

  const bountyPhrase = "poidh Base Bounty 1627";
  const bountyPhraseAt = linkBounty ? answer.indexOf(bountyPhrase) : -1;
  const answerContent =
    bountyPhraseAt === -1 ? (
      answer
    ) : (
      <>
        {answer.slice(0, bountyPhraseAt)}
        <a
          className="faq-bounty-link"
          href="https://poidh.xyz/base/bounty/1627"
          target="_blank"
          rel="noopener noreferrer"
        >
          {bountyPhrase}
        </a>
        {answer.slice(bountyPhraseAt + bountyPhrase.length)}
      </>
    );

  return (
    <div className={open ? "faq-item open" : "faq-item"}>
      <button type="button" className="faq-q" aria-expanded={open} onClick={onToggle}>
        <span>{question}</span>
        <span className="plus" aria-hidden="true">
          +
        </span>
      </button>
      <div
        className="faq-a"
        ref={panelRef}
        style={{ maxHeight: open ? height : 0 }}
      >
        <div className="faq-card">
          <p>{answerContent}</p>
        </div>
      </div>
    </div>
  );
}
