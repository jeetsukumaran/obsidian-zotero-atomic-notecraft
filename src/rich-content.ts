import MarkdownIt from 'markdown-it';
import { katex } from '@mdit/plugin-katex';
import mark from 'markdown-it-mark';
import TurndownService from 'turndown';
import { tables } from 'turndown-plugin-gfm';
import type { WorkbenchColumn } from './types';

/** Only content fields opt into automatic formatting; identifiers and tags stay literal. */
export function isRichContentField(name: string): boolean {
  return /(?:^|\.)(?:highlight|comment|heading|annotationText|annotationComment|compiledText|combinedHighlightImageComment|note|abstractNote)$/.test(name);
}

export function columnRendersMarkdown(column: WorkbenchColumn, enabled: boolean): boolean {
  if (!enabled || column.textFormat === 'plain' || column.content === 'number' || column.content === 'color') return false;
  if (column.textFormat === 'markdown' || column.content === 'text-or-image' || column.content === 'highlight-or-image') return true;
  return /\b(?:highlight|comment|heading|annotationText|annotationComment|compiledText|combinedHighlightImageComment|note|abstractNote)\b/.test(column.template);
}

function htmlConverter(): TurndownService {
  const converter = new TurndownService({ headingStyle: 'atx', codeBlockStyle: 'fenced', emDelimiter: '*', bulletListMarker: '-',
    // Never preserve arbitrary HTML through a keep rule, including tables without headers.
    keepReplacement: content => content });
  converter.use(tables);
  // Zotero can wrap Markdown/LaTeX in HTML paragraphs. Keep that source intact.
  converter.escape = text => text;
  converter.remove(node => ['SCRIPT', 'STYLE', 'IFRAME', 'OBJECT', 'EMBED', 'SVG', 'MATH', 'LINK', 'META'].includes(node.nodeName));
  converter.addRule('noteMath', {
    filter: node => ['math-inline', 'math-display'].some(name => node.classList.contains(name)),
    replacement: (_content, node) => {
      const source = node.textContent ?? '';
      if (/^\s*(?:\$|\\\(|\\\[)/.test(source)) return node.classList.contains('math-display') ? `\n\n${source}\n\n` : source;
      return node.classList.contains('math-display') ? `\n\n$$\n${source}\n$$\n\n` : `$${source}$`;
    },
  });
  converter.addRule('noteInlineFormat', {
    filter: node => ['SUB', 'SUP', 'MARK', 'DEL', 'S', 'STRIKE'].includes(node.nodeName),
    replacement: (content, node) => {
      const tag = node.nodeName.toLowerCase();
      return ['del', 's', 'strike'].includes(tag) ? `~~${content}~~` : `<${tag}>${content}</${tag}>`;
    },
  });
  converter.addRule('noteTable', {
    filter: 'table',
    replacement: content => {
      const rows = content.trim().split('\n').filter(row => row.trim());
      if (!rows.length) return '';
      if (!/^[| :-]+$/.test(rows[1] ?? '')) {
        const cells = Math.max(1, rows[0]!.split('|').length - 2);
        rows.splice(1, 0, `|${' --- |'.repeat(cells)}`);
      }
      return `\n\n${rows.join('\n')}\n\n`;
    },
  });
  return converter;
}

/** Shared synchronous rendering for views and script-free standalone exports. */
export class RichContentRenderer {
  private readonly markdown: InstanceType<typeof MarkdownIt>;
  private readonly cache = new Map<string, string>();
  private cacheSize = 0;

  constructor(embeddedImages: ReadonlySet<string> = new Set()) {
    const converter = htmlConverter();
    const markdown = new MarkdownIt({ html: true, breaks: true, linkify: true })
      .use(mark).use(katex, { delimiters: 'all', trust: false, throwOnError: false, maxExpand: 1000, maxSize: 20, logger: () => 'ignore' as const });
    // Inline HTML has a deliberately small attribute-free vocabulary. All other
    // raw tags remain visible as text, including executable or resource-bearing tags.
    markdown.renderer.rules.html_inline = (tokens, index) => {
      const text = tokens[index]!.content;
      return /^<\/?(?:b|i|strong|em|sub|sup|mark|s|del|u|br)\s*\/?>$/i.test(text) ? text : markdown.utils.escapeHtml(text);
    };
    markdown.renderer.rules.html_block = (tokens, index, _options, env) => {
      const source = tokens[index]!.content;
      if (!/^\s*<(?:div|p|h[1-6]|ul|ol|li|blockquote|pre|table|section)(?:\s|>)/i.test(source) || env?.convertingHTML) {
        return `<pre>${markdown.utils.escapeHtml(source)}</pre>`;
      }
      return markdown.render(converter.turndown(source), { convertingHTML: true });
    };
    // Imported notes cannot initiate resource requests. Annotation images are
    // loaded separately through the plugin's controlled image pipeline.
    markdown.renderer.rules.image = (tokens, index) => {
      const label = tokens[index]!.content || 'Image';
      const uri = tokens[index]!.attrGet('src') ?? '';
      if (typeof uri === 'string' && embeddedImages.has(uri) && /^data:image\/(?:png|jpeg|gif|webp|avif);base64,[a-z0-9+/=]+$/i.test(uri)) {
        return `<img src="${markdown.utils.escapeHtml(uri)}" alt="${markdown.utils.escapeHtml(label)}">`;
      }
      return `<span class="zan-blocked-image">[${markdown.utils.escapeHtml(label)}: image omitted]</span>`;
    };
    this.markdown = markdown;
  }

  render(source: string): string {
    const cached = this.cache.get(source);
    if (cached !== undefined) { this.cache.delete(source); this.cache.set(source, cached); return cached; }
    const html = this.markdown.render(source);
    const size = source.length + html.length;
    // Bound memory for formulas and large notes as well as entry count.
    if (size <= 1_000_000) {
      while (this.cache.size && (this.cache.size >= 128 || this.cacheSize + size > 2_000_000)) {
        const key = this.cache.keys().next().value!;
        this.cacheSize -= key.length + this.cache.get(key)!.length; this.cache.delete(key);
      }
      this.cache.set(source, html); this.cacheSize += size;
    }
    return html;
  }

  renderInline(source: string): string { return this.markdown.renderInline(source); }

  clear(): void { this.cache.clear(); this.cacheSize = 0; }
}
