// Removes the metadata from the profile images stored before uploads were stripped (#163). A later run changes nothing.
import type pg from 'pg';
import type { AvatarType } from './avatar.js';
import { stripMetadata } from './image-metadata.js';

/** Returns how many images were rewritten, and how many could not be read and were left as they are. */
export async function stripStoredAvatars(pool: Pick<pg.Pool, 'query'>): Promise<{ rewritten: number; unreadable: number }> {
  let rewritten = 0;
  let unreadable = 0;
  // The ids first, then one image at a time: up to 1 MB each.
  const { rows: users } = await pool.query<{ user_id: string }>('select user_id from user_avatar');
  for (const { user_id } of users) {
    const { rows } = await pool.query<{ content_type: AvatarType; data: Buffer }>('select content_type, data from user_avatar where user_id = $1', [user_id]);
    if (!rows[0]) continue;
    const image = stripMetadata(rows[0].content_type, rows[0].data);
    if (!image) unreadable += 1;
    else if (!image.equals(rows[0].data)) {
      await pool.query('update user_avatar set data = $2 where user_id = $1', [user_id, image]);
      rewritten += 1;
    }
  }
  return { rewritten, unreadable };
}
