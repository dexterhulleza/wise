// Walks a country screen through each meeting state and takes screenshots.
// Start a fresh server seeded with DEMO_PASSWORD, then:
//   BASE=http://localhost:8080 PASS=<demo password> node scripts/focus-screenshots.js
const { chromium, devices } = require('playwright');
const path = require('path');
const fs = require('fs');

const BASE = process.env.BASE || 'http://localhost:8080';
const PASS = process.env.PASS || 'demo-pass-2026';
const OUT = path.join(__dirname, '..', 'screenshots', 'focus');
fs.mkdirSync(OUT, { recursive: true });

(async () => {
  const browser = await chromium.launch();
  const ctxs = {};
  async function as(user, device) {
    const key = user + ':' + (device || '');
    if (ctxs[key]) return ctxs[key];
    const ctx = await browser.newContext({ baseURL: BASE, ...(device ? devices[device] : { viewport: { width: 1280, height: 860 }, deviceScaleFactor: 2 }) });
    const r = await ctx.request.post('/api/login', { data: { username: user, password: PASS } });
    if (!r.ok()) throw new Error(`login ${user}`);
    return (ctxs[key] = ctx);
  }
  const call = async (user, url, data, method = 'post') => {
    const r = await (await as(user)).request[method](url, { data: data || {} });
    if (!r.ok()) throw new Error(`${user} ${url}: ${r.status()} ${await r.text()}`);
  };
  const admin = (url, data, method) => call('secretariat', url, data, method);
  const items = async () => (await (await (await as('secretariat')).request.get('/api/state')).json()).agenda;
  const shots = [];
  async function shot(page, name, caption, full = false) {
    await page.waitForTimeout(450);
    await page.evaluate(() => { window.scrollTo(0, 0); document.querySelector('.toast')?.remove(); });
    await page.screenshot({ path: path.join(OUT, name + '.png'), fullPage: full });
    shots.push({ name, caption });
    console.log('saved', name);
  }

  const ph = await (await as('ph', 'iPhone 13')).newPage();
  await ph.goto('/');
  await ph.waitForSelector('.focus');
  await shot(ph, '01-welcome', 'Before roll call');

  await admin('/api/admin/meeting', { attendanceOpen: true });
  await ph.waitForSelector('#delegate');
  await ph.fill('#delegate', 'Official Delegate');
  await shot(ph, '02-roll-call', 'Roll call opens');

  const present = ['bn', 'kh', 'id', 'la', 'my', 'ph', 'sg', 'th', 'vn'];
  for (const u of present) await call(u, '/api/attendance/checkin', { delegate: u === 'ph' ? 'Official Delegate' : 'Head of Delegation' });
  await admin('/api/admin/meeting', { notice: 'Coffee break. The meeting resumes in 15 minutes.' });
  await ph.waitForSelector('text=Waiting for the next item');
  await ph.waitForSelector('.announce');
  await shot(ph, '03-waiting', 'Checked in, nothing to do');
  await admin('/api/admin/meeting', { notice: '' });

  const [i1, i2, i3] = await items();
  await admin(`/api/admin/agenda/${i1.id}/status`, { status: 'open' });
  for (const u of present) await call(u, `/api/agenda/${i1.id}/vote`, { choice: 'yes', remarks: '' });
  await admin(`/api/admin/agenda/${i1.id}/status`, { status: 'closed' });
  await admin(`/api/admin/agenda/${i1.id}/decision`, { decision: 'approved' });
  await admin(`/api/admin/agenda/${i2.id}/status`, { status: 'open' });
  await ph.waitForSelector('text=Now discussing');
  await shot(ph, '04-discussing', 'Item with no vote');
  await admin(`/api/admin/agenda/${i2.id}/status`, { status: 'closed' });

  await admin(`/api/admin/agenda/${i3.id}`, { remarksRule: 'required_dissent' }, 'put');
  await admin(`/api/admin/agenda/${i3.id}/status`, { status: 'open' });
  for (const u of ['bn', 'id', 'my', 'vn']) await call(u, `/api/agenda/${i3.id}/vote`, { choice: 'yes', remarks: '' });
  await call('th', `/api/agenda/${i3.id}/vote`, { choice: 'no', remarks: 'Membership section should include observer status for partners.' });
  await ph.waitForSelector('text=Vote now');
  await shot(ph, '05-vote-now', 'Voting opens: only this item');
  await ph.click('.choice.no');
  await shot(ph, '06-reason-required', 'Reason required for “Do not accept”');
  await ph.click('.choice.yes');
  await ph.fill(`#rem-${i3.id}`, 'Accept, subject to editorial corrections.');
  await ph.click('[data-act=vote]');
  await ph.waitForSelector('.ballot');
  await shot(ph, '07-voted', 'Vote recorded, waiting for close');

  const mm = await (await as('mm', 'iPhone 13')).newPage();
  await admin('/api/admin/meeting', { attendanceOpen: false });
  await mm.goto('/');
  await mm.waitForSelector('.focus .notice');
  await shot(mm, '08-not-present', 'Absent country while voting is open');

  const desk = await (await as('secretariat')).newPage({ viewport: { width: 1360, height: 900 }, deviceScaleFactor: 2 });
  await desk.goto('/#country');
  await desk.waitForSelector('.phone .focus');
  await desk.screenshot({ path: path.join(OUT, '11-secretariat-country-screen.png'), fullPage: true });
  console.log('saved 11-secretariat-country-screen');

  for (const u of ['kh', 'la']) await call(u, `/api/agenda/${i3.id}/vote`, { choice: 'yes', remarks: '' });
  await call('sg', `/api/agenda/${i3.id}/vote`, { choice: 'abstain', remarks: 'Requests the quorum clause be reviewed.' });
  await admin(`/api/admin/agenda/${i3.id}/status`, { status: 'closed' });
  await admin(`/api/admin/agenda/${i3.id}/decision`, { decision: 'approved' });
  await ph.waitForSelector('.decision');
  await shot(ph, '09-result', 'Result released');

  await admin('/api/admin/meeting', { settings: { results: 'hidden' } });
  await ph.waitForSelector('text=Voting closed');
  await shot(ph, '10-result-hidden', 'Result not shown on screen');

  await admin('/api/admin/meeting', { settings: { results: 'closed', showAgenda: true } });
  const phDesk = await (await as('ph')).newPage();
  await phDesk.goto('/');
  await phDesk.waitForSelector('.drawer');
  await phDesk.click('[data-act=toggle][data-id=agenda]');
  await phDesk.click('[data-act=toggle][data-id=mine]');
  await phDesk.evaluate(() => window.scrollTo(0, 0));
  await phDesk.waitForTimeout(400);
  await phDesk.screenshot({ path: path.join(OUT, '12-desktop-agenda-on.png'), fullPage: true });
  console.log('saved 12-desktop-agenda-on');

  // storyboard of the phone states
  const html = `<!doctype html><html><head><style>
    body{margin:0;background:#eef2f8;font:15px system-ui,sans-serif;color:#152033;padding:28px}
    h1{font-size:22px;margin:0 0 4px} p{margin:0 0 20px;color:#5f6c80}
    .g{display:grid;grid-template-columns:repeat(5,1fr);gap:22px}
    figure{margin:0} img{width:100%;border-radius:22px;box-shadow:0 6px 20px rgba(16,30,54,.15);display:block}
    figcaption{margin-top:10px;font-weight:600;font-size:14px}figcaption span{display:inline-grid;place-items:center;width:22px;height:22px;border-radius:6px;background:#0a3a7a;color:#fff;font-size:12px;margin-right:6px}
  </style></head><body><h1>Country screen: one thing at a time</h1><p>What the Philippines representative sees on a phone as the Secretariat moves through the meeting.</p><div class="g">
  ${shots.map((s, i) => `<figure><img src="file://${path.join(OUT, s.name + '.png')}"><figcaption><span>${i + 1}</span>${s.caption}</figcaption></figure>`).join('')}
  </div></body></html>`;
  const sbFile = path.join(OUT, 'storyboard.html');
  fs.writeFileSync(sbFile, html);
  const sb = await browser.newPage({ viewport: { width: 1800, height: 1000 }, deviceScaleFactor: 1.5 });
  await sb.goto('file://' + sbFile);
  await sb.waitForTimeout(500);
  await sb.screenshot({ path: path.join(OUT, '00-storyboard.png'), fullPage: true });
  fs.unlinkSync(sbFile);
  console.log('saved 00-storyboard');
  await browser.close();
})().catch(e => { console.error(e); process.exit(1); });
