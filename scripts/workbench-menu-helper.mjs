/** Reveal a grouped workbench action in the native Obsidian menu. */
export async function revealWorkbenchAction(page, label) {
  const group = /^(Associated (References|Child notes|Attachments|Annotations)|Selected |Reopen this workbench)/.test(label) ? 'Open Zotero workbench for'
    : /bibliographic/.test(label) ? 'Bibliographic notes'
    : /annotation notes|atomic annotation|aggregate annotations/.test(label) ? 'Annotation notes'
    : /comment notes|aggregate comment/.test(label) ? 'Comment notes' : undefined;
  if (!group) return;
  for (const title of [group, `Associated ${group.toLowerCase()}`]) {
    const parent = page.locator('.menu-item:visible').filter({ has: page.getByText(title, { exact: true }) });
    if (await parent.count()) { await parent.hover(); return; }
  }
}
