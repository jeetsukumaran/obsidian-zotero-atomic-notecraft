import { scalarText } from '../scalar-text';
import revealScript from '../../node_modules/reveal.js/dist/reveal.js?raw';
import revealCSS from '../../node_modules/reveal.js/dist/reveal.css?raw';
import revealLicense from '../../node_modules/reveal.js/LICENSE?raw';
import { mkdir, writeFile } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { AnnotationExporter } from '../exporter';
import { resolveVaultFolder, resolveVaultPath } from '../paths';
import type { AnnotationContext, Settings, VaultStore } from '../types';
import { renderTabular } from './tabular';
import { RichContentRenderer } from '../rich-content';
import { richContentStyles } from '../rich-content-styles';

export type DocumentFormat = 'markdown' | 'html' | 'slides' | 'pdf' | 'pdf-slides' | 'csv' | 'json';
export interface DocumentFormatting {
  fontSize: number; font: 'sans-serif' | 'serif'; pageSize: 'A4' | 'Letter'; landscape: boolean;
  slideRatio: '16:9' | '4:3'; includeReference: boolean; includeComments: boolean; includeTags: boolean; includeImages: boolean;
}
export const defaultFormatting = (): DocumentFormatting => ({ fontSize: 18, font: 'sans-serif', pageSize: 'A4', landscape: false,
  slideRatio: '16:9', includeReference: true, includeComments: true, includeTags: true, includeImages: true });
export interface DocumentOptions { title: string; base: string; filename: string; format: DocumentFormat; destination?: 'vault' | 'file'; formatting?: DocumentFormatting; fields?: string[]; }
export const documentExtension = (format: DocumentFormat): string => format === 'csv' || format === 'json' ? format : format === 'markdown' ? 'md' : format === 'pdf' || format === 'pdf-slides' ? 'pdf' : 'html';
export const escapeHTML = (value: unknown): string => scalarText(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]!);

export function renderDocument(title: string, sections: string[], format: DocumentFormat = 'html', formatting = defaultFormatting()): string {
  const slides = format === 'slides', pdfSlides = format === 'pdf-slides';
  if (!Number.isFinite(formatting.fontSize) || formatting.fontSize < 8 || formatting.fontSize > 72) throw new Error('Font size must be between 8 and 72.');
  const font = formatting.font === 'serif' ? 'Georgia,serif' : 'system-ui,sans-serif';
  const width = formatting.slideRatio === '4:3' ? 960 : 1280;
  const page = pdfSlides ? `${width / 96}in 7.5in` : `${formatting.pageSize === 'Letter' ? 'Letter' : 'A4'} ${formatting.landscape ? 'landscape' : 'portrait'}`;
  const css = `body{font:${formatting.fontSize}px/1.5 ${font};color:#222;background:white;margin:3rem auto;max-width:65rem;padding:0 2rem;overflow-wrap:anywhere}section{break-inside:avoid;border-bottom:1px solid #ddd;padding:1rem 0}blockquote,.comment{white-space:pre-wrap}img{max-width:100%;max-height:55vh}a{color:#365d9b}.reference{color:#555;font-size:.9em}h2{font-size:1.2em}.reveal{height:100vh}.reveal section{text-align:left}.reveal .slides{font:${formatting.fontSize}px/1.5 ${font}}body:has(.reveal){max-width:none;margin:0;padding:0}@page{size:${page};margin:${pdfSlides ? '0' : '15mm'}}@media print{body{margin:0;padding:0;max-width:none}${pdfSlides ? 'section{break-after:page;border:0;padding:.4in;box-sizing:border-box;min-height:7.49in}section:last-child{break-after:auto}img{max-height:4in}' : ''}}`;
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; script-src 'unsafe-inline'; font-src data:"><title>${escapeHTML(title)}</title><style>${slides ? revealCSS : ''}\n${css}\n${richContentStyles}</style></head><body>${slides ? '<div class="reveal"><div class="slides">' : pdfSlides ? '' : `<h1>${escapeHTML(title)}</h1>`}${sections.join('\n')}${slides ? `</div></div><script>/* ${revealLicense} */\n${revealScript.replace(/<\/script/gi, '<\\/script')}</script><script>Reveal.initialize({hash:true,embedded:false,transition:'none',width:${width},height:720});</script>` : ''}</body></html>`;
}

/** Aggregate Markdown embeds bodies directly; it never creates intermediary atomic notes. */
export async function exportDocument(vault: VaultStore, exporter: AnnotationExporter, settings: Settings, contexts: AnnotationContext[], options: DocumentOptions,
  printPDF: (html: string) => Promise<Uint8Array>, signal?: AbortSignal, tableRows?: Record<string, string>[]): Promise<{ path: string; warnings: string[] }> {
  if (!contexts.length) throw new Error('This action requires at least one annotation.');
  const scope = { ...contexts[0], document: { title: options.title, count: contexts.length } };
  const external = options.destination === 'file';
  const tabular = options.format === 'csv' || options.format === 'json';
  const base = tabular && external ? '' : resolveVaultFolder(await exporter.templates.renderText(external ? settings.annotationsBase : options.base, scope));
  const extension = documentExtension(options.format);
  let path: string;
  if (external) {
    if (options.format === 'markdown') throw new Error('Aggregate notes must be generated inside the vault.');
    if (!isAbsolute(options.base.trim())) throw new Error('Choose an absolute directory path.');
    const filename = options.filename.trim();
    // eslint-disable-next-line no-control-regex -- Deliberately reject forbidden control characters in user-provided names and paths.
    if (!filename || filename === '.' || filename === '..' || /[/\\\x00-\x1f]/u.test(filename)) throw new Error('Enter a filename without directory separators.');
    if (!filename.toLowerCase().endsWith(`.${extension}`)) throw new Error(`The filename must end in .${extension} for this format.`);
    path = join(options.base.trim(), filename);
  } else {
    path = resolveVaultPath(await exporter.templates.renderText(options.filename, scope), base, extension, settings.maxFilenameLength);
    if (vault.exists(path)) throw new Error(`Destination already exists: ${path}. Choose another filename.`);
  }
  if (tabular) {
    if (!tableRows || tableRows.length !== contexts.length) throw new Error('The captured table does not match the annotations being exported.');
    const content = renderTabular(tableRows, options.fields ?? [], options.format as 'csv' | 'json');
    if (signal?.aborted) throw new Error('Export cancelled.');
    if (external) await writeExportFile(path, options.base.trim(), content);
    else await vault.create(path, content);
    return { path, warnings: [] };
  }
  const formatting = options.formatting ?? defaultFormatting();
  const renderer = new RichContentRenderer();
  const renderContent = (source: string): string => settings.renderMarkdown
    ? `<div class="zan-rich-content">${renderer.render(source)}</div>`
    : `<div class="zan-literal-content">${escapeHTML(source)}</div>`;
  const bodies: string[] = [], sections: string[] = [], warnings: string[] = [];
  const files = new Map<string, Uint8Array>();
  for (const original of contexts) {
    if (signal?.aborted) throw new Error('Export cancelled.');
    const context = await exporter.templates.prepare(original, settings);
    const entry = await exporter.renderEntry(context, base, settings.missingImagePolicy, warnings);
    bodies.push(entry.body);
    for (const [assetPath, bytes] of entry.files) {
      if (assetPath === path) throw new Error(`An asset collides with the document: ${path}`);
      if (files.has(assetPath) && !Buffer.from(files.get(assetPath)!).equals(bytes)) throw new Error(`Different assets render to ${assetPath}.`);
      files.set(assetPath, bytes);
    }
    if (options.format === 'markdown') continue;
    const assets = [...entry.files].filter(([assetPath]) => formatting.includeImages || !assetPath.toLowerCase().endsWith('.png')).map(([assetPath, bytes]) => assetPath.toLowerCase().endsWith('.png')
      ? `<img alt="Annotation image" src="data:image/png;base64,${Buffer.from(bytes).toString('base64')}">`
      : `<a download="${escapeHTML(assetPath.split('/').at(-1))}" href="data:application/octet-stream;base64,${Buffer.from(bytes).toString('base64')}">Original attachment</a>`).join('\n');
    const heading = settings.renderMarkdown ? renderer.renderInline(context.annotation.heading) : escapeHTML(context.annotation.heading);
    sections.push(`<section><h2 class="zan-rich-content">${heading}</h2>${formatting.includeReference ? `<p class="reference">${escapeHTML(context.reference.citationKey)} · ${escapeHTML(context.reference.title)} · ${escapeHTML(context.annotation.annotationPageLabel ?? context.annotation.page ?? '')}</p>` : ''}<blockquote>${renderContent(context.annotation.highlight)}</blockquote>${assets}${formatting.includeComments ? `<div class="comment">${renderContent(context.annotation.comment)}</div>` : ''}${formatting.includeTags ? `<p class="tags">${escapeHTML(context.annotation.tagsCombined.string)}</p>` : ''}${formatting.includeReference ? `<a href="${escapeHTML(context.zt.annotationURI)}">Open annotation in Zotero</a>` : ''}</section>`);
  }
  if (signal?.aborted) throw new Error('Export cancelled.');
  if (options.format === 'markdown') {
    // Validate every asset before writing any; aggregate export never overwrites existing different files.
    for (const [assetPath, bytes] of files) if (vault.exists(assetPath) && !Buffer.from(await vault.readBinary(assetPath)).equals(bytes)) throw new Error(`Asset destination contains different content: ${assetPath}`);
    for (const [assetPath, bytes] of files) if (!vault.exists(assetPath)) await vault.createBinary(assetPath, bytes);
    await vault.create(path, `# ${options.title.replace(/[\r\n]/g, ' ')}\n\n${bodies.join('\n\n---\n\n')}\n`);
  } else {
    const html = renderDocument(options.title, sections, options.format, formatting);
    const content = options.format === 'pdf' || options.format === 'pdf-slides' ? await printPDF(html) : html;
    if (signal?.aborted) throw new Error('Export cancelled.');
    if (external) {
      await writeExportFile(path, options.base.trim(), content);
    } else if (typeof content === 'string') await vault.create(path, content);
    else await vault.createBinary(path, content);
  }
  return { path, warnings };
}

async function writeExportFile(path: string, directory: string, content: string | Uint8Array): Promise<void> {
  await mkdir(directory, { recursive: true });
  // Exclusive creation protects an existing file, including one created during rendering.
  try { await writeFile(path, content, { flag: 'wx' }); }
  catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'EEXIST') throw new Error(`Destination already exists: ${path}. Choose another filename.`);
    throw error;
  }
}
