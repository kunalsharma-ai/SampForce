import sharp, { type OutputInfo } from 'sharp';

/*
 * Signatures for certificates (ADR 0127). A signature is drawn in the app or uploaded as a photo or scan; either way it
 * is kept as a trimmed PNG whose paper is see-through, so it sits on any certificate design. A photo of ink on paper
 * becomes ink only: light pixels fade to nothing, dark ones keep their colour. Dark designs draw it in white.
 */

export interface SignaturePng {
  png: Buffer;
  width: number;
  height: number;
}

export class SignatureImageError extends Error {}

const MAX_W = 900;
const MAX_H = 320;

/** Turns an uploaded or drawn image into an ink-only PNG; throws SignatureImageError when there is no ink on it. */
export async function signaturePng(input: Buffer): Promise<SignaturePng> {
  let raw: { data: Buffer; info: OutputInfo };
  try {
    raw = await sharp(input, { limitInputPixels: 25_000_000 })
      .rotate()
      .resize({ width: 1600, height: 1600, fit: 'inside', withoutEnlargement: true })
      .ensureAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });
  } catch {
    throw new SignatureImageError('That file is not an image we can read. Upload a PNG, JPEG or WebP.');
  }
  const { data, info } = raw;
  const px = info.width * info.height;
  // The paper's brightness: the brightest tenth of the opaque pixels.
  const lums: number[] = [];
  for (let i = 0; i < px; i += Math.max(1, Math.floor(px / 20000))) {
    const o = i * 4;
    if (data[o + 3]! > 16) lums.push(0.299 * data[o]! + 0.587 * data[o + 1]! + 0.114 * data[o + 2]!);
  }
  lums.sort((a, b) => a - b);
  const paper = lums.length ? lums[Math.floor(lums.length * 0.9)]! : 255;
  let ink = 0;
  for (let i = 0; i < px; i++) {
    const o = i * 4;
    const lum = 0.299 * data[o]! + 0.587 * data[o + 1]! + 0.114 * data[o + 2]!;
    // How much darker than the paper: none of it is paper, a lot of it is ink.
    const dark = Math.max(0, paper - lum) / Math.max(40, paper);
    const a = Math.round(Math.min(1, dark * 2.2) * data[o + 3]!);
    data[o + 3] = a < 20 ? 0 : a;
    if (data[o + 3]! > 128) ink++;
  }
  if (ink < 30) throw new SignatureImageError('No signature found in that image. Sign on white paper with a dark pen, or draw it instead.');
  let out: { data: Buffer; info: OutputInfo };
  try {
    out = await sharp(data, { raw: { width: info.width, height: info.height, channels: 4 } })
      .trim({ background: { r: 0, g: 0, b: 0, alpha: 0 }, threshold: 1 })
      .resize({ width: MAX_W, height: MAX_H, fit: 'inside', withoutEnlargement: true })
      .png({ compressionLevel: 9 })
      .toBuffer({ resolveWithObject: true });
  } catch {
    throw new SignatureImageError('No signature found in that image. Sign on white paper with a dark pen, or draw it instead.');
  }
  // A little room round the ink so strokes are not cut at the edge.
  const padded = await sharp(out.data).extend({ top: 6, bottom: 6, left: 6, right: 6, background: { r: 0, g: 0, b: 0, alpha: 0 } }).png({ compressionLevel: 9 }).toBuffer({ resolveWithObject: true });
  return { png: padded.data, width: padded.info.width, height: padded.info.height };
}

/** The same signature in white, for dark designs. */
export async function lightSignature(png: Buffer): Promise<Buffer> {
  const { data, info } = await sharp(png).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  for (let i = 0; i < data.length; i += 4) {
    data[i] = 255;
    data[i + 1] = 255;
    data[i + 2] = 255;
  }
  return sharp(data, { raw: { width: info.width, height: info.height, channels: 4 } }).png().toBuffer();
}
