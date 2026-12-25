// Browser side of the photo-source bot (Muiz, 25 Dec 2026).
//
// The visitor photo must be taken directly from the entered
// good-news source link. The server collects the article images of
// that page into a short-lived session; here the browser computes a
// perceptual fingerprint (dHash + aHash + 4x4 colour grid) of the
// attached photo and of each candidate variant, and finds the best
// match. The formula and threshold are calibrated on real curated
// source pages: browser-compressed true photos scored 0.992-0.9995,
// a similar-but-different photo at most 0.658, a photo from another
// story 0.526. Threshold 0.88. A centre crop keeping 90% scored
// 0.903 and is recognised; keeping 80% scored 0.789 and is not.
//
// The server does not store the visitor's photo bytes. It stores
// the matched source image it fetches itself, with the bot-written
// credit, so a faked fingerprint can never display a photo from
// elsewhere under a false source credit.

import type { PhotoCandidate } from "./api";

export const PHOTO_MATCH_THRESHOLD = 0.88;

export interface PhotoFingerprint {
  dhash: string;
  ahash: string;
  grid: number[];
  ratio: number;
}

function drawPixels(
  image: CanvasImageSource,
  width: number,
  height: number,
): Uint8ClampedArray {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) throw new Error("canvas unavailable");
  context.drawImage(image, 0, 0, width, height);
  return context.getImageData(0, 0, width, height).data;
}

function grayAt(pixels: Uint8ClampedArray, index: number): number {
  const r = pixels[index * 4] ?? 0;
  const g = pixels[index * 4 + 1] ?? 0;
  const b = pixels[index * 4 + 2] ?? 0;
  return 0.299 * r + 0.587 * g + 0.114 * b;
}

function bitsToHex(bits: boolean[]): string {
  let hex = "";
  for (let i = 0; i < bits.length; i += 4) {
    let nibble = 0;
    for (let j = 0; j < 4; j += 1) {
      nibble = (nibble << 1) | (bits[i + j] ? 1 : 0);
    }
    hex += nibble.toString(16);
  }
  return hex;
}

export function fingerprintImage(
  image: HTMLImageElement | ImageBitmap,
  naturalWidth: number,
  naturalHeight: number,
): PhotoFingerprint {
  const dPixels = drawPixels(image, 9, 8);
  const dBits: boolean[] = [];
  for (let y = 0; y < 8; y += 1) {
    for (let x = 0; x < 8; x += 1) {
      dBits.push(grayAt(dPixels, y * 9 + x) > grayAt(dPixels, y * 9 + x + 1));
    }
  }
  const aPixels = drawPixels(image, 8, 8);
  const grays = Array.from({ length: 64 }, (_v, i) => grayAt(aPixels, i));
  const mean = grays.reduce((sum, value) => sum + value, 0) / 64;
  const aBits = grays.map((value) => value > mean);
  const gridPixels = drawPixels(image, 4, 4);
  const grid: number[] = [];
  for (let i = 0; i < 16; i += 1) {
    grid.push(
      (gridPixels[i * 4] ?? 0) / 255,
      (gridPixels[i * 4 + 1] ?? 0) / 255,
      (gridPixels[i * 4 + 2] ?? 0) / 255,
    );
  }
  return {
    dhash: bitsToHex(dBits),
    ahash: bitsToHex(aBits),
    grid,
    ratio: naturalHeight > 0 ? naturalWidth / naturalHeight : 1,
  };
}

function hammingHex(a: string, b: string): number {
  let distance = 0;
  const length = Math.min(a.length, b.length);
  for (let i = 0; i < length; i += 1) {
    let bits = Number.parseInt(a[i] ?? "0", 16) ^ Number.parseInt(b[i] ?? "0", 16);
    while (bits) {
      distance += bits & 1;
      bits >>= 1;
    }
  }
  return distance + Math.abs(a.length - b.length) * 4;
}

export function photoSimilarity(
  a: PhotoFingerprint,
  b: PhotoFingerprint,
): number {
  const dhashDistance = hammingHex(a.dhash, b.dhash);
  const ahashDistance = hammingHex(a.ahash, b.ahash);
  let sum = 0;
  const count = Math.min(a.grid.length, b.grid.length);
  for (let i = 0; i < count; i += 1) {
    const diff = (a.grid[i] ?? 0) - (b.grid[i] ?? 0);
    sum += diff * diff;
  }
  const colorDistance = Math.sqrt(sum / Math.max(1, count));
  return (
    1 -
    (0.45 * (dhashDistance / 64) +
      0.25 * (ahashDistance / 64) +
      0.3 * Math.min(colorDistance * 2.2, 1))
  );
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error("image load failed"));
    image.src = src;
  });
}

export interface PhotoMatchResult {
  candidateIndex: number;
  credit: string;
  score: number;
}

/**
 * Fingerprints the attached photo (its compressed preview) against
 * every variant of every source candidate and returns the best
 * match, or null when no candidate image could be read at all.
 * Variants that fail to load are skipped, never treated as a match.
 */
export async function matchAttachedPhoto(
  previewDataUrl: string,
  candidates: PhotoCandidate[],
): Promise<PhotoMatchResult | null> {
  const attached = await loadImage(previewDataUrl);
  const attachedPrint = fingerprintImage(
    attached,
    attached.naturalWidth,
    attached.naturalHeight,
  );
  let best: PhotoMatchResult | null = null;
  let readable = 0;
  for (const candidate of candidates) {
    for (const path of candidate.variantPaths) {
      try {
        const image = await loadImage(path);
        const print = fingerprintImage(
          image,
          image.naturalWidth,
          image.naturalHeight,
        );
        readable += 1;
        const score = photoSimilarity(attachedPrint, print);
        if (!best || score > best.score) {
          best = { candidateIndex: candidate.index, credit: candidate.credit, score };
        }
        if (score >= 0.995) return best;
      } catch {
        // One unreadable variant never blocks the others.
      }
    }
  }
  return readable > 0 ? best : null;
}
