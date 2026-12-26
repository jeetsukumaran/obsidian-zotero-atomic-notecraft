import katexCSS from '../node_modules/katex/dist/katex.min.css?raw';
import contentCSS from './rich-content.css?raw';

/** The build embeds KaTeX fonts so standalone documents render without network access. */
export const richContentStyles = `${katexCSS}\n${contentCSS}`;
