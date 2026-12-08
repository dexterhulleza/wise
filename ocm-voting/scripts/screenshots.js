// Simulates part of a meeting against a running server and takes screenshots.
// Usage: start a fresh server seeded with DEMO_PASSWORD, then
//   BASE=http://localhost:8080 PASS=<demo password> node scripts/screenshots.js
const { chromium, devices } = require('playwright');
const path = require('path');
const fs = require('fs');

const BASE = process.env.BASE || 'http://localhost:8080';
const PASS = process.env.PASS || 'demo-pass-2026';
const OUT = path.join(__dirname, '..', 'screenshots');
fs.mkdirSync(OUT, { recursive: true });

(async () => {
  const browser = await chromium.launch();
  const ctxs = {};
  async function as(user, device) {
    const key = device ? user + ':' + device : user;
    if (ctxs[key]) return ctxs[key];
    const ctx = await browser.newContext({ baseURL: BASE, ...(device ? devices[device] : {}) });
    const r = await ctx.request.post('/api/login', { data: { username: user, password: PASS } });
    if (!r.ok()) throw new Error(`login ${user}: ${r.status()}`);
    return (ctxs[key] = ctx);
  }
  const post = async (user, url, data, method = 'post') => {
    const r = await (await as(user)).request[method](url, { data: data || {} });
    if (!r.ok()) throw new Error(`${user} ${url}: ${r.status()} ${await r.text()}`);
    return r.json();
  };
  const state = async () => (await (await as('secretariat')).request.get('/api/state')).json();
  const shot = async (name, page) => { await page.evaluate(() => window.scrollTo(0, 0)); await page.waitForTimeout(400); await page.screenshot({ path: path.join(OUT, name + '.png'), fullPage: true }); console.log('saved', name); };

  // 1. Login page
  const anon = await browser.newPage({ viewport: { width: 1280, height: 760 }, deviceScaleFactor: 2 });
  await anon.goto(BASE);
  await anon.waitForSelector('form[data-form=login]');
  await shot('01-login', anon);

  // 2. Roll call
  await post('secretariat', '/api/admin/meeting', { attendanceOpen: true });
  const present = { bn: 'Head of Delegation', kh: 'Head of Delegation', id: 'Official Delegate', la: 'Head of Delegation', my: 'Official Delegate', ph: 'Official Delegate', sg: 'Head of Delegation', th: 'Official Delegate', vn: 'Head of Delegation' };
  for (const [u, name] of Object.entries(present)) await post(u, '/api/attendance/checkin', { delegate: name });

  // 3. Item 1 voted and decided, item 2 noted, item 3 open
  let s = await state();
  const [i1, i2, i3] = s.agenda;
  await post('secretariat', `/api/admin/agenda/${i1.id}/status`, { status: 'open' });
  for (const u of Object.keys(present)) await post(u, `/api/agenda/${i1.id}/vote`, { choice: u === 'la' ? 'abstain' : 'yes', remarks: u === 'la' ? 'Abstain pending internal confirmation of item 6.' : '' });
  await post('secretariat', `/api/admin/agenda/${i1.id}/status`, { status: 'closed' });
  await post('secretariat', `/api/admin/agenda/${i1.id}/decision`, { decision: 'approved' });
  await post('secretariat', `/api/admin/agenda/${i2.id}/status`, { status: 'open' });
  await post('secretariat', `/api/admin/agenda/${i2.id}/status`, { status: 'closed' });
  await post('secretariat', `/api/admin/agenda/${i2.id}/decision`, { decision: 'noted' });
  await post('secretariat', `/api/admin/agenda/${i3.id}/status`, { status: 'open' });
  const v3 = { bn: ['yes', ''], id: ['yes', 'Supports the draft as circulated.'], my: ['yes', ''], sg: ['abstain', 'Requests the quorum clause be reviewed before final adoption.'], th: ['no', 'Membership section should include observer status for partners.'], vn: ['yes', ''] };
  for (const [u, [choice, remarks]] of Object.entries(v3)) await post(u, `/api/agenda/${i3.id}/vote`, { choice, remarks });

  // Philippines representative votes on a desktop
  const ph = await (await as('ph')).newPage({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 2 });
  await ph.goto('/');
  await ph.waitForSelector('.choice');
  await ph.click('.choice.yes');
  await ph.fill(`#rem-${i3.id}`, 'Accept, subject to editorial corrections to be sent to the Secretariat.');
  await shot('02-country-voting-desktop', ph);
  await ph.click('[data-act=vote]');
  await ph.waitForSelector('.ballot');

  // Secretariat views
  const admin = await (await as('secretariat')).newPage({ viewport: { width: 1360, height: 900 }, deviceScaleFactor: 2 });
  await admin.goto('/#attendance');
  await admin.waitForSelector('.cgrid');
  await shot('06-secretariat-attendance', admin);
  await admin.goto('/#agenda');
  await admin.waitForSelector('.aitem');
  await shot('07-secretariat-agenda-voting', admin);

  // live update check: a vote from another account must appear without reload
  await admin.evaluate(() => window.scrollTo(0, 0));
  await post('kh', `/api/agenda/${i3.id}/vote`, { choice: 'yes', remarks: '' });
  await admin.waitForFunction(() => document.body.innerText.includes('8 of 9 present voted'), null, { timeout: 5000 });
  console.log('live update OK');

  await admin.goto('/#results');
  await admin.waitForSelector('.tbl');
  await admin.click(`[data-act=toggle][data-id="${i1.id}"]`);
  await shot('08-secretariat-results', admin);

  // Setup tab, and an item with custom button labels
  await post('secretariat', '/api/admin/agenda', { title: 'Sample item with custom labels', description: 'Example of an item whose buttons read Support / No position / Object.', choiceSet: 'approve', labels: { yes: 'Support', abstain: 'No position', no: 'Object' } });
  await admin.goto('/#setup');
  await admin.waitForSelector('form[data-form=meeting]');
  await shot('04-secretariat-setup', admin);
  await admin.goto('/#agenda');
  await admin.waitForSelector('.aitem');
  const custom = (await state()).agenda.find(a => a.title.startsWith('Sample item'));
  await admin.click(`[data-act=edit-item][data-id="${custom.id}"]`);
  await admin.waitForSelector('.modal');
  await admin.waitForTimeout(300);
  await admin.locator('.modal').screenshot({ path: path.join(OUT, '05-item-custom-labels.png') });
  console.log('saved 05-item-custom-labels');
  await post('secretariat', `/api/admin/agenda/${custom.id}`, undefined, 'delete');

  const proj = await (await as('secretariat')).newPage({ viewport: { width: 1600, height: 900 }, deviceScaleFactor: 1 });
  await proj.goto('/#display');
  await proj.waitForSelector('.display');
  await shot('09-projector-voting-open', proj);
  await post('la', `/api/agenda/${i3.id}/vote`, { choice: 'yes', remarks: '' });
  await post('secretariat', `/api/admin/agenda/${i3.id}/status`, { status: 'closed' });
  await post('secretariat', `/api/admin/agenda/${i3.id}/decision`, { decision: 'approved' });
  await proj.waitForSelector('text=Decision: Approved', { timeout: 5000 });
  await shot('10-projector-result', proj);

  await browser.close();
})().catch(e => { console.error(e); process.exit(1); });
