declare module '*?worker' { const source: string; export default source; }
declare module '*?text' { const source: string; export default source; }
declare module '*?raw' { const source: string; export default source; }
declare module 'markdown-it-mark' { import type MarkdownIt from 'markdown-it'; const plugin: (markdown: MarkdownIt) => void; export default plugin; }
declare module 'turndown-plugin-gfm' { import type TurndownService from 'turndown'; export const tables: TurndownService.Plugin; }
