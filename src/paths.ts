function cleanFilepathComponent(value: unknown): string {
  // eslint-disable-next-line @typescript-eslint/no-base-to-string -- The filename filter accepts custom stringifiable Liquid values such as ReferenceDate.
  let text = String(value ?? '').normalize('NFC')
    // eslint-disable-next-line no-control-regex -- Deliberately reject forbidden control characters in user-provided names and paths.
    .replace(/[<>:"/\\|?*\x00-\x1f\x7f#[\]^]+/g, '-')
    .replace(/\s+/g, ' ').trim().replace(/^[. ]+|[. ]+$/g, '');
  if (/^(con|prn|aux|nul|com[0-9]|lpt[0-9])(?:\.|$)/i.test(text)) text = `_${text}`;
  return text || 'untitled';
}

function trimBytes(text: string, maxLength: number): string {
  const encoder = new TextEncoder();
  let length = 0;
  let clipped = '';
  for (const character of text) {
    length += encoder.encode(character).length;
    if (length > maxLength) break;
    clipped += character;
  }
  return clipped;
}

/** Sanitize one filename component, limiting UTF-8 bytes without splitting characters. */
export function sanitizeFilepath(value: unknown, maxLength = 80): string {
  maxLength = Number(maxLength);
  if (!Number.isSafeInteger(maxLength) || maxLength < 1) throw new Error('sanitizeFilepath maxLength must be a positive integer.');
  const clipped = trimBytes(cleanFilepathComponent(value), maxLength);
  return clipped || 'untitled'.slice(0, maxLength);
}

/** Leading '/' is vault-rooted. Reject traversal before any sanitization. */
export function resolveVaultPath(rendered: string, base = '', extension = '', maxFilenameLength: number | null = null): string {
  const path = rendered.trim();
  if (!path || path === '/') throw new Error('The path template rendered an empty filename or folder.');
  if (/^[a-z]:/i.test(path) || path.startsWith('\\') || path.includes('\0')) {
    throw new Error('Use vault paths, not operating-system paths.');
  }
  const joined = path.startsWith('/') ? path.replace(/^\/+/, '') : [base, path].filter(Boolean).join('/');
  const parts = joined.split('/');
  if (parts.some(part => part === '..' || part === '.' || part.startsWith('.'))) {
    throw new Error('Paths cannot traverse parent folders or write to hidden folders.');
  }
  if (parts.some(part => !part)) throw new Error('Paths cannot contain empty folder names.');
  const cleaned = parts.map(cleanFilepathComponent);
  let filename = cleaned.pop()!;
  if (extension && !filename.toLowerCase().endsWith(`.${extension.toLowerCase()}`)) filename += `.${extension}`;
  if (maxFilenameLength !== null) {
    if (!Number.isSafeInteger(maxFilenameLength) || maxFilenameLength < 1) throw new Error('Maximum filename length must be a positive integer or left blank.');
    const suffix = extension ? filename.slice(-extension.length - 1) : '';
    const remaining = maxFilenameLength - new TextEncoder().encode(suffix).length;
    const stem = trimBytes(filename.slice(0, filename.length - suffix.length), remaining).replace(/[. ]+$/g, '');
    if (!stem) throw new Error(`Maximum filename length (${maxFilenameLength}) is too small to preserve the extension and a filename character.`);
    filename = stem + suffix;
  }
  return [...cleaned, filename].join('/');
}

export function resolveVaultFolder(rendered: string): string {
  return !rendered.trim() || rendered.trim() === '/' ? '' : resolveVaultPath(rendered);
}

/** Template lookup never rewrites a filename: invalid or missing paths fail. */
export function templatePath(path: string): string {
  // eslint-disable-next-line no-control-regex -- Deliberately reject forbidden control characters in user-provided names and paths.
  if (/^[a-z]:/i.test(path) || /[\\\x00-\x1f]/.test(path)) {
    throw new Error('Template paths must name a file inside the vault.');
  }
  const parts: string[] = [];
  for (const part of path.replace(/^\//, '').split('/')) {
    if (part === '.') continue;
    if (part === '..') {
      if (!parts.length) throw new Error('Template paths cannot escape the vault.');
      parts.pop();
    } else {
      if (!part || part.startsWith('.')) throw new Error('Template paths must name a visible file inside the vault.');
      parts.push(part);
    }
  }
  if (!parts.length) throw new Error('Template paths must name a file inside the vault.');
  return parts.join('/');
}
