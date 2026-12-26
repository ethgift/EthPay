// i18n: skip-file — development builds only (docs/I18N.md): the guide is read by the owner's AI, never shown.
/**
 * The usage guide for the owner's AI (docs/guide/README.md): its Markdown files read into sections. Self-contained
 * (no imports), so that `scripts/guide.mjs` can run it with node's own TypeScript support.
 */

export type GuideSection = {
  /** Unique over the whole guide: what the AI asks read_guide for. */
  id: string;
  /** The file's own heading (its `# …` line). */
  part: string;
  heading: string;
  /** One line: what the section holds, for the index the AI picks from. */
  summary: string;
  body: string;
};

/** The longest section, in characters: the AI reads one at a time, and a long one is split. */
export const MAX_SECTION = 8000;
/** The longest summary line. */
export const MAX_SUMMARY = 200;

const HEADING = /^## (.+?) \{#([a-z0-9-]+)\}\s*$/;
const SUMMARY = /^要約：(.+)$/;

/** Reads the guide's files (sorted by name), and says what breaks its format. */
export function parseGuide(files: readonly { name: string; text: string }[]): { sections: GuideSection[]; problems: string[] } {
  const sections: GuideSection[] = [];
  const problems: string[] = [];
  const seen = new Set<string>();
  for (const f of [...files].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))) {
    const lines = f.text.replace(/\r\n?/g, '\n').split('\n');
    let i = 0;
    while (i < lines.length && !lines[i].trim()) i++;
    const title = /^# (.+)$/.exec(lines[i] ?? '');
    if (!title) {
      problems.push(`${f.name}: the first line is not "# heading".`);
      continue;
    }
    const part = title[1].trim();
    i++;
    let current: GuideSection | null = null;
    /** Under a heading that was refused: its text is not looked at. */
    let skipping = false;
    let loose = false;
    const body: string[] = [];
    const close = () => {
      if (!current) return;
      current.body = body.join('\n').trim();
      body.length = 0;
      if (!current.body) problems.push(`${f.name}: section ${current.id} is empty.`);
      if (current.body.length > MAX_SECTION) problems.push(`${f.name}: section ${current.id} is ${current.body.length} characters (at most ${MAX_SECTION}): split it.`);
      sections.push(current);
    };
    for (; i < lines.length; i++) {
      const line = lines[i];
      if (line.startsWith('## ')) {
        close();
        const h = HEADING.exec(line);
        if (!h) {
          problems.push(`${f.name}:${i + 1}: a section heading must be "## heading {#id}" (id: a-z, 0-9, -).`);
          current = null;
          skipping = true;
          continue;
        }
        skipping = false;
        const [, heading, id] = h;
        if (seen.has(id)) problems.push(`${f.name}:${i + 1}: the id ${id} is used twice.`);
        seen.add(id);
        let j = i + 1;
        while (j < lines.length && !lines[j].trim()) j++;
        const s = SUMMARY.exec(lines[j] ?? '');
        if (!s) problems.push(`${f.name}:${i + 1}: section ${id} has no "要約：" line under its heading.`);
        else if (s[1].trim().length > MAX_SUMMARY) problems.push(`${f.name}:${j + 1}: the summary of ${id} is longer than ${MAX_SUMMARY} characters.`);
        current = { id, part, heading: heading.trim(), summary: s ? s[1].trim() : '', body: '' };
        if (s) i = j;
        continue;
      }
      if (current) body.push(line);
      else if (line.trim() && !skipping && !loose) {
        problems.push(`${f.name}:${i + 1}: text before the first section (put it in a section).`);
        loose = true;
      }
    }
    close();
  }
  if (!sections.length) problems.push('The guide has no sections.');
  return { sections, problems };
}
