# Strip metadata from uploaded profile images (#163)

| File | Change |
|---|---|
| `backend/src/image-metadata.ts` (new) | Removes EXIF, XMP, text, comment and time data from a JPEG or PNG without re-encoding |
| `backend/src/app.ts` | An upload is stored after that |

Decision on orientation: the EXIF of a JPEG is replaced by one that holds only the orientation (none when the photo is
upright), so phone photos are not shown on their side. The colour profile and Adobe's colour marker are kept, because
the image needs them to show its colours. `backend/src/migrate.ts` rewrites the images already stored (`backend/src/avatar-rewrite.ts`). This changes existing rows.
