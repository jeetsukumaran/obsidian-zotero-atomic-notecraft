import { expect } from '@playwright/test';

// Exercise controls through the same settings dialog used by the workbench.
export async function searchSettings(workbench, action) {
  const page = typeof workbench.page === 'function' ? workbench.page() : workbench;
  await workbench.getByRole('button', { name: 'Search settings', exact: true }).click();
  // Obsidian can host a popout's modal in the main window, depending on native focus.
  let host;
  await expect.poll(async () => {
    for (const candidate of page.context().pages()) {
      if (await candidate.locator('.zan-search-settings:visible').count()) { host = candidate; return true; }
    }
    return false;
  }).toBe(true);
  const dialog = host.locator('.zan-search-settings:visible');
  await action(dialog);
  await dialog.getByRole('button', { name: 'Done', exact: true }).click();
}
