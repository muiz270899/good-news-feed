// Good News Feed — the shared version. The look, layout, copy and
// behaviour mirror the original version (good-news-feed/index.html)
// exactly; only the storage changed: visitor posts, likes and comments
// live on the server so every visitor sees the same feed. Where the old
// copy described browser-only storage, the words say "every visitor"
// instead — everything else is the old text verbatim.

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
import { useSpaceViewer } from "@hatch/space-sdk/client";
import { actionFields } from "@hatch/space-sdk/fields" with { type: "macro" };
import type { Actions } from "../../server/src/actions";
import { api, type ApiResponse } from "./api";
import { CURATED } from "./stories";

const FIELDS = actionFields<typeof Actions>();

type Lang = "en" | "id";
type Filter = "all" | "new" | "indonesia" | "world";
type Page = "home" | "liked" | "saved";
type FeedData = ApiResponse<typeof api, "listFeed">;
type VisitorPost = FeedData["posts"][number];
type FeedComment = FeedData["comments"][number];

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
  sourceName: string;
  sourceUrl: string | null;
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
    heroP: "A social feed with one rule: every post is a real, verifiable good thing — from Indonesia and across the world — linked straight to its named source. No account. No outrage. Just proof the world is still working.",
    heroCta1: "Start reading", heroCta2: "How stories are found",
    hm1: "verified stories", hm2: "from Indonesia", hm3: "source-linked", hm4: "accounts needed",
    c1: "Indonesia", c2: "Wildlife", c3: "Health", c4: "People",
    feedHand: "the 22 Dec 2026 harvest", feedH2: "The feed. Nothing but good.",
    feedP: "Tap a country circle to open that country's stories full-screen, one after another, like Instagram. Like, comment, share, and save — every post links straight to its named source.",
    feedNote: "every card = one checked source",
    aboutHand: "what is this?", aboutH2: "A feed that refuses to ruin your day.",
    aboutP: "Most feeds are engineered to make you angry, because anger keeps you scrolling. This one is engineered the other way: stories are curated against a named source before they ship.",
    orbitCore: "good news only",
    sats: ["Wildlife", "Health", "Schools", "Oceans", "Forests", "Villages", "Science", "Kids"],
    pr1h: "Real stories, named sources",
    pr1p: "Every post links to a named publisher — a UN agency, a zoo, a university, a city government. Where an outlet carried another organisation's report, that origin is named on the card too. If you cannot check it, it does not ship.",
    pr2h: "Indonesia first, world included",
    pr2p: "Ten of the first twenty-two stories are Indonesian: orangutans returning to Kalimantan's forest, students winning robotics medals, 2,018 schools earning environmental awards.",
    pr3h: "Open to everyone",
    pr3p: "No sign-up, no paywall, no algorithm deciding what you feel. Open New for the latest stories first, or filter by Indonesia or the world, search, and read the original in one tap.",
    bbHand: "the usual feed", bbH2: "Too many things pulling you away from what actually matters.",
    dooms: ["another crisis", "more outrage", "who is winning the argument?", "breaking: everything is broken", "doom, updated hourly", "rage bait"],
    bbSwap: "so we built the opposite →", bbCta: "See the good news",
    faqHand: "good questions", faqH2: "Straight answers.",
    faqP: "Everything about where the stories come from and what this feed is for.",
    faq: [
      ["Do I need an account to read?", "No. The feed is public and free for everyone, forever. No sign-up, no paywall, no tracking — open the page and read. Posts, likes, and comments are shared with every visitor and stay here after you reload, on any device."],
      ["Are these stories real?", "Yes. Every post is a real reported event linked to a named publisher — a UN agency, a zoo, a university, a government. Tap “Read at the source” on any post and check it yourself."],
      ["Why so much Indonesia?", "Because good news is local first. Ten of the first twenty-two stories are Indonesian, six more are Southeast Asian (Bhutan counted in WHO's Southeast Asia region), and six come from the wider world."],
      ["What is the New tab?", "Every story in the feed, newest first — so when you come back, the latest good news is at the top and older stories follow below it."],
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
    heroP: "Umpan sosial dengan satu aturan: setiap kiriman adalah hal baik yang nyata dan bisa diverifikasi — dari Indonesia dan seluruh dunia — tertaut langsung ke sumber bernama. Tanpa akun. Tanpa kemarahan. Hanya bukti dunia masih bekerja.",
    heroCta1: "Mulai membaca", heroCta2: "Cara cerita ditemukan",
    hm1: "cerita terverifikasi", hm2: "dari Indonesia", hm3: "tertaut ke sumber", hm4: "akun dibutuhkan",
    c1: "Indonesia", c2: "Satwa liar", c3: "Kesehatan", c4: "Manusia",
    feedHand: "panen 22 Des 2026", feedH2: "Umpannya. Tidak ada selain yang baik.",
    feedP: "Ketuk lingkaran negara untuk membuka cerita negara itu layar penuh berurutan, seperti Instagram. Sukai, komentari, bagikan, dan simpan — setiap kiriman tertaut langsung ke sumbernya yang bernama.",
    feedNote: "setiap kartu = satu sumber terperiksa",
    aboutHand: "apa ini?", aboutH2: "Umpan yang menolak merusak harimu.",
    aboutP: "Kebanyakan umpan dirancang membuatmu marah, karena kemarahan membuatmu terus menggulir. Umpan ini dirancang sebaliknya: cerita dikurasi dengan memeriksa sumber bernama sebelum diterbitkan.",
    orbitCore: "hanya kabar baik",
    sats: ["Satwa", "Sehat", "Sekolah", "Laut", "Hutan", "Desa", "Sains", "Anak"],
    pr1h: "Cerita nyata, sumber bernama",
    pr1p: "Setiap kiriman tertaut ke penerbit bernama — lembaga PBB, kebun binatang, universitas, pemerintah kota. Jika sebuah media memuat laporan organisasi lain, asal laporan itu juga disebut pada kartu. Jika tidak bisa diperiksa, tidak diterbitkan.",
    pr2h: "Indonesia dulu, dunia ikut",
    pr2p: "Sepuluh dari dua puluh dua cerita pertama berasal dari Indonesia: orangutan kembali ke hutan Kalimantan, siswa memenangkan medali robotik, 2.018 sekolah meraih penghargaan lingkungan.",
    pr3h: "Terbuka untuk semua orang",
    pr3p: "Tanpa pendaftaran, tanpa dinding bayar, tanpa algoritma yang menentukan perasaanmu. Buka Baru untuk cerita paling baru dahulu, atau saring menurut Indonesia atau dunia, cari, dan baca sumber aslinya dalam satu ketukan.",
    bbHand: "umpan yang biasa", bbH2: "Terlalu banyak hal menarikmu menjauh dari yang benar-benar penting.",
    dooms: ["krisis lagi", "kemarahan lagi", "siapa menang debat?", "terkini: semua rusak", "malapetaka, diperbarui tiap jam", "umpan kemarahan"],
    bbSwap: "jadi kami membuat kebalikannya →", bbCta: "Lihat kabar baiknya",
    faqHand: "pertanyaan bagus", faqH2: "Jawaban lurus.",
    faqP: "Semua tentang asal cerita dan untuk apa halaman ini.",
    faq: [
      ["Apakah saya perlu akun untuk membaca?", "Tidak. Umpannya publik dan gratis untuk siapa pun, selamanya. Tidak ada pendaftaran, tidak ada dinding bayar, dan tidak ada pelacakan — buka halamannya dan baca. Unggahan, suka, dan komentar terlihat semua pengunjung dan tetap ada juga sesudah dimuat ulang, pada perangkat mana pun."],
      ["Apakah cerita ini nyata?", "Ya. Setiap kiriman adalah peristiwa nyata yang dilaporkan dan tertaut ke penerbit bernama — lembaga PBB, kebun binatang, universitas, pemerintah. Ketuk “Baca di sumbernya” pada kiriman mana pun dan periksa sendiri."],
      ["Mengapa banyak Indonesia?", "Karena kabar baik itu lokal dulu. Sepuluh dari dua puluh dua cerita pertama berasal dari Indonesia, enam lagi Asia Tenggara (Bhutan dihitung dalam kawasan Asia Tenggara WHO), dan enam dari dunia yang lebih luas."],
      ["Apa itu tab Baru?", "Semua cerita di umpan, paling baru dahulu — jadi ketika kamu kembali, kabar baik paling baru ada di atas dan cerita yang lebih lama menyusul di bawahnya."],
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
    tabs: [["all", "All"], ["new", "New"], ["indonesia", "Indonesia"], ["world", "World"]] as [Filter, string][],
    worldCountries: "Source countries", allWorld: "All world",
    cats: { wildlife: "Wildlife", environment: "Environment", community: "Community", health: "Health", innovation: "Innovation", yours: "From you" } as Record<string, string>,
    regions: { id: "Indonesia", sea: "Southeast Asia", world: "World" } as Record<string, string>,
    like: "Like", photo: "Photo", comment: "Comment", save: "Save", share: "Share", read: "Read story", source: "Read at the source",
    home: "Home", likedTab: "Liked", savedTab: "Saved", info: "About", add: "Add good news",
    searchPh: "Search stories, places, sources…", searchLabel: "Search stories",
    count: (n: number, total: number) => `Showing ${n} of ${total} stories`,
    emptyTitle: "Nothing here yet", emptyText: "No story matches. Try another word, or go back to the full feed.", reset: "Show all 22 stories",
    savedEmptyTitle: "No saved stories yet", savedEmptyText: "Tap Save on any story and it will wait for you here, even after you reload.",
    likedEmptyTitle: "No liked stories yet", likedEmptyText: "Tap Like on any story and it will wait for you here, even after you reload.",
    likedPageHand: "your favourites", likedPageTitle: "Liked feed", likedPageText: "Every story you liked, gathered in one place. Tap Like again on a story to take it off this page.",
    savedPageHand: "kept for later", savedPageTitle: "Saved feed", savedPageText: "Every story you saved, gathered in one place. Tap the save icon again on a story to take it off this page.",
    backHome: "Back to home", pageCount: (n: number) => (n === 1 ? "1 story" : `${n} stories`),
    likedEndTitle: "That's everything you liked.", savedEndTitle: "That's everything you saved.", pageEndText: "Head back to the main feed for more good things.",
    endHand: "that's the feed", endTitle: "22 good things, done.", endText: "Every story above is real and linked to its named source. Come back tomorrow for more of the good stuff.", again: "Back to the top",
    copied: "Source link copied", copiedBtn: "Copied", copyFailed: "Could not copy the link",
    likedToast: "Liked", unlikedToast: "Removed from liked", savedToast: "Saved", unsavedToast: "Removed from saved",
    dlgSource: "Open the source", dlgCopy: "Copy link", dlgClose: "Close", shareTitle: "Share this story",
    igCopied: "Link copied — paste it into your Instagram post, story, or message.",
    cmtTitle: "Comments", cmtEmpty: "No comments yet. Say something kind.", cmtLabel: "Your comment", cmtPh: "Write a kind comment…", cmtSend: "Post comment", you: "You",
    visitor: "A visitor", owner: "Feed owner", visitorPhoto: "Visitor photo", cmtDelete: "Delete",
    createTitle: "Share good news",
    createText: "Add a good thing you saw. Choose its country in Place: it joins that country's story circle and feed, labelled as yours, and every visitor can see it — even after you reload, on any device. The 22 verified stories keep their named sources.",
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
    createPhotoHint: "From your phone or computer, shown on your post for every visitor.",
    createPhotoBad: "That file is not a photo",
    createSourceLabel: "Source link", createSourcePh: "https://… the checker bot reads only this link",
    createSourceBad: "⚠ Add a source link with a correct address — for example https://example.com. The checker bot only reads this link.",
    createFailedTitle: "This post was not published",
    yourPhoto: "Your photo",
    createSend: "Post to my feed", createSending: "Checking the source link…",
    createToast: "Posted to its country feed — every visitor can see it",
    deletePost: "Delete my post", deleteConfirm: "Tap again to delete", deleteConfirmShort: "Delete?", deletedToast: "Post deleted",
    createHandle: "Drag up to open the form fully, drag down to close it",
    createStory: "Create story", createStoryTitle: "Create your story",
    createStoryText: "Add a photo, a headline, and choose the country it happened in. Your story joins that country's circle and feed for every visitor to open full-screen with its other stories.",
    createStorySend: "Post my story", createStoryToast: "Posted in its country circle",
    justNow: "Just now",
    infoHandle: "Drag up to open About fully, drag down to close it",
    infoTitle: "Only the good stuff",
    infoText: (total: number, visitor: number) =>
      `A social feed with one rule: only good news. The feed is alive now — ${total} ${total === 1 ? "story" : "stories"} and counting, including ${visitor} visitor ${visitor === 1 ? "post" : "posts"}.`,
    infoRuleGood: "Only good news.",
    infoRuleGoodText: "Every curated story is a real good thing happening in the world, checked against a named source you can open from its card. Visitor posts are labelled “From you” and must carry their own source link.",
    infoRuleCountry: "Your post joins its country.",
    infoRuleCountryText: "When you share good news, choose the country where it happened: your post enters that country's story circle and feed, and every visitor can see it — on any device, even after reloading.",
    infoRuleReview: "A checker bot reviews visitor posts.",
    infoRuleReviewText: "Before a visitor post appears, the checker bot reads only its source link. It opens that page and checks that the page itself is good news; the headline and story text are not examined. A missing, suspicious, unreadable, or not-good-news source is rejected. Posts whose source link passes appear right away, with no manual approval queue, so the feed stays fast.",
    countLabels: ["Stories", "Countries", "Visitor posts", "Curated"],
    sourcesLabel: (n: number) => `The ${n} sources in this feed`, infoClose: "Back to the feed",
    rot: ["good", "hopeful", "kind", "bright"],
    loadError: "The shared feed could not be loaded.", retry: "Try again",
    viewOnly: "This access can read the feed but not post.",
    prevStory: "Previous story", nextStory: "Next story",
  },
  id: {
    tabs: [["all", "Semua"], ["new", "Baru"], ["indonesia", "Indonesia"], ["world", "Dunia"]] as [Filter, string][],
    worldCountries: "Negara sumber", allWorld: "Semua dunia",
    cats: { wildlife: "Satwa liar", environment: "Lingkungan", community: "Komunitas", health: "Kesehatan", innovation: "Inovasi", yours: "Dari kamu" } as Record<string, string>,
    regions: { id: "Indonesia", sea: "Asia Tenggara", world: "Dunia" } as Record<string, string>,
    like: "Suka", photo: "Foto", comment: "Komentar", save: "Simpan", share: "Bagikan", read: "Baca cerita", source: "Baca di sumbernya",
    home: "Beranda", likedTab: "Disukai", savedTab: "Tersimpan", info: "Tentang", add: "Tambah kabar baik",
    searchPh: "Cari cerita, tempat, sumber…", searchLabel: "Cari cerita",
    count: (n: number, total: number) => `Menampilkan ${n} dari ${total} cerita`,
    emptyTitle: "Belum ada di sini", emptyText: "Tidak ada cerita yang cocok. Coba kata lain, atau kembali ke umpan penuh.", reset: "Tampilkan 22 cerita",
    savedEmptyTitle: "Belum ada cerita tersimpan", savedEmptyText: "Ketuk Simpan pada cerita mana pun dan cerita itu menunggu di sini, juga sesudah dimuat ulang.",
    likedEmptyTitle: "Belum ada cerita disukai", likedEmptyText: "Ketuk Suka pada cerita mana pun dan cerita itu menunggu di sini, juga sesudah dimuat ulang.",
    likedPageHand: "kesukaanmu", likedPageTitle: "Umpan yang disukai", likedPageText: "Semua cerita yang kamu sukai, berkumpul di satu halaman. Ketuk Suka lagi pada sebuah cerita untuk mengeluarkannya dari halaman ini.",
    savedPageHand: "disimpan untuk nanti", savedPageTitle: "Umpan yang tersimpan", savedPageText: "Semua cerita yang kamu simpan, berkumpul di satu halaman. Ketuk ikon simpan lagi pada sebuah cerita untuk mengeluarkannya dari halaman ini.",
    backHome: "Kembali ke beranda", pageCount: (n: number) => `${n} cerita`,
    likedEndTitle: "Itu semua yang kamu sukai.", savedEndTitle: "Itu semua yang kamu simpan.", pageEndText: "Kembali ke umpan utama untuk kabar baik berikutnya.",
    endHand: "umpan selesai", endTitle: "22 kabar baik, selesai.", endText: "Setiap cerita di atas nyata dan terhubung ke sumbernya yang bernama. Kembali besok untuk kabar baik berikutnya.", again: "Kembali ke atas",
    copied: "Tautan sumber disalin", copiedBtn: "Tersalin", copyFailed: "Tautan gagal disalin",
    likedToast: "Disukai", unlikedToast: "Dihapus dari disukai", savedToast: "Tersimpan", unsavedToast: "Dihapus dari tersimpan",
    dlgSource: "Buka sumbernya", dlgCopy: "Salin tautan", dlgClose: "Tutup", shareTitle: "Bagikan cerita ini",
    igCopied: "Tautan tersalin, siap ditempel ke unggahan, cerita, atau pesan Instagram kamu.",
    cmtTitle: "Komentar", cmtEmpty: "Belum ada komentar. Sampaikan sesuatu yang baik.", cmtLabel: "Komentarmu", cmtPh: "Tulis komentar yang baik…", cmtSend: "Kirim komentar", you: "Kamu",
    visitor: "Pengunjung", owner: "Pemilik umpan", visitorPhoto: "Foto pengunjung", cmtDelete: "Hapus",
    createTitle: "Bagikan kabar baik",
    createText: "Tambahkan hal baik yang kamu lihat. Pilih negaranya pada isian Tempat: kabar itu masuk ke lingkaran cerita dan umpan negara tersebut, berlabel dari kamu, dan terlihat semua pengunjung — juga sesudah dimuat ulang, pada perangkat mana pun. Dua puluh dua cerita terverifikasi tetap dengan sumbernya yang bernama.",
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
    createPhotoHint: "Dari telepon atau komputermu, tampil pada unggahanmu untuk semua pengunjung.",
    createPhotoBad: "Berkas itu bukan foto",
    createSourceLabel: "Tautan sumber", createSourcePh: "https://… bot pemeriksa hanya membaca tautan ini",
    createSourceBad: "⚠ Isi tautan sumber dengan alamat yang benar, contoh https://contoh.com. Bot pemeriksa hanya membaca tautan ini.",
    createFailedTitle: "Postingan ini gagal diterbitkan",
    yourPhoto: "Foto kamu",
    createSend: "Unggah ke umpanku", createSending: "Memeriksa tautan sumber…",
    createToast: "Terunggah ke umpan negaranya — terlihat semua pengunjung",
    deletePost: "Hapus unggahanku", deleteConfirm: "Ketuk lagi untuk menghapus", deleteConfirmShort: "Hapus?", deletedToast: "Unggahan dihapus",
    createHandle: "Seret ke atas untuk membuka formulir sepenuhnya, seret ke bawah untuk menutupnya",
    createStory: "Buat cerita", createStoryTitle: "Buat cerita kamu",
    createStoryText: "Tambahkan foto, judul, dan pilih negara tempat kejadiannya. Ceritamu masuk ke lingkaran dan umpan negara tersebut untuk dibuka layar penuh oleh semua pengunjung bersama cerita negara itu.",
    createStorySend: "Unggah ceritaku", createStoryToast: "Terunggah di lingkaran negaranya",
    justNow: "Baru saja",
    infoHandle: "Seret ke atas untuk membuka Tentang sepenuhnya, seret ke bawah untuk menutupnya",
    infoTitle: "Hanya kabar baik",
    infoText: (total: number, visitor: number) =>
      `Umpan sosial dengan satu aturan: hanya kabar baik. Umpan ini sekarang hidup — ${total} cerita dan terus bertambah, termasuk ${visitor} postingan pengunjung.`,
    infoRuleGood: "Hanya kabar baik.",
    infoRuleGoodText: "Setiap cerita terkurasi adalah hal baik nyata yang terjadi di dunia, diperiksa terhadap sumber bernama yang dapat dibuka dari kartunya. Postingan pengunjung berlabel “Dari kamu” dan wajib membawa tautan sumbernya sendiri.",
    infoRuleCountry: "Postinganmu masuk negara asalnya.",
    infoRuleCountryText: "Saat kamu membagikan kabar baik, pilih negara tempat kejadiannya: postinganmu masuk ke lingkaran cerita dan umpan negara tersebut, dan terlihat oleh semua pengunjung — pada perangkat mana pun, juga sesudah halaman dimuat ulang.",
    infoRuleReview: "Bot pemeriksa memeriksa postingan pengunjung.",
    infoRuleReviewText: "Sebelum postingan pengunjung tampil, bot pemeriksa hanya membaca tautan sumbernya. Bot membuka halaman itu dan memeriksa halaman tersebut benar kabar baik; judul dan isi postingan tidak diperiksa. Sumber yang kosong, mencurigakan, tidak dapat dibaca, atau bukan kabar baik akan ditolak. Postingan yang tautan sumbernya lolos langsung tampil, tanpa antrean persetujuan manual, sehingga umpan tetap cepat.",
    countLabels: ["Cerita", "Negara", "Postingan pengunjung", "Terkurasi"],
    sourcesLabel: (n: number) => `${n} sumber dalam umpan ini`, infoClose: "Kembali ke umpan",
    rot: ["baik", "hangat", "cerah", "indah"],
    loadError: "Umpan bersama tidak dapat dimuat.", retry: "Coba lagi",
    viewOnly: "Akses ini dapat membaca umpan tetapi tidak dapat memposting.",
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
  return [c.en, c.id, ...(CREATE_COUNTRY_ALIASES[c.code] ?? [])]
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
    key: COUNTRY_KEY_BY_CODE[c.code] ?? `country-${c.code.toLowerCase()}`,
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
): CanonicalCountry | null {
  const raw = value.trim();
  const whole = normCountryText(raw);
  if (!whole) return null;
  if (selected) {
    for (const name of [selected.en, selected.id].map(normCountryText)) {
      if (whole === name || ` ${whole} `.indexOf(` ${name} `) !== -1) {
        return canonicalCountry(selected);
      }
    }
  }
  const countries = countryList();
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

function browserToken(): string {
  const KEY = "good-news-feed-token-v1";
  try {
    const existing = window.localStorage.getItem(KEY);
    if (existing && existing.length >= 16) return existing;
    const fresh = `${crypto.randomUUID()}-${crypto.randomUUID()}`;
    window.localStorage.setItem(KEY, fresh);
    return fresh;
  } catch {
    return "guest-token-without-storage-0001";
  }
}

async function resizePhoto(
  file: File,
): Promise<{ dataBase64: string; mimeType: string; preview: string }> {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, 1280 / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  const context = canvas.getContext("2d");
  if (!context) throw new Error("canvas unavailable");
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  const dataUrl = canvas.toDataURL("image/jpeg", 0.82);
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
    sourceName: s.src,
    sourceUrl: s.url,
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
    sourceName: p.authorName ?? "",
    sourceUrl: p.sourceUrl,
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
function PhotoArt({ story, big, sub }: { story: Story; big: string; sub: string }) {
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
    <div className="photo-art" aria-hidden="true" style={{ background: story.color }}>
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
      <span className="big-no">{big}</span>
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
};

function createErrorReason(message: string, lang: Lang): string {
  return lang === "en" ? (CREATE_ERROR_EN[message] ?? message) : message;
}

export function App() {
  const queryClient = useQueryClient();
  const spaceViewer = useSpaceViewer();
  const [token] = useState(browserToken);
  // The old version always opens in English; the toggle switches in place.
  const [lang, setLang] = useState<Lang>("en");
  const t = STR[lang];
  const pageText = PAGE[lang];
  const [page, setPage] = useState<Page>("home");
  const [filter, setFilter] = useState<Filter>("all");
  const [worldCountry, setWorldCountry] = useState<string | null>(null);
  const [worldOpen, setWorldOpen] = useState(false);
  const [worldClosing, setWorldClosing] = useState(false);
  const [countryAnim, setCountryAnim] = useState(false);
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
  const [shareStoryState, setShareStoryState] = useState<Story | null>(null);
  const [shareNote, setShareNote] = useState("");
  const [shareCopied, setShareCopied] = useState(false);
  const [commentStory, setCommentStory] = useState<Story | null>(null);
  const [commentDraft, setCommentDraft] = useState("");
  const [createMode, setCreateMode] = useState<"feed" | "story">("feed");
  const [createOpen, setCreateOpen] = useState(false);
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
  const [viewer, setViewer] = useState<{ countryKey: string; index: number } | null>(null);
  const [pendingDelete, setPendingDelete] = useState<string | null>(null);
  const pendingDeleteTimer = useRef<number | undefined>(undefined);
  const [openFaq, setOpenFaq] = useState<number | null>(null);
  const [rotIndex, setRotIndex] = useState(0);
  const [burstKey, setBurstKey] = useState<string | null>(null);
  const [loadedPhotos, setLoadedPhotos] = useState<Set<string>>(new Set());
  const [viewerLoaded, setViewerLoaded] = useState(false);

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
  const viewerBarRef = useRef<HTMLElement>(null);
  const createSheetRef = useRef<HTMLFormElement>(null);

  const feed = useQuery({
    queryKey: ["feed", token],
    queryFn: () => api.listFeed({ token }),
  });
  const data = feed.data;
  const canWrite = data?.viewer.canWrite ?? true;
  const isOwnerViewer = data?.viewer.isOwner ?? false;
  const hostName = spaceViewer?.host?.name ?? null;

  const stories = useMemo<Story[]>(() => {
    const visitor = (data?.posts ?? []).map(visitorStory);
    const curated = CURATED.map(curatedStory);
    return [...visitor, ...curated].sort(
      (a, b) => b.sortMs - a.sortMs || a.idNum - b.idNum,
    );
  }, [data]);

  const countries = useMemo(() => {
    const byKey = new Map<
      string,
      { key: string; en: string; id: string; stories: Story[] }
    >();
    for (const story of stories) {
      const existing = byKey.get(story.countryKey);
      if (existing) existing.stories.push(story);
      else
        byKey.set(story.countryKey, {
          key: story.countryKey,
          en: story.countryEn,
          id: story.countryId,
          stories: [story],
        });
    }
    return [...byKey.values()].sort((a, b) => {
      if (a.key === "indonesia") return -1;
      if (b.key === "indonesia") return 1;
      return (lang === "id" ? a.id : a.en).localeCompare(lang === "id" ? b.id : b.en);
    });
  }, [stories, lang]);

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return stories.filter((story) => {
      if (filter === "indonesia" && story.region !== "id") return false;
      if (filter === "world" && story.region === "id") return false;
      if (filter === "world" && worldCountry && story.countryKey !== worldCountry)
        return false;
      if (q) {
        const hay = [
          story.titleEn, story.titleId, story.summaryEn, story.summaryId,
          story.placeEn, story.placeId, story.sourceName, story.cat,
          STR.en.cats[story.cat] ?? "", STR.id.cats[story.cat] ?? "",
          story.countryEn, story.countryId, story.countryCode ?? "",
          isKind(story) ? "kindness kebaikan" : "",
        ]
          .join(" ")
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [stories, filter, worldCountry, query]);

  const likedStories = useMemo(
    () => stories.filter((story) => (data?.myLikes ?? []).includes(story.key)),
    [stories, data],
  );
  const savedStories = useMemo(
    () => stories.filter((story) => saved.has(story.key)),
    [stories, saved],
  );

  function tabCount(key: Filter): number {
    if (key === "all" || key === "new") return stories.length;
    if (key === "indonesia") return stories.filter((s) => s.region === "id").length;
    return stories.filter((s) => s.region !== "id").length;
  }

  const worldList = useMemo(() => {
    const byKey = new Map<string, { key: string; en: string; id: string; n: number }>();
    for (const story of stories) {
      if (story.region === "id") continue;
      const existing = byKey.get(story.countryKey);
      if (existing) existing.n += 1;
      else
        byKey.set(story.countryKey, {
          key: story.countryKey,
          en: story.countryEn,
          id: story.countryId,
          n: 1,
        });
    }
    return [...byKey.values()].sort((a, b) =>
      (lang === "id" ? a.id : a.en).localeCompare(lang === "id" ? b.id : b.en),
    );
  }, [stories, lang]);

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
    onSuccess: () => {
      setPendingDelete(null);
      showToast(t.deletedToast);
      void invalidate();
    },
    onError: (error) => showToast(error instanceof Error ? error.message : t.loadError),
  });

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
    onSuccess: () => void invalidate(),
    onError: (error) => showToast(error instanceof Error ? error.message : t.loadError),
  });

  const createMutation = useMutation({
    mutationFn: (args: Parameters<typeof api.createPost>[0]) => api.createPost(args),
    onSuccess: (_result, args) => {
      const mode = createMode;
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
      // The new story sits inside its country's circle, with that
      // country's feed underneath.
      setPage("home");
      if (args.countryKey === "indonesia") {
        setFilter("indonesia");
        setWorldCountry(null);
      } else {
        setFilter("world");
        setWorldCountry(args.countryKey);
      }
      setWorldOpen(false);
      showToast(mode === "story" ? t.createStoryToast : t.createToast);
      void invalidate();
      window.setTimeout(() => {
        if (mode === "story") {
          const btn = storiesRowRef.current?.querySelector(
            `[data-story-country="${args.countryKey}"]`,
          );
          btn?.scrollIntoView({ behavior: "smooth", block: "nearest", inline: "center" });
        }
        revealCountryFeed();
      }, 350);
    },
    onError: (error) =>
      setCreateError(error instanceof Error ? error.message : t.loadError),
  });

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

  function setFilterAndShow(next: Filter, scroll: boolean) {
    setWorldClosing(false);
    if (next === "world") {
      if (filter !== "world") setWorldCountry(null);
      setWorldOpen(true);
    } else {
      setWorldCountry(null);
      setWorldOpen(false);
    }
    setFilter(next);
    setPage("home");
    if (scroll) window.setTimeout(scrollToFeed, 40);
  }

  function showPage(next: Page) {
    setPage(next);
    window.scrollTo(0, 0);
  }

  function goHome() {
    setQuery("");
    setFilter("all");
    setWorldCountry(null);
    setWorldOpen(false);
    showPage("home");
  }

  function revealCountryFeed() {
    const first = feedListRef.current?.querySelector(".post");
    if (!first) return;
    const top = first.getBoundingClientRect().top;
    if (top > window.innerHeight - 170 || top < 76) {
      const count = document.getElementById("count-label");
      if (count) {
        window.scrollTo({
          top: window.scrollY + count.getBoundingClientRect().top - 88,
          behavior: reducedMotion() ? "auto" : "smooth",
        });
      }
    }
  }

  function chooseWorldCountry(chosen: string | null) {
    if (worldClosing) return;
    if (chosen === "indonesia") {
      setFilter("indonesia");
      setWorldCountry(null);
    } else {
      setWorldCountry(chosen);
    }
    if (reducedMotion()) {
      setWorldOpen(false);
      window.setTimeout(revealCountryFeed, 40);
      return;
    }
    // Light the chosen country, swap the feed underneath, then shrink
    // and fade the panel away over it while the cards rise in.
    setWorldClosing(true);
    setCountryAnim(true);
    window.setTimeout(() => {
      setWorldClosing(false);
      setWorldOpen(false);
      revealCountryFeed();
    }, 440);
    window.setTimeout(() => setCountryAnim(false), 360 + 5 * 95 + 620);
  }

  function openCreate(mode: "feed" | "story") {
    if (!canWrite) {
      showToast(t.viewOnly);
      return;
    }
    setCreateMode(mode);
    setCreateAttempted(false);
    setCreateOpen(true);
  }

  // ---- stacked cards, like the old version ----
  // Scroll mechanism: each card's covering progress is worked out from
  // the scroll position and the card positions measured once in
  // layoutStack, so a scroll frame never reads layout back from the
  // browser and only ever writes to the one card being covered. Cards
  // already covered stay hidden and untouched, and the card being
  // covered is promoted to its own compositor layer (the .stacking
  // class) while it shrinks and dims, so the phone does not repaint the
  // whole card — photo, shadow, dim overlay — on every scroll frame,
  // slow or fast. The stack look itself is unchanged: sticky pin, the
  // next card rising over it, shrink, dim, hide once fully covered.
  interface StackCard {
    el: HTMLElement;
    top: number;
    h: number;
    docTop: number;
    lastP: number;
    lastDim: number;
  }
  const stackMeta = useRef<StackCard[]>([]);
  const stackEndTop = useRef<number | null>(null);
  const stackObserver = useRef<ResizeObserver | null>(null);
  const stackContainerH = useRef(0);
  const layoutStackRef = useRef<() => void>(() => undefined);

  const updateStack = useCallback(() => {
    const meta = stackMeta.current;
    if (!meta.length) return;
    const y = window.scrollY;
    for (let i = 0; i < meta.length; i += 1) {
      const m = meta[i];
      if (!m) continue;
      const next = meta[i + 1];
      const nextDocTop = next ? next.docTop : stackEndTop.current;
      if (nextDocTop === null) {
        if (m.lastP !== 0) {
          m.el.style.transform = "";
          m.el.style.visibility = "";
          m.el.style.removeProperty("--stack-dim");
          m.el.classList.remove("stacking");
          m.lastP = 0;
          m.lastDim = 0;
        }
        continue;
      }
      // The next card rises until it pins at the same top; the end card
      // is not sticky and keeps rising over the last card.
      const nextTop = next ? Math.max(m.top, nextDocTop - y) : nextDocTop - y;
      let p = (m.top + m.h - nextTop) / m.h;
      p = Math.max(0, Math.min(1, p));
      if (p <= 0) {
        if (m.lastP !== 0) {
          m.el.style.transform = "";
          m.el.style.visibility = "";
          m.el.style.removeProperty("--stack-dim");
          m.el.classList.remove("stacking");
          m.lastP = 0;
          m.lastDim = 0;
        }
        continue;
      }
      if (p >= 0.999) {
        if (m.lastP < 0.999) {
          m.el.style.transform = "scale(0.945)";
          m.el.style.setProperty("--stack-dim", "0.42");
          m.el.style.visibility = "hidden";
          m.el.classList.remove("stacking");
          m.lastP = 1;
          m.lastDim = 0.42;
        }
        continue;
      }
      if (
        Math.abs(p - m.lastP) < 0.0004 &&
        m.el.classList.contains("stacking")
      ) {
        continue;
      }
      if (!m.el.classList.contains("stacking")) {
        m.el.classList.add("stacking");
      }
      m.el.style.transform = `scale(${(1 - 0.055 * p).toFixed(4)})`;
      m.el.style.visibility = "";
      const dim = Math.round(0.42 * p * 200) / 200;
      if (dim !== m.lastDim) {
        m.el.style.setProperty("--stack-dim", dim.toFixed(3));
        m.lastDim = dim;
      }
      m.lastP = p;
    }
  }, []);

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
    stackMeta.current = [];
    stackEndTop.current = null;
    if (reducedMotion()) {
      stackObserver.current?.disconnect();
      stackObserver.current = null;
      for (const card of cards) {
        card.style.top = "";
        card.style.transform = "";
        card.style.visibility = "";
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
    // Clear every card first, then measure: no read/write interleaving.
    for (const card of cards) {
      card.style.transform = "";
      card.style.visibility = "";
      card.style.removeProperty("--stack-dim");
      card.classList.remove("stacking");
    }
    const heights = cards.map((card) => card.offsetHeight);
    const margins = cards.map(
      (card) => parseFloat(getComputedStyle(card).marginBottom) || 0,
    );
    const tallest = heights.reduce((max, h) => Math.max(max, h), 0);
    const top = Math.min(topClear, window.innerHeight - tallest - botClear);
    let docTop = container
      ? container.getBoundingClientRect().top + window.scrollY
      : 0;
    cards.forEach((card, i) => {
      card.style.top = `${top}px`;
      const h = heights[i] ?? 0;
      stackMeta.current.push({
        el: card,
        top,
        h,
        docTop,
        lastP: -1,
        lastDim: -1,
      });
      docTop += h + (margins[i] ?? 0);
    });
    const end =
      container?.querySelector(".end-card:not(.empty-card)") ?? null;
    stackEndTop.current = end
      ? end.getBoundingClientRect().top + window.scrollY
      : null;
    // Real height changes (comments opening inside a card, fonts
    // arriving) re-measure the stack so the positions above never go
    // stale. Scrolling alone never changes the container height, so
    // this stays quiet while scrolling, slow or fast.
    if (container && "ResizeObserver" in window) {
      stackContainerH.current = container.clientHeight;
      stackObserver.current?.disconnect();
      const observer = new ResizeObserver((entries) => {
        const h = entries[0]?.contentRect.height ?? 0;
        if (Math.abs(h - stackContainerH.current) < 0.5) return;
        requestAnimationFrame(() => layoutStackRef.current());
      });
      observer.observe(container);
      stackObserver.current = observer;
    }
    updateStack();
  }, [page, updateStack]);
  layoutStackRef.current = layoutStack;

  useEffect(
    () => () => {
      stackObserver.current?.disconnect();
    },
    [],
  );

  useEffect(() => {
    const raf = requestAnimationFrame(layoutStack);
    const timer = window.setTimeout(layoutStack, 350);
    return () => {
      cancelAnimationFrame(raf);
      window.clearTimeout(timer);
    };
  }, [layoutStack, visible, likedStories, savedStories, lang, countryAnim]);

  useEffect(() => {
    let ticking = false;
    const onScroll = () => {
      const max = document.documentElement.scrollHeight - window.innerHeight;
      if (progressRef.current) {
        progressRef.current.style.width = `${
          max > 0 ? Math.min(100, (window.scrollY / max) * 100) : 0
        }%`;
      }
      if (ticking) return;
      ticking = true;
      requestAnimationFrame(() => {
        ticking = false;
        updateStack();
      });
    };
    let resizeTicking = false;
    const onResize = () => {
      if (resizeTicking) return;
      resizeTicking = true;
      requestAnimationFrame(() => {
        resizeTicking = false;
        layoutStack();
      });
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onResize);
    if (document.fonts?.ready) void document.fonts.ready.then(layoutStack);
    return () => {
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onResize);
    };
  }, [layoutStack, updateStack]);

  // ---- full-screen story viewer ----
  const viewerCountry = viewer
    ? countries.find((country) => country.key === viewer.countryKey)
    : undefined;
  const viewerStory = viewerCountry?.stories[viewer?.index ?? 0];
  const viewerPausedAt = useRef(0);
  const viewerStart = useRef(0);

  const viewerGo = useCallback(
    (dir: number) => {
      setViewer((current) => {
        if (!current || !viewerCountry) return current;
        const next = current.index + dir;
        if (next < 0) return { ...current };
        if (next >= viewerCountry.stories.length) return null;
        return { ...current, index: next };
      });
      setViewerLoaded(false);
    },
    [viewerCountry],
  );

  useEffect(() => {
    if (!viewer || reducedMotion()) return;
    viewerStart.current = Date.now();
    viewerPausedAt.current = 0;
    const timer = window.setInterval(() => {
      if (viewerPausedAt.current) return;
      const pct = Math.min(100, ((Date.now() - viewerStart.current) / 6000) * 100);
      if (viewerBarRef.current) viewerBarRef.current.style.width = `${pct}%`;
      if (pct >= 100) viewerGo(1);
    }, 50);
    return () => window.clearInterval(timer);
  }, [viewer, viewerGo]);

  useEffect(() => {
    document.body.style.overflow = viewer ? "hidden" : "";
    return () => {
      document.body.style.overflow = "";
    };
  }, [viewer]);

  useEffect(() => {
    if (!viewer) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setViewer(null);
      else if (event.key === "ArrowRight") viewerGo(1);
      else if (event.key === "ArrowLeft") viewerGo(-1);
    };
    const onUp = () => {
      if (viewerPausedAt.current) {
        viewerStart.current += Date.now() - viewerPausedAt.current;
        viewerPausedAt.current = 0;
      }
    };
    document.addEventListener("keydown", onKey);
    window.addEventListener("pointerup", onUp);
    return () => {
      document.removeEventListener("keydown", onKey);
      window.removeEventListener("pointerup", onUp);
    };
  }, [viewer, viewerGo]);

  // ---- create form: place suggestions ----
  function refreshPlaceMatches(value: string) {
    const q = normName(placeSegment(value).term);
    if (!q) {
      setPlaceMatches([]);
      setPlaceListOpen(false);
      setPlaceActive(-1);
      return;
    }
    const matches = countryList()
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
    : resolveCreateCountry(formPlace.trim(), selectedCountry);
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
    if (createMutation.isPending) return;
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
    createMutation.mutate({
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
    });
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
  // The sheet hangs from the top of the screen: dragging up grows its
  // height downward until it fills the screen, dragging down from full
  // shrinks it back, and dragging down further slides the whole sheet
  // down under the finger.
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
    sheet.style.height = `${height}px`;
    sheet.style.maxHeight = `${fullHeight}px`;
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

  function renderPost(story: Story, index: number, total: number, listName: string) {
    const liked = (data?.myLikes ?? []).includes(story.key);
    const comments = commentCount(story.key);
    const label = countryLabel(story);
    const author = authorLabel(story);
    const poster = posterFor(story);
    const loaded = loadedPhotos.has(story.key);
    const pending = pendingDelete === story.key;
    return (
      <article
        className={countryAnim && listName === "home" ? "post country-in" : "post"}
        key={`${listName}-${story.key}`}
        id={`post-${listName}-${story.idNum}`}
        style={
          {
            "--c": story.color,
            "--country-i": Math.min(index, 5),
            zIndex: index + 1,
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
          {story.kind === "post" ? (
            <span className="count-pill">{label}</span>
          ) : (
            <span className="count-pill">
              {index + 1} / {total}
            </span>
          )}
        </div>
        <div
          className={loaded ? "photo loaded" : "photo"}
          onDoubleClick={() => {
            setBurstKey(story.key);
            window.setTimeout(() => setBurstKey(null), 700);
            if (!liked && canWrite) likeMutation.mutate(story.key);
          }}
        >
          <PhotoArt story={story} big={poster.big} sub={poster.sub} />
          {story.photoUrl && (
            <>
              <img
                className="photo-img"
                src={story.photoUrl}
                alt={storyTitle(story)}
                loading={index < 2 ? "eager" : "lazy"}
                decoding="async"
                onLoad={() =>
                  setLoadedPhotos((previous) => new Set(previous).add(story.key))
                }
                onError={(event) => {
                  event.currentTarget.remove();
                  setLoadedPhotos((previous) => {
                    const next = new Set(previous);
                    next.delete(story.key);
                    return next;
                  });
                }}
              />
              <div className="photo-shade img-only" aria-hidden="true" />
            </>
          )}
          <div className="photo-top" aria-hidden="true">
            <span className="pchip">{t.cats[story.cat] ?? story.cat}</span>
            <span className="pchip dark">{label}</span>
          </div>
          {story.photoUrl && (
            <p className="photo-credit img-only">
              {story.kind === "post"
                ? isMine(story)
                  ? t.yourPhoto
                  : t.visitorPhoto
                : `${t.photo}: ${story.photoCredit}`}
            </p>
          )}
          {story.kind === "curated" && (
            <span className="photo-no" aria-hidden="true">
              {index + 1}
            </span>
          )}
          <div className={burstKey === story.key ? "burst go" : "burst"} aria-hidden="true">
            <Motif name="heart" />
          </div>
        </div>
        <div className="caption">
          <h3>
            <button type="button" onClick={() => setDetail(story)}>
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
            aria-pressed={liked}
            disabled={!canWrite || likeMutation.isPending}
            onClick={() => likeMutation.mutate(story.key)}
          >
            <Icon name="heart" />
            {t.like}
          </button>
          <button
            type="button"
            onClick={() => {
              setCommentStory(story);
              setCommentDraft("");
            }}
          >
            <Icon name="comment" />
            {t.comment}
            {comments > 0 && <span className="cbadge">{comments}</span>}
          </button>
          <button
            type="button"
            onClick={() => {
              setShareStoryState(story);
              setShareNote("");
              setShareCopied(false);
            }}
          >
            <Icon name="share" />
            {t.share}
          </button>
          <span className="spacer" />
          {story.canDelete && story.postId !== null && (
            <button
              type="button"
              className={pending ? "delete-confirm" : ""}
              aria-label={pending ? t.deleteConfirm : t.deletePost}
              disabled={deletePostMutation.isPending}
              onClick={() => {
                if (pending) {
                  if (story.postId !== null) deletePostMutation.mutate(story.postId);
                } else {
                  setPendingDelete(story.key);
                  window.clearTimeout(pendingDeleteTimer.current);
                  pendingDeleteTimer.current = window.setTimeout(
                    () => setPendingDelete(null),
                    3500,
                  );
                }
              }}
            >
              <Icon name="trash" />
              {pending ? t.deleteConfirmShort : ""}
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
          <button type="button" className="btn white" onClick={() => setDetail(story)}>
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
    const verified = list.filter((s) => s.kind === "curated");
    let idx = 0;
    return list.map((story) =>
      renderPost(
        story,
        story.kind === "post" ? 0 : idx++,
        verified.length,
        listName,
      ),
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
            setQuery("");
            setFilter("all");
            setWorldCountry(null);
            setWorldOpen(false);
            showPage("home");
          }}
        >
          {t.reset}
        </button>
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
  const worldTotal = worldList.reduce((sum, c) => sum + c.n, 0);
  const worldChips = [
    ...worldList,
    { key: "indonesia", en: "Indonesia", id: "Indonesia", n: tabCount("indonesia") },
  ].sort((a, b) =>
    (lang === "id" ? a.id : a.en).localeCompare(lang === "id" ? b.id : b.en),
  );
  const showWorldPanel = (filter === "world" && worldOpen) || worldClosing;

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

      <div className="nav-shell">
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
            {t.tabs.map(([key, label]) => (
              <button
                key={key}
                type="button"
                className={page === "home" && filter === key ? "on" : ""}
                onClick={() => setFilterAndShow(key, true)}
              >
                {label}
              </button>
            ))}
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
                    <div>
                      <b>{stories.length}</b>
                      <span>{pageText.hm1}</span>
                    </div>
                    <div>
                      <b>{stories.filter((s) => s.region === "id").length}</b>
                      <span>{pageText.hm2}</span>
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
                    <div className="stories" ref={storiesRowRef} aria-label="Stories">
                      <button
                        type="button"
                        className="story story-add"
                        aria-label={t.createStory}
                        onClick={() => openCreate("story")}
                      >
                        <span className="ring">
                          <span className="face">
                            <Icon name="plus" />
                          </span>
                        </span>
                        <span>{t.createStory}</span>
                      </button>
                      {countries.map((country) => {
                        const face =
                          country.stories.find((s) => s.kind === "curated") ??
                          country.stories[0];
                        const name = lang === "id" ? country.id : country.en;
                        return (
                          <button
                            key={country.key}
                            type="button"
                            className="story"
                            data-story-country={country.key}
                            aria-label={`${name}: ${t.pageCount(country.stories.length)}`}
                            onClick={() => {
                              setViewer({ countryKey: country.key, index: 0 });
                              setViewerLoaded(false);
                            }}
                          >
                            <span className="ring">
                              <span
                                className="face"
                                style={{ "--c": face?.color } as CSSProperties}
                              >
                                {face?.photoUrl ? (
                                  <img src={face.photoUrl} alt="" loading="lazy" decoding="async" />
                                ) : (
                                  <Motif name={CAT_MOTIF[face?.cat ?? "yours"] ?? "heart"} />
                                )}
                              </span>
                            </span>
                            <span>{name}</span>
                          </button>
                        );
                      })}
                    </div>

                    <nav className="tabs" aria-label="Feed filters">
                      {t.tabs.map(([key, label]) => (
                        <button
                          key={key}
                          type="button"
                          className={filter === key ? "on" : ""}
                          aria-pressed={filter === key}
                          aria-expanded={
                            key === "world" ? filter === "world" && worldOpen : undefined
                          }
                          aria-controls={key === "world" ? "world-countries" : undefined}
                          onClick={() => setFilterAndShow(key, false)}
                        >
                          {label}
                          <span className="n">{tabCount(key)}</span>
                        </button>
                      ))}
                    </nav>

                    {showWorldPanel && (
                      <div
                        className={worldClosing ? "world-countries closing" : "world-countries"}
                        id="world-countries"
                        role="group"
                        aria-label={t.worldCountries}
                      >
                        <span className="label wc-label">{t.worldCountries}</span>
                        <div className="wc-chips">
                          <button
                            type="button"
                            className={!worldCountry && filter === "world" ? "on" : ""}
                            aria-pressed={!worldCountry && filter === "world"}
                            onClick={() => chooseWorldCountry(null)}
                          >
                            {t.allWorld}
                            <span className="n">{worldTotal}</span>
                          </button>
                          {worldChips.map((chip) => {
                            const on =
                              chip.key === "indonesia"
                                ? filter === "indonesia"
                                : worldCountry === chip.key;
                            return (
                              <button
                                key={chip.key}
                                type="button"
                                className={on ? "on" : ""}
                                aria-pressed={on}
                                onClick={() => chooseWorldCountry(chip.key)}
                              >
                                {lang === "id" ? chip.id : chip.en}
                                <span className="n">{chip.n}</span>
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    )}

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

                  <div className="feed-count">
                    <span className="label" id="count-label">
                      {t.count(visible.length, stories.length)}
                    </span>
                    <span className="hand">{pageText.feedNote}</span>
                  </div>

                  <div className="feed" ref={feedListRef}>
                    {renderFeedList(visible, "home")}
                    {visible.length ? endCard("home") : emptyCard("home")}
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
        onClose={() => setDetail(null)}
        label={detail ? storyTitle(detail) : t.read}
      >
        {detail && (
          <div className="sheet">
            <div className="grab" aria-hidden="true" />
            <span className="pchip">
              {t.cats[detail.cat] ?? detail.cat} · {countryLabel(detail)}
            </span>
            <h3>{storyTitle(detail)}</h3>
            <p>{storySummary(detail)}</p>
            <p className="meta">
              {storyPlace(detail)} · {storyDate(detail)} · {authorLabel(detail)}
            </p>
            <div className="sheet-actions">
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
                    detail.sourceUrl ?? `${storyTitle(detail)} — ${storySummary(detail)}`,
                    t.copied,
                  )
                }
              >
                {t.dlgCopy}
              </button>
              <button type="button" className="btn ghost" onClick={() => setDetail(null)}>
                {t.dlgClose}
              </button>
            </div>
          </div>
        )}
      </SheetDialog>

      <SheetDialog
        id="share-dialog"
        open={shareStoryState !== null}
        onClose={() => setShareStoryState(null)}
        label={t.shareTitle}
      >
        {shareStoryState &&
          (() => {
            const story = shareStoryState;
            const url = story.sourceUrl ?? "";
            const text = storyTitle(story);
            const e = encodeURIComponent;
            const options: {
              key: string;
              name: string;
              bg: string;
              href?: string;
            }[] = [
              {
                key: "facebook", name: "Facebook", bg: "#1877f2",
                href: `https://www.facebook.com/sharer/sharer.php?u=${e(url)}&quote=${e(text)}`,
              },
              {
                key: "x", name: "X", bg: "#000",
                href: `https://twitter.com/intent/tweet?text=${e(text)}${url ? `&url=${e(url)}` : ""}`,
              },
              { key: "instagram", name: "Instagram", bg: "linear-gradient(45deg,#f9ce34,#ee2a7b,#6228d7)" },
              {
                key: "farcaster", name: "Farcaster", bg: "#855dcd",
                href: `https://warpcast.com/~/compose?text=${e(text)}${url ? `&embeds[]=${e(url)}` : ""}`,
              },
              { key: "copy", name: shareCopied ? t.copiedBtn : t.dlgCopy, bg: "#333" },
            ];
            return (
              <div className="sheet">
                <div className="grab" aria-hidden="true" />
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
                        onClick={() => setShareStoryState(null)}
                      >
                        {inner}
                      </a>
                    ) : (
                      <button
                        key={option.key}
                        type="button"
                        onClick={() => {
                          if (option.key === "copy") {
                            copyText(url || `${text} — ${storySummary(story)}`, t.copied, () =>
                              setShareCopied(true),
                            );
                          } else {
                            let copied = legacyCopy(url || text);
                            if (navigator.clipboard?.writeText) {
                              navigator.clipboard.writeText(url || text).catch(() => undefined);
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
                    onClick={() => setShareStoryState(null)}
                  >
                    {t.dlgClose}
                  </button>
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
                            onClick={() => deleteCommentMutation.mutate(comment.id)}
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
                  {...FIELDS.addComment.body}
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
        id="create-dialog"
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        label={createMode === "story" ? t.createStoryTitle : t.createTitle}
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
          <h3>{createMode === "story" ? t.createStoryTitle : t.createTitle}</h3>
          <p>{createMode === "story" ? t.createStoryText : t.createText}</p>
          <div className="field">
            <label htmlFor="create-input-title">{t.createTitleLabel}</label>
            <input
              {...FIELDS.createPost.title}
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
                {...FIELDS.createPost.place}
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
              {...FIELDS.createPost.body}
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
            <p className="field-hint">{t.createPhotoHint}</p>
          </div>
          <div className="field">
            <label htmlFor="create-input-source">{t.createSourceLabel}</label>
            <input
              {...FIELDS.createPost.sourceUrl}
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
              <b>{t.createFailedTitle}</b>
              <span>{createErrorReason(createError, lang)}</span>
            </div>
          )}
          <div className="sheet-actions">
            <button
              type="submit"
              className={createMutation.isPending ? "btn is-loading" : "btn"}
              disabled={createMutation.isPending}
              aria-busy={createMutation.isPending || undefined}
            >
              {createMutation.isPending ? (
                <>
                  <span className="btn-spinner" aria-hidden="true" />
                  {t.createSending}
                </>
              ) : createMode === "story" ? (
                t.createStorySend
              ) : (
                t.createSend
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
          <p>{t.infoText(stories.length, data?.posts.length ?? 0)}</p>
          <div className="counts">
            {t.countLabels.map((label, i) => (
              <div key={label}>
                <b>
                  {[stories.length, countries.length, data?.posts.length ?? 0, CURATED.length][i]}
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
          <p className="meta" style={{ marginTop: 16 }}>
            {t.sourcesLabel(stories.length)}
          </p>
          <ul className="src-list">
            {stories.map((story) => {
              const name =
                story.kind === "curated" ? story.sourceName : authorLabel(story);
              return (
                <li key={story.key}>
                  {story.sourceUrl ? (
                    <a href={story.sourceUrl} target="_blank" rel="noopener noreferrer">
                      <span>{storyTitle(story)}</span>
                      <span className="src-name">{name} ↗</span>
                    </a>
                  ) : (
                    <div className="src-row">
                      <span>{storyTitle(story)}</span>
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

      {viewer && viewerCountry && viewerStory && (
        <div
          className="viewer open"
          role="dialog"
          aria-modal="true"
          aria-label={lang === "id" ? viewerCountry.id : viewerCountry.en}
        >
          <div
            className={viewerLoaded ? "viewer-card loaded" : "viewer-card"}
            style={{ "--c": viewerStory.color } as CSSProperties}
            onPointerDown={() => {
              viewerPausedAt.current = Date.now();
            }}
          >
            {viewerStory.photoUrl && (
              <>
                <img
                  className="viewer-img"
                  src={viewerStory.photoUrl}
                  alt={storyTitle(viewerStory)}
                  onLoad={() => setViewerLoaded(true)}
                  onError={(event) => event.currentTarget.remove()}
                />
                <div className="viewer-shade" aria-hidden="true" />
              </>
            )}
            <div className="segments">
              {viewerCountry.stories.map((story, i) => (
                <i key={story.key} className={i === viewer.index ? "on" : ""}>
                  <b
                    ref={i === viewer.index ? viewerBarRef : undefined}
                    style={{ width: i < viewer.index ? "100%" : "0%" }}
                  />
                </i>
              ))}
            </div>
            <div className="viewer-head">
              <span className="avatar" aria-hidden="true">
                {authorLabel(viewerStory).charAt(0)}
              </span>
              <div className="who">
                <div className="name-row">
                  <span className="name">{authorLabel(viewerStory)}</span>
                  <span className="cat-label">{t.cats[viewerStory.cat] ?? viewerStory.cat}</span>
                </div>
                <div className="meta">
                  {storyDate(viewerStory)} · {storyPlace(viewerStory)}
                </div>
              </div>
              <button
                type="button"
                className="viewer-close"
                aria-label={t.dlgClose}
                onClick={() => setViewer(null)}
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
            <div className="viewer-poster">
              <div className="motif">
                <Motif name={CAT_MOTIF[viewerStory.cat] ?? "heart"} />
              </div>
              <p className="big">{posterFor(viewerStory).big}</p>
              <p className="big-sub">{posterFor(viewerStory).sub}</p>
            </div>
            <button
              type="button"
              className="tap-zone prev"
              aria-label={t.prevStory}
              onClick={() => viewerGo(-1)}
            />
            <button
              type="button"
              className="tap-zone next"
              aria-label={t.nextStory}
              onClick={() => viewerGo(1)}
            />
            <div className="viewer-caption">
              {viewerStory.photoUrl && (
                <p className="viewer-credit">
                  {viewerStory.kind === "post"
                    ? isMine(viewerStory)
                      ? t.yourPhoto
                      : t.visitorPhoto
                    : `${t.photo}: ${viewerStory.photoCredit}`}
                </p>
              )}
              <h3>{storyTitle(viewerStory)}</h3>
              <p>{storySummary(viewerStory)}</p>
              <div className="viewer-actions">
                {viewerStory.sourceUrl ? (
                  <a
                    className="btn"
                    href={viewerStory.sourceUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    {t.source} ↗
                  </a>
                ) : (
                  <button type="button" className="btn" onClick={() => setViewer(null)}>
                    {t.dlgClose}
                  </button>
                )}
                <button
                  type="button"
                  className={
                    (data?.myLikes ?? []).includes(viewerStory.key)
                      ? "viewer-like liked"
                      : "viewer-like"
                  }
                  aria-label={t.like}
                  aria-pressed={(data?.myLikes ?? []).includes(viewerStory.key)}
                  disabled={!canWrite || likeMutation.isPending}
                  onClick={() => likeMutation.mutate(viewerStory.key)}
                >
                  <Icon name="heart" />
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      <div className={toast ? "toast show" : "toast"} role="status">
        {toast}
      </div>
    </div>
  );
}

function FaqItem({
  question,
  answer,
  open,
  onToggle,
}: {
  question: string;
  answer: string;
  open: boolean;
  onToggle: () => void;
}) {
  const panelRef = useRef<HTMLDivElement>(null);
  const [height, setHeight] = useState(0);
  useEffect(() => {
    if (open && panelRef.current) setHeight(panelRef.current.scrollHeight);
  }, [open, answer]);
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
          <p>{answer}</p>
        </div>
      </div>
    </div>
  );
}
