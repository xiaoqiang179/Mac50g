import { createHash } from 'node:crypto';
import type { countedFixture } from './sequence-host.js';

// Derive the probe reply from the fixture's independent device frames.
// A test can withhold or change a measurement without changing the actual run.
export function enablePreview(host: Pick<Awaited<ReturnType<typeof countedFixture>>, 'context' | 'frames' | 'count'>) {
  const digest = (data: string) => createHash('sha256').update(data, 'base64').digest('hex');
  const identities = (position: number) => host.frames[position].levels.map(item => digest(item.nibblesBase64));
  const stamp = (index: number) => createHash('sha256').update(String(index)).digest('hex');
  const read = host.context.mcp.callTool.bind(host.context.mcp);
  host.context.mcp.callTool = async (name, args, signal) => {
    const result = await read(name, args, signal);
    return name === 'read_stack_snapshot' ? { ...result as object, stateStamp: stamp(host.count()) } : result;
  };
  host.context.mcp.preview = async (_session, _revision, groups) => groups.map((group, i) => {
    const start = host.count() + i;
    return { before: identities(start), after: identities(start + 1),
      from: 'mainStack', to: 'mainStack', origin: stamp(start), path: group.map(() => stamp(start + 1)),
      lcd: digest(host.frames[start + 1].display.pixelsBase64) };
  });
}
