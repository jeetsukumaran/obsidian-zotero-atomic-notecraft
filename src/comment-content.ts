import TurndownService from 'turndown';
import { tables } from 'turndown-plugin-gfm';

export interface CommentImage { key: string; alt: string; }

/** One-way note HTML conversion. Citation text remains readable and links remain clickable. */
export function commentMarkdown(html: string, image: (value: CommentImage) => string): string {
  const converter = new TurndownService({ headingStyle: 'atx', codeBlockStyle: 'fenced', bulletListMarker: '-', emDelimiter: '*' });
  converter.use(tables);
  converter.remove(['script', 'style', 'iframe', 'object', 'embed']);
  converter.addRule('math', {
    filter: node => node.classList.contains('math-inline') || node.classList.contains('math-display'),
    replacement: (_content, node) => {
      const source = node.textContent ?? '';
      if (/^\s*(?:\$|\\\(|\\\[)/.test(source)) return node.classList.contains('math-display') ? `\n\n${source}\n\n` : source;
      return node.classList.contains('math-display') ? `\n\n$$\n${source}\n$$\n\n` : `$${source}$`;
    },
  });
  converter.addRule('embeddedImage', {
    filter: 'img', replacement: (_content, node) => {
      const key = node.getAttribute('data-attachment-key');
      if (key) return image({ key, alt: node.getAttribute('alt') ?? 'Note image' });
      const uri = node.getAttribute('src') ?? '';
      return /^(?:https?:|data:image\/(?:png|jpeg|gif|webp);base64,)/i.test(uri) ? `![${(node.getAttribute('alt') ?? '').replace(/[[\]]/g, '')}](<${uri.replace(/[<>\r\n]/g, '')}>)` : '';
    },
  });
  converter.addRule('citation', {
    filter: node => node.classList.contains('citation'),
    replacement: (content, node) => {
      try {
        const data = JSON.parse(node.getAttribute('data-citation') ?? '{}') as { citationItems?: { uris?: string[] }[] };
        const uri = data.citationItems?.[0]?.uris?.[0];
        const match = uri && /\/(users|groups)\/([^/]+)\/items\/([A-Z0-9]{8})$/.exec(uri);
        if (match) return `[${content}](zotero://select/${match[1] === 'groups' ? `groups/${match[2]}` : 'library'}/items/${match[3]})`;
      } catch { /* Preserve citation text if its embedded metadata is unavailable. */ }
      return content;
    },
  });
  return converter.turndown(html);
}
