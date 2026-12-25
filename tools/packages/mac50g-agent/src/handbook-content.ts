import { throwIfAborted } from './abort.js';
import type { ContentPart } from './providers/provider.js';

export const handbookFormat = 'original-v1';
export const embeddingModel = 'Qwen3-VL-Embedding-2B-8bit (MLX)';

// 只接收原文投影。检索描述、向量分数和排名均不能作为用户参数或模型的操作依据。
export interface OriginalHit {
  id: string;
  bookId: string;
  book: string;
  pdf: string;
  startPage: number;
  endPage: number;
  original: string;
  images: { imageId: string; kind: 'figure' | 'inline' | 'region'; page: number; ordinal: number; bytes: number }[];
}

export interface OriginalResult {
  format: string;
  model: string;
  mode: 'vector' | 'text';
  fallback: 'vector_unavailable' | null;
  results: OriginalHit[];
}

export type HandbookIssue = 'db_missing' | 'db_incompatible' | 'runtime_unavailable' | 'vector_unavailable'
  | 'image_missing' | 'image_invalid' | 'image_budget' | 'text_budget' | 'no_hits' | 'cancelled';

export interface HandbookSummary {
  format: string;
  model: string;
  mode: 'vector' | 'text' | 'none';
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
}

export function emptyHandbook(issues: HandbookIssue[] = []): HandbookContext {
  return { parts: [], summary: { format: handbookFormat, model: embeddingModel, mode: 'none',
    issues, hits: [], blocks: [], figures: [], textBytes: 0, imageBytes: 0 } };
}

// 字节上限只约束手册载荷，图片按原始 PNG 计。模型实际 token 以供应商回执为准。
const limits = { textBytes: 48 * 1024, imageBytes: 2 * 1024 * 1024, figures: 24 };
type ImageReader = (imageId: string, remaining: number) => Uint8Array;

export function assembleHandbook(
  report: OriginalResult, read: ImageReader, signal?: AbortSignal, budget = limits,
): HandbookContext {
  throwIfAborted(signal);
  if (report.format !== handbookFormat || report.model !== embeddingModel) return emptyHandbook(['db_incompatible']);
  const { summary, parts } = emptyHandbook();
  summary.mode = report.mode;
  const issues = new Set<HandbookIssue>();
  if (report.fallback) issues.add(report.fallback);
  const figures = new Map<string, { bytes: number; blocks: string[]; pages: string[] }>();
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

  // 先按排名保留完整原文，再附图。无法容纳整块时不截断公式，也不发送孤立的配图。
  for (const hit of report.results.slice(0, 5)) {
    if (summary.hits.includes(hit.id)) continue;
    summary.hits.push(hit.id);
    const { id, startPage, endPage, original } = hit;
    // 外置库可能保留建库机器上的路径，出处只允许携带文档名。
    const pdf = hit.pdf.split(/[\\/]/).at(-1) ?? '';
    if (!pdf || !original?.trim()) { issues.add('db_incompatible'); continue; }
    const pages = startPage === endPage ? String(startPage) : startPage + '–' + endPage;
    if (!append(`[${handbookFormat} ${id} · ${hit.book} · ${pdf} PDF ${pages}]\n${original}`)) continue;
    summary.blocks.push({ id, pdf, startPage, endPage });
    for (const { kind, imageId, bytes, page } of hit.images) {
      if (kind !== 'figure') continue;
      const ref = figures.get(imageId) ?? { bytes, blocks: [], pages: [] };
      // 相同内容在不同块只发一次，图注仍可追溯到每个来源。
      if (!ref.blocks.includes(id)) ref.blocks.push(id);
      const label = id + ' PDF ' + page;
      if (!ref.pages.includes(label)) ref.pages.push(label);
      figures.set(imageId, ref);
    }
  }
  if (!summary.hits.length) issues.add('no_hits');
  let sent = 0;
  for (const [imageId, { bytes, blocks, pages }] of figures) {
    throwIfAborted(signal);
    const remaining = budget.imageBytes - summary.imageBytes;
    let issue: HandbookIssue | undefined;
    if (sent >= budget.figures || bytes > remaining) issue = 'image_budget';
    else {
      try {
        const data = read(imageId, remaining);
        if (data.byteLength > remaining) issue = 'image_budget';
        else if (!data.byteLength || data.byteLength !== bytes) issue = 'image_invalid';
        else if (!append('[手册插图 · ' + pages.join(' / ') + ']')) issue = 'text_budget';
        else {
          parts.push({ type: 'image', mediaType: 'image/png', data: Buffer.from(data).toString('base64') });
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
    summary.figures.push({ imageId, blocks, ...(issue && { issue }) });
  }
  throwIfAborted(signal);
  summary.issues = [...issues];
  return { summary, parts };
}
