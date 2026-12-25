// 生产入口只接收宿主指定的资源，不读取检索页的默认库，也不从用户查询中解析文件名。
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { closeSync, constants, fstatSync, openSync, readSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { decode, rankHits, textHits, vectorHits } from './handbook-search.ts';

export const embeddingModel = 'Qwen3-VL-Embedding-2B-8bit (MLX)';

function failure(code, message) {
  return Object.assign(new Error(message), { code });
}

// 命令行和助手使用同一编码协议。查询从标准输入传入，不放进进程参数。
export async function encodeQuery(query, { python, script, modelDir, signal }) {
  signal?.throwIfAborted();
  // 本机编码进程无需供应商凭据、控制套接字及调用者的 Python 导入路径。
  const { PATH, HOME, TMPDIR, LANG, LC_ALL } = process.env;
  const bytes = await new Promise((accept, reject) => {
    const child = execFile(python, [script], {
      env: { PATH, HOME, TMPDIR, LANG, LC_ALL, MAC50G_EMBED_MODEL: modelDir, PYTHONDONTWRITEBYTECODE: '1' },
      encoding: 'buffer', timeout: 30000, killSignal: 'SIGKILL', signal,
    }, (error, stdout, stderr) => {
      if (error) reject(new Error(stderr.toString().trim().split('\n').at(-1) || error.message));
      else accept(stdout);
    });
    child.stdin.on('error', reject);
    child.stdin.end(query);
  });
  signal?.throwIfAborted();
  return decode(bytes);
}

// 原文查询必须读取 original_text；旧工具可以显式选择只有检索描述的库。
export function blockStatement(db, original) {
  return db.prepare(
    'SELECT ' + (original ? 'b.original_text AS original, ' : '') +
    'b.kind, b.command_name AS command, b.title_zh AS titleZh, b.title_en AS titleEn, ' +
    'b.body_zh AS bodyZh, b.body_en AS bodyEn, b.chapter, b.book AS bookId, d.name AS book, d.pdf, ' +
    'b.start_page AS startPage, b.end_page AS endPage ' +
    'FROM blocks b JOIN documents d ON d.book=b.book WHERE b.id=?'
  );
}

async function openOriginal(dbPath) {
  if (!dbPath || !statSync(dbPath, { throwIfNoEntry: false })?.isFile())
    throw failure('db_missing', '未找到手册原文库');
  // 旧版 Node 能加载模块但不一定支持逐行读向量，不能退回整库入内存。
  const sqlite = await import('node:sqlite').catch(() => null);
  if (typeof sqlite?.StatementSync?.prototype.iterate !== 'function')
    throw failure('runtime_unavailable', '需要支持只读 SQLite 和逐行查询的 Node.js');
  return new sqlite.DatabaseSync(dbPath, { readOnly: true });
}

const kinds = new Map([['嵌入插图', 'figure'], ['矢量插图', 'figure'], ['行内符号', 'inline'], ['原文版面', 'region']]);
const imageIdPattern = /^[0-9a-f]{64}$/;

function originalStatements(db, model) {
  db.exec('PRAGMA query_only=ON; PRAGMA trusted_schema=OFF');
  const metadata = db.prepare('SELECT value FROM metadata WHERE key=?');
  const format = metadata.get('format')?.value;
  if (format !== 'original-v1' || model !== embeddingModel || metadata.get('embedding_model')?.value !== model)
    throw failure('db_incompatible', '原文库格式或向量模型版本不匹配');
  // 在启动 MLX 前确认两路索引均属于此库。只取图片元数据，二进制按需在预算内读取。
  db.prepare('SELECT id,lang,embedding FROM block_languages LIMIT 0');
  db.prepare('SELECT block_id,lang,embedding FROM topics LIMIT 0');
  db.prepare('SELECT id,content,visual_note FROM search LIMIT 0');
  const block = blockStatement(db, true);
  const links = db.prepare(
    'SELECT x.image_id AS imageId,x.page,x.ordinal,x.link_basis AS basis,i.mime,i.width,i.height,length(i.data) AS bytes ' +
    'FROM block_images x LEFT JOIN images i ON i.id=x.image_id WHERE x.block_id=? ORDER BY x.ordinal'
  );
  function hydrate(hit) {
    const row = block.get(hit.id);
    if (!row?.original?.trim() || !row.book || !row.pdf || !(row.startPage >= 1 && row.endPage >= row.startPage))
      throw failure('db_incompatible', '命中块缺少原文或出处');
    const images = links.all(hit.id).map(({ basis, mime, ...image }) => {
      const kind = kinds.get(basis);
      if (!kind || mime !== 'image/png' || !imageIdPattern.test(image.imageId) ||
          image.page < row.startPage || image.page > row.endPage || !(image.bytes > 0))
        throw failure('db_incompatible', '原文块图像关联无效');
      return { ...image, kind };
    });
    return { ...hit, ...row, images };
  }
  return { format, hydrate };
}

async function semanticHits(db, query, options) {
  const { signal, python, script, modelDir } = options;
  // 批量回归可复用同版本模型逐条编码的查询向量。线上不接受客户端提供向量。
  if (!options.vector && !(python && script && modelDir)) throw failure('vector_unavailable', '未配置本地向量环境');
  const vector = options.vector ?? await encodeQuery(query, options);
  signal?.throwIfAborted();
  if (!(vector instanceof Float32Array) || vector.length !== 2048 ||
      !vector.every(Number.isFinite) || !vector.some(v => v !== 0))
    throw failure('vector_unavailable', '无效的查询向量');
  const hits = vectorHits(db, vector);
  if (!hits.length) throw failure('vector_unavailable', '没有可用的原文索引向量');
  return hits;
}

export async function queryOriginal(options) {
  const { dbPath, mediaDir, model, query, mode = 'auto', top = 5, signal } = options;
  signal?.throwIfAborted();
  if (!mediaDir || !query?.trim() || !Number.isSafeInteger(top) || top < 1 || !['auto', 'vector', 'text'].includes(mode))
    throw new TypeError('请指定媒体目录、查询、有效模式和正整数条数');
  let db;
  try {
    db = await openOriginal(dbPath);
    signal?.throwIfAborted();
    const { format, hydrate } = originalStatements(db, model);
    let vectors = [], fallback = null;
    if (mode !== 'text') {
      try {
        vectors = await semanticHits(db, query, options);
      } catch {
        // 取消不能触发第二次搜索，专项评测也不允许用关键词填补缺失向量。
        signal?.throwIfAborted();
        if (mode === 'vector') throw failure('vector_unavailable', '本地向量检索不可用');
        fallback = 'vector_unavailable';
      }
    }
    signal?.throwIfAborted();
    const text = vectors.length ? [] : textHits(db, query);
    const results = rankHits(text, vectors, top).map(hydrate);
    signal?.throwIfAborted();
    return { format, model, mode: vectors.length ? 'vector' : 'text', fallback, results };
  } catch (error) {
    signal?.throwIfAborted();
    if (['runtime_unavailable', 'db_missing', 'db_incompatible', 'vector_unavailable'].includes(error.code)) throw error;
    throw failure('db_incompatible', '无法读取手册原文库或索引');
  } finally {
    db?.close();
  }
}

const pngMagic = Buffer.from('89504e470d0a1a0a', 'hex');

export function readOriginalImage(mediaDir, imageId, maxBytes) {
  if (!mediaDir || typeof imageId !== 'string' || !imageIdPattern.test(imageId))
    throw failure('image_invalid', '无效的手册图片编号');
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 1) throw failure('image_budget', '图片预算不足');
  let fd;
  try {
    // 只允许当前媒体目录下的内容寻址文件。以同一描述符核对尺寸和内容，拒绝符号链接。
    fd = openSync(join(mediaDir, imageId + '.png'), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    const stat = fstatSync(fd);
    if (!stat.isFile() || stat.size < pngMagic.length) throw failure('image_invalid', '手册图片格式不符');
    if (stat.size > maxBytes) throw failure('image_budget', '图片预算不足');
    const bytes = Buffer.alloc(stat.size);
    if (readSync(fd, bytes) !== stat.size || !bytes.subarray(0, pngMagic.length).equals(pngMagic) ||
        createHash('sha256').update(bytes).digest('hex') !== imageId)
      throw failure('image_invalid', '手册图片与索引不匹配');
    return bytes;
  } catch (error) {
    if (error.code === 'ENOENT' || error.code === 'ENOTDIR') throw failure('image_missing', '手册图片缺失');
    if (error.code === 'image_budget' || error.code === 'image_invalid') throw error;
    throw failure('image_invalid', '手册图片不可用');
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}
