import { throwIfAborted } from './abort.js';
import type { ContentPart } from './providers/provider.js';

export const handbookFormat = 'original-v1';
export const embeddingModel = 'Qwen3-VL-Embedding-2B-8bit (MLX)';

// Keep the debug index separate. Bilingual descriptions, scores, and ranks
// cannot enter prompts or justify operations.
export interface OriginalHit {
  id: string;
  bookId: string;
  book: string;
  pdf: string;
  edition?: string;
  startPage: number;
  endPage: number;
  original: string;
  rank?: number;
  titleZh?: string;
  titleEn?: string;
  bodyZh?: string;
  bodyEn?: string;
  vector?: { language: string; score: number } | null;
  text?: { field: string; bm25: number | null } | null;
  images: { imageId: string; kind: 'figure' | 'inline' | 'region'; page: number; ordinal: number; bytes: number }[];
}

export interface OriginalResult {
  format: string;
  model: string;
  mode: 'vector' | 'text' | 'reference';
  fallback: 'vector_unavailable' | null;
  results: OriginalHit[];
}

export type HandbookIssue = 'db_missing' | 'db_incompatible' | 'runtime_unavailable' | 'vector_unavailable'
  | 'image_missing' | 'image_invalid' | 'image_budget' | 'text_budget' | 'no_hits' | 'cancelled';

export interface HandbookSummary {
  format: string;
  model: string;
  mode: OriginalResult['mode'] | 'none';
  issues: HandbookIssue[];
  hits: string[];
  blocks: { id: string; pdf: string; startPage: number; endPage: number }[];
  figures: { imageId: string; blocks: string[]; issue?: HandbookIssue }[];
  textBytes: number;
  imageBytes: number;
}

export interface HandbookContext {
  parts: ContentPart[];
  summary: HandbookSummary;
  // Local debugger only. The web UI and evaluations receive summary. The model receives parts.
  selection?: {
    blocks: HandbookCandidate[];
    figures: HandbookFigure[];
    budget: typeof limits;
    fallback: OriginalResult['fallback'];
  };
}

type HandbookFigure = HandbookSummary['figures'][number] & {
  pages: string[];
  bytes: number;
  attached: boolean;
  image?: ContentPart;
};

interface HandbookCandidate extends Pick<OriginalHit,
  'id' | 'book' | 'pdf' | 'startPage' | 'endPage' | 'titleZh' | 'titleEn' | 'bodyZh' | 'bodyEn'> {
  rank: number;
  score?: number;
  language?: string;
  field?: string;
  bm25?: number | null;
  attached: boolean;
  issue?: HandbookIssue;
  original?: string;
}

export function emptyHandbook(issues: HandbookIssue[] = []): HandbookContext {
  return { parts: [], summary: { format: handbookFormat, model: embeddingModel, mode: 'none',
    issues, hits: [], blocks: [], figures: [], textBytes: 0, imageBytes: 0 } };
}

// These limits cover manual payload bytes, counting raw PNGs. Use provider receipts for actual tokens.
const limits = { textBytes: 48 * 1024, imageBytes: 2 * 1024 * 1024, figures: 24 };
export const handbookLimits = Object.freeze(limits);
type ImageReader = (imageId: string, remaining: number) => Uint8Array;

export function assembleHandbook(
  report: OriginalResult, read: ImageReader, signal?: AbortSignal, budget = limits, regionPage?: number,
): HandbookContext {
  throwIfAborted(signal);
  if (report.format !== handbookFormat || report.model !== embeddingModel) return emptyHandbook(['db_incompatible']);
  const { summary, parts } = emptyHandbook();
  summary.mode = report.mode;
  const issues = new Set<HandbookIssue>();
  const candidates: HandbookCandidate[] = [];
  const figures: HandbookFigure[] = [];
  if (report.fallback) issues.add(report.fallback);
  const unique = new Map<string, { bytes: number; blocks: string[]; pages: string[] }>();
  function append(text: string) {
    const bytes = Buffer.byteLength(text);
    if (bytes + summary.textBytes > budget.textBytes) {
      issues.add('text_budget');
      return false;
    }
    parts.push({ type: 'text', text });
    summary.textBytes += bytes;
    return true;
  }

  // Fit whole source blocks by rank before adding figures. Never split a
  // formula or send a figure without its block.
  for (const hit of report.results.slice(0, 5)) {
    if (summary.hits.includes(hit.id)) continue;
    summary.hits.push(hit.id);
    const { id, startPage, endPage, original } = hit;
    // External indexes may contain paths from the build machine. Cite only the document name.
    const pdf = hit.pdf.split(/[\\/]/).at(-1) ?? '';
    const { book, titleZh, titleEn, bodyZh, bodyEn, vector, text } = hit;
    const candidate: HandbookCandidate = {
      id, book, pdf, startPage, endPage, titleZh, titleEn, bodyZh, bodyEn,
      rank: hit.rank ?? summary.hits.length, score: vector?.score, language: vector?.language,
      field: text?.field, bm25: text?.bm25, attached: false,
    };
    candidates.push(candidate);
    if (!pdf || !original?.trim()) {
      candidate.issue = 'db_incompatible';
      issues.add(candidate.issue);
      continue;
    }
    const pages = startPage === endPage ? String(startPage) : startPage + '–' + endPage;
    // Cite by stable book ID. The index's localized name stays in the debug record.
    const title = hit.bookId === 'u' ? "User's Guide" : hit.bookId === 'a' ? "Advanced User's Reference" : 'Manual';
    const source = `[${handbookFormat} ${id} · ${title} · ${pdf} PDF ${pages}]\n${original}`;
    if (!append(source)) {
      candidate.issue = 'text_budget';
      continue;
    }
    candidate.attached = true;
    candidate.original = source;
    summary.blocks.push({ id, pdf, startPage, endPage });
    for (const { kind, imageId, bytes, page } of hit.images) {
      // A requested crop replaces the standalone illustrations for this lookup only.
      if (regionPage === undefined ? kind !== 'figure' : kind !== 'region' || page !== regionPage) continue;
      const ref = unique.get(imageId) ?? { bytes, blocks: [], pages: [] };
      // Send shared content once while keeping every source traceable through the caption.
      if (!ref.blocks.includes(id)) ref.blocks.push(id);
      const label = id + ' PDF ' + page;
      if (!ref.pages.includes(label)) ref.pages.push(label);
      unique.set(imageId, ref);
    }
  }
  if (!summary.hits.length) issues.add('no_hits');
  if (regionPage !== undefined && summary.blocks.length && !unique.size) issues.add('image_missing');
  let sent = 0;
  for (const [imageId, { bytes, blocks, pages }] of unique) {
    throwIfAborted(signal);
    const remaining = budget.imageBytes - summary.imageBytes;
    let issue: HandbookIssue | undefined;
    let image: ContentPart | undefined;
    if (!bytes) issue = 'image_missing';
    else if (sent >= budget.figures || bytes > remaining) issue = 'image_budget';
    else {
      try {
        const data = read(imageId, remaining);
        if (data.byteLength > remaining) issue = 'image_budget';
        else if (!data.byteLength || data.byteLength !== bytes) issue = 'image_invalid';
        else if (!append((regionPage === undefined ? '[Manual figure · ' : '[Manual page region · ') +
          pages.join(' / ') + ']')) issue = 'text_budget';
        else {
          image = { type: 'image', mediaType: 'image/png', data: Buffer.from(data).toString('base64') };
          parts.push(image);
          summary.imageBytes += data.byteLength;
          sent++;
        }
      } catch (error) {
        throwIfAborted(signal);
        const code = (error as NodeJS.ErrnoException)?.code;
        issue = code === 'image_missing' || code === 'image_budget' ? code : 'image_invalid';
      }
    }
    if (issue) issues.add(issue);
    const figure = { imageId, blocks, ...(issue && { issue }) };
    summary.figures.push(figure);
    figures.push({ ...figure, pages, bytes, image, attached: !!image });
  }
  throwIfAborted(signal);
  summary.issues = [...issues];
  return { summary, parts, selection: { blocks: candidates, figures, budget, fallback: report.fallback } };
}
