import { describe, expect, it } from 'vitest';
import { columnRendersTags, isTagField } from '../src/ui/tag-text';

describe('tag text presentation', () => {
  it('recognizes tag names and tag lists across record kinds without relying on column titles', () => {
    for (const name of ['tag.name', 'tag.names', 'reference.tags.list', 'annotation.tagsCombined.string', 'attachment.tags.string', 'comment.tags.list']) {
      expect(isTagField(name)).toBe(true);
      expect(columnRendersTags({ name: 'Custom title', template: `{{ ${name} }}` })).toBe(true);
    }
    expect(columnRendersTags({ name: 'Short label', template: '{{- tag.name | upcase -}}' })).toBe(true);
  });

  it('leaves other metadata and mixed rich-content templates in their existing renderer', () => {
    for (const template of ['{{ reference.title }}', '{{ tag.counts.annotations }}', '{{ reference.tags.count }}',
      '{{ annotation.highlight }}\n{{ annotation.tags.string }}', 'Tags: {{ annotation.tags.string }}']) {
      expect(columnRendersTags({ name: 'Tags', template })).toBe(false);
    }
    expect(isTagField('tag.color')).toBe(false);
  });

  it('honors an explicit Markdown format on a custom tag column', () => {
    expect(columnRendersTags({ name: 'Tags', template: '{{ tag.name }}', textFormat: 'markdown' })).toBe(false);
  });
});
