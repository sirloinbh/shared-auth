// Removes the metadata a camera or editor writes into a JPEG or PNG (#163): position, time, device, comments, thumbnails.
// The image data is copied as it is, not re-encoded. From the EXIF of a JPEG only the orientation is kept, so a phone
// photo is not shown on its side.
import type { AvatarType } from './avatar.js';

const APP1 = 0xe1;
const COMMENT = 0xfe;
const EOI = 0xd9;
const SOS = 0xda;
const ORIENTATION_TAG = 0x0112;
/** PNG chunks that hold text, EXIF or a time. */
const PNG_METADATA = new Set(['eXIf', 'tEXt', 'iTXt', 'zTXt', 'tIME']);

const startsWith = (data: Buffer, text: string) => data.subarray(0, text.length).toString('latin1') === text;

/** The orientation (2 to 8) in an EXIF segment's payload; null when it is upright, absent or unreadable. */
function orientationOf(payload: Buffer): number | null {
  if (!startsWith(payload, 'Exif\0\0')) return null;
  const tiff = payload.subarray(6);
  const little = startsWith(tiff, 'II');
  if (tiff.length < 8 || (!little && !startsWith(tiff, 'MM'))) return null;
  const u16 = (at: number) => (little ? tiff.readUInt16LE(at) : tiff.readUInt16BE(at));
  const ifd = little ? tiff.readUInt32LE(4) : tiff.readUInt32BE(4);
  if (ifd + 2 > tiff.length) return null;
  for (let entry = ifd + 2, left = u16(ifd); left > 0 && entry + 12 <= tiff.length; entry += 12, left -= 1) {
    if (u16(entry) !== ORIENTATION_TAG) continue;
    const value = u16(entry + 8);
    return value >= 2 && value <= 8 ? value : null;
  }
  return null;
}

/** An EXIF segment that holds the orientation and nothing else. */
function orientationSegment(value: number): Buffer {
  const segment = Buffer.from('ffe100224578696600004d4d002a00000008000101120003000000010000000000000000', 'hex');
  segment.writeUInt16BE(value, 28);
  return segment;
}

/** Whether a segment stays: APP0 (JFIF), the colour profile and Adobe's colour transform are needed to show the image. */
function keepSegment(marker: number, payload: Buffer): boolean {
  if (marker === COMMENT) return false;
  if (marker < 0xe0 || marker > 0xef) return true;
  if (marker === 0xe0) return startsWith(payload, 'JFIF\0');
  if (marker === 0xe2) return startsWith(payload, 'ICC_PROFILE\0');
  return marker === 0xee && startsWith(payload, 'Adobe');
}

/** The JPEG up to its end marker: anything appended after it (a second picture, a video) is dropped too. */
function stripJpeg(data: Buffer): Buffer | null {
  const parts: Buffer[] = [data.subarray(0, 2)];
  let orientation: number | null = null;
  let at = 2;
  while (at + 2 <= data.length) {
    if (data[at] !== 0xff) return null;
    const marker = data[at + 1]!;
    if (marker === 0xff) {
      at += 1;
      continue;
    }
    if (marker === EOI) {
      if (orientation) parts.splice(1, 0, orientationSegment(orientation));
      parts.push(data.subarray(at, at + 2));
      return Buffer.concat(parts);
    }
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) {
      parts.push(data.subarray(at, at + 2));
      at += 2;
      continue;
    }
    if (at + 4 > data.length) return null;
    let end = at + 2 + data.readUInt16BE(at + 2);
    if (end < at + 4 || end > data.length) return null;
    const payload = data.subarray(at + 4, end);
    if (marker === APP1) orientation ??= orientationOf(payload);
    if (marker === SOS) {
      // The compressed data runs to the next marker; in it, ff is followed only by 00 or a restart marker.
      while (end < data.length && !(data[end] === 0xff && end + 1 < data.length && data[end + 1] !== 0x00 && (data[end + 1]! < 0xd0 || data[end + 1]! > 0xd7))) end += 1;
    }
    if (keepSegment(marker, payload)) parts.push(data.subarray(at, end));
    at = end;
  }
  // No end marker: a cut-off file, which browsers still show. It is kept as far as it goes.
  if (orientation) parts.splice(1, 0, orientationSegment(orientation));
  return Buffer.concat(parts);
}

function stripPng(data: Buffer): Buffer | null {
  const parts: Buffer[] = [data.subarray(0, 8)];
  let at = 8;
  while (at < data.length) {
    if (at + 12 > data.length) return null;
    const end = at + 12 + data.readUInt32BE(at);
    if (end > data.length) return null;
    const type = data.subarray(at + 4, at + 8).toString('latin1');
    if (!PNG_METADATA.has(type)) parts.push(data.subarray(at, end));
    if (type === 'IEND') break;
    at = end;
  }
  return Buffer.concat(parts);
}

/** The image without its metadata; null when its structure cannot be followed. */
export function stripMetadata(contentType: AvatarType, data: Buffer): Buffer | null {
  return contentType === 'image/jpeg' ? stripJpeg(data) : stripPng(data);
}
