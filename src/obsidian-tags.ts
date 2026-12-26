/** Convert to a conservative subset of Obsidian tag characters, preserving nesting. */
export function obsidianTagNames(names: string[]): string[] {
  const result = new Map<string, string>();
  for (const name of names) {
    let tag = name.trim().replace(/^#+/, '');
    tag = tag.replace(/[^\p{L}\p{M}\p{N}\p{Extended_Pictographic}\p{Emoji_Modifier}\p{Regional_Indicator}\u200d_/-]+/gu,
      (match, offset: number, original: string) => offset === 0 || offset + match.length === original.length ? '' : '-')
      .replace(/\/{2,}/g, '/').replace(/^\/+|\/+$/g, '');
    if (!tag) continue;
    if (/^\p{N}+$/u.test(tag)) tag = `tag-${tag}`;
    const key = tag.toLowerCase();
    if (!result.has(key)) result.set(key, tag);
  }
  return [...result.values()];
}

