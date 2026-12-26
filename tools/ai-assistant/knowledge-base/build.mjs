import { createHash } from 'node:crypto';
import { mkdtemp, readFile, readdir, rename, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';

const outputDirectory = fileURLToPath(new URL('.', import.meta.url));
const skillsDirectory = join(outputDirectory, '../skills');
const output = join(outputDirectory, 'hp50g.sqlite');
const model = 'qwen3-embedding:0.6b';
const dimensions = 1024;
const chunkingVersion = 1;
const host = process.env.OLLAMA_HOST || '127.0.0.1:11434';
const endpoint = new URL(host.includes('://') ? host : `http://${host}`);
if (!['http:', 'https:'].includes(endpoint.protocol) ||
    !['127.0.0.1', 'localhost', '[::1]'].includes(endpoint.hostname) ||
    endpoint.username || endpoint.password) {
  throw new Error('OLLAMA_HOST must specify a local Ollama endpoint');
}

async function ollama(path, body) {
  const response = await fetch(new URL(path, endpoint), {
    method: body ? 'POST' : 'GET',
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
    redirect: 'error',
    signal: AbortSignal.timeout(120_000),
  });
  if (!response.ok) {
    throw new Error(`Ollama ${path} returned ${response.status} ${await response.text()}`);
  }
  return response.json();
}

async function modelDigest() {
  const { models } = await ollama('/api/tags');
  const digest = models.find((item) => item.name === model)?.digest;
  if (!/^[0-9a-f]{64}$/i.test(digest ?? '')) {
    throw new Error(`No digest found for ${model}. Run ollama pull ${model} locally first.`);
  }
  return digest;
}

function readSections(text) {
  const lines = text.split(/\r?\n/);
  const frontmatterEnd = lines[0] === '---' ? lines.indexOf('---', 1) : -1;
  const headings = [];
  let fence;
  for (let index = frontmatterEnd + 1; index < lines.length; index++) {
    const line = lines[index];
    const fenceLine = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
    if (fenceLine) {
      const [, marker, suffix] = fenceLine;
      if (!fence) {
        fence = marker;
      } else if (marker[0] === fence[0] && marker.length >= fence.length && !suffix.trim()) {
        fence = undefined;
      }
      continue;
    }
    if (fence) continue;
    const heading = /^(#{1,3})\s+(.+?)\s*$/.exec(line);
    if (heading) headings.push({ index, level: heading[1].length, title: heading[2] });
  }
  if (headings[0]?.level !== 1) {
    throw new Error('Manual chapter has no top-level heading');
  }

  let parentTitle = '';
  return headings.flatMap(({ index, level, title }, position) => {
    if (level <= 2) parentTitle = level === 2 ? title : '';
    let end = headings[position + 1]?.index ?? lines.length;
    while (end > index + 1 && !lines[end - 1].trim()) end--;
    if (end === index + 1) return [];
    const section = level === 3 && parentTitle ? `${parentTitle} / ${title}` : title;
    return [{ section, startLine: index + 1, endLine: end, text: lines.slice(index, end).join('\n') }];
  });
}

function packVector(vector) {
  if (vector.length !== dimensions || !vector.every(Number.isFinite) || !vector.some((value) => value !== 0)) {
    throw new Error(`Ollama did not return a valid ${dimensions}-dimensional embedding`);
  }
  const buffer = Buffer.alloc(dimensions * 4);
  vector.forEach((value, index) => buffer.writeFloatLE(value, index * 4));
  return buffer;
}

async function buildDatabase() {
  const files = (await readdir(skillsDirectory)).filter((file) => /^hp50g-ch\d{2}-.+\.md$/.test(file)).sort();
  if (!files.length) throw new Error('No HP 50g manual chapters found');

  const digest = await modelDigest();
  const tempDirectory = await mkdtemp(join(outputDirectory, '.build-'));
  const temporaryDatabase = join(tempDirectory, 'hp50g.sqlite');
  try {
    const db = new DatabaseSync(temporaryDatabase);
    try {
      db.exec(`
        PRAGMA user_version = 1;
        CREATE TABLE index_metadata (
          model TEXT NOT NULL,
          model_digest TEXT NOT NULL,
          dimensions INTEGER NOT NULL,
          vector_format TEXT NOT NULL,
          chunking_version INTEGER NOT NULL
        ) STRICT;
        CREATE TABLE documents (
          id INTEGER PRIMARY KEY,
          source_path TEXT NOT NULL UNIQUE,
          sha256 TEXT NOT NULL
        ) STRICT;
        CREATE TABLE chunks (
          id INTEGER PRIMARY KEY,
          document_id INTEGER NOT NULL REFERENCES documents(id),
          section TEXT NOT NULL,
          start_line INTEGER NOT NULL,
          end_line INTEGER NOT NULL CHECK (end_line >= start_line),
          text TEXT NOT NULL,
          embedding BLOB NOT NULL CHECK (length(embedding) = ${dimensions * 4}),
          UNIQUE (document_id, start_line)
        ) STRICT;
        BEGIN;
      `);
      db.prepare('INSERT INTO index_metadata VALUES (?, ?, ?, ?, ?)')
        .run(model, digest, dimensions, 'float32-le', chunkingVersion);
      const addDocument = db.prepare('INSERT INTO documents (source_path, sha256) VALUES (?, ?)');
      const addChunk = db.prepare(`
        INSERT INTO chunks (document_id, section, start_line, end_line, text, embedding)
        VALUES (?, ?, ?, ?, ?, ?)
      `);
      for (const file of files) {
        const bytes = await readFile(join(skillsDirectory, file));
        const chunks = readSections(bytes.toString('utf8'));
        if (!chunks.length) throw new Error(`${file} contains no sections to index`);
        const { lastInsertRowid } = addDocument.run(
          `tools/ai-assistant/skills/${file}`, createHash('sha256').update(bytes).digest('hex'),
        );
        const { embeddings } = await ollama('/api/embed', {
          model,
          dimensions,
          truncate: false,
          input: chunks.map(({ section, text }) => `${file}\n${section}\n\n${text}`),
        });
        if (embeddings.length !== chunks.length) throw new Error(`Embedding count mismatch in ${file}`);
        chunks.forEach(({ section, startLine, endLine, text }, index) => {
          addChunk.run(lastInsertRowid, section, startLine, endLine, text, packVector(embeddings[index]));
        });
        console.log(`${file}: ${chunks.length} chunks`);
      }
      if (await modelDigest() !== digest) throw new Error('The Ollama model changed during the build');
      db.exec('COMMIT');
      if (db.prepare('PRAGMA integrity_check').get().integrity_check !== 'ok') {
        throw new Error('SQLite integrity check failed');
      }
    } finally {
      db.close();
    }
    await rename(temporaryDatabase, output);
    console.log(output);
  } finally {
    await rm(tempDirectory, { recursive: true, force: true });
  }
}

await buildDatabase();
