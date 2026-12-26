import { chromium, expect } from '@playwright/test';
import { spawn } from 'node:child_process';
import { cp, mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

const executable = process.env.OBSIDIAN_EXECUTABLE;
const database = process.env.ZOTERO_DATABASE;
if (!executable || !database) throw new Error('Set OBSIDIAN_EXECUTABLE and ZOTERO_DATABASE. The database is read through the plugin’s verified snapshot reader.');
const temporary = await mkdtemp(join(tmpdir(), 'zan-startup-'));
const vault = join(temporary, 'vault'), profile = join(temporary, 'profile');
const pluginID = 'zotero-atomic-notecraft';
const pluginDirectory = join(vault, '.obsidian/plugins', pluginID);
await mkdir(pluginDirectory, { recursive: true });
await mkdir(profile);
for (const file of ['main.js', 'manifest.json', 'styles.css']) await cp(file, join(pluginDirectory, file));
const settings = process.env.ZAN_SETTINGS ? JSON.parse(await readFile(process.env.ZAN_SETTINGS, 'utf8')) : {};
await writeFile(join(pluginDirectory, 'data.json'), JSON.stringify({ ...settings, connectionMethod: 'database' }));
await writeFile(join(vault, '.obsidian/community-plugins.json'), JSON.stringify([pluginID]));
await writeFile(join(profile, 'obsidian.json'), JSON.stringify({ vaults: { startup: { path: vault, ts: Date.now(), open: true } } }));
const child = spawn(executable, ['--no-sandbox', '--disable-gpu', '--ozone-platform=headless', '--remote-debugging-port=0', `--user-data-dir=${profile}`]);
let browser, page, cdp;
const errors = [], logs = [];
child.stderr.on('data', chunk => logs.push(String(chunk)));
try {
  const endpoint = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('No Obsidian debugging endpoint.')), 20000);
    child.stderr.on('data', chunk => { const match = /DevTools listening on (ws:\/\/\S+)/.exec(String(chunk)); if (match) { clearTimeout(timer); resolve(match[1]); } });
    child.on('exit', code => { clearTimeout(timer); reject(new Error(`Obsidian exited with ${code}`)); });
  });
  browser = await chromium.connectOverCDP(endpoint);
  const context = browser.contexts()[0];
  page = context.pages()[0] ?? await context.waitForEvent('page');
  await page.setViewportSize({ width: 1400, height: 1000 });
  page.on('pageerror', error => errors.push(error.message));
  await page.waitForFunction(() => !!window.app?.plugins);
  await page.getByText('Trust author and enable plugins', { exact: true }).click();
  await page.waitForFunction(id => !!window.app.plugins.plugins[id]?.session, pluginID);
  await page.evaluate(({ pluginID, directory }) => {
    const plugin = window.app.plugins.plugins[pluginID];
    plugin.device.dataDirectory = directory;
    window.__startup = { events: [], citationReads: 0, started: performance.now() };
    const record = (name, started) => window.__startup.events.push({ name, start: started - window.__startup.started, milliseconds: performance.now() - started });
    const wrap = (owner, name, label = name) => {
      const original = owner[name];
      owner[name] = function (...args) {
        const started = performance.now(), value = original.apply(this, args);
        if (value?.then) return value.finally(() => record(label, started));
        record(label, started); return value;
      };
    };
    wrap(plugin, 'client'); wrap(plugin, 'catalog'); wrap(plugin.session, 'load'); wrap(plugin.session, 'project');
    const load = plugin.session.load;
    plugin.session.load = async () => {
      const snapshot = await load();
      for (const context of snapshot.catalog.references) {
        const citations = context.reference.citation;
        for (const field of ['apaLong', 'apaShort', 'bibtex']) {
          const descriptor = Object.getOwnPropertyDescriptor(citations, field);
          Object.defineProperty(citations, field, { ...descriptor, get() { window.__startup.citationReads++; return descriptor.get ? descriptor.get.call(citations) : descriptor.value; } });
        }
      }
      const view = window.app.workspace.getLeavesOfType('zotero-atomic-notecraft-reference-workbench')[0]?.view;
      if (view) for (const method of ['changed', 'renderCollections', 'runQuery', 'updateStatus']) wrap(view, method);
      return snapshot;
    };
  }, { pluginID, directory: dirname(database) });
  cdp = await context.newCDPSession(page);
  await cdp.send('Profiler.enable'); await cdp.send('Profiler.start');
  await page.evaluate(id => { window.__startup.started = performance.now(); window.app.commands.executeCommandById(`${id}:open-references-workbench`); }, pluginID);
  await expect(page.locator('.zan-workbench-status')).toContainText('filtered', { timeout: 120000 });
  const measurements = await page.evaluate(id => ({ ...window.__startup, elapsed: performance.now() - window.__startup.started,
    references: window.app.plugins.plugins[id].session.snapshot.referenceRows.length,
    mountedRows: document.querySelectorAll('.tabulator-row').length,
    annotationRowsPrepared: window.app.plugins.plugins[id].session.snapshot.annotationRows !== undefined,
  }), pluginID);
  const { profile: cpu } = await cdp.send('Profiler.stop');
  await writeFile(join(temporary, 'startup.cpuprofile'), JSON.stringify(cpu));
  await page.screenshot({ path: join(temporary, 'startup.png') });
  await writeFile(join(temporary, 'measurements.json'), JSON.stringify({ ...measurements, errors }, null, 2));
  console.log(JSON.stringify({ ...measurements, errors, artifacts: temporary }, null, 2));
  expect(errors).toEqual([]);
  expect(measurements.citationReads).toBe(0);
  expect(measurements.annotationRowsPrepared).toBe(false);
} catch (error) {
  if (cdp) { const cpu = await cdp.send('Profiler.stop').catch(() => undefined); if (cpu) await writeFile(join(temporary, 'startup.cpuprofile'), JSON.stringify(cpu.profile)); }
  console.error('Artifacts:', temporary, 'Errors:', errors, 'Electron:', logs.slice(-3));
  if (page) console.error(await page.locator('.zan-workbench-status').allTextContents().catch(() => []));
  throw error;
} finally { await browser?.close().catch(() => {}); child.kill('SIGTERM'); }
