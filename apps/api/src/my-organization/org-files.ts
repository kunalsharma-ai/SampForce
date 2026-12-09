import { createHash } from 'node:crypto';
import { BadRequestException, PayloadTooLargeException } from '@nestjs/common';
import type { Prisma, TenantTx } from '@dealflow/database';
import { fileExtension, ORG_BLOCKED_EXTENSIONS, ORG_DOCUMENT_MAX_BYTES, ORG_FILE_CHUNK_BYTES, orgBlockedFile } from '@dealflow/types';
import type { Response } from 'express';
import { contentDisposition } from '../portal/portal-documents';

/*
 * Files of My Organization and the Client Workspace (ADR 0134): any document, picture, video or archive, never a
 * program. A file is stored as its version's own data (the first 8 MB) plus chunks of 8 MB, so MongoDB's 16 MB limit
 * per document no longer caps a file; video and audio are sent in ranges so they play while they load.
 */

export interface UploadedFile {
  name: string;
  contentType: string;
  data: Buffer;
}

/** Types by extension: the browser's own type is only trusted when the extension is unknown. */
const BY_EXTENSION: Record<string, string> = {
  pdf: 'application/pdf',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
  svg: 'image/svg+xml',
  bmp: 'image/bmp',
  tif: 'image/tiff',
  tiff: 'image/tiff',
  heic: 'image/heic',
  txt: 'text/plain',
  md: 'text/plain',
  csv: 'text/csv',
  rtf: 'application/rtf',
  json: 'application/json',
  xml: 'application/xml',
  doc: 'application/msword',
  xls: 'application/vnd.ms-excel',
  ppt: 'application/vnd.ms-powerpoint',
  pps: 'application/vnd.ms-powerpoint',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  ppsx: 'application/vnd.openxmlformats-officedocument.presentationml.slideshow',
  odt: 'application/vnd.oasis.opendocument.text',
  ods: 'application/vnd.oasis.opendocument.spreadsheet',
  odp: 'application/vnd.oasis.opendocument.presentation',
  key: 'application/vnd.apple.keynote',
  pages: 'application/vnd.apple.pages',
  numbers: 'application/vnd.apple.numbers',
  zip: 'application/zip',
  '7z': 'application/x-7z-compressed',
  rar: 'application/vnd.rar',
  tar: 'application/x-tar',
  gz: 'application/gzip',
  mp4: 'video/mp4',
  m4v: 'video/mp4',
  mov: 'video/quicktime',
  webm: 'video/webm',
  avi: 'video/x-msvideo',
  mkv: 'video/x-matroska',
  mp3: 'audio/mpeg',
  m4a: 'audio/mp4',
  wav: 'audio/wav',
  ogg: 'audio/ogg',
  aac: 'audio/aac',
  eps: 'application/postscript',
  ai: 'application/postscript',
  psd: 'image/vnd.adobe.photoshop',
  indd: 'application/x-indesign',
  sav: 'application/x-spss-sav',
};

/** Types a browser would run as a page or script: never served under that type. */
const ACTIVE_TYPES = /html|javascript|ecmascript|x-sh|x-csh|x-msdownload|x-msdos|x-executable|x-mach|x-elf|java-archive|vnd\.microsoft\.portable|x-dosexec|x-bat|x-python|x-perl|x-php/i;

/** The first bytes of Windows, Linux and Mac programs and of scripts that start with #!. */
function looksLikeProgram(data: Buffer): boolean {
  if (data.length < 4) return false;
  if (data[0] === 0x4d && data[1] === 0x5a) return true; // MZ: Windows .exe, .dll
  if (data[0] === 0x7f && data[1] === 0x45 && data[2] === 0x4c && data[3] === 0x46) return true; // ELF
  const be = data.readUInt32BE(0);
  if ([0xfeedface, 0xfeedfacf, 0xcefaedfe, 0xcffaedfe, 0xcafebabe].includes(be)) return true; // Mach-O, fat binaries, Java classes
  if (data[0] === 0x23 && data[1] === 0x21) return true; // #!
  return false;
}

/** Names of the files inside a ZIP, from its central directory; null when it cannot be read. */
export function zipEntryNames(data: Buffer): string[] | null {
  const min = Math.max(0, data.length - 65_557);
  let eocd = -1;
  for (let i = data.length - 22; i >= min; i--) {
    if (data.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) return null;
  const count = data.readUInt16LE(eocd + 10);
  let p = data.readUInt32LE(eocd + 16);
  const names: string[] = [];
  for (let n = 0; n < count; n++) {
    if (p + 46 > data.length || data.readUInt32LE(p) !== 0x02014b50) return null;
    const nameLen = data.readUInt16LE(p + 28);
    const extraLen = data.readUInt16LE(p + 30);
    const commentLen = data.readUInt16LE(p + 32);
    names.push(data.subarray(p + 46, p + 46 + nameLen).toString('utf8'));
    p += 46 + nameLen + extraLen + commentLen;
  }
  return names;
}

const blocked = () =>
  new BadRequestException({ code: 'UNSAFE_FILE', message: 'Programs, scripts, web pages and macro-enabled Office files cannot be uploaded. Save it in another format (for example PDF) or put it in a ZIP without programs.' });

/** Checks an upload and settles its type. Any file is accepted except programs and scripts (ADR 0134). */
export function checkUpload(file: UploadedFile, maxBytes = ORG_DOCUMENT_MAX_BYTES, tooBig = 'Files can be up to 100 MB.'): UploadedFile {
  const name = file.name.trim();
  if (!name || name.length > 200 || /[\\/]/.test(name) || [...name].some((ch) => ch.charCodeAt(0) < 32)) throw new BadRequestException({ code: 'INVALID_NAME', message: 'Give the file a simple name.' });
  if (!file.data.length) throw new BadRequestException({ code: 'EMPTY_FILE', message: 'The file is empty.' });
  if (file.data.length > maxBytes) throw new PayloadTooLargeException({ code: 'PAYLOAD_TOO_LARGE', message: tooBig });
  if (orgBlockedFile(name) || looksLikeProgram(file.data)) throw blocked();
  const ext = fileExtension(name);
  let type = BY_EXTENSION[ext] ?? (file.contentType || 'application/octet-stream');
  if (ACTIVE_TYPES.test(type) || !/^[a-z]+\/[a-z0-9.+-]+$/i.test(type)) type = 'application/octet-stream';
  if (type === 'application/zip' || ext === 'zip') {
    const names = zipEntryNames(file.data);
    const bad = new Set<string>(ORG_BLOCKED_EXTENSIONS);
    if (names?.some((n) => bad.has(fileExtension(n.split('/').pop() ?? '')))) {
      throw new BadRequestException({ code: 'UNSAFE_FILE', message: 'This ZIP contains programs or scripts. Remove them and upload it again.' });
    }
  }
  return { name, contentType: type.toLowerCase(), data: file.data };
}

/** Stores a version's file: the first chunk in the version itself, the rest as chunks. Returns the version's data. */
export async function storeVersion(
  tx: TenantTx,
  base: Omit<Prisma.OrgDocumentVersionUncheckedCreateInput, 'data' | 'sha256' | 'sizeBytes' | 'chunks' | 'fileName' | 'contentType'>,
  f: UploadedFile,
): Promise<{ id: string }> {
  const parts: Buffer[] = [];
  for (let i = 0; i < f.data.length; i += ORG_FILE_CHUNK_BYTES) parts.push(f.data.subarray(i, i + ORG_FILE_CHUNK_BYTES));
  const v = await tx.orgDocumentVersion.create({
    data: {
      ...base,
      fileName: f.name,
      contentType: f.contentType,
      sizeBytes: f.data.length,
      data: new Uint8Array(parts[0]!),
      sha256: createHash('sha256').update(f.data).digest('hex'),
      chunks: parts.length,
    },
    select: { id: true },
  });
  for (let i = 1; i < parts.length; i++) await tx.orgFileChunk.create({ data: { tenantId: base.tenantId, versionId: v.id, index: i, data: new Uint8Array(parts[i]!) } });
  return v;
}

type VersionRow = { id: string; tenantId: string; data: Uint8Array; sizeBytes: number; chunks: number | null };

/** The bytes from `start` to `end` (inclusive) of a stored version, reading only the chunks needed. */
export async function readVersion(tx: TenantTx, v: VersionRow, start = 0, end = v.sizeBytes - 1): Promise<Buffer> {
  if ((v.chunks ?? 1) <= 1) return Buffer.from(v.data).subarray(start, end + 1);
  const first = Math.floor(start / ORG_FILE_CHUNK_BYTES);
  const last = Math.floor(end / ORG_FILE_CHUNK_BYTES);
  const parts: Buffer[] = [];
  const rest = await tx.orgFileChunk.findMany({ where: { tenantId: v.tenantId, versionId: v.id, index: { gte: Math.max(first, 1), lte: last } }, orderBy: { index: 'asc' } });
  for (let i = first; i <= last; i++) {
    if (i === 0) parts.push(Buffer.from(v.data));
    else {
      const c = rest.find((r) => r.index === i);
      if (!c) throw new Error(`Missing chunk ${i} of version ${v.id}`);
      parts.push(Buffer.from(c.data));
    }
  }
  const joined = Buffer.concat(parts);
  const offset = first * ORG_FILE_CHUNK_BYTES;
  return joined.subarray(start - offset, end - offset + 1);
}

export function deleteChunks(tx: TenantTx, tenantId: string, versionIds: string[]) {
  return versionIds.length ? tx.orgFileChunk.deleteMany({ where: { tenantId, versionId: { in: versionIds } } }) : Promise.resolve({ count: 0 });
}

/** A requested byte range of `size`, or null for the whole file (and for a range that cannot be served). */
export function parseRange(header: string | undefined, size: number): { start: number; end: number } | null | 'invalid' {
  if (!header) return null;
  const m = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!m || (m[1] === '' && m[2] === '')) return null;
  let start: number;
  let end: number;
  if (m[1] === '') {
    const suffix = Number(m[2]);
    start = Math.max(0, size - suffix);
    end = size - 1;
  } else {
    start = Number(m[1]);
    end = m[2] === '' ? size - 1 : Math.min(Number(m[2]), size - 1);
  }
  if (start > end || start >= size) return 'invalid';
  // At most 8 MB per answer, so one request never pulls the whole of a long video.
  return { start, end: Math.min(end, start + ORG_FILE_CHUNK_BYTES - 1) };
}

export interface StoredFile {
  name: string;
  contentType: string;
  size: number;
  /** Reads bytes start..end inclusive. */
  read: (start: number, end: number) => Promise<Buffer>;
}

/** Sends a stored file, whole or the range asked for, under a policy where nothing in it can run. */
export async function sendStored(res: Response, file: StoredFile, inline: boolean, rangeHeader?: string): Promise<void> {
  res.setHeader('Content-Type', file.contentType);
  res.setHeader('Content-Disposition', inline ? contentDisposition(file.name).replace(/^attachment/, 'inline') : contentDisposition(file.name));
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Accept-Ranges', 'bytes');
  // Chrome's PDF viewer does not start under a sandbox, so an inline PDF only limits who may frame it.
  const pdfPreview = inline && file.contentType === 'application/pdf';
  res.setHeader('Content-Security-Policy', pdfPreview ? "frame-ancestors 'self'" : "default-src 'none'; style-src 'unsafe-inline'; img-src 'self' data:; media-src 'self'; frame-ancestors 'self'; sandbox");
  const range = parseRange(rangeHeader, file.size);
  if (range === 'invalid') {
    res.status(416).setHeader('Content-Range', `bytes */${file.size}`);
    res.end();
    return;
  }
  if (range) {
    res.status(206);
    res.setHeader('Content-Range', `bytes ${range.start}-${range.end}/${file.size}`);
    res.send(await file.read(range.start, range.end));
    return;
  }
  res.send(await file.read(0, file.size - 1));
}
