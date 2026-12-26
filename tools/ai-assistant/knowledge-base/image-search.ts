import type { DatabaseSync } from 'node:sqlite';
import { cosine } from './handbook-search.ts';

type ImageRef = {
  id: string; book: 'a' | 'u'; page: number; ordinal: number; titleZh: string; titleEn: string;
};

export function imageHits(db: DatabaseSync, query: Float32Array, top: number) {
  if (top <= 0) return [];
  // A figure can occur on multiple pages. Score each image ID once without loading the PNG.
  const images = db.prepare(`
    SELECT id,width,height,embedding FROM images
    WHERE embedding IS NOT NULL AND id IN (
      SELECT image_id FROM block_images WHERE link_basis <> '行内符号'
    )
  `);
  const hits = [];
  for (const row of images.iterate()) {
    hits.push({
      imageId: String(row.id), score: cosine(query, row.embedding),
      width: Number(row.width), height: Number(row.height),
    });
  }
  hits.sort((a, b) => b.score - a.score || a.imageId.localeCompare(b.imageId));

  // Fetch citations only for selected images. Page and block figure numbers use different sequences.
  const refs = db.prepare(`
    SELECT b.id,b.book,r.page,r.page_ordinal AS ordinal,b.title_zh AS titleZh,b.title_en AS titleEn
    FROM block_images r JOIN blocks b ON b.id = r.block_id
    WHERE r.image_id = ? AND r.link_basis <> '行内符号'
    ORDER BY b.book,r.page,r.page_ordinal,b.id
  `);
  return hits.slice(0, top).map(hit => ({ ...hit, refs: refs.all(hit.imageId) as ImageRef[] }));
}
