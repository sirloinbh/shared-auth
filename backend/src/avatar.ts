// A profile image uploaded in the account center (#1649). PNG or JPEG up to 1 MB, checked by its first bytes and its size in
// pixels, stored without its metadata (image-metadata.ts); it is not re-encoded (no image library), so it is only ever served with a fixed content type, nosniff and the strict CSP.
import type pg from 'pg';

export const MAX_AVATAR_BYTES = 1_048_576;
/** Wider or taller images are refused: a client has to decode every pixel. */
export const MAX_AVATAR_PIXELS = 4096;

export type AvatarType = 'image/png' | 'image/jpeg';
export type Avatar = { contentType: AvatarType; data: Buffer; updatedAt: Date };
export type AvatarStore = {
  put: (userId: string, contentType: AvatarType, data: Buffer) => Promise<void>;
  get: (userId: string) => Promise<Avatar | null>;
  remove: (userId: string) => Promise<void>;
};

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/** Width and height of a JPEG, from its first start-of-frame marker; null when the file is not a well formed JPEG header. */
function jpegSize(data: Buffer): { width: number; height: number } | null {
  let at = 2;
  while (at + 4 <= data.length) {
    if (data[at] !== 0xff) return null;
    const marker = data[at + 1]!;
    if (marker === 0xff) {
      at += 1;
      continue;
    }
    if (marker === 0xd8 || (marker >= 0xd0 && marker <= 0xd7) || marker === 0x01) {
      at += 2;
      continue;
    }
    const length = data.readUInt16BE(at + 2);
    if (length < 2) return null;
    const isFrame = marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
    if (isFrame) return at + 9 <= data.length ? { height: data.readUInt16BE(at + 5), width: data.readUInt16BE(at + 7) } : null;
    at += 2 + length;
  }
  return null;
}

/** Checks an upload: returns its type, or the message to show. */
export function checkAvatar(data: Buffer): { contentType: AvatarType } | { problem: string } {
  if (!data.length) return { problem: 'Choose an image file.' };
  if (data.length > MAX_AVATAR_BYTES) return { problem: 'The image is larger than 1 MB.' };
  let type: AvatarType;
  let size: { width: number; height: number } | null;
  if (data.length >= 24 && data.subarray(0, 8).equals(PNG) && data.subarray(12, 16).toString('latin1') === 'IHDR') {
    type = 'image/png';
    size = { width: data.readUInt32BE(16), height: data.readUInt32BE(20) };
  } else if (data.length >= 4 && data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff) {
    type = 'image/jpeg';
    size = jpegSize(data);
  } else return { problem: 'Use a PNG or JPEG image.' };
  if (!size || !size.width || !size.height) return { problem: 'That image file looks damaged.' };
  if (size.width > MAX_AVATAR_PIXELS || size.height > MAX_AVATAR_PIXELS) return { problem: `The image is larger than ${MAX_AVATAR_PIXELS} by ${MAX_AVATAR_PIXELS} pixels.` };
  return { contentType: type };
}

export function memoryAvatarStore(): AvatarStore {
  const rows = new Map<string, Avatar>();
  return {
    put: async (userId, contentType, data) => void rows.set(userId, { contentType, data, updatedAt: new Date() }),
    get: async (userId) => rows.get(userId) ?? null,
    remove: async (userId) => void rows.delete(userId),
  };
}

/** One row per user, removed with the user. Created by migrate.ts after Better Auth's tables. */
export const AVATAR_TABLE_SQL = `create table if not exists user_avatar (
  user_id text primary key references "user" (id) on delete cascade,
  content_type text not null check (content_type in ('image/png', 'image/jpeg')),
  data bytea not null check (octet_length(data) <= ${MAX_AVATAR_BYTES}),
  updated_at timestamptz not null default now()
)`;

export function pgAvatarStore(pool: pg.Pool): AvatarStore {
  return {
    put: async (userId, contentType, data) => {
      await pool.query('insert into user_avatar (user_id, content_type, data) values ($1, $2, $3) on conflict (user_id) do update set content_type = $2, data = $3, updated_at = now()', [userId, contentType, data]);
    },
    get: async (userId) => {
      const { rows } = await pool.query<{ content_type: AvatarType; data: Buffer; updated_at: Date }>('select content_type, data, updated_at from user_avatar where user_id = $1', [userId]);
      return rows[0] ? { contentType: rows[0].content_type, data: rows[0].data, updatedAt: rows[0].updated_at } : null;
    },
    remove: async (userId) => void (await pool.query('delete from user_avatar where user_id = $1', [userId])),
  };
}
