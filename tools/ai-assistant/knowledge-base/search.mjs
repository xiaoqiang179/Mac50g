import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { searchManual, searchManualFiles } from '../../packages/mac50g-agent/dist/src/manual-search.js';

const usage = 'Usage: node tools/ai-assistant/knowledge-base/search.mjs --search="query" [--operation] [--db FILE]';

try {
  const { values: { search, db, operation, help } } = parseArgs({
    options: {
      search: { type: 'string' },
      db: { type: 'string' },
      operation: { type: 'boolean' },
      help: { type: 'boolean', short: 'h' },
    },
  });
  if (help) {
    console.log(usage);
  } else {
    if (!search?.trim() || db?.trim() === '') throw new Error(usage);
    const result = db
      ? await searchManualFiles(search, [resolve(db)], operation)
      : await searchManual(search, undefined, operation);
    console.log(JSON.stringify(result));
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
