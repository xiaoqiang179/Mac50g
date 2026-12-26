// Keep line references identical in the SQLite builder and the offline chapter reader.
export const chapterFile = /^hp50g-ch\d{2}-.+\.md$/;

export function readSections(text) {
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
