// Good News Feed — standalone shared-server version. The look, layout,
// copy and behaviour mirror the Muse version exactly; the difference is
// underneath: visitor posts, reels, likes and comments live in ONE
// shared database on this server, so every visitor of this public
// address sees the same feed and a creator's deletion removes the post
// for everyone. This file has no Muse / Hatch SDK dependency.

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type CSSProperties,
  type FormEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type ApiResponse } from "./api";
import { CURATED, CURATED_CONTEXT } from "./stories";
import { shareDestinations, storyShareUrl } from "./share-links";
import {
  CALENDAR_MODES,
  CALENDAR_MODE_LABELS,
  CALENDAR_MONTH_NAMES,
  CALENDAR_MONTH_SHORT,
  CALENDAR_WEEKDAY_SHORT,
  addMonths,
  calendarCounts,
  calendarEmptyText,
  calendarEmptyTitle,
  calendarSelectionLabel,
  dayNumber,
  formatCalendarDate,
  inCalendarSelection,
  jakartaDateParts,
  monthGrid,
  partsFromDayNumber,
  storyCalendarDate,
  weekStartDayNumber,
  type CalendarDateParts,
  type CalendarMode,
  type CalendarSelection,
} from "./feed-calendar";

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
}

const PALETTE = ["#c4f041", "#bce6fa", "#aac2aa", "#fa8e66", "#f3bd77", "#9ec3d5", "#e0f661"];
const SHAPES = ["", "sh-circle", "sh-half", "sh-arch", "sh-quarter", "sh-tri", "sh-diamond", "sh-ring"];
const PHOTO_CREDIT: Record<number, string> = { 14: "Nhân Dân", 20: "Moorfields Eye Hospital" };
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

// Page copy: the old version's EN body text and ID_TEXT, verbatim.
const PAGE = {
  en: {
    skip: "Skip to the feed", navCta: "Open the feed",
    heroNote: "no doomscrolling here, promise", heroRotSr: "good",
    heroH1a: "Only the", heroH1b: "stuff happening in the world.",
    heroP: "A social feed with one rule: every story is a real, verifiable good thing — from Indonesia and across the world — linked straight to its named source. Use the plus button to create a permanent home-feed post. Use Create reel in the Visitor reels panel for a separate reel everyone can see for 24 hours before it is deleted. No account. No outrage. Just proof the world is still working.",
    heroCta1: "Start reading", heroCta2: "How stories are found",
    hm1: "verified stories", hm2: "statistics", hm3: "source-linked", hm4: "accounts needed",
    c1: "Indonesia", c2: "Wildlife", c3: "Health", c4: "People",
    feedHand: "showing only good news", feedH2: "The good-news timeline. Only good things.",
    feedP: "Two separate paths: the plus button in the bottom navigation creates a permanent post for this home feed, while Create reel in the Visitor reels panel creates a 24-hour reel in its country of origin's circle. A feed post never enters reels, and a reel never becomes a feed card. Tap a country circle to open its live reels full-screen, one after another.",
    feedNote: "every card = one checked source",
    aboutHand: "what is this?", aboutH2: "A feed that refuses to ruin your day.",
    aboutP: "Most feeds are engineered to make you angry, because anger keeps you scrolling. This one is engineered the other way: permanent home-feed posts are checked against a named source and stay saved, while separate visitor reels are visible to everyone for 24 hours before they are deleted.",
    orbitCore: "good news only",
    sats: ["Wildlife", "Health", "Schools", "Oceans", "Forests", "Villages", "Science", "Kids"],
    pr1h: "Real stories, named sources",
    pr1p: "Every post links to a named publisher — a UN agency, a zoo, a university, a city government. Where an outlet carried another organisation's report, that origin is named on the card too. If you cannot check it, it does not ship.",
    pr2h: "Indonesia first, world included",
    pr2p: "Ten of the first twenty-two stories are Indonesian: orangutans returning to Kalimantan's forest, students winning robotics medals, 2,018 schools earning environmental awards.",
    pr3h: "Open to everyone",
    pr3p: "No sign-up, no paywall, no algorithm deciding what you feel. Use the bottom plus button for a permanent home-feed post, or Create reel for a separate 24-hour reel. Press All for every story, Indonesia for Indonesian stories, All countries to choose a country, or View calendar to filter by day, week, month, or year; then search and read the original in one tap.",
    bbHand: "the usual feed", bbH2: "Too many things pulling you away from what actually matters.",
    dooms: ["another crisis", "more outrage", "who is winning the argument?", "breaking: everything is broken", "doom, updated hourly", "rage bait"],
    bbSwap: "so we built the opposite →", bbCta: "See the good news",
    faqHand: "good questions", faqH2: "Straight answers.",
    faqP: "Everything about where the stories come from and what this feed is for.",
    faq: [
      ["Do I need an account to read?", "No. The feed is public and free for everyone. No sign-up, no paywall, no tracking — open the page and read. The bottom plus button creates a permanent home-feed post; Create reel creates a separate reel that every visitor can see for 24 hours before it is deleted. Feed and reel likes and comments are kept separate."],
      ["Are these stories real?", "Yes. Every post is a real reported event linked to a named publisher — a UN agency, a zoo, a university, a government. Tap “Read at the source” on any post and check it yourself."],
      ["Why so much Indonesia?", "Because good news is local first. Ten of the first twenty-two stories are Indonesian, six more are Southeast Asian (Bhutan counted in WHO's Southeast Asia region), and six come from the wider world."],
      ["How do All, Indonesia, All countries, and View calendar work?", "All shows every story and Indonesia shows Indonesian stories. All countries opens the list of countries that have stories, each with its count, so you can choose one country. View calendar opens a calendar showing the month name, year, weekday names, and every date: choose Day, Week, Month, or Year, then tap a date, a Monday-to-Sunday week row, or a month. The whole calendar card swipes up and leaves to reveal the previous year\u2019s calendar, and swipes down to bring the newer year back; every year that has stories is in that stack with its count, and country, calendar, and search can narrow the feed together."],
      ["What is this for?", "This page was built for poidh Base Bounty 1627: “Build a social feed that only shows good things happening in the world.”"],
    ] as [string, string][],
    ctaHand: "one last thing", ctaH2: "End today on a good note.",
    ctaP: "Twenty-two checked reasons to feel better about the world, each one tap from its named source. Share the feed with someone who keeps doomscrolling.",
    ctaBtn: "Read the feed",
    footBig: "made with hope, in the world.",
    footNote1Pre: "Built for ",
    footNote1Post: " · Every story links to a named source",
    footNote2: "Snapshot: 22 Dec 2026",
  },
  id: {
    skip: "Lewati ke umpan", navCta: "Buka umpan",
    heroNote: "tidak ada doomscrolling di sini, janji", heroRotSr: "baik",
    heroH1a: "Hanya hal", heroH1b: "yang terjadi di dunia.",
    heroP: "Umpan sosial dengan satu aturan: setiap cerita adalah hal baik yang nyata dan dapat diverifikasi — dari Indonesia dan seluruh dunia — tertaut langsung ke sumbernya yang bernama. Gunakan tombol tambah untuk membuat postingan umpan beranda permanen. Gunakan tombol Buat reels pada panel Reels pengunjung untuk reels terpisah yang terlihat semua orang selama 24 jam sebelum terhapus. Tanpa akun. Tanpa kemarahan. Hanya bukti dunia masih bekerja.",
    heroCta1: "Mulai membaca", heroCta2: "Cara cerita ditemukan",
    hm1: "cerita terverifikasi", hm2: "statistik", hm3: "tertaut ke sumber", hm4: "akun dibutuhkan",
    c1: "Indonesia", c2: "Satwa liar", c3: "Kesehatan", c4: "Manusia",
    feedHand: "hanya menampilkan kabar baik", feedH2: "Linimasa kabar baiknya. Hanya hal baik.",
    feedP: "Ada dua jalan terpisah: tombol tambah pada navigasi bawah membuat postingan permanen untuk umpan beranda ini, sedangkan tombol Buat reels pada panel Reels pengunjung membuat reels 24 jam pada lingkaran negara asalnya. Postingan umpan tidak pernah masuk reels, dan reels tidak pernah menjadi kartu umpan. Ketuk lingkaran negara untuk membuka reels yang masih hidup layar penuh berurutan.",
    feedNote: "setiap kartu = satu sumber terperiksa",
    aboutHand: "apa ini?", aboutH2: "Umpan yang menolak merusak harimu.",
    aboutP: "Kebanyakan umpan dirancang membuat kamu marah, karena kemarahan membuat kamu terus menggulir. Umpan ini dirancang sebaliknya: postingan umpan beranda permanen diperiksa terhadap sumbernya yang bernama dan tetap tersimpan, sedangkan reels pengunjung yang terpisah terlihat semua orang selama 24 jam sebelum terhapus.",
    orbitCore: "hanya kabar baik",
    sats: ["Satwa", "Sehat", "Sekolah", "Laut", "Hutan", "Desa", "Sains", "Anak"],
    pr1h: "Cerita nyata, sumber bernama",
    pr1p: "Setiap kiriman tertaut ke penerbit bernama — lembaga PBB, kebun binatang, universitas, pemerintah kota. Jika sebuah media memuat laporan organisasi lain, asal laporan itu juga disebut pada kartu. Jika tidak bisa diperiksa, tidak diterbitkan.",
    pr2h: "Indonesia dulu, dunia ikut",
    pr2p: "Sepuluh dari dua puluh dua cerita pertama berasal dari Indonesia: orangutan kembali ke hutan Kalimantan, siswa memenangkan medali robotik, 2.018 sekolah meraih penghargaan lingkungan.",
    pr3h: "Terbuka untuk semua orang",
    pr3p: "Tanpa pendaftaran, tanpa dinding bayar, tanpa algoritma yang menentukan perasaan kamu. Gunakan tombol tambah bawah untuk postingan umpan beranda permanen, atau tombol Buat reels untuk reels 24 jam yang terpisah. Tekan Semua untuk semua cerita, Indonesia untuk cerita Indonesia, Semua negara untuk memilih negara, atau Lihat kalender untuk menyaring menurut hari, minggu, bulan, atau tahun; lalu cari dan baca sumber aslinya dalam satu ketukan.",
    bbHand: "umpan yang biasa", bbH2: "Terlalu banyak hal menarikmu menjauh dari yang benar-benar penting.",
    dooms: ["krisis lagi", "kemarahan lagi", "siapa menang debat?", "terkini: semua rusak", "malapetaka, diperbarui tiap jam", "umpan kemarahan"],
    bbSwap: "jadi kami membuat kebalikannya →", bbCta: "Lihat kabar baiknya",
    faqHand: "pertanyaan bagus", faqH2: "Jawaban lurus.",
    faqP: "Semua tentang asal cerita dan untuk apa halaman ini.",
    faq: [
      ["Apakah saya perlu akun untuk membaca?", "Tidak. Umpannya publik dan gratis untuk siapa pun. Tidak ada pendaftaran, tidak ada dinding bayar, dan tidak ada pelacakan — buka halamannya dan baca. Tombol tambah bawah membuat postingan umpan beranda permanen; tombol Buat reels membuat reels terpisah yang terlihat semua pengunjung selama 24 jam sebelum terhapus. Suka dan komentar umpan serta reels disimpan terpisah."],
      ["Apakah cerita ini nyata?", "Ya. Setiap kiriman adalah peristiwa nyata yang dilaporkan dan tertaut ke penerbit bernama — lembaga PBB, kebun binatang, universitas, pemerintah. Ketuk “Baca di sumbernya” pada kiriman mana pun dan periksa sendiri."],
      ["Mengapa banyak Indonesia?", "Karena kabar baik itu lokal dulu. Sepuluh dari dua puluh dua cerita pertama berasal dari Indonesia, enam lagi Asia Tenggara (Bhutan dihitung dalam kawasan Asia Tenggara WHO), dan enam dari dunia yang lebih luas."],
      ["Bagaimana cara kerja Semua, Indonesia, Semua negara, dan Lihat kalender?", "Semua menampilkan semua cerita dan Indonesia menampilkan cerita Indonesia. Semua negara membuka daftar negara yang mempunyai cerita, masing-masing beserta jumlahnya, supaya kamu dapat memilih satu negara. Lihat kalender membuka kalender yang memperlihatkan nama bulan, tahun, nama hari, dan setiap tanggal: pilih Hari, Minggu, Bulan, atau Tahun, lalu ketuk tanggal, baris minggu Senin sampai Minggu, atau bulan. Seluruh kartu kalender digeser ke atas sampai hilang untuk menampilkan kalender tahun sebelumnya, dan digeser ke bawah untuk mengembalikan tahun yang lebih baru; setiap tahun yang mempunyai cerita ada dalam tumpukan itu beserta jumlahnya, dan negara, kalender, serta pencarian dapat mempersempit umpan bersama-sama."],
      ["Untuk apa halaman ini?", "Halaman ini dibuat untuk poidh Base Bounty 1627: “Bangun umpan sosial yang hanya menampilkan hal baik yang terjadi di dunia.”"],
    ] as [string, string][],
    ctaHand: "satu hal terakhir", ctaH2: "Akhiri hari ini dengan catatan baik.",
    ctaP: "Dua puluh dua alasan terperiksa untuk merasa lebih baik tentang dunia, masing-masing satu ketukan dari sumber bernama. Bagikan umpan ini kepada seseorang yang terus doomscrolling.",
    ctaBtn: "Baca umpannya",
    footBig: "dibuat dengan harapan, di dunia.",
    footNote1Pre: "Dibuat untuk ",
    footNote1Post: " · Setiap cerita tertaut ke sumber bernama",
    footNote2: "Potret: 22 Des 2026",
  },
};

// Interface strings: the old version's STR, verbatim except the few
// sentences that described browser-only storage.
const STR = {
  en: {
    allLabel: "All", indonesiaLabel: "Indonesia", hideCountries: "Hide countries", viewCalendar: "View calendar", hideCalendar: "Hide calendar",
    calendarGroup: "Feed calendar filter", calendarModeGroup: "Calendar filter by", calendarHand: "pick a day",
    calendarHints: {
      day: "Tap a date with stories to see that day only.",
      week: "Tap any date to see its whole Monday-to-Sunday week.",
      month: "Tap a month to see that month only.",
      year: "Swipe the calendar card up to leave for earlier years, then filter the year in front.",
    } as Record<CalendarMode, string>,
    prevMonth: "Previous month", nextMonth: "Next month",
    chooseYear: "Choose a year", yearList: "Years with stories", yearHand: "year by year", prevYear: "Earlier year", nextYear: "Newer year", filterYear: (year: number) => `Filter year ${year}`, yearDragLabel: "Drag the calendar card up for earlier years or down for newer years", returnHint: (year: number) => `Swipe down for the next year \u00b7 ${year}`, yearStackHint: "Drag the calendar card up by its handle: it leaves and the previous year\u2019s calendar appears. Drag down on the peeking top edge to bring the newer year back, or tap the year number to choose a year directly.",
    storiesCount: (n: number) => (n === 1 ? "1 story" : `${n} stories`),
    calendarActive: (label: string, n: number) => `Calendar: ${label} · ${n === 1 ? "1 story" : `${n} stories`}`,
    countryActive: (label: string, n: number) => `Country: ${label} · ${n === 1 ? "1 story" : `${n} stories`}`,
    clearCalendar: "Clear calendar filter", clearCountry: "Clear country filter",
    seeAllStories: "See all stories", loadingStories: "Loading the stories for this choice…",
    worldCountries: "Countries with stories", allCountries: "All countries",
    cats: { wildlife: "Wildlife", environment: "Environment", community: "Community", health: "Health", innovation: "Innovation", yours: "From you" } as Record<string, string>,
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
    endHand: "that's the feed", endTitle: "22 good things, done.", endText: "Every story above is real and linked to its named source. Come back tomorrow for more of the good stuff.", again: "Back to the top",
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
    createBodyLabel: "What happened?", createBodyPh: "Tell it in a sentence or two…",
    createPhotoLabel: "Photo", createPhotoBtn: "Choose a photo", createPhotoChange: "Change photo", createPhotoRemove: "Remove photo",
    createTitleRequired: "Headline is required — please fill it in.",
    createPlaceRequired: "Place is required — please fill it in.",
    createBodyRequired: "This field is required — tell what happened.",
    createPhotoRequired: "Photo is required — please choose a photo.",
    createSourceRequired: "Source link is required — please fill it in.",
    createPhotoHintFeed: "From your phone or computer, shown on your permanent feed post for every visitor.",
    createPhotoHintReel: "From your phone or computer, shown on your reel for every visitor.",
    createPhotoBad: "That file is not a photo",
    createSourceLabel: "Source link", createSourcePh: "https://… the checker bot reads only this link",
    createSourceBad: "⚠ Add a source link with a correct address — for example https://example.com. The checker bot only reads this link.",
    yourPhoto: "Your photo",
    createSending: "Checking the source link…",
    deletePost: "Delete my post", deletedToast: "Post deleted",
    deleteTitle: (title: string) => `Delete “${title}”?`,
    deleteText: "This post, its photo, likes, and comments will be deleted for every visitor. This cannot be undone.",
    deleteCancel: "Cancel", deleteAction: "Delete", deleting: "Deleting…",
    deleteFailed: "The post could not be deleted. Please try again.",
    createHandle: "Drag up to open the form fully, drag down to close it",
    reelsTitle: "Visitor reels", reelsSub: "Only reels created here · separate from the home feed · visible to every visitor for 24 hours",
    createFeedTitle: "Create a home-feed post",
    createFeedText: "This post belongs to the permanent home feed. After the checker bot reads only the required source link and it passes, the post appears as a card in the home feed, joins its country of origin in the feed counts, and can be searched, liked, commented on, shared, and saved. It does not enter the reel circles, has no countdown, and is not deleted after 24 hours. Only its creator can delete it.",
    createFeedSend: "Post to home feed", createFeedToast: "Feed post published — it is now in the home feed",
    createFeedFailedTitle: "This feed post was not published",
    createReel: "Create reel",
    reelsEmpty: "No visitor reels are live right now. Create the first one — every visitor can see it for 24 hours.",
    reelOpen: (title: string) => `Open visitor reel: ${title}`,
    reelRemaining: (hours: number, minutes: number) =>
      hours > 0 ? `${hours}h ${minutes}m left` : minutes > 0 ? `${minutes}m left` : "Less than a minute left",
    createReelTitle: "Create a visitor reel",
    createReelText: "This reel is separate from the feed and does not become a feed card. Every visitor can see it without an account for exactly 24 hours; after 24 hours it is deleted automatically and completely, together with its photo, likes, and comments. It joins that country of origin's reel list, and the country circle shows only while a live reel remains for that country. Choose its country of origin from the same country list used by the feed, country circles, and All countries list. The checker bot reads only the required source link.",
    createReelSend: "Post my reel", createReelToast: "Reel posted — every visitor can see it for 24 hours",
    createReelFailedTitle: "This reel was not published",
    deleteReel: "Delete my reel", deletedReelToast: "Reel deleted",
    deleteReelTitle: (title: string) => `Delete the reel “${title}”?`,
    deleteReelText: "This reel, its photo, likes, and comments will be deleted for every visitor now, before its 24 hours are over. This cannot be undone.",
    deleteReelFailed: "The reel could not be deleted. Please try again.",
    reelPhoto: "Visitor reel photo", yourReelPhoto: "Your reel photo",
    prevReel: "Previous reel", nextReel: "Next reel",
    justNow: "Just now",
    infoHandle: "Drag up to open About fully, drag down to close it",
    shareHandle: "Drag up to open the share panel fully, drag down to close it",
    infoTitle: "Only the good stuff",
    infoText: (total: number, visitor: number) =>
      `A social feed with one rule: only good news. The permanent home feed holds ${total} ${total === 1 ? "story" : "stories"}, including ${visitor} visitor ${visitor === 1 ? "post" : "posts"}. The plus button in the bottom navigation creates a permanent home-feed post. Create reel in the Visitor reels panel creates a separate reel that everyone can see for 24 hours before it is deleted.`,
    infoRuleGood: "Only good news.",
    infoRuleGoodText: "Every story in the permanent home feed is a real good thing happening in the world, checked against a named source you can open from its card. A visitor feed post is labelled “From you”, appears in the home feed and its country-of-origin feed count, and stays saved. It never enters the reel circles and has no 24-hour countdown.",
    infoRuleCountry: "Feed posts and reels join their country separately.",
    infoRuleCountryText: "Choose the country where it happened. A home-feed post joins that country in the permanent feed and its feed counts, but not its reel circle. A reel joins that country of origin's reel list for 24 hours, but does not become a feed card or enter feed counts. Their likes and comments are also separate.",
    infoRuleReview: "A checker bot reviews feed posts and reels.",
    infoRuleReviewText: "Before a visitor feed post or reel appears, the checker bot reads only its source link. It opens that page and checks that the page itself is good news; the headline and story text are not examined. A missing, suspicious, unreadable, or not-good-news source is rejected. Content whose source link passes appears right away in the place it was created for, with no manual approval queue.",
    infoRuleReels: "Visitor reels live for 24 hours.",
    infoRuleReelsText: "Visitor reels are created only with Create reel in the Visitor reels panel. They are separate from feed posts and never become feed cards or enter feed counts. Every visitor can see and open a live reel without an account, with its source, likes, comments, and sharing; only its creator can delete it early. Exactly 24 hours after creation, the reel is deleted automatically and completely from the server, together with its photo, likes, and comments. Each reel joins its country of origin's reel list, and a country circle shows only while a live reel remains for that country. The pre-existing Indonesia and Bhutan reel lists run on their 24-hour countdown, then disappear unless a new live visitor reel remains for that country; permanent feed posts are not shown in those lists and stay saved in the home feed. Country-of-origin names match the feed, country circles, and All countries list.",
    countLabels: ["Stories", "Countries", "Visitor posts", "Curated"],
    sourcesLabel: (n: number) => `The ${n} sources in this feed`, infoClose: "Back to the feed",
    rot: ["good", "hopeful", "kind", "bright"],
    loadError: "The shared feed could not be loaded.", retry: "Try again",
    viewOnly: "This access can read the feed but not create feed posts or reels.",
    prevStory: "Previous story", nextStory: "Next story",
  },
  id: {
    allLabel: "Semua", indonesiaLabel: "Indonesia", hideCountries: "Sembunyikan negara", viewCalendar: "Lihat kalender", hideCalendar: "Sembunyikan kalender",
    calendarGroup: "Saringan kalender umpan", calendarModeGroup: "Saring kalender menurut", calendarHand: "pilih harinya",
    calendarHints: {
      day: "Ketuk tanggal yang mempunyai cerita untuk melihat hari itu saja.",
      week: "Ketuk tanggal mana pun untuk melihat seluruh minggunya, Senin sampai Minggu.",
      month: "Ketuk bulan untuk melihat bulan itu saja.",
      year: "Geser kartu kalender ke atas sampai hilang untuk tahun sebelumnya, lalu saring tahun yang berada di depan.",
    } as Record<CalendarMode, string>,
    prevMonth: "Bulan sebelumnya", nextMonth: "Bulan berikutnya",
    chooseYear: "Pilih tahun", yearList: "Tahun yang mempunyai cerita", yearHand: "tahun demi tahun", prevYear: "Tahun sebelumnya", nextYear: "Tahun yang lebih baru", filterYear: (year: number) => `Saring tahun ${year}`, yearDragLabel: "Geser kartu kalender ke atas untuk tahun sebelumnya atau ke bawah untuk tahun yang lebih baru", returnHint: (year: number) => `Geser ke bawah untuk tahun berikutnya \u00b7 ${year}`, yearStackHint: "Geser kartu kalender ke atas pada pegangannya: kartu itu hilang dan kalender tahun sebelumnya muncul. Geser ke bawah pada tepi atas yang mengintip untuk mengembalikan tahun yang lebih baru, atau ketuk angka tahun untuk memilih tahun langsung.",
    storiesCount: (n: number) => `${n} cerita`,
    calendarActive: (label: string, n: number) => `Kalender: ${label} · ${n} cerita`,
    countryActive: (label: string, n: number) => `Negara: ${label} · ${n} cerita`,
    clearCalendar: "Hapus saringan kalender", clearCountry: "Hapus saringan negara",
    seeAllStories: "Lihat semua cerita", loadingStories: "Memuat cerita untuk pilihan ini…",
    worldCountries: "Negara yang mempunyai cerita", allCountries: "Semua negara",
    cats: { wildlife: "Satwa liar", environment: "Lingkungan", community: "Komunitas", health: "Kesehatan", innovation: "Inovasi", yours: "Dari kamu" } as Record<string, string>,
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
    endHand: "umpan selesai", endTitle: "22 kabar baik, selesai.", endText: "Setiap cerita di atas nyata dan terhubung ke sumbernya yang bernama. Kembali besok untuk kabar baik berikutnya.", again: "Kembali ke atas",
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
    createBodyLabel: "Apa yang terjadi?", createBodyPh: "Ceritakan dalam satu atau dua kalimat…",
    createPhotoLabel: "Foto", createPhotoBtn: "Pilih foto", createPhotoChange: "Ganti foto", createPhotoRemove: "Hapus foto",
    createTitleRequired: "Judul wajib diisi.",
    createPlaceRequired: "Tempat wajib diisi.",
    createBodyRequired: "Kolom ini wajib diisi — ceritakan apa yang terjadi.",
    createPhotoRequired: "Foto wajib diisi — pilih foto.",
    createSourceRequired: "Tautan sumber wajib diisi.",
    createPhotoHintFeed: "Dari telepon atau komputer kamu, tampil pada postingan umpan permanen kamu untuk semua pengunjung.",
    createPhotoHintReel: "Dari telepon atau komputer kamu, tampil pada reels kamu untuk semua pengunjung.",
    createPhotoBad: "Berkas itu bukan foto",
    createSourceLabel: "Tautan sumber", createSourcePh: "https://… bot pemeriksa hanya membaca tautan ini",
    createSourceBad: "⚠ Isi tautan sumber dengan alamat yang benar, contoh https://contoh.com. Bot pemeriksa hanya membaca tautan ini.",
    yourPhoto: "Foto kamu",
    createSending: "Memeriksa tautan sumber…",
    deletePost: "Hapus unggahanku", deletedToast: "Unggahan dihapus",
    deleteTitle: (title: string) => `Hapus “${title}”?`,
    deleteText: "Postingan ini beserta foto, suka, dan komentarnya akan dihapus untuk semua pengunjung. Tindakan ini tidak dapat dibatalkan.",
    deleteCancel: "Batal", deleteAction: "Hapus", deleting: "Menghapus…",
    deleteFailed: "Postingan gagal dihapus. Silakan coba lagi.",
    createHandle: "Seret ke atas untuk membuka formulir sepenuhnya, seret ke bawah untuk menutupnya",
    reelsTitle: "Reels pengunjung", reelsSub: "Hanya reels yang dibuat di sini · terpisah dari umpan beranda · terlihat semua pengunjung selama 24 jam",
    createFeedTitle: "Buat postingan umpan beranda",
    createFeedText: "Postingan ini milik umpan beranda permanen. Sesudah bot pemeriksa hanya membaca tautan sumber yang wajib diisi dan tautan itu lolos, postingan langsung tampil sebagai kartu di umpan beranda, masuk hitungan umpan negara asalnya, dan dapat dicari, disukai, dikomentari, dibagikan, serta disimpan. Postingan ini tidak masuk lingkaran reels, tidak mempunyai hitung mundur, dan tidak terhapus sesudah 24 jam. Hanya pembuatnya yang dapat menghapusnya.",
    createFeedSend: "Unggah ke umpan beranda", createFeedToast: "Postingan umpan terunggah — sekarang tampil di umpan beranda",
    createFeedFailedTitle: "Postingan umpan ini gagal diterbitkan",
    createReel: "Buat reels",
    reelsEmpty: "Belum ada reels pengunjung yang masih hidup. Buat yang pertama — semua pengunjung dapat melihatnya selama 24 jam.",
    reelOpen: (title: string) => `Buka reels pengunjung: ${title}`,
    reelRemaining: (hours: number, minutes: number) =>
      hours > 0 ? `${hours} jam ${minutes} menit lagi` : minutes > 0 ? `${minutes} menit lagi` : "Kurang dari satu menit lagi",
    createReelTitle: "Buat reels pengunjung",
    createReelText: "Reels ini terpisah dari umpan dan tidak menjadi kartu umpan. Semua pengunjung dapat melihatnya tanpa akun selama tepat 24 jam; sesudah 24 jam reels ini terhapus otomatis dan seluruhnya, beserta foto, suka, dan komentarnya. Reels ini masuk ke daftar reels negara asalnya, dan lingkaran negara hanya tampil selama masih ada reels hidup untuk negara tersebut. Pilih negara asalnya dari daftar negara yang sama dengan umpan, lingkaran negara, dan daftar Semua negara. Bot pemeriksa hanya membaca tautan sumber yang wajib diisi.",
    createReelSend: "Unggah reels saya", createReelToast: "Reels terunggah — semua pengunjung dapat melihatnya selama 24 jam",
    createReelFailedTitle: "Reels ini gagal diterbitkan",
    deleteReel: "Hapus reels saya", deletedReelToast: "Reels dihapus",
    deleteReelTitle: (title: string) => `Hapus reels “${title}”?`,
    deleteReelText: "Reels ini beserta foto, suka, dan komentarnya akan dihapus untuk semua pengunjung sekarang, sebelum masa 24 jamnya selesai. Tindakan ini tidak dapat dibatalkan.",
    deleteReelFailed: "Reels gagal dihapus. Silakan coba lagi.",
    reelPhoto: "Foto reels pengunjung", yourReelPhoto: "Foto reels kamu",
    prevReel: "Reels sebelumnya", nextReel: "Reels berikutnya",
    justNow: "Baru saja",
    infoHandle: "Seret ke atas untuk membuka Tentang sepenuhnya, seret ke bawah untuk menutupnya",
    shareHandle: "Seret ke atas untuk membuka panel bagikan sepenuhnya, seret ke bawah untuk menutupnya",
    infoTitle: "Hanya kabar baik",
    infoText: (total: number, visitor: number) =>
      `Umpan sosial dengan satu aturan: hanya kabar baik. Umpan beranda permanen ini berisi ${total} cerita, termasuk ${visitor} postingan pengunjung. Tombol tambah pada navigasi bawah membuat postingan umpan beranda permanen. Tombol Buat reels pada panel Reels pengunjung membuat reels terpisah yang terlihat semua orang selama 24 jam sebelum terhapus.`,
    infoRuleGood: "Hanya kabar baik.",
    infoRuleGoodText: "Setiap cerita pada umpan beranda permanen adalah hal baik nyata yang terjadi di dunia, diperiksa terhadap sumbernya yang bernama dan dapat dibuka dari kartunya. Postingan umpan pengunjung berlabel “Dari kamu”, tampil di umpan beranda dan hitungan umpan negara asalnya, serta tetap tersimpan. Postingan itu tidak pernah masuk lingkaran reels dan tidak mempunyai hitung mundur 24 jam.",
    infoRuleCountry: "Postingan umpan dan reels masuk negaranya secara terpisah.",
    infoRuleCountryText: "Pilih negara tempat kejadiannya. Postingan umpan beranda masuk negara itu pada umpan permanen dan hitungan umpannya, tetapi tidak masuk lingkaran reels negara tersebut. Reels masuk daftar reels negara asalnya selama 24 jam, tetapi tidak menjadi kartu umpan dan tidak masuk hitungan umpan. Suka dan komentar keduanya juga terpisah.",
    infoRuleReview: "Bot pemeriksa memeriksa postingan umpan dan reels.",
    infoRuleReviewText: "Sebelum postingan umpan atau reels pengunjung tampil, bot pemeriksa hanya membaca tautan sumbernya. Bot membuka halaman itu dan memeriksa halaman tersebut benar kabar baik; judul dan isi cerita tidak diperiksa. Sumber yang kosong, mencurigakan, tidak dapat dibaca, atau bukan kabar baik akan ditolak. Isi yang tautan sumbernya lolos langsung tampil di tempat isi itu dibuat, tanpa antrean persetujuan manual.",
    infoRuleReels: "Reels pengunjung hidup selama 24 jam.",
    infoRuleReelsText: "Reels pengunjung hanya dibuat dengan tombol Buat reels pada panel Reels pengunjung. Reels terpisah dari postingan umpan dan tidak pernah menjadi kartu umpan atau masuk hitungan umpan. Semua pengunjung dapat melihat dan membuka reels yang masih hidup tanpa akun, beserta sumber, suka, komentar, dan bagikannya; hanya pembuatnya yang dapat menghapusnya lebih awal. Tepat 24 jam sesudah dibuat, reels terhapus otomatis dan seluruhnya dari server, beserta foto, suka, dan komentarnya. Setiap reels masuk ke daftar reels negara asalnya, dan lingkaran negara hanya tampil selama masih ada reels hidup untuk negara tersebut. Daftar reels Indonesia dan Bhutan yang sudah ada berjalan dengan hitung mundur 24 jam, lalu hilang bila tidak ada reels pengunjung baru yang masih hidup untuk negara tersebut; postingan umpan permanen tidak ditampilkan pada daftar itu dan tetap tersimpan di umpan beranda. Nama negara asal selaras dengan umpan, lingkaran negara, dan daftar Semua negara.",
    countLabels: ["Cerita", "Negara", "Postingan pengunjung", "Terkurasi"],
    sourcesLabel: (n: number) => `${n} sumber dalam umpan ini`, infoClose: "Kembali ke umpan",
    rot: ["baik", "hangat", "cerah", "indah"],
    loadError: "Umpan bersama tidak dapat dimuat.", retry: "Coba lagi",
    viewOnly: "Akses ini dapat membaca umpan tetapi tidak dapat membuat postingan umpan atau reels.",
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

/* A source link is required, because the checker bot reads only that link;
   a missing or wrong address blocks posting. */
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
  const maxBase64Length = 1_866_666; // ~1.4 MB of JPEG bytes
  const steps: { maxSide: number; quality: number }[] = [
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
  return {
    key: `curated:${s.id}`,
    kind: "curated",
    idNum: s.id,
    postId: null,
    region: s.region,
    cat: s.cat,
    color: s.color,
    sortMs: Date.UTC(y, m - 1, d),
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
  };
}

function visitorStory(p: VisitorPost): Story {
  const created = new Date(p.createdAt);
  const fmt = (locale: string) => {
    try {
      return new Intl.DateTimeFormat(locale, {
        day: "numeric",
        month: "short",
        year: "numeric",
        timeZone: "Asia/Jakarta",
      }).format(created);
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
    cat: "yours",
    color: "#e0f661",
    sortMs: created.getTime(),
    dateEn: fmt("en-GB"),
    dateId: fmt("id-ID"),
    placeEn: p.place,
    placeId: p.place,
    titleEn: p.title,
    titleId: p.title,
    summaryEn: p.body,
    summaryId: p.body,
    contextEn: [],
    contextId: [],
    sourceName: p.authorName ?? "",
    sourceUrl: p.sourceUrl,
    sharePath: `/story/post-${p.id}`,
    photoUrl: p.photoUrl,
    photoCredit: "",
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
  label,
  children,
}: {
  id?: string;
  open: boolean;
  onClose: () => void;
  label: string;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open ]);
  return (
    <dialog
      id={id}
      ref={ref}
      aria-label={label}
      onClose={onClose}
      onClick={(event) => {
        if (event.target === ref.current) onClose();
      }}
    >
      {children}
    </dialog>
  );
}

// The server explains a rejected post in Indonesian; in English mode the
// known reasons are shown in English instead. Unknown reasons pass through.
const CREATE_ERROR_EN: Record<string, string> = {
  "Bot pemeriksa menolak postingan ini karena tautan sumbernya kosong. Bot hanya membaca tautan sumbernya, jadi isi tautan sumber kabar baik lalu coba lagi.":
    "The checker bot rejected this post because its source link is empty. The bot only reads the source link, so add a good-news source link and try again.",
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
  "Akses ini hanya untuk melihat, tidak dapat menulis.": "This access is view-only and cannot post.",
  "Bot pemeriksa belum dapat dipakai di server ini, jadi postingan tidak diterbitkan. Pemilik umpan harus memeriksa pengaturan bot pemeriksa di server terlebih dahulu.":
    "The checker bot cannot be used on this server yet, so the post was not published. The feed owner must check the checker bot settings on the server first.",
  "Bot pemeriksa tidak dapat menilai tautan sumber saat ini, jadi postingan tidak diterbitkan. Coba lagi nanti.":
    "The checker bot cannot judge the source link right now, so the post was not published. Try again later.",
};

function createErrorReason(message: string, lang: Lang): string {
  return lang === "en" ? (CREATE_ERROR_EN[message] ?? message) : message;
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
  // Muiz's final filter layout, from his note of 24 Dec 2026:
  // row one All | Indonesia, row two All countries | View calendar.
  // No New or World tab and no time-range row; All countries opens
  // the country list and the calendar filters by day, Monday-Sunday
  // week, month, or year. Only one of the two panels opens at once.
  const [calendarOpen, setCalendarOpen] = useState(false);
  const [calendarMode, setCalendarMode] = useState<CalendarMode>("day");
  const [calendarView, setCalendarView] = useState(() => {
    const today = jakartaDateParts(Date.now());
    return { year: today.year, month: today.month };
  });
  const [calendarSelection, setCalendarSelection] =
    useState<CalendarSelection | null>(null);
  const [countryKey, setCountryKey] = useState<string | null>(null);
  const [countryOpen, setCountryOpen] = useState(false);
  // Whole-calendar-card stack: drag offset in pixels while a finger
  // or mouse pulls the front calendar card, plus the exit/return
  // animation state. Swiping up far enough sends the front card out
  // of the panel entirely; the previous year's calendar behind it
  // becomes the full front card. Swiping down brings the newer
  // year's card back in from the top.
  const [yearDrag, setYearDrag] = useState(0);
  const [yearCardAnim, setYearCardAnim] = useState<
    null | "exit-up" | "enter-start" | "enter"
  >(null);
  const yearDragStartRef = useRef<number | null>(null);
  const yearDragOffsetRef = useRef(0);
  const yearAnimTimerRef = useRef<number | null>(null);
  // Compact year list opened by tapping the year number, and
  // whether the visitor has explored away from the selected
  // period, so closing and reopening the calendar keeps their
  // place instead of jumping back.
  const [yearListOpen, setYearListOpen] = useState(false);
  const calendarExploredRef = useRef(false);
  const [countryAnim, setCountryAnim] = useState(false);
  // Full cards fetched by id for permanent posts outside the latest
  // 200, when a calendar/search/country choice shows an old year.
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
  // Saved reels are a personal browser preference, kept apart from
  // saved feed stories so the two never mix.
  const [savedReels, setSavedReels] = useState<Set<number>>(() => {
    try {
      const raw = window.localStorage.getItem("good-news-feed-saved-reels-v1");
      const parsed: unknown = raw ? JSON.parse(raw) : [];
      return new Set(
        Array.isArray(parsed)
          ? parsed.filter((x): x is number => typeof x === "number")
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
  const [shareStoryState, setShareStoryState] = useState<Story | null>(null);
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
  useEffect(() => {
    if (!shareStoryState) return;
    document.body.classList.add("share-sheet-active");
    document.body.style.setProperty("--share-parallax", "-12px");
    document.body.style.setProperty("--share-dim", "0.55");
    return () => {
      document.body.classList.remove("share-sheet-active", "share-sheet-dragging");
      document.body.style.removeProperty("--share-parallax");
      document.body.style.removeProperty("--share-dim");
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
  // The About sheet's drag handle: drag up to open it fully, drag down
  // to close it, with the page behind it moving slower (parallax).
  const [infoExpanded, setInfoExpanded] = useState(false);
  const [infoDragging, setInfoDragging] = useState(false);
  const infoSheetRef = useRef<HTMLDivElement>(null);
  const infoDragRef = useRef<{
    startY: number;
    dy: number;
    expanded: boolean;
    normalHeight: number;
    fullHeight: number;
    lastY: number;
    lastT: number;
    velocity: number;
  } | null>(null);
  const infoTargetExpandedRef = useRef(false);
  const infoClosingRef = useRef(false);
  const infoSettleTimer = useRef<number | undefined>(undefined);
  // While the About sheet is open, the background sits slightly shifted
  // and follows the sheet at a fraction of its movement (parallax); the
  // offset itself is updated from the drag, in the handlers below.
  useEffect(() => {
    if (!infoOpen) return;
    document.body.classList.add("info-sheet-active");
    document.body.style.setProperty("--info-parallax", "-12px");
    document.body.style.setProperty("--info-dim", "0.55");
    return () => {
      document.body.classList.remove("info-sheet-active", "info-sheet-dragging");
      document.body.style.removeProperty("--info-parallax");
      document.body.style.removeProperty("--info-dim");
    };
  }, [infoOpen]);
  useEffect(
    () => () => {
      window.clearTimeout(infoSettleTimer.current);
    },
    [],
  );
  // Visitor reels: the open reel is tracked by id and always read from
  // the shared server list, so every visitor sees the same live reels
  // and an expired or deleted reel closes instead of lingering.
  const [reelViewerState, setReelViewerState] = useState<{ countryKey: string; index: number } | null>(null);
  const [reelCommentOpen, setReelCommentOpen] = useState(false);
  const [reelCommentDraft, setReelCommentDraft] = useState("");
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
  const titleInputRef = useRef<HTMLInputElement>(null);
  const placeInputRef = useRef<HTMLInputElement>(null);
  const bodyInputRef = useRef<HTMLTextAreaElement>(null);
  const photoInputRef = useRef<HTMLInputElement>(null);
  const photoPickRef = useRef<HTMLLabelElement>(null);
  const sourceInputRef = useRef<HTMLInputElement>(null);
  const createSheetRef = useRef<HTMLFormElement>(null);

  const feed = useQuery({
    queryKey: ["feed", token],
    queryFn: () => api.listFeed({ token }),
    // One shared database: poll so a post another visitor creates or
    // deletes reaches this open page without a manual reload.
    refetchInterval: 30_000,
  });
  const data = feed.data;
  // The statistics indicator is tied to the feed query itself, not
  // decoration: LIVE only after a successful load, and PAUSED before
  // the first success, while a refresh attempt is failing, after the
  // latest refresh failed, or while fetching is paused offline. The
  // 30-second refetch above returns it to LIVE on the next success.
  const statisticsLive =
    feed.dataUpdatedAt > 0 &&
    feed.failureCount === 0 &&
    feed.errorUpdatedAt <= feed.dataUpdatedAt &&
    feed.fetchStatus !== "paused";
  // Live visitor reels are shared with every visitor, account or not.
  // The periodic refetch also lets the server delete a reel the moment
  // its 24 hours are over, even while this page stays open.
  const reelsQuery = useQuery({
    queryKey: ["reels", token],
    queryFn: () => api.listReels({ token }),
    refetchInterval: 30_000,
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

  // Full cards currently loaded: the 22 curated stories, the latest
  // 200 visitor posts, and any older visitor posts fetched by id for
  // a calendar/search/country choice.
  const stories = useMemo<Story[]>(() => {
    const byKey = new Map<string, Story>();
    for (const story of CURATED.map(curatedStory)) byKey.set(story.key, story);
    for (const post of [...(data?.posts ?? []), ...extraPosts]) {
      byKey.set(`post:${post.id}`, visitorStory(post));
    }
    return [...byKey.values()].sort(
      (a, b) => b.sortMs - a.sortMs || a.idNum - b.idNum,
    );
  }, [data, extraPosts]);
  const storyByKey = useMemo(
    () => new Map(stories.map((story) => [story.key, story])),
    [stories],
  );

  // One index entry for EVERY permanent-feed story, across all
  // years: curated stories from their source day, visitor posts from
  // the server calendar index (never only the latest 200 cards).
  // Calendar counts, country counts, search matching, the All count,
  // statistics, and the SHOWING numbers all read this same index, so
  // they cannot disagree with each other.
  interface FeedEntry {
    key: string;
    kind: "curated" | "post";
    idNum: number;
    sortMs: number;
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
      countryKey: story.countryKey,
      countryEn: story.countryEn,
      countryId: story.countryId,
      sourceName: story.sourceName,
      sourceUrl: story.sourceUrl,
      titleEn: story.titleEn,
      titleId: story.titleId,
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
    const visitorEntries = (data?.calendarPosts ?? []).map((post) => ({
      key: `post:${post.id}`,
      kind: "post" as const,
      idNum: post.id,
      sortMs: new Date(post.createdAt).getTime(),
      countryKey: post.countryKey,
      countryEn: post.countryEn,
      countryId: post.countryId,
      sourceName: post.authorName ?? "",
      sourceUrl: post.sourceUrl,
      titleEn: post.title,
      titleId: post.title,
      searchText: [
        post.title, post.body, post.place, post.sourceUrl ?? "",
        STR.en.cats.yours, STR.id.cats.yours,
        post.countryEn, post.countryId, post.countryCode,
      ]
        .join(" ")
        .toLowerCase(),
    }));
    return [...visitorEntries, ...curatedEntries].sort(
      (a, b) => b.sortMs - a.sortMs || a.idNum - b.idNum,
    );
  }, [data]);
  const totalStories = feedEntries.length;
  const visitorPostCount = data?.calendarPosts.length ?? 0;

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
      else window.history.replaceState(null, "", "/");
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
          window.history.replaceState(null, "", "/");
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
    return [...byKey.values()].sort((a, b) => {
      if (a.key === "indonesia") return -1;
      if (b.key === "indonesia") return 1;
      return (lang === "id" ? a.id : a.en).localeCompare(lang === "id" ? b.id : b.en);
    });
  }, [countries, liveReels, reelData, nowMs, lang]);

  // Search, source country, and calendar narrow one shared index.
  // Calendar counts are read from the search+country base, country
  // counts from the search+calendar base, and the visible cards and
  // the first SHOWING number from all three together, so every
  // number matches the result it promises. The second SHOWING
  // number is always the whole permanent feed.
  const searchEntries = useMemo(() => {
    const q = query.trim().toLowerCase();
    return q
      ? feedEntries.filter((entry) => entry.searchText.includes(q))
      : feedEntries;
  }, [feedEntries, query]);
  const calendarBaseEntries = useMemo(
    () =>
      countryKey
        ? searchEntries.filter((entry) => entry.countryKey === countryKey)
        : searchEntries,
    [searchEntries, countryKey],
  );
  const calendarData = useMemo(
    () => calendarCounts(calendarBaseEntries),
    [calendarBaseEntries],
  );
  const countryBaseEntries = useMemo(
    () =>
      calendarSelection
        ? searchEntries.filter((entry) =>
            inCalendarSelection(entry, calendarSelection),
          )
        : searchEntries,
    [searchEntries, calendarSelection],
  );
  const visibleEntries = useMemo(
    () =>
      countryKey
        ? countryBaseEntries.filter((entry) => entry.countryKey === countryKey)
        : countryBaseEntries,
    [countryBaseEntries, countryKey],
  );
  const visible = useMemo(
    () =>
      visibleEntries
        .map((entry) => storyByKey.get(entry.key))
        .filter((story): story is Story => Boolean(story)),
    [visibleEntries, storyByKey],
  );
  const missingVisibleCount = visibleEntries.length - visible.length;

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
  // (calendar year/month/week/day, search, country, liked, saved, or
  // a direct story address) when they sit outside the latest 200.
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
  // (Indonesia included), with counts from the search+calendar
  // base. Countries with no story on that base are not listed.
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

  // Orbit: pause off-screen, one turn then still.
  useEffect(() => {
    const orbit = orbitRef.current;
    if (!orbit || !("IntersectionObserver" in window)) return;
    const io = new IntersectionObserver(
      (entries) => {
        orbit.classList.toggle("motion-paused", !entries[0]?.isIntersecting);
      },
      { threshold: 0.05 },
    );
    io.observe(orbit);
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
        window.history.replaceState(null, "", "/");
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
      setCreateOpen(false);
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
      setCalendarSelection(null);
      setCalendarOpen(false);
      setCountryKey(null);
      setCountryOpen(false);
      setPage("home");
      showToast(t.createFeedToast);
      await invalidate();
      window.setTimeout(() => {
        scrollToFeedStart();
      }, 60);
    },
    onError: (error) =>
      setCreateError(error instanceof Error ? error.message : t.loadError),
  });

  const createReelMutation = useMutation({
    mutationFn: (args: Parameters<typeof api.createReel>[0]) => api.createReel(args),
    onSuccess: async (_result, args) => {
      setCreateOpen(false);
      setFormTitle("");
      setFormPlace("");
      setSelectedCountry(null);
      setFormBody("");
      setFormSource("");
      setSourceErrorShown(false);
      setCreateAttempted(false);
      setCreateError("");
      setFormPhoto(null);
      showToast(t.createReelToast);
      await invalidateReels();
      setReelViewerState({ countryKey: args.countryKey, index: 0 });
    },
    onError: (error) =>
      setCreateError(error instanceof Error ? error.message : t.loadError),
  });

  const deleteReelMutation = useMutation({
    mutationFn: (id: number) => api.deleteReel({ token, id }),
    onSuccess: (_result, id) => {
      setReelDeleteTarget(null);
      setReelDeleteFailed(false);
      setReelViewerState(null);
      setReelCommentOpen(false);
      setSavedReels((previous) => {
        if (!previous.has(id)) return previous;
        const next = new Set(previous);
        next.delete(id);
        try {
          window.localStorage.setItem(
            "good-news-feed-saved-reels-v1",
            JSON.stringify([...next]),
          );
        } catch {
          // Saved reels are a browser preference only.
        }
        return next;
      });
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

  const reelLikeMutation = useMutation({
    mutationFn: (reelId: number) => api.toggleReelLike({ token, reelId }),
    onSuccess: (result) => {
      showToast(result.liked ? t.likedToast : t.unlikedToast);
      void invalidateReels();
    },
    onError: (error) => showToast(error instanceof Error ? error.message : t.loadError),
  });

  const reelCommentMutation = useMutation({
    mutationFn: (args: { reelId: number; body: string }) =>
      api.addReelComment({ token, reelId: args.reelId, body: args.body }),
    onSuccess: () => {
      setReelCommentDraft("");
      void invalidateReels();
    },
    onError: (error) => showToast(error instanceof Error ? error.message : t.loadError),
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
    return story.kind === "post"
      ? story.placeEn
      : lang === "id"
        ? story.placeId
        : story.placeEn;
  }
  function storyDate(story: Story): string {
    const value = lang === "id" ? story.dateId : story.dateEn;
    return value || t.justNow;
  }
  function countryLabel(story: Story): string {
    if (story.kind === "post") return lang === "id" ? story.countryId : story.countryEn;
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

  function toggleSavedReel(reel: VisitorReel) {
    setSavedReels((previous) => {
      const next = new Set(previous);
      if (next.has(reel.id)) {
        next.delete(reel.id);
        showToast(t.unsavedToast);
      } else {
        next.add(reel.id);
        showToast(t.savedToast);
      }
      try {
        window.localStorage.setItem(
          "good-news-feed-saved-reels-v1",
          JSON.stringify([...next]),
        );
      } catch {
        /* saves simply will not persist */
      }
      return next;
    });
  }

  // Sharing a reel reuses the existing share sheet; the reel itself
  // stays separate from feed stories and their counts.
  function reelAsStory(reel: VisitorReel): Story {
    return {
      key: `reel:${reel.id}`,
      kind: "post",
      idNum: reel.id,
      postId: null,
      region: reel.region,
      cat: "yours",
      color: "#e0f661",
      sortMs: new Date(reel.createdAt).getTime(),
      dateEn: "",
      dateId: "",
      placeEn: reel.place,
      placeId: reel.place,
      titleEn: reel.title,
      titleId: reel.title,
      summaryEn: reel.body,
      summaryId: reel.body,
      contextEn: [],
      contextId: [],
      sourceName: reel.authorName ?? "",
      sourceUrl: reel.sourceUrl,
      sharePath: null,
      photoUrl: reel.photoUrl,
      photoCredit: "",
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

  // All is the reset for country and calendar: every permanent
  // story on the active search base, both panels closed, and the
  // calendar never forced open. The empty-state way back and the
  // brand/home reset also clear the search itself.
  function chooseAll(scroll = false, clearSearch = false) {
    if (clearSearch) setQuery("");
    setCalendarSelection(null);
    setCalendarOpen(false);
    setYearListOpen(false);
    calendarExploredRef.current = false;
    // All also returns the calendar to the newest year that has
    // stories on the remaining search base, so reopening View
    // calendar starts from the newest calendar card again.
    const base = clearSearch ? feedEntries : searchEntries;
    const newest = calendarCounts(base).years[0];
    if (newest) {
      const latestInYear = base
        .filter((entry) => storyCalendarDate(entry).year === newest.year)
        .sort((a, b) => b.sortMs - a.sortMs)[0];
      setCalendarView({
        year: newest.year,
        month: latestInYear ? storyCalendarDate(latestInYear).month : 1,
      });
    }
    setCountryKey(null);
    setCountryOpen(false);
    setPage("home");
    if (scroll) window.setTimeout(scrollToFeed, 40);
  }

  function showPage(next: Page) {
    setPage(next);
    window.scrollTo(0, 0);
  }

  function goHome() {
    chooseAll(false, true);
    showPage("home");
  }

  // Pressing a source-country or calendar choice goes straight to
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

  // All countries and View calendar share one panel space under
  // the two button rows: opening either one closes the other, and
  // closing a panel never clears the filter already chosen.
  function toggleCountries() {
    if (!countryOpen) setCalendarOpen(false);
    setCountryOpen((open) => !open);
  }

  // Choosing a country (the Indonesia button or a name in the
  // All countries list) narrows the same feed the calendar and
  // search are already narrowing, closes the panel, and glides to
  // the first resulting card (or the empty message).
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

  // Opening the calendar shows the selected period's month, unless
  // the visitor has explored to another year or month: closing and
  // reopening keeps that place. Opening or closing never moves the
  // page by itself.
  function toggleCalendar() {
    if (!calendarOpen) {
      setCountryOpen(false);
      if (calendarSelection && !calendarExploredRef.current) {
        setCalendarMode(calendarSelection.mode);
        if (calendarSelection.mode === "day" || calendarSelection.mode === "month") {
          setCalendarView({
            year: calendarSelection.year,
            month: calendarSelection.month,
          });
        } else if (calendarSelection.mode === "week") {
          const start = partsFromDayNumber(calendarSelection.startDayNumber);
          setCalendarView({ year: start.year, month: start.month });
        } else {
          const inYear = calendarBaseEntries
            .filter((entry) => storyCalendarDate(entry).year === calendarSelection.year)
            .sort((a, b) => b.sortMs - a.sortMs)[0];
          setCalendarView({
            year: calendarSelection.year,
            month: inYear ? storyCalendarDate(inYear).month : 1,
          });
        }
      }
    } else {
      setYearListOpen(false);
      calendarDragCancel();
    }
    setCalendarOpen((open) => !open);
  }

  // Choosing a day, week, month, or year closes the calendar,
  // narrows the feed, and glides to the first resulting card — or to
  // the empty message naming the chosen period.
  function chooseCalendarSelection(selection: CalendarSelection) {
    setCalendarSelection(selection);
    setCalendarMode(selection.mode);
    setCalendarOpen(false);
    setYearListOpen(false);
    calendarExploredRef.current = false;
    glideToFeedStart();
  }

  function clearCalendarSelection() {
    setCalendarSelection(null);
    glideToFeedStart();
  }

  function chooseCalendarDay(parts: CalendarDateParts) {
    if (calendarMode === "day") {
      if (calendarData.dayCount(parts) === 0) return;
      chooseCalendarSelection({ mode: "day", ...parts });
    } else if (calendarMode === "week") {
      const start = weekStartDayNumber(parts);
      if (calendarData.weekCount(start) === 0) return;
      chooseCalendarSelection({ mode: "week", startDayNumber: start });
    } else if (calendarMode === "month") {
      chooseCalendarSelection({ mode: "month", year: parts.year, month: parts.month });
    } else {
      chooseCalendarSelection({ mode: "year", year: parts.year });
    }
  }

  function chooseCalendarMonth(year: number, month: number) {
    if (calendarMode === "month") {
      chooseCalendarSelection({ mode: "month", year, month });
    } else {
      // In Day/Week/Year mode a month chip only moves the opened
      // month; it never silently becomes a filter.
      calendarExploredRef.current = true;
      setCalendarView({ year, month });
    }
  }

  // The calendar-card stack: the front card is the whole calendar
  // for the opened year, shaped like a feed hero card. Behind it,
  // peeking out at the bottom edge, are the full calendar cards of
  // the earlier years that have permanent-feed stories, newest of
  // those first. Empty years never enter the stack behind; the
  // front card itself can still be an empty opened year reached by
  // the month arrows, so the general calendar never skips a year.
  function olderStackYear() {
    return calendarData.years.find((item) => item.year < calendarView.year);
  }
  function newerStackYear() {
    return [...calendarData.years]
      .reverse()
      .find((item) => item.year > calendarView.year);
  }
  function moveYearStack(delta: number) {
    if (yearCardAnim) return;
    const target = delta > 0 ? olderStackYear() : newerStackYear();
    if (!target) return;
    calendarExploredRef.current = true;
    setYearListOpen(false);
    const showTarget = () =>
      setCalendarView((view) => ({ year: target.year, month: view.month }));
    yearDragOffsetRef.current = 0;
    setYearDrag(0);
    if (reducedMotion()) {
      showTarget();
      return;
    }
    if (delta > 0) {
      // The front calendar card keeps travelling up until it has
      // left the panel and disappeared; only then does the earlier
      // year's calendar behind it become the full front card.
      setYearCardAnim("exit-up");
      yearAnimTimerRef.current = window.setTimeout(() => {
        yearAnimTimerRef.current = null;
        showTarget();
        setYearCardAnim(null);
      }, 380);
    } else {
      // The newer year's card returns from above the panel and
      // settles back into the front, covering the earlier year.
      showTarget();
      setYearCardAnim("enter-start");
      requestAnimationFrame(() =>
        requestAnimationFrame(() => {
          setYearCardAnim("enter");
          yearAnimTimerRef.current = window.setTimeout(() => {
            yearAnimTimerRef.current = null;
            setYearCardAnim(null);
          }, 420);
        }),
      );
    }
  }
  // Dragging happens only on the front card's handle strip, never
  // on the date grid, so tapping dates and scrolling the page can
  // never fight the year gesture. A small drag settles back; past
  // the threshold the card leaves upward (earlier year) or the
  // newer year returns from the top. One year per completed drag.
  function calendarDragStart(event: React.PointerEvent<HTMLDivElement>) {
    if (yearCardAnim) return;
    yearDragStartRef.current = event.clientY;
    yearDragOffsetRef.current = 0;
    event.currentTarget.setPointerCapture(event.pointerId);
  }
  function calendarDragMove(event: React.PointerEvent<HTMLDivElement>) {
    if (yearDragStartRef.current === null) return;
    const raw = event.clientY - yearDragStartRef.current;
    const offset =
      raw < 0
        ? Math.max(raw, olderStackYear() ? -260 : -28)
        : Math.min(raw, newerStackYear() ? 150 : 28);
    yearDragOffsetRef.current = offset;
    setYearDrag(offset);
  }
  function calendarDragEnd() {
    if (yearDragStartRef.current === null) return;
    const offset = yearDragOffsetRef.current;
    yearDragStartRef.current = null;
    if (offset <= -72 && olderStackYear()) moveYearStack(1);
    else if (offset >= 72 && newerStackYear()) moveYearStack(-1);
    else {
      yearDragOffsetRef.current = 0;
      setYearDrag(0);
    }
  }
  function calendarDragCancel() {
    yearDragStartRef.current = null;
    yearDragOffsetRef.current = 0;
    setYearDrag(0);
  }
  // Tapping the year number opens a compact list of every year
  // that has stories; choosing one jumps straight to that year's
  // calendar card without swiping year by year.
  function jumpToStackYear(year: number) {
    calendarExploredRef.current = true;
    setYearListOpen(false);
    yearDragOffsetRef.current = 0;
    setYearDrag(0);
    setCalendarView((view) => ({ year, month: view.month }));
  }
  function chooseCalendarMode(mode: CalendarMode) {
    setCalendarMode(mode);
    if (mode !== "year") setYearListOpen(false);
    if (mode === "year") {
      // Year filtering only offers years that have stories: if the
      // opened year is empty on the current search/country base,
      // step to the nearest listed year instead of filtering to an
      // empty year by accident.
      const listed = calendarData.years.some(
        (item) => item.year === calendarView.year,
      );
      if (!listed) {
        const target = olderStackYear() ?? newerStackYear();
        if (target) {
          setCalendarView((view) => ({ year: target.year, month: view.month }));
        }
      }
    }
  }

  // The two entrances are deliberately separate. The plus button in
  // the bottom navigation creates a permanent home-feed post; only
  // Create reel in the Visitor reels panel creates a 24-hour reel.
  function openCreate(kind: "feed" | "reel") {
    if (!canWrite) {
      showToast(t.viewOnly);
      return;
    }
    setCreateKind(kind);
    setCreateAttempted(false);
    setCreateError("");
    setCreateOpen(true);
  }

  // ---- stacked cards, like the old version ----
  // The page does not scroll the window: the generated space root is
  // a fixed, overflow:auto element, so window.scrollY stays 0 and
  // window scroll events never fire while the feed moves inside that
  // root. Reading the window was the root cause of the ghost cards —
  // covering progress was always computed for scroll position 0, so
  // covered cards were never shrunk, dimmed, hidden, or made
  // untappable. The stack therefore reads and listens to the element
  // that actually scrolls.
  // Scroll mechanism: one source of truth. layoutStack measures each
  // card's natural position and height once; updateStack then derives
  // every card's state purely from the current scroll position and
  // those measurements — no remembered progress that can go stale when
  // a fast fling, a sudden stop, a direction reversal, or a resize
  // skips intermediate frames. The derived state is diffed against the
  // card's actual inline style, so anything that cleared or changed a
  // card behind the stack's back is corrected on the next update
  // instead of leaving a ghost fragment of an old card on screen.
  // A card the next card has (almost) fully covered is hidden and
  // removed from hit testing, so its buttons can neither show through
  // nor be tapped; until that point the visible stack edge, shrink,
  // and dim are exactly the old look. The card being covered is
  // promoted to its own compositor layer (the .stacking class) while
  // it shrinks and dims, so the phone does not repaint the whole
  // card — photo, shadow, dim overlay — on every scroll frame.
  interface StackCard {
    el: HTMLElement;
    top: number;
    h: number;
    docTop: number;
  }
  const stackMeta = useRef<StackCard[]>([]);
  const stackEndTop = useRef<number | null>(null);
  const stackObserver = useRef<ResizeObserver | null>(null);
  const stackContainerH = useRef(0);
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

  const updateStack = useCallback(() => {
    const meta = stackMeta.current;
    if (!meta.length) return;
    const y = scrollPosition();
    for (let i = 0; i < meta.length; i += 1) {
      const m = meta[i];
      if (!m) continue;
      const next = meta[i + 1];
      const nextDocTop = next ? next.docTop : stackEndTop.current;
      // Covering progress of this card, from the scroll position
      // alone. The next card rises until it pins at the same top; the
      // end card is not sticky and keeps rising over the last card.
      let p = 0;
      if (nextDocTop !== null && m.h > 0) {
        const nextTop = next ? Math.max(m.top, nextDocTop - y) : nextDocTop - y;
        p = Math.max(0, Math.min(1, (m.top + m.h - nextTop) / m.h));
      }
      // At 98.5% covered only a sliver of the stack edge remains;
      // hiding there keeps the edge visible for the whole rise while
      // guaranteeing a covered card never lingers into the next frame.
      const covered = p >= 0.985;
      const transform =
        p <= 0 ? "" : `scale(${Number((1 - 0.055 * p).toFixed(4))})`;
      const visibility = covered ? "hidden" : "";
      const pointerEvents = covered ? "none" : "";
      const dim =
        p <= 0 ? "" : String(Number((Math.round(0.42 * p * 200) / 200).toFixed(3)));
      const stacking = p > 0 && !covered;
      const style = m.el.style;
      if (style.transform !== transform) style.transform = transform;
      if (style.visibility !== visibility) style.visibility = visibility;
      if (style.pointerEvents !== pointerEvents) {
        style.pointerEvents = pointerEvents;
      }
      if (style.getPropertyValue("--stack-dim") !== dim) {
        if (dim) style.setProperty("--stack-dim", dim);
        else style.removeProperty("--stack-dim");
      }
      if (m.el.classList.contains("stacking") !== stacking) {
        m.el.classList.toggle("stacking", stacking);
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
    if (reducedMotion()) {
      stackObserver.current?.disconnect();
      stackObserver.current = null;
      for (const card of cards) {
        card.style.top = "";
        card.style.transform = "";
        card.style.visibility = "";
        card.style.pointerEvents = "";
        card.style.removeProperty("--stack-dim");
        card.classList.remove("stacking");
      }
      return;
    }
    const topNav = document.querySelector(".nav");
    const topClear = topNav
      ? Math.round(topNav.getBoundingClientRect().bottom) + 14
      : 96;
    const bottomNav = document.querySelector(".bottom-nav");
    const botClear = bottomNav
      ? Math.round(window.innerHeight - bottomNav.getBoundingClientRect().top) + 36
      : 116;
    // Clear every card first, then measure: no read/write interleaving,
    // and no paint can slip in between because this runs in one task.
    for (const card of cards) {
      card.style.transform = "";
      card.style.visibility = "";
      card.style.pointerEvents = "";
      card.style.removeProperty("--stack-dim");
      card.classList.remove("stacking");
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
    const tallest = heights.reduce((max, h) => Math.max(max, h), 0);
    const top = Math.min(topClear, window.innerHeight - tallest - botClear);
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
      card.style.top = `${top}px`;
      const h = heights[i] ?? 0;
      stackMeta.current.push({ el: card, top, h, docTop });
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
    updateStack();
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
    // The stack state is applied synchronously inside the scroll
    // event, before the browser paints that scroll position, so a
    // fast fling can never paint a frame where a covered card is
    // still visible. An animation-frame loop then keeps deriving the
    // state from the live scroll position on every frame while the
    // position is still moving (momentum included, where scroll
    // events can be throttled), and stops a few frames after the
    // position settles. scrollend settles the final state.
    let raf = 0;
    let lastY = scrollPosition();
    let stillFrames = 0;
    const scheduleUpdate = () => {
      if (raf) return;
      raf = requestAnimationFrame(() => {
        raf = 0;
        const y = scrollPosition();
        updateIsland(y);
        updateStack();
        if (y !== lastY) {
          lastY = y;
          stillFrames = 0;
        } else {
          stillFrames += 1;
        }
        if (stillFrames < 4) scheduleUpdate();
      });
    };
    const onScroll = () => {
      const scroller = stackScroller.current;
      const max = scroller
        ? scroller.scrollHeight - scroller.clientHeight
        : document.documentElement.scrollHeight - window.innerHeight;
      if (progressRef.current) {
        progressRef.current.style.width = `${
          max > 0 ? Math.min(100, (scrollPosition() / max) * 100) : 0
        }%`;
      }
      updateIsland();
      updateStack();
      lastY = scrollPosition();
      stillFrames = 0;
      scheduleUpdate();
    };
    const onScrollEnd = () => {
      updateIsland();
      updateStack();
      lastY = scrollPosition();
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
  const photoMissing = !formPhoto;
  const sourceMissing = !formSource.trim();
  const showTitleError = createAttempted && titleMissing;
  const showPlaceError = createAttempted && (placeMissing || placeCountryMissing);
  const showBodyError = createAttempted && bodyMissing;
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

  function submitPost(event: FormEvent) {
    event.preventDefault();
    if (createPostMutation.isPending || createReelMutation.isPending) return;
    // All fields are required: pressing post with any field empty shows
    // the red "required" note under each empty field and moves to the
    // first one, instead of posting.
    setCreateAttempted(true);
    const firstMissingKind = titleMissing
      ? "title"
      : placeMissing || placeCountryMissing
        ? "place"
        : bodyMissing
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
      photo: { dataBase64: formPhoto.dataBase64, mimeType: formPhoto.mimeType },
    };
    if (createKind === "feed") createPostMutation.mutate(args);
    else createReelMutation.mutate(args);
  }

  // Drag the create sheet's handle down to close it, like the old form.
  const dragState = useRef<{ startY: number; dy: number } | null>(null);
  function onGrabPointerDown(event: ReactPointerEvent<HTMLDivElement>) {
    dragState.current = { startY: event.clientY, dy: 0 };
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
    if (createSheetRef.current) createSheetRef.current.style.transform = "";
    if (dy > 110) setCreateOpen(false);
  }

  // The About sheet's circled handle. Dragging up grows the sheet to the
  // full height of the screen; dragging down from there shrinks it back, and
  // dragging down further slides it away and closes it. The page behind
  // moves in the same direction at about a third of the sheet's travel,
  // and the dim behind it lightens or deepens with the sheet — parallax.
  function infoViewportHeight() {
    return window.visualViewport?.height ?? window.innerHeight;
  }
  function setInfoParallax(offset: number) {
    const parallax = Math.max(-36, Math.min(48, -12 + offset * 0.35));
    const dim = Math.max(0.12, Math.min(0.7, 0.55 - offset * 0.0012));
    document.body.style.setProperty("--info-parallax", `${parallax}px`);
    document.body.style.setProperty("--info-dim", `${dim}`);
  }
  // Places the sheet for a drag of dy px from the given resting state.
  // The sheet's bottom edge stays anchored to the bottom of the
  // screen: dragging up grows its height until it fills the screen,
  // dragging down from full shrinks it back, and dragging down
  // further slides the whole sheet down under the finger.
  function applyInfoDrag(
    dy: number,
    expanded: boolean,
    normalHeight: number,
    fullHeight: number,
  ) {
    const sheet = infoSheetRef.current;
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
    // The upward rubber-band past full height stretches the sheet by
    // the same amount it lifts it, so its bottom edge never leaves
    // the bottom of the screen and nothing peeks out below it.
    if (translate < 0) height -= translate;
    sheet.style.height = `${height}px`;
    sheet.style.maxHeight = `${Math.max(fullHeight, height)}px`;
    sheet.style.transform = `translateY(${translate}px)`;
    setInfoParallax(offset);
  }
  // Animates the sheet to its resting state (normal or fully open), then
  // hands its size back to the stylesheet.
  function settleInfo(expanded: boolean, normalHeight: number, fullHeight: number) {
    const sheet = infoSheetRef.current;
    if (!sheet) return;
    infoTargetExpandedRef.current = expanded;
    window.clearTimeout(infoSettleTimer.current);
    requestAnimationFrame(() => {
      applyInfoDrag(
        expanded ? -(fullHeight - normalHeight) : 0,
        false,
        normalHeight,
        fullHeight,
      );
      setInfoExpanded(expanded);
      infoSettleTimer.current = window.setTimeout(() => {
        sheet.style.height = "";
        sheet.style.maxHeight = "";
        sheet.style.transform = "";
      }, 430);
    });
  }
  function finishInfoClose() {
    infoClosingRef.current = false;
    infoTargetExpandedRef.current = false;
    setInfoExpanded(false);
    setInfoDragging(false);
    setInfoOpen(false);
    const sheet = infoSheetRef.current;
    if (sheet) {
      sheet.style.height = "";
      sheet.style.maxHeight = "";
      sheet.style.transform = "";
    }
  }
  function animateInfoClose() {
    if (!infoOpen || infoClosingRef.current) return;
    infoClosingRef.current = true;
    const sheet = infoSheetRef.current;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (!sheet || reduced) {
      finishInfoClose();
      return;
    }
    setInfoDragging(false);
    document.body.classList.remove("info-sheet-dragging");
    window.clearTimeout(infoSettleTimer.current);
    requestAnimationFrame(() => {
      sheet.style.transform = `translateY(${infoViewportHeight()}px)`;
      document.body.style.setProperty("--info-parallax", "0px");
      document.body.style.setProperty("--info-dim", "0");
    });
    infoSettleTimer.current = window.setTimeout(finishInfoClose, 360);
  }
  function openInfo() {
    window.clearTimeout(infoSettleTimer.current);
    infoClosingRef.current = false;
    infoTargetExpandedRef.current = false;
    setInfoExpanded(false);
    setInfoDragging(false);
    const sheet = infoSheetRef.current;
    if (sheet) {
      sheet.style.height = "";
      sheet.style.maxHeight = "";
      sheet.style.transform = "";
    }
    setInfoOpen(true);
  }
  function onInfoGrabPointerDown(event: ReactPointerEvent<HTMLDivElement>) {
    const sheet = infoSheetRef.current;
    if (!sheet || infoClosingRef.current) return;
    window.clearTimeout(infoSettleTimer.current);
    const fullHeight = infoViewportHeight();
    const expanded = infoTargetExpandedRef.current;
    const normalHeight = expanded
      ? Math.min(sheet.scrollHeight, fullHeight * 0.88)
      : sheet.getBoundingClientRect().height;
    infoDragRef.current = {
      startY: event.clientY,
      dy: 0,
      expanded,
      normalHeight,
      fullHeight,
      lastY: event.clientY,
      lastT: event.timeStamp,
      velocity: 0,
    };
    setInfoDragging(true);
    document.body.classList.add("info-sheet-dragging");
    event.currentTarget.setPointerCapture(event.pointerId);
  }
  function onInfoGrabPointerMove(event: ReactPointerEvent<HTMLDivElement>) {
    const drag = infoDragRef.current;
    if (!drag) return;
    const dt = Math.max(1, event.timeStamp - drag.lastT);
    drag.velocity = (event.clientY - drag.lastY) / dt;
    drag.lastY = event.clientY;
    drag.lastT = event.timeStamp;
    drag.dy = event.clientY - drag.startY;
    applyInfoDrag(drag.dy, drag.expanded, drag.normalHeight, drag.fullHeight);
  }
  function onInfoGrabPointerEnd(
    cancelled: boolean,
    event: ReactPointerEvent<HTMLDivElement>,
  ) {
    const drag = infoDragRef.current;
    infoDragRef.current = null;
    setInfoDragging(false);
    document.body.classList.remove("info-sheet-dragging");
    if (!drag) return;
    const { dy, expanded, normalHeight, fullHeight } = drag;
    // A finger that paused before lifting is not a flick.
    const velocity = event.timeStamp - drag.lastT > 80 ? 0 : drag.velocity;
    const grow = fullHeight - normalHeight;
    if (cancelled) {
      settleInfo(expanded, normalHeight, fullHeight);
    } else if (!expanded) {
      if (dy > 110 || (dy > 40 && velocity > 0.6)) animateInfoClose();
      else if (dy < -70 || (dy < -30 && velocity < -0.5)) {
        settleInfo(true, normalHeight, fullHeight);
      } else settleInfo(false, normalHeight, fullHeight);
    } else if (dy > grow + 110 || (dy > grow + 40 && velocity > 0.6)) {
      animateInfoClose();
    } else if (dy > 70 || (dy > 30 && velocity > 0.5)) {
      settleInfo(false, normalHeight, fullHeight);
    } else {
      settleInfo(true, normalHeight, fullHeight);
    }
  }
  function onInfoGrabKeyDown(event: ReactKeyboardEvent<HTMLDivElement>) {
    const sheet = infoSheetRef.current;
    if (!sheet) return;
    const fullHeight = infoViewportHeight();
    const expanded = infoTargetExpandedRef.current;
    const normalHeight = expanded
      ? Math.min(sheet.scrollHeight, fullHeight * 0.88)
      : sheet.getBoundingClientRect().height;
    if (event.key === "ArrowUp") {
      event.preventDefault();
      if (!expanded) settleInfo(true, normalHeight, fullHeight);
    } else if (event.key === "ArrowDown") {
      event.preventDefault();
      if (expanded) settleInfo(false, normalHeight, fullHeight);
      else animateInfoClose();
    } else if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      settleInfo(!expanded, normalHeight, fullHeight);
    }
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
    shareClosingRef.current = false;
    shareTargetExpandedRef.current = false;
    setShareExpanded(false);
    setShareDragging(false);
    setShareStoryState(null);
    const sheet = shareSheetRef.current;
    if (sheet) {
      sheet.style.height = "";
      sheet.style.maxHeight = "";
      sheet.style.transform = "";
      sheet.style.removeProperty("--share-content-parallax");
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
    requestAnimationFrame(() => {
      sheet.style.transform = `translateY(${infoViewportHeight()}px)`;
      sheet.style.setProperty("--share-content-parallax", "-30px");
      document.body.style.setProperty("--share-parallax", "0px");
      document.body.style.setProperty("--share-dim", "0");
    });
    shareSettleTimer.current = window.setTimeout(finishShareClose, 360);
  }
  function openShare(story: Story) {
    window.clearTimeout(shareSettleTimer.current);
    shareClosingRef.current = false;
    shareTargetExpandedRef.current = false;
    setShareExpanded(false);
    setShareDragging(false);
    const sheet = shareSheetRef.current;
    if (sheet) {
      sheet.style.height = "";
      sheet.style.maxHeight = "";
      sheet.style.transform = "";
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
        <div className="post-head">
          <span className="avatar" aria-hidden="true">
            {author.charAt(0)}
          </span>
          <div className="who">
            <div className="name-row">
              <span className="name">{author}</span>
              <span className="cat-label">{t.cats[story.cat] ?? story.cat}</span>
            </div>
            <div className="meta">
              {storyDate(story)} · {storyPlace(story)}
            </div>
          </div>
          {story.kind === "post" && (
            <span className="count-pill">{label}</span>
          )}
        </div>
        <div
          className={loaded ? "photo loaded" : photoFailed ? "photo failed" : "photo"}
          onDoubleClick={() => {
            setBurstKey(story.key);
            window.setTimeout(() => setBurstKey(null), 700);
            if (!liked && canWrite) likeMutation.mutate(story.key);
          }}
        >
          <PhotoArt story={story} big={poster.big} sub={poster.sub} />
          {story.photoUrl && !photoFailed && (
            <>
              <img
                className="photo-img"
                src={story.photoUrl}
                alt={storyTitle(story)}
                loading={position < 2 ? "eager" : "lazy"}
                fetchPriority={listName === "home" && position === 0 ? "high" : "auto"}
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
              {story.kind === "post"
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
          <p className="summary">{storySummary(story)}</p>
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
        <h3>{t.endTitle}</h3>
        <p>{t.endText}</p>
        <button
          type="button"
          className="btn dark"
          onClick={() => window.scrollTo({ top: 0, behavior: "smooth" })}
        >
          {t.again} ↑
        </button>
      </section>
    );
  }

  function emptyCard(kind: "home" | "liked" | "saved") {
    // A calendar period that comes up empty names that period in
    // words and offers the way back to every story. When search or
    // source country is also narrowing, the wording names both.
    if (kind === "home" && calendarSelection) {
      const hasOtherFilter = query.trim().length > 0 || countryKey !== null;
      return (
        <section className="end-card empty-card">
          <p className="hand">good news</p>
          <h3>{calendarEmptyTitle(calendarSelection, lang, hasOtherFilter)}</h3>
          <p>{calendarEmptyText(calendarSelection, lang, hasOtherFilter)}</p>
          <button type="button" className="btn" onClick={() => chooseAll(false, true)}>
            {t.seeAllStories}
          </button>
        </section>
      );
    }
    const title =
      kind === "liked" ? t.likedEmptyTitle : kind === "saved" ? t.savedEmptyTitle : t.emptyTitle;
    const text =
      kind === "liked" ? t.likedEmptyText : kind === "saved" ? t.savedEmptyText : t.emptyText;
    return (
      <section className="end-card empty-card">
        <p className="hand">good news</p>
        <h3>{title}</h3>
        <p>{text}</p>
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
      </section>
    );
  }

  // The calendar panel is a stack of whole calendar cards shaped
  // like the feed hero cards. The front card is the opened year's
  // calendar: hand note and drag handle, full month name, big year,
  // story counts, twelve month choices, weekday abbreviations, and
  // the date grid. Earlier years' calendar cards peek from behind
  // its bottom edge. Dragging the front card up by its handle sends
  // it out of the panel until it disappears, and the previous
  // year's calendar becomes the full front card; dragging down
  // brings the newer year's card back from the top. Day/Week/
  // Month/Year chooses what a tap filters on the front card.
  function renderCalendarPanel() {
    const today = jakartaDateParts(nowMs);
    const todayNumber = dayNumber(today);
    const frontYear = calendarView.year;
    const frontYearCount =
      calendarData.years.find((item) => item.year === frontYear)?.count ?? 0;
    const olderYears = calendarData.years
      .filter((item) => item.year < frontYear)
      .slice(0, 2);
    const olderYear = olderYears[0];
    const newerYear = newerStackYear();
    const stackCards = [
      { year: frontYear, count: frontYearCount, depth: 0 },
      ...olderYears.map((item, index) => ({ ...item, depth: index + 1 })),
    ];
    const cardColors = ["var(--blue)", "var(--peach)", "var(--sage)"];
    // Parallax progress is tied directly to the drag distance:
    // the front card follows the finger in full, the card behind
    // rises, grows, and brightens more slowly, and the handle,
    // title, and month chips lag a few pixels behind the card
    // body. The date grid always moves with the body as one stable
    // layer. Reduced motion turns the layer offsets off.
    const parallaxOff = reducedMotion();
    const dragUpProgress = parallaxOff
      ? 0
      : yearCardAnim === "exit-up"
        ? 1
        : yearDrag < 0
          ? Math.min(1, -yearDrag / 220)
          : 0;
    const dragDownProgress =
      parallaxOff || yearDrag <= 0 ? 0 : Math.min(1, yearDrag / 150);
    const layerTransition =
      yearDragStartRef.current !== null || yearCardAnim === "enter-start"
        ? "none"
        : "transform .38s cubic-bezier(.32,.72,.24,1)";
    const selectedWeekStart =
      calendarSelection?.mode === "week" ? calendarSelection.startDayNumber : null;

    function renderYearCard(
      item: { year: number; count: number },
      depth: number,
    ) {
      const year = item.year;
      const interactive = depth === 0;
      const rows = monthGrid(year, calendarView.month);
      const viewedMonthCount = calendarData.monthCount(year, calendarView.month);
      const monthName = CALENDAR_MONTH_NAMES[lang][calendarView.month - 1];
      const selectedYear =
        calendarSelection?.mode === "year" && calendarSelection.year === year;
      const frontTransform =
        yearCardAnim === "exit-up" || yearCardAnim === "enter-start"
          ? "translateY(-115%)"
          : yearDrag > 0
            ? // Dragging down to bring the newer year back: the
              // current card sinks only part of the way, shrinks,
              // and dims toward the back of the stack.
              `translateY(${yearDrag * 0.35}px) scale(${1 - dragDownProgress * 0.012})`
            : `translateY(${yearDrag}px)`;
      const behindTransform =
        yearCardAnim === "enter-start" && depth === 1
          ? "translateY(46px) scale(0.99)"
          : depth === 1
            ? `translateY(${15 * (1 - dragUpProgress)}px) scale(${0.985 + dragUpProgress * 0.015})`
            : `translateY(${30 - dragUpProgress * 15}px) scale(${0.97 + dragUpProgress * 0.015})`;
      const cardFilter = interactive
        ? dragDownProgress > 0
          ? `brightness(${1 - dragDownProgress * 0.06})`
          : undefined
        : `brightness(${0.93 + dragUpProgress * 0.07}) saturate(${0.9 + dragUpProgress * 0.1})`;
      const cardShadow = !interactive
        ? undefined
        : yearCardAnim === "exit-up"
          ? "0 6px 18px rgba(0,0,0,.08),inset 0 1px 0 rgba(255,255,255,.65)"
          : `0 ${18 + dragUpProgress * 14}px ${50 + dragUpProgress * 22}px rgba(0,0,0,${0.13 + dragUpProgress * 0.05}),inset 0 1px 0 rgba(255,255,255,.65)`;
      return (
        <div
          key={year}
          className={
            interactive
              ? `calendar-year-card front${selectedYear ? " selected" : ""}`
              : "calendar-year-card behind"
          }
          data-calendar-year={year}
          aria-hidden={interactive ? undefined : true}
          inert={!interactive}
          style={{
            background: cardColors[(((year + 1) % 3) + 3) % 3],
            transform: interactive ? frontTransform : behindTransform,
            filter: cardFilter,
            boxShadow: cardShadow,
            zIndex: 3 - depth,
            transition:
              interactive &&
              (yearDragStartRef.current !== null ||
                yearCardAnim === "enter-start")
                ? "none"
                : undefined,
          }}
        >
          <div
            className="calendar-drag-handle"
            style={
              interactive
                ? {
                    transform: `translateY(${dragUpProgress * 18 - dragDownProgress * 12}px)`,
                    transition: layerTransition,
                  }
                : undefined
            }
            {...(interactive
              ? {
                  role: "button",
                  tabIndex: 0,
                  "aria-label": `${t.yearDragLabel}: ${year}, ${t.storiesCount(item.count)}`,
                  onPointerDown: calendarDragStart,
                  onPointerMove: calendarDragMove,
                  onPointerUp: calendarDragEnd,
                  onPointerCancel: calendarDragCancel,
                  onKeyDown: (event: React.KeyboardEvent<HTMLDivElement>) => {
                    if (event.key === "ArrowUp" || event.key === "ArrowDown") {
                      event.preventDefault();
                      moveYearStack(event.key === "ArrowUp" ? 1 : -1);
                      requestAnimationFrame(() => {
                        document
                          .querySelector<HTMLElement>(
                            ".calendar-year-card.front .calendar-drag-handle",
                          )
                          ?.focus();
                      });
                    } else if (
                      (event.key === "Enter" || event.key === " ") &&
                      calendarMode === "year" &&
                      frontYearCount > 0
                    ) {
                      event.preventDefault();
                      chooseCalendarSelection({ mode: "year", year: frontYear });
                    }
                  },
                }
              : {})}
          >
            <span className="hand calendar-hand" aria-hidden="true">
              {t.calendarHand}
            </span>
            <span className="calendar-grip" aria-hidden="true" />
            <span className="calendar-year-count">
              {year} · {t.storiesCount(item.count)}
            </span>
          </div>

          <div
            className="calendar-head"
            style={
              interactive
                ? {
                    transform: `translateY(${dragUpProgress * 14 - dragDownProgress * 10}px)`,
                    transition: layerTransition,
                  }
                : undefined
            }
          >
            <button
              type="button"
              className="calendar-arrow"
              aria-label={t.prevMonth}
              onClick={() => {
                calendarExploredRef.current = true;
                setCalendarView((view) => addMonths(view, -1));
              }}
            >
              ‹
            </button>
            <div className="calendar-title">
              {calendarMode === "month" && interactive ? (
                <button
                  type="button"
                  className="calendar-month-name"
                  aria-label={`${monthName} ${year}, ${t.storiesCount(viewedMonthCount)}`}
                  onClick={() =>
                    chooseCalendarSelection({
                      mode: "month",
                      year,
                      month: calendarView.month,
                    })
                  }
                >
                  {monthName}
                </button>
              ) : (
                <span className="calendar-month-name">{monthName}</span>
              )}
              <span className="calendar-title-row">
                <button
                  type="button"
                  className="calendar-year-button"
                  aria-label={`${t.chooseYear}: ${year}`}
                  aria-expanded={interactive ? yearListOpen : undefined}
                  aria-controls={interactive ? "calendar-year-list" : undefined}
                  onClick={() => {
                    chooseCalendarMode("year");
                    setYearListOpen((open) => !open);
                  }}
                >
                  {year}
                </button>
                <span className="calendar-month-count">
                  {t.storiesCount(viewedMonthCount)}
                </span>
              </span>
            </div>
            <button
              type="button"
              className="calendar-arrow"
              aria-label={t.nextMonth}
              onClick={() => {
                calendarExploredRef.current = true;
                setCalendarView((view) => addMonths(view, 1));
              }}
            >
              ›
            </button>
          </div>

          <div
            className="calendar-months"
            style={
              interactive
                ? {
                    transform: `translateY(${dragUpProgress * 7 - dragDownProgress * 5}px)`,
                    transition: layerTransition,
                  }
                : undefined
            }
          >
            {CALENDAR_MONTH_SHORT[lang].map((shortName, index) => {
              const month = index + 1;
              const count = calendarData.monthCount(year, month);
              const viewed = calendarView.month === month;
              const selected =
                calendarSelection?.mode === "month" &&
                calendarSelection.year === year &&
                calendarSelection.month === month;
              return (
                <button
                  key={shortName}
                  type="button"
                  className={[
                    "calendar-month-chip",
                    count > 0 ? "has" : "empty",
                    viewed ? "viewed" : "",
                    selected ? "selected" : "",
                  ]
                    .filter(Boolean)
                    .join(" ")}
                  aria-pressed={calendarMode === "month" ? selected : undefined}
                  aria-current={viewed ? "date" : undefined}
                  aria-label={`${CALENDAR_MONTH_NAMES[lang][index]} ${year}, ${t.storiesCount(count)}`}
                  onClick={() => chooseCalendarMonth(year, month)}
                >
                  <b>{shortName}</b>
                  <span>{count > 0 ? `● ${count}` : "0"}</span>
                </button>
              );
            })}
          </div>

          <div className="calendar-weekdays" aria-hidden="true">
            {CALENDAR_WEEKDAY_SHORT[lang].map((name) => (
              <div key={name}>{name}</div>
            ))}
          </div>
          <div className="calendar-weeks">
            {rows.map((row) => {
              const rowStart = row[0]?.dayNumber ?? 0;
              const rowSelected = selectedWeekStart === rowStart;
              return (
                <div
                  key={rowStart}
                  className={rowSelected ? "calendar-week selected" : "calendar-week"}
                >
                  {row.map((cell) => {
                    const count = calendarData.dayCount(cell.parts);
                    const weekCount = calendarData.weekCount(rowStart);
                    const disabled =
                      calendarMode === "day"
                        ? count === 0
                        : calendarMode === "week"
                          ? weekCount === 0
                          : false;
                    const selectedDay =
                      calendarSelection?.mode === "day" &&
                      calendarSelection.year === cell.parts.year &&
                      calendarSelection.month === cell.parts.month &&
                      calendarSelection.day === cell.parts.day;
                    const selectedMonth =
                      calendarSelection?.mode === "month" &&
                      calendarSelection.year === cell.parts.year &&
                      calendarSelection.month === cell.parts.month;
                    return (
                      <button
                        key={cell.dayNumber}
                        type="button"
                        disabled={disabled}
                        className={[
                          "calendar-day",
                          cell.inMonth ? "" : "outside",
                          count > 0 ? "has" : "empty",
                          cell.dayNumber === todayNumber ? "today" : "",
                          selectedDay || rowSelected ? "selected" : "",
                          selectedMonth && cell.inMonth ? "in-selected-month" : "",
                        ]
                          .filter(Boolean)
                          .join(" ")}
                        aria-pressed={
                          calendarMode === "day"
                            ? selectedDay
                            : calendarMode === "week"
                              ? rowSelected
                              : undefined
                        }
                        aria-label={`${formatCalendarDate(cell.parts, lang, true)}, ${t.storiesCount(count)}`}
                        onClick={() => chooseCalendarDay(cell.parts)}
                      >
                        <b>{cell.parts.day}</b>
                        <small>{count > 0 ? `● ${count}` : ""}</small>
                      </button>
                    );
                  })}
                </div>
              );
            })}
          </div>
        </div>
      );
    }

    return (
      <div
        className="calendar-panel"
        id="feed-calendar"
        role="group"
        aria-label={t.calendarGroup}
      >
        <div className="calendar-modes" role="group" aria-label={t.calendarModeGroup}>
          {CALENDAR_MODES.map((mode) => (
            <button
              key={mode}
              type="button"
              className={calendarMode === mode ? "on" : ""}
              aria-pressed={calendarMode === mode}
              onClick={() => chooseCalendarMode(mode)}
            >
              {CALENDAR_MODE_LABELS[lang][mode]}
            </button>
          ))}
        </div>

        <div
          className="calendar-stack"
          role="group"
          aria-label={t.yearList}
        >
          {[...stackCards]
            .reverse()
            .map((item) => renderYearCard(item, item.depth))}
          {(newerYear ||
            yearCardAnim === "enter-start" ||
            yearCardAnim === "enter") && (
            <div
              className="calendar-return-peek"
              role="button"
              tabIndex={newerYear ? 0 : -1}
              aria-label={t.returnHint(newerYear?.year ?? frontYear)}
              style={{
                background:
                  cardColors[
                    (((newerYear?.year ?? frontYear) + 1) % 3 + 3) % 3
                  ],
                transform: `translateY(${dragDownProgress * 70 - dragUpProgress * 10}px)`,
                opacity: 1 - dragDownProgress * 0.25,
                zIndex:
                  yearCardAnim === "enter-start" || yearCardAnim === "enter"
                    ? 2
                    : 4,
                transition:
                  yearDragStartRef.current !== null
                    ? "none"
                    : "transform .38s cubic-bezier(.32,.72,.24,1),opacity .38s ease",
              }}
              onPointerDown={calendarDragStart}
              onPointerMove={calendarDragMove}
              onPointerUp={calendarDragEnd}
              onPointerCancel={calendarDragCancel}
              onKeyDown={(event) => {
                if (event.key === "ArrowDown" || event.key === "Enter" || event.key === " ") {
                  event.preventDefault();
                  moveYearStack(-1);
                }
              }}
            >
              <span className="calendar-grip" aria-hidden="true" />
              <span>{t.returnHint(newerYear?.year ?? frontYear)}</span>
            </div>
          )}
        </div>

        {yearListOpen && calendarData.years.length > 0 && (
          <div
            className="calendar-year-list"
            id="calendar-year-list"
            role="group"
            aria-label={t.yearList}
          >
            {calendarData.years.map((item) => (
              <button
                key={item.year}
                type="button"
                className={item.year === frontYear ? "on" : ""}
                aria-pressed={item.year === frontYear}
                onClick={() => jumpToStackYear(item.year)}
              >
                {item.year}
                <span className="n">{item.count}</span>
              </button>
            ))}
          </div>
        )}

        <div className="calendar-year-nav">
          <button
            type="button"
            disabled={!olderYear || yearCardAnim !== null}
            aria-label={
              olderYear ? `${t.prevYear}: ${olderYear.year}` : t.prevYear
            }
            onClick={() => moveYearStack(1)}
          >
            ↑ {t.prevYear}
            {olderYear ? ` ${olderYear.year}` : ""}
          </button>
          <button
            type="button"
            disabled={!newerYear || yearCardAnim !== null}
            aria-label={
              newerYear ? `${t.nextYear}: ${newerYear.year}` : t.nextYear
            }
            onClick={() => moveYearStack(-1)}
          >
            ↓ {t.nextYear}
            {newerYear ? ` ${newerYear.year}` : ""}
          </button>
        </div>

        {calendarMode === "year" && (
          <button
            type="button"
            className="calendar-filter-year"
            disabled={frontYearCount === 0}
            onClick={() =>
              chooseCalendarSelection({ mode: "year", year: frontYear })
            }
          >
            {t.filterYear(frontYear)} · {t.storiesCount(frontYearCount)}
          </button>
        )}

        <p className="calendar-hint">{t.yearStackHint}</p>
        <p className="calendar-hint calendar-mode-hint">
          {t.calendarHints[calendarMode]}
        </p>
      </div>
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
  const allActive = !calendarSelection && !countryKey;
  const indonesiaActive = countryKey === "indonesia";
  const indonesiaCount = feedEntries.filter(
    (entry) => entry.countryKey === "indonesia",
  ).length;
  const createPending = createPostMutation.isPending || createReelMutation.isPending;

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
                        statisticsLive
                          ? lang === "id"
                            ? "Statistik aktif"
                            : "Live statistics"
                          : lang === "id"
                            ? "Statistik jeda"
                            : "Statistics paused"
                      }
                    >
                      <b
                        className={`hero-live${statisticsLive ? "" : " is-paused"}`}
                      >
                        <span>{pageText.hm2}</span>
                        <span>
                          {statisticsLive
                            ? "LIVE"
                            : lang === "id"
                              ? "JEDA"
                              : "PAUSED"}
                        </span>
                        <i className="hero-live-dot" aria-hidden="true" />
                      </b>
                    </div>
                    <div>
                      <b>{totalStories}</b>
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
            <div className="ticker" aria-hidden="true">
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
                          onClick={() => openCreate("reel")}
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
                                  {latestReel ? (
                                    <img src={latestReel.photoUrl} alt="" loading="lazy" decoding="async" />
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

                    <div className="feed-filter" role="group" aria-label={t.calendarGroup}>
                      <div className="feed-filter-row">
                        <button
                          type="button"
                          className={allActive ? "all-button on" : "all-button"}
                          aria-pressed={allActive}
                          onClick={() => chooseAll(false)}
                        >
                          {t.allLabel}
                          <span className="n">{totalStories}</span>
                        </button>
                        <button
                          type="button"
                          className={indonesiaActive ? "indonesia-button on" : "indonesia-button"}
                          aria-pressed={indonesiaActive}
                          onClick={() => chooseCountry("indonesia")}
                        >
                          {t.indonesiaLabel}
                          <span className="n">{indonesiaCount}</span>
                        </button>
                      </div>
                      <div className="feed-filter-row">
                        <button
                          type="button"
                          className={countryOpen ? "all-countries on" : "all-countries"}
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
                            className={countryOpen ? "calendar-chevron open" : "calendar-chevron"}
                            aria-hidden="true"
                          >
                            ⌄
                          </span>
                        </button>
                        <button
                          type="button"
                          className={calendarOpen ? "view-calendar on" : "view-calendar"}
                          aria-expanded={calendarOpen}
                          aria-controls="feed-calendar"
                          onClick={toggleCalendar}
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
                            <rect x="3.5" y="5" width="17" height="16" rx="3" />
                            <path d="M3.5 10h17M8 3v4M16 3v4" />
                            <path d="M7.5 14h.01M12 14h.01M16.5 14h.01M7.5 17.5h.01M12 17.5h.01" />
                          </svg>
                          <span>{calendarOpen ? t.hideCalendar : t.viewCalendar}</span>
                          <span
                            className={calendarOpen ? "calendar-chevron open" : "calendar-chevron"}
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
                              <span className="n">{countryBaseEntries.length}</span>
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
                                <span className="n">{chip.n}</span>
                              </button>
                            ))}
                          </div>
                        </div>
                      )}
                      {calendarOpen && renderCalendarPanel()}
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

                  {(calendarSelection || selectedCountryChip) && (
                    <div className="active-filters">
                      {calendarSelection && (
                        <span className="active-filter">
                          {t.calendarActive(
                            calendarSelectionLabel(calendarSelection, lang),
                            visibleEntries.length,
                          )}
                          <button
                            type="button"
                            aria-label={t.clearCalendar}
                            onClick={clearCalendarSelection}
                          >
                            ×
                          </button>
                        </span>
                      )}
                      {selectedCountryChip && (
                        <span className="active-filter">
                          {t.countryActive(
                            lang === "id"
                              ? selectedCountryChip.id
                              : selectedCountryChip.en,
                            visibleEntries.length,
                          )}
                          <button
                            type="button"
                            aria-label={t.clearCountry}
                            onClick={clearCountry}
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
                    <p>{pageText.ctaP}</p>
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
                <span>{pageText.footNote2}</span>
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
          onClick={goHome}
        >
          <Icon name="home" />
          {t.home}
        </button>
        <button
          type="button"
          className={page === "liked" ? "on" : ""}
          aria-current={page === "liked" ? "page" : undefined}
          onClick={() => showPage("liked")}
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
          onClick={() => openCreate("feed")}
        >
          <Icon name="plus" />
        </button>
        <button
          type="button"
          className={page === "saved" ? "on" : ""}
          aria-current={page === "saved" ? "page" : undefined}
          onClick={() => showPage("saved")}
        >
          <span className="badge">
            <Icon name="bookmark" />
          </span>
          {t.savedTab}
        </button>
        <button type="button" onClick={openInfo}>
          <Icon name="info" />
          {t.info}
        </button>
      </nav>

      <SheetDialog
        open={detail !== null}
        onClose={closeDetail}
        label={detail ? storyTitle(detail) : t.read}
      >
        {detail && (
          <div className="sheet detail-sheet">
            <div className="grab" aria-hidden="true" />
            <div className="detail-scroll" tabIndex={0}>
              <span className="pchip">
                {t.cats[detail.cat] ?? detail.cat} · {countryLabel(detail)}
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
                {storyPlace(detail)} · {storyDate(detail)} · {authorLabel(detail)}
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
              <button type="button" className="btn ghost" onClick={closeDetail}>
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
                        onClick={animateShareClose}
                      >
                        {inner}
                      </a>
                    ) : (
                      <button
                        key={option.key}
                        type="button"
                        onClick={() => {
                          if (option.key === "copy") {
                            copyText(destinations.copyText || `${text} — ${storySummary(story)}`, t.copied, () =>
                              setShareCopied(true),
                            );
                          } else {
                            let copied = legacyCopy(destinations.instagramCopyText);
                            if (navigator.clipboard?.writeText) {
                              navigator.clipboard
                              .writeText(destinations.instagramCopyText)
                              .catch(() => undefined);
                              copied = true;
                            }
                            setShareNote(copied ? t.igCopied : t.copyFailed);
                            window.open("https://www.instagram.com/", "_blank", "noopener");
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
        open={commentStory !== null}
        onClose={() => setCommentStory(null)}
        label={t.cmtTitle}
      >
        {commentStory && (
          <div className="sheet">
            <div className="grab" aria-hidden="true" />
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
        open={
          reelCommentOpen &&
          (reelViewer !== undefined || legacyViewerStory !== undefined)
        }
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
        id="create-dialog"
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        label={createKind === "feed" ? t.createFeedTitle : t.createReelTitle}
      >
        <form className="sheet" ref={createSheetRef} onSubmit={submitPost} noValidate>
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
          {/* createPost and createReel share identical field limits. */}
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
          <div className="field">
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
              maxLength={320} required
              id="create-input-body"
              ref={bodyInputRef}
              placeholder={t.createBodyPh}
              aria-invalid={showBodyError ? true : undefined}
              aria-describedby={showBodyError ? "create-body-error" : undefined}
              value={formBody}
              onChange={(event) => setFormBody(event.target.value)}
            />
            {showBodyError && (
              <p className="field-error" id="create-body-error" role="alert">
                {t.createBodyRequired}
              </p>
            )}
          </div>
          <div className="field">
            <label htmlFor="create-input-photo">{t.createPhotoLabel}</label>
            <label
              className={showPhotoError ? "photo-pick is-invalid" : "photo-pick"}
              ref={photoPickRef}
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
            </label>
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
              onClick={() => setCreateOpen(false)}
            >
              {t.dlgClose}
            </button>
          </div>
        </form>
      </SheetDialog>

      <SheetDialog
        id="info-dialog"
        open={infoOpen}
        onClose={animateInfoClose}
        label={t.infoTitle}
      >
        <div
          className={`sheet info-sheet${infoExpanded ? " info-sheet-full" : ""}${
            infoDragging ? " info-sheet-dragging" : ""
          }`}
          ref={infoSheetRef}
        >
          <div
            className="grab info-grab"
            role="button"
            tabIndex={0}
            aria-expanded={infoExpanded}
            aria-label={t.infoHandle}
            onPointerDown={onInfoGrabPointerDown}
            onPointerMove={onInfoGrabPointerMove}
            onPointerUp={(event) => onInfoGrabPointerEnd(false, event)}
            onPointerCancel={(event) => onInfoGrabPointerEnd(true, event)}
            onKeyDown={onInfoGrabKeyDown}
          />
          <h3>{t.infoTitle}</h3>
          <p>{t.infoText(totalStories, visitorPostCount)}</p>
          <div className="counts">
            {t.countLabels.map((label, i) => (
              <div key={label}>
                <b>
                  {[totalStories, countries.length, visitorPostCount, CURATED.length][i]}
                </b>
                <span>{label}</span>
              </div>
            ))}
          </div>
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
            <button type="button" className="btn" onClick={animateInfoClose}>
              {t.infoClose}
            </button>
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
            className="viewer-card reel-card"
            style={{ "--c": legacyViewerStory.color } as CSSProperties}
          >
            <div className="reel-photo">
              {legacyViewerStory.photoUrl && (
                <img
                  className="reel-img"
                  src={legacyViewerStory.photoUrl}
                  alt={storyTitle(legacyViewerStory)}
                />
              )}
              <div className="viewer-shade" aria-hidden="true" />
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
            <div className="viewer-caption reel-caption">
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
              <p>{storySummary(legacyViewerStory)}</p>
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

      {reelViewer && (
        <div
          className="viewer open reel-viewer"
          role="dialog"
          aria-modal="true"
          aria-label={reelViewer.title}
        >
          <div className="viewer-card reel-card" style={{ "--c": "#e0f661" } as CSSProperties}>
            <div className="reel-photo">
              <img
                className="reel-img"
                src={reelViewer.photoUrl}
                alt={reelViewer.title}
              />
              <div className="viewer-shade" aria-hidden="true" />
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
                    <span className="cat-label">{t.reelsTitle}</span>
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
            <div className="viewer-caption reel-caption">
              <p className="viewer-credit">
                {reelViewer.canDelete && !isOwnerViewer ? t.yourReelPhoto : t.reelPhoto}
              </p>
              <h3>{reelViewer.title}</h3>
              <p>{reelViewer.body}</p>
              <p className="reel-meta">
                {placeWithoutCountry(
                  reelViewer.place,
                  reelCountryLabel(reelViewer),
                ) || reelCountryLabel(reelViewer)}
              </p>
              <div className="viewer-actions reel-actions">
                <a
                  className="btn"
                  href={reelViewer.sourceUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  {t.source} ↗
                </a>
                <button
                  type="button"
                  className={
                    (reelData?.myLikes ?? []).includes(reelViewer.id)
                      ? "viewer-like liked"
                      : "viewer-like"
                  }
                  aria-label={`${t.like}: ${reelData?.likeCounts[String(reelViewer.id)] ?? 0}`}
                  aria-pressed={(reelData?.myLikes ?? []).includes(reelViewer.id)}
                  disabled={!canWrite || reelLikeMutation.isPending}
                  onClick={() => reelLikeMutation.mutate(reelViewer.id)}
                >
                  <Icon name="heart" />
                  <span>{reelData?.likeCounts[String(reelViewer.id)] ?? 0}</span>
                </button>
              </div>
              <div className="reel-action-row">
                <button
                  type="button"
                  aria-label={`${t.comment}: ${reelComments.length}`}
                  onClick={() => setReelCommentOpen(true)}
                >
                  <Icon name="comment" />
                  {t.comment} {reelComments.length}
                </button>
                <button
                  type="button"
                  aria-label={t.share}
                  onClick={() => openShare(reelAsStory(reelViewer))}
                >
                  <Icon name="share" />
                  {t.share}
                </button>
                <button
                  type="button"
                  className={savedReels.has(reelViewer.id) ? "on" : ""}
                  aria-label={t.save}
                  aria-pressed={savedReels.has(reelViewer.id)}
                  onClick={() => toggleSavedReel(reelViewer)}
                >
                  <Icon name="bookmark" />
                  {t.save}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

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
            <h3 id="reel-delete-dialog-title">{t.deleteReelTitle(reelDeleteTarget.title)}</h3>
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
