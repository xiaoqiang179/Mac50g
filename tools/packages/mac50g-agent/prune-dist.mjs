import { existsSync, readdirSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('.', import.meta.url));
const extension = /\.(?:js(?:\.map)?|d\.ts)$/;
// tsc leaves deleted modules behind. Remove only orphaned output so independent evaluation records survive.
function prune(dir) {
  const output = join(root, 'dist', dir);
  if (!existsSync(output)) return;
  for (const file of readdirSync(output, { withFileTypes: true })) {
    const path = join(dir, file.name);
    if (file.isDirectory()) prune(path);
    else if (file.isFile() && extension.test(path) &&
        !existsSync(join(root, path.replace(extension, '.ts')))) {
      unlinkSync(join(output, file.name));
    }
  }
}

prune('src');
prune('test');
