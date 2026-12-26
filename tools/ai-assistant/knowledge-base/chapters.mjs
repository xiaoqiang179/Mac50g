import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { chapterFile, readSections } from './sections.mjs';

const directory = fileURLToPath(new URL('../skills/', import.meta.url));
const usage = 'Usage: node tools/ai-assistant/knowledge-base/chapters.mjs --search="phrase" [--chapter=10]';

export async function chapterPairs(root = directory) {
  const names = async dir => (await readdir(dir)).filter(name => chapterFile.test(name)).sort();
  const originals = await names(root);
  const companions = await names(join(root, 'en'));
  if (!originals.length || originals.length !== companions.length ||
      originals.some((name, i) => name !== companions[i])) {
    throw new Error('The English and indexed chapter file names must match');
  }
  const pairs = [];
  for (const name of originals) {
    const indexed = readSections(await readFile(join(root, name), 'utf8'));
    const english = readSections(await readFile(join(root, 'en', name), 'utf8'));
    // Never point readers to a different section if a heading moves in one edition.
    if (!indexed.length || indexed.length !== english.length || indexed.some(({ startLine, endLine }, i) =>
      startLine !== english[i].startLine || endLine !== english[i].endLine)) {
      throw new Error(`The English sections no longer align with ${name}`);
    }
    for (const [i, original] of indexed.entries()) {
      pairs.push({ name, original, english: english[i] });
    }
  }
  return pairs;
}

const normalize = text => text.normalize('NFC').trim().toLowerCase().replace(/\s+/gu, ' ');

export function searchChapters(pairs, search, chapter) {
  const query = normalize(search ?? '');
  if (!query || (chapter !== undefined && !/^0?[1-9]$|^[1-9]\d$/.test(chapter))) throw new Error(usage);
  const results = [];
  let foundChapter = false;
  for (const { name, original, english } of pairs) {
    if (chapter && !name.startsWith(`hp50g-ch${chapter.padStart(2, '0')}-`)) continue;
    foundChapter = true;
    if (![original, english].some(({ text }) => normalize(text).includes(query))) continue;
    results.push({
      source: `tools/ai-assistant/skills/en/${name}`,
      indexed_source: `tools/ai-assistant/skills/${name}`,
      section: english.section,
      start_line: english.startLine,
      end_line: english.endLine,
      text: english.text,
    });
  }
  if (!foundChapter) throw new Error('Unknown chapter number');
  return results;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const { values } = parseArgs({ options: {
      search: { type: 'string' },
      chapter: { type: 'string' },
      help: { type: 'boolean', short: 'h' },
    } });
    if (values.help) console.log(usage);
    else console.log(JSON.stringify(searchChapters(await chapterPairs(), values.search, values.chapter), null, 2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
