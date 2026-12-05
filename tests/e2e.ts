// The ten demonstration scenarios in a real browser against the production build. Run `npm run build` first.
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync } from 'node:fs';
import { chromium, type Page, type BrowserContext } from 'playwright-core';
import { createApp } from '../server/app.ts';
import { createAnalyst } from '../server/ai.ts';

const { app, db } = createApp({ analyst: createAnalyst({}) });
const server = app.listen(0);
await new Promise(r => server.once('listening', r));
const base = `http://localhost:${(server.address() as { port: number }).port}`;
const browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL ?? 'msedge' });
const shots = process.env.SHOTS;
if (shots) mkdirSync(shots, { recursive: true });

const sent: { method: string; path: string; body: string }[] = [];
const errors: string[] = [];
async function device() {
  const context: BrowserContext = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  context.on('request', r => {
    if (/^(edge|chrome):/.test(r.url())) return; // the browser's own download panel
    const path = new URL(r.url()).pathname;
    assert.ok(r.url().startsWith(base) || r.url().startsWith('blob:'), `third-party request: ${r.url()}`);
    if (path.startsWith('/api/') && path !== '/api/health') sent.push({ method: r.method(), path, body: r.postData() ?? '' });
  });
  const page = await context.newPage();
  page.on('pageerror', e => errors.push(e.message));
  page.on('dialog', d => void d.accept());
  await page.goto(base);
  return { context, page };
}
const go = (p: Page, name: string) => p.getByRole('navigation', { name: 'Main' }).getByRole('link', { name, exact: true }).click();
const step = (s: string) => console.log(`✔ ${s}`);
const shot = async (p: Page, n: string) => { if (shots) await p.screenshot({ path: `${shots}/${n}.png`, fullPage: true }); };

async function add(p: Page, date: string, description: string, amount: number) {
  await p.getByLabel('Date').fill(date);
  await p.getByLabel('Description').fill(description);
  await p.getByLabel('Amount (₹)').fill(String(amount));
  await p.getByRole('button', { name: 'Add', exact: true }).click();
  await p.getByText('Saved on this device.', { exact: false }).first().waitFor();
  await p.waitForFunction(() => [...document.querySelectorAll('label')].some(l => l.textContent?.startsWith('Description') && l.querySelector('input')?.value === ''));
  await p.getByRole('cell', { name: description }).first().waitFor();
}

try {
  const a = await device();
  const p = a.page;
  await p.evaluate(() => navigator.serviceWorker.ready);

  await p.getByTestId('welcome').waitFor();
  await shot(p, 'welcome');
  step('+  First visit explains the app and offers three ways to start');

  // 1. Local computation
  await go(p, 'Transactions');
  const month = new Date().toISOString().slice(0, 7);
  for (let i = 1; i <= 16; i++) await add(p, `${month}-${String(i).padStart(2, '0')}`, `Grocery run ${String.fromCharCode(64 + i)}`, 50);
  for (const d of ['01', '08', '15', '22']) await add(p, `${month}-${d}`, 'Cigarette purchase', 100);
  await go(p, 'Analytics');
  assert.match(await p.getByTestId('report-expense').innerText(), /1,200/);
  assert.equal(sent.length, 0);
  step('1. 20 transactions and monthly report, zero API requests');

  // 2. Classification
  const tobacco = await p.getByTestId('sensitive-tobacco').innerText();
  assert.match(tobacco, /weekly/);
  assert.match(tobacco, /400/);
  await shot(p, 'analytics');
  step('2. Tobacco identified as a weekly pattern of about ₹400 a month');

  // 10. Denial (before any approval, so we can prove nothing left)
  const lock = (page: Page) => page.getByRole('link', { name: /Your data is protected/ }).click();
  const advice = () => p.getByRole('button', { name: 'Get advice', exact: true }).click();
  await go(p, 'Assistant');
  await advice();
  await p.getByRole('button', { name: 'Not now' }).click();
  await p.getByTestId('insight').first().getByText('Worked out on your device, no AI').waitFor();
  await advice();
  const earlier = () => p.getByText('Earlier advice', { exact: true }).click();
  await earlier();
  await p.getByTestId('insight').nth(1).waitFor();
  assert.equal(await p.getByRole('dialog').count(), 0);
  assert.equal(sent.length, 0);
  step('10. "Not now" sends nothing, is remembered, and still gives local advice');

  // 3 + 4. Transformation and remote analysis, after one-time permission
  await go(p, 'Settings');
  await p.getByLabel('Advice from our server').selectOption('unasked');
  await go(p, 'Assistant');
  await advice();
  await p.getByText('See details').click();
  const preview = await p.getByTestId('packet-preview').locator('pre').textContent() as string;
  assert.match(await p.getByTestId('summary').innerText(), /Tobacco: about ₹400 a month, weekly/);
  await p.getByText('No AI provider receives it', { exact: false }).waitFor();
  await shot(p, 'consent');
  await p.getByRole('button', { name: 'Allow' }).click();
  await p.getByTestId('insight').first().getByText('Rule-based advice, no AI').waitFor();
  assert.equal(sent.length, 1);
  assert.deepEqual(JSON.parse(sent[0].body), JSON.parse(preview));
  assert.ok(!/Cigarette|Grocery run|\d{4}-\d{2}-\d{2}"/.test(sent[0].body));
  step('3. Wire payload equals the preview and holds no records, merchants or dates');
  step('4. Server returned recommendations, labelled as rules (no AI configured)');

  const receipt = p.getByTestId('insight').first().getByTestId('receipt');
  await receipt.locator('summary').click();
  await receipt.getByText('They were not sent for this advice', { exact: false }).waitFor();
  await earlier();
  await p.getByTestId('insight').nth(1).getByTestId('receipt').locator('summary').click();
  await p.getByTestId('insight').nth(1).getByText('Sent: nothing.', { exact: false }).waitFor();
  step('+  Privacy receipt shows what was sent and held back');

  // 5. Reconstruction
  const card = p.getByTestId('insight').first();
  await card.getByText('related transaction(s)', { exact: false }).first().click();
  assert.ok(await card.getByText(/Cigarette purchase|Grocery run/).count() > 0);
  await shot(p, 'assistant');
  step('5. Local records reattached to the recommendation');

  // 6. Offline
  await a.context.setOffline(true);
  await p.reload();
  await go(p, 'Transactions');
  await add(p, `${month}-23`, 'Offline coffee', 80);
  await go(p, 'Analytics');
  assert.match(await p.getByTestId('report-expense').innerText(), /1,280/);
  await go(p, 'Assistant');
  await p.getByRole('button', { name: 'Where am I spending the most?' }).click();
  await p.getByTestId('local-answer').getByText('Groceries', { exact: false }).waitFor();
  await advice(); // permission already given: queued without asking
  assert.equal(await p.getByRole('dialog').count(), 0);
  await p.getByText('Waiting for a connection').waitFor();
  assert.equal(sent.length, 1);
  await a.context.setOffline(false);
  await p.getByText('Waiting for a connection').waitFor({ state: 'detached' });
  assert.equal(sent.length, 2);
  step('6. Reloaded and worked offline; queued analysis sent after reconnecting');

  // 7. Encrypted backup
  await go(p, 'Settings');
  await p.getByLabel('Email').fill('demo@example.com');
  await p.getByLabel('Password (8+ characters)').fill('correct-horse-battery');
  await p.getByRole('button', { name: 'Create account' }).click();
  await p.getByRole('button', { name: 'Generate new key' }).click();
  const key = await p.getByLabel('Recovery key').inputValue();
  const [file] = await Promise.all([p.waitForEvent('download'), p.getByRole('button', { name: 'Download key as a file' }).click()]);
  assert.ok(readFileSync(await file.path(), 'utf8').includes(key));
  await p.getByLabel('I have saved this key somewhere safe').check();
  await p.getByRole('button', { name: 'Enable encrypted backup / restore' }).click();
  await p.getByText('Last backed up', { exact: false }).waitFor();
  const row = db!.prepare('SELECT * FROM vaults').get() as { data: string };
  assert.ok(!/Cigarette|Grocery/.test(row.data + Buffer.from(row.data, 'base64').toString()));
  assert.ok(sent.every(r => !r.body.includes(key) && !/Cigarette|Grocery run|Offline coffee/.test(r.body)));
  step('7. Server stores ciphertext; the recovery key never appears on the wire');

  // 8. Recovery on a second device
  const b = await device();
  const q = b.page;
  await go(q, 'Settings');
  await q.getByLabel('Email').fill('demo@example.com');
  await q.getByLabel('Password (8+ characters)').fill('correct-horse-battery');
  await q.getByRole('button', { name: 'Sign in' }).click();
  await q.getByLabel('Recovery key').fill('0'.repeat(64));
  await q.getByRole('button', { name: 'Enable encrypted backup / restore' }).click();
  await q.getByRole('alert').getByText('cannot decrypt', { exact: false }).waitFor();
  await q.getByLabel('Recovery key').fill(key);
  await q.getByRole('button', { name: 'Enable encrypted backup / restore' }).click();
  await q.getByText('Backup is locked and on').waitFor();
  await go(q, 'Transactions');
  await q.getByRole('heading', { name: 'Transactions (21)' }).waitFor();
  assert.equal((db!.prepare('SELECT version FROM vaults').get() as { version: number }).version, 1);
  step('8. Second browser restored 21 records; wrong key refused; no redundant upload');

  // Conflict between the two devices
  const edit = async (page: Page, amount: string) => {
    await go(page, 'Transactions');
    await page.getByRole('row', { name: /Offline coffee/ }).getByRole('button', { name: 'Edit' }).click();
    await page.getByLabel('Amount (₹)').fill(amount);
    await page.getByRole('button', { name: 'Update' }).click();
  };
  await b.context.setOffline(true);
  await edit(q, '90');
  await edit(p, '95');
  await p.waitForResponse(r => r.url().endsWith('/api/vault') && r.request().method() === 'PUT');
  await b.context.setOffline(false);
  await go(q, 'Settings');
  await q.getByText('Sync conflicts (1)').waitFor();
  await shot(q, 'conflict');
  step('+  Concurrent edits surfaced as a conflict');

  // The normal app shows no technical panels until the lock is clicked
  await go(p, 'Settings');
  await p.getByRole('button', { name: 'Show community averages' }).click();
  await p.getByTestId('averages').getByText('Not enough reports', { exact: false }).waitFor();
  assert.equal(await p.getByTestId('transmission').count(), 0);
  await shot(p, 'settings');
  step('+  Settings is plain; no technical panels');

  // 9. Audit
  await lock(p);
  await p.getByTestId('decision-log').waitFor();
  await p.getByText('The server applies fixed rules, with no AI model', { exact: false }).first().waitFor();
  assert.ok(await p.getByTestId('transmission').count() >= 3);
  await p.getByTestId('transmission').filter({ hasText: '/api/analyze' }).first().locator('summary').click();
  await p.getByText('Aggregated, rounded, pseudonymised insight packet').first().waitFor();
  await shot(p, 'protection');
  step('9. Lock button opens the inspector with payload, reason, consent and response');

  assert.match(await p.getByTestId('health-packet').innerText(), /40-49/);
  assert.ok(!/Test Patient|diabetes/.test(await p.getByTestId('health-packet').innerText()));
  step('+  Health example transforms on the same engine');

  const log = p.getByTestId('decision-log');
  await p.getByLabel('Filter decisions').selectOption('blocked');
  await log.getByText('Permission for server advice is off', { exact: false }).waitFor();
  await p.getByLabel('Filter decisions').selectOption('local');
  await log.getByText('Sensitive spending detection').first().waitFor();
  step('+  Decision log lists denied and local decisions');

  await go(p, 'Settings');
  await p.getByLabel('Allow this app to send anything').click();
  await p.getByRole('checkbox', { name: 'Allow this app to send anything to the server', checked: false }).waitFor();
  await go(p, 'Assistant');
  const before = sent.length;
  await advice();
  await p.getByTestId('insight').first().getByText('Worked out on your device, no AI').waitFor();
  await lock(p);
  await p.getByLabel('Filter decisions').selectOption('blocked');
  await p.getByTestId('decision-log').getByText('turns off all remote processing', { exact: false }).first().waitFor();
  assert.equal(sent.length, before);
  await go(p, 'Settings');
  await p.getByLabel('Allow this app to send anything').click();
  await p.getByRole('checkbox', { name: 'Allow this app to send anything to the server', checked: true }).waitFor();
  step('+  Policy block is logged, nothing is sent, local advice shown');

  await p.getByLabel('Ask me every time instead').click();
  await p.getByRole('checkbox', { name: 'Ask me every time instead', checked: true }).waitFor();
  await go(p, 'Assistant');
  await advice();
  await p.getByRole('dialog').waitFor();
  assert.equal(sent.length, before);
  step('+  "Ask every time" brings the question back');

  await go(p, 'Transactions');
  await p.getByLabel('Name').fill('Pets');
  await p.getByLabel('Keywords (comma separated)').fill('petfood');
  await p.getByRole('button', { name: 'Add category' }).click();
  await add(p, `${month}-24`, 'petfood', 10);
  await p.getByRole('button', { name: 'Edit category' }).click();
  await p.getByLabel('Name').fill('Animals');
  await p.getByRole('button', { name: 'Save category' }).click();
  await p.getByRole('row', { name: /petfood.*Animals/ }).waitFor();
  await p.getByRole('button', { name: 'Delete category' }).click();
  await p.getByRole('row', { name: /petfood.*Other/ }).waitFor();
  step('+  Custom category edited and deleted');

  await go(p, 'Transactions');
  const upload = (text: string) => p.locator('input[type=file]').setInputFiles({ name: 's.csv', mimeType: 'text/csv', buffer: Buffer.from(text) });
  const statement = 'Account number,000000000000\n\nKab,Kya,Kitna\n05/11/2026,Imported chai,20\n06/11/2026,Imported wine,300\n';
  const map = async () => {
    await p.getByLabel('Date column').selectOption({ label: 'Kab' });
    await p.getByLabel('Description column').selectOption({ label: 'Kya' });
    await p.getByLabel('Amount column').selectOption({ label: 'Kitna' });
  };
  const apiBefore = sent.filter(r => r.path !== '/api/vault').length;
  await upload(statement);
  await p.getByText('Choose the date column').waitFor();
  await map();
  await p.getByTestId('import-summary').getByText('new transaction', { exact: false }).waitFor();
  await shot(p, 'import');
  await p.getByRole('button', { name: 'Import', exact: true }).click();
  await p.getByText('Imported 2 transaction(s).', { exact: false }).first().waitFor(); // the preview has closed
  await p.getByRole('row', { name: /2026-11-05.*Imported chai/ }).waitFor();
  await upload(statement);
  await map();
  await p.getByText('2 already present will be skipped', { exact: false }).waitFor();
  assert.ok(await p.getByRole('button', { name: 'Import', exact: true }).isDisabled());
  await p.getByRole('button', { name: 'Cancel' }).click();
  assert.equal(sent.filter(r => r.path !== '/api/vault').length, apiBefore);
  assert.ok(sent.every(r => !/Imported chai|000000000000/.test(r.body)));
  step('+  Unknown columns mapped by hand, imported locally, duplicates skipped');

  await go(p, 'Transactions');
  await add(p, `${month}-25`, 'Sharma Stores', 40);
  await add(p, `${month}-26`, 'UPI Sharma Stores', 60);
  await p.getByRole('row', { name: /-25 Sharma Stores/ }).getByRole('button', { name: 'Edit' }).click();
  await p.getByRole('combobox', { name: /^Category/ }).selectOption('groceries');
  await p.getByText('(1 to move)', { exact: false }).waitFor();
  await p.getByRole('button', { name: 'Update' }).click();
  await p.getByRole('row', { name: /UPI Sharma Stores.*Groceries/ }).waitFor();
  await add(p, `${month}-27`, 'Sharma Stores', 15);
  await p.getByRole('row', { name: /-27.*Sharma Stores.*Groceries/ }).waitFor();
  step('+  One category correction applies to past and future records');

  await go(p, 'Dashboard');
  await p.getByTestId('savings-estimate').getByText('a year', { exact: false }).waitFor();
  await p.getByLabel('Monthly savings goal (₹)').fill('5000');
  await p.getByRole('button', { name: 'Set goal' }).click();
  await p.getByTestId('goal').getByText('Add your income', { exact: false }).waitFor();
  await go(p, 'Transactions');
  await p.getByLabel('Type').selectOption('income');
  await add(p, `${month}-02`, 'Salary credit', 3000);
  await go(p, 'Dashboard');
  await p.getByTestId('goal').getByText('a month short', { exact: false }).waitFor();
  await shot(p, 'dashboard');
  step('+  Dashboard shows a savings estimate and goal progress');

  await go(p, 'Dashboard');
  await p.setViewportSize({ width: 390, height: 800 });
  assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'no horizontal scroll on mobile');
  await shot(p, 'mobile');

  // Keyboard and screen-reader basics on every page, at phone width
  for (const name of ['dashboard', 'transactions', 'analytics', 'assistant', 'settings', 'protection']) {
    await p.goto(`${base}/#${name}`);
    await p.locator('main h2').first().waitFor();
    const problems = await p.evaluate(() => {
      const unnamed = [...document.querySelectorAll<HTMLInputElement>('input, select, textarea, button, a[href], summary')]
        .filter(el => !(el.getAttribute('aria-label') || el.labels?.[0]?.textContent?.trim() || el.textContent?.trim() || el.placeholder))
        .map(el => el.outerHTML.slice(0, 100));
      return { unnamed, overflow: document.documentElement.scrollWidth > innerWidth };
    });
    assert.deepEqual(problems, { unnamed: [], overflow: false }, name);
  }
  await p.goto(`${base}/#dashboard`);
  await p.reload();
  await p.getByRole('img', { name: /by category/ }).waitFor();
  await p.keyboard.press('Tab');
  assert.equal(await p.evaluate(() => document.activeElement?.textContent), 'Skip to content');
  step('+  Every page has named controls and fits a phone; keyboard can skip to content');
  assert.deepEqual(errors, []);
  console.log('\nAll scenarios passed.');
} finally {
  await browser.close();
  server.closeAllConnections();
  server.close();
}
