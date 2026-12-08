'use strict';
/*
 * Attendance and voting server for the WorldSkills ASEAN Special Edition
 * 1st Organizing Committee Meeting.
 *
 * No dependencies: Node's http, crypto and fs only. Data is kept in
 * data/db.json; every change is pushed to open browsers over Server-Sent
 * Events (/api/events) so the pages update without reloading.
 */
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT = __dirname;
const PUBLIC = path.join(ROOT, 'public');
const DATA_DIR = process.env.DATA_DIR || path.join(ROOT, 'data');
const DB_FILE = path.join(DATA_DIR, 'db.json');
const CRED_FILE = path.join(DATA_DIR, 'credentials.txt');
const PORT = Number(process.env.PORT || 8080);
const SESSION_HOURS = 12;

const CHOICE_SETS = {
  approve: { label: 'Approve / Abstain / Disapprove', options: { yes: 'Approve', abstain: 'Abstain', no: 'Disapprove' } },
  accept: { label: 'Accept / Abstain / Do not accept', options: { yes: 'Accept', abstain: 'Abstain', no: 'Do not accept' } },
  none: { label: 'For information (no vote)', options: {} },
};
const DECISIONS = ['', 'approved', 'not_approved', 'deferred', 'noted'];
// What country screens show. The Secretariat changes these during the meeting.
const DEFAULT_SETTINGS = {
  showAgenda: false,      // full agenda list on country screens (otherwise only the item in hand)
  results: 'closed',      // when countries see a tally: 'closed' | 'decided' | 'hidden'
  showBreakdown: false,   // country-by-country votes and remarks, once results are shown
  showProgress: true,     // "7 of 9 have voted" while voting is open
  allowChange: true,      // a country may change its vote until voting closes
};
const REMARKS_RULES = ['optional', 'required_dissent', 'off'];
// The three choices of an item: its choice set, with any custom labels set by the Secretariat.
function optionsOf(a) {
  if (a.choiceSet === 'none') return {};
  const base = CHOICE_SETS[a.choiceSet].options, l = a.labels || {};
  return { yes: l.yes || base.yes, abstain: l.abstain || base.abstain, no: l.no || base.no };
}
function cleanLabels(v) {
  if (!v || typeof v !== 'object') return null;
  const out = {};
  for (const k of ['yes', 'abstain', 'no']) { const t = clean(v[k], 40); if (t) out[k] = t; }
  return Object.keys(out).length ? out : null;
}
function normalize() {
  db.meeting.settings = { ...DEFAULT_SETTINGS, ...(db.meeting.settings || {}) };
  if (typeof db.meeting.notice !== 'string') db.meeting.notice = '';
  for (const a of db.agenda) if (!REMARKS_RULES.includes(a.remarksRule)) a.remarksRule = 'optional';
}

/* ---------- storage ---------- */

let db;
let version = 0;

function newId() { return crypto.randomBytes(6).toString('hex'); }

function hashPassword(pw, salt = crypto.randomBytes(16).toString('hex')) {
  const hash = crypto.scryptSync(pw, salt, 32).toString('hex');
  return `${salt}:${hash}`;
}
function checkPassword(pw, stored) {
  const [salt, hash] = String(stored).split(':');
  if (!salt || !hash) return false;
  const test = crypto.scryptSync(pw, salt, 32);
  const want = Buffer.from(hash, 'hex');
  return want.length === test.length && crypto.timingSafeEqual(want, test);
}
function randomPassword() {
  const words = 'ANCHOR,BAMBOO,COMET,DELTA,EMBER,FALCON,GARNET,HARBOR,ISLAND,JASMINE,KITE,LOTUS,MANGO,NOVA,ORCHID,PEARL,QUARTZ,RIVER,SUMMIT,TIDAL,UNITY,VOYAGE,WILLOW,ZENITH'.split(',');
  const w = words[crypto.randomInt(words.length)];
  return `${w}-${crypto.randomInt(1000, 9999)}`;
}

function seed() {
  const cfg = JSON.parse(fs.readFileSync(path.join(ROOT, 'config.json'), 'utf8'));
  const creds = [];
  const users = {};
  const addUser = (username, role, country, display) => {
    const pw = process.env.DEMO_PASSWORD || randomPassword();
    users[username] = { username, role, country, display, pass: hashPassword(pw) };
    creds.push(`${username.padEnd(12)} ${pw.padEnd(16)} ${display}`);
  };
  addUser('secretariat', 'admin', null, 'Meeting Secretariat');
  for (const c of cfg.countries) addUser(c.code.toLowerCase(), 'delegate', c.code, `${c.name} representative`);

  db = {
    meeting: { ...cfg.meeting, attendanceOpen: false, quorumRule: 'majority' },
    countries: cfg.countries.map(c => ({ code: c.code, name: c.name, present: false, delegate: '', checkedInAt: null, markedBy: null })),
    users,
    agenda: cfg.agenda.map(a => ({
      id: newId(), title: a.title, description: a.description || '',
      choiceSet: CHOICE_SETS[a.choiceSet] ? a.choiceSet : 'approve',
      remarksRule: REMARKS_RULES.includes(a.remarksRule) ? a.remarksRule : 'optional',
      status: 'pending', openedAt: null, closedAt: null, decision: '', votes: {},
    })),
    log: [],
  };
  normalize();
  fs.mkdirSync(DATA_DIR, { recursive: true });
  save();
  fs.writeFileSync(CRED_FILE, `Accounts created ${new Date().toISOString()}\nusername     password         account\n${creds.join('\n')}\n`, { mode: 0o600 });
  console.log(`Seeded ${Object.keys(users).length} accounts. Passwords written to ${CRED_FILE}`);
}

function load() {
  if (!fs.existsSync(DB_FILE)) return seed();
  db = JSON.parse(fs.readFileSync(DB_FILE, 'utf8'));
  normalize();
}

let saveTimer = null;
function save() {
  const tmp = DB_FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(db, null, 2));
  fs.renameSync(tmp, DB_FILE);
}
function changed(actor, action) {
  db.log.push({ at: new Date().toISOString(), actor, action });
  if (db.log.length > 2000) db.log.splice(0, db.log.length - 2000);
  version++;
  clearTimeout(saveTimer);
  saveTimer = setTimeout(save, 50);
  broadcast();
}

/* ---------- sessions ---------- */

const sessions = new Map(); // token -> { username, expires }
function parseCookies(req) {
  const out = {};
  for (const part of String(req.headers.cookie || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}
function currentUser(req) {
  const token = parseCookies(req).ocm;
  const s = token && sessions.get(token);
  if (!s) return null;
  if (s.expires < Date.now()) { sessions.delete(token); return null; }
  return db.users[s.username] || null;
}

const loginAttempts = new Map(); // ip -> { n, until }
function throttled(ip) {
  const a = loginAttempts.get(ip);
  return a && a.n >= 8 && a.until > Date.now();
}
function noteFailure(ip) {
  const a = loginAttempts.get(ip) || { n: 0, until: 0 };
  a.n = a.until < Date.now() ? 1 : a.n + 1;
  a.until = Date.now() + 5 * 60 * 1000;
  loginAttempts.set(ip, a);
}

/* ---------- live updates ---------- */

const clients = new Set();
function broadcast() {
  for (const c of clients) c.write(`event: update\ndata: ${version}\n\n`);
}
setInterval(() => { for (const c of clients) c.write(': ping\n\n'); }, 25000).unref();

/* ---------- view of the state for one user ---------- */

function tally(item) {
  const t = { yes: 0, abstain: 0, no: 0 };
  for (const v of Object.values(item.votes)) t[v.choice]++;
  return t;
}
function indicative(t) {
  const cast = t.yes + t.no;
  if (!cast) return 'none';
  if (t.yes > t.no) return 'for';
  if (t.no > t.yes) return 'against';
  return 'tied';
}

function resultsVisible(a, settings) {
  if (a.status !== 'closed' || a.choiceSet === 'none') return false;
  return settings.results === 'closed' || (settings.results === 'decided' && !!a.decision);
}

function stateFor(user) {
  const isAdmin = user.role === 'admin';
  const present = db.countries.filter(c => c.present).length;
  const total = db.countries.length;
  const quorum = Math.floor(total / 2) + 1;
  const settings = db.meeting.settings;
  const meeting = { ...db.meeting, present, total, quorum, quorumMet: present >= quorum };
  const base = { version, me: { username: user.username, role: user.role, country: user.country, display: user.display }, choiceSets: CHOICE_SETS };

  if (isAdmin) {
    return {
      ...base, meeting, countries: db.countries,
      agenda: db.agenda.map((a, i) => {
        const t = tally(a);
        return { id: a.id, no: i + 1, title: a.title, description: a.description, choiceSet: a.choiceSet, remarksRule: a.remarksRule, options: optionsOf(a), labels: a.labels || null,
          status: a.status, openedAt: a.openedAt, closedAt: a.closedAt, decision: a.decision,
          voted: Object.keys(a.votes).length, tally: t, indicative: indicative(t), votes: a.votes, myVote: null };
      }),
    };
  }

  // Country view: the server sends only what the Secretariat's settings allow,
  // so nothing hidden can be read from the browser either.
  const open = db.agenda.find(a => a.status === 'open') || null;
  const lastClosed = open ? null : db.agenda.filter(a => a.status === 'closed' && a.closedAt).sort((x, y) => y.closedAt.localeCompare(x.closedAt))[0] || null;
  const me = db.countries.find(c => c.code === user.country);
  const agenda = [];
  db.agenda.forEach((a, i) => {
    const myVote = a.votes[user.country] || null;
    if (!(settings.showAgenda || a === open || a === lastClosed || myVote)) return;
    const showRes = resultsVisible(a, settings);
    const t = showRes ? tally(a) : null;
    const decisionVisible = settings.results !== 'hidden' || a.choiceSet === 'none';
    agenda.push({
      id: a.id, no: i + 1, title: a.title, description: a.description, choiceSet: a.choiceSet, remarksRule: a.remarksRule, options: optionsOf(a),
      status: a.status, openedAt: a.openedAt, closedAt: a.closedAt,
      decision: decisionVisible || showRes ? a.decision : '',
      voted: (a.status === 'open' && settings.showProgress) || showRes ? Object.keys(a.votes).length : null,
      tally: t, indicative: t ? indicative(t) : null,
      votes: showRes && settings.showBreakdown ? a.votes : null,
      myVote,
    });
  });
  return {
    ...base,
    meeting: { title: meeting.title, event: meeting.event, date: meeting.date, venue: meeting.venue, attendanceOpen: meeting.attendanceOpen,
      notice: meeting.notice, settings, present, total, quorum, quorumMet: meeting.quorumMet, agendaCount: db.agenda.length },
    countries: settings.showBreakdown ? db.countries.map(c => ({ code: c.code, name: c.name, present: c.present })) : [{ ...me }],
    myCountry: { ...me },
    focus: { openId: open ? open.id : null, lastClosedId: lastClosed ? lastClosed.id : null },
    agenda,
  };
}

/* ---------- http helpers ---------- */

function send(res, code, body, headers = {}) {
  const isStr = typeof body === 'string';
  res.writeHead(code, {
    'Content-Type': isStr ? 'text/plain; charset=utf-8' : 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...headers,
  });
  res.end(isStr ? body : JSON.stringify(body));
}
function fail(res, code, message) { send(res, code, { error: message }); }

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', c => {
      size += c.length;
      if (size > 64 * 1024) { reject(new Error('too large')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => {
      if (!chunks.length) return resolve({});
      try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); } catch { reject(new Error('bad json')); }
    });
    req.on('error', reject);
  });
}
const clean = (s, max) => String(s ?? '').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').trim().slice(0, max);

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.webmanifest': 'application/manifest+json' };
function serveStatic(req, res, pathname) {
  const rel = pathname === '/' ? 'index.html' : decodeURIComponent(pathname).replace(/^\/+/, '');
  const file = path.join(PUBLIC, path.normalize(rel));
  if (!file.startsWith(PUBLIC + path.sep)) return fail(res, 404, 'Not found');
  fs.readFile(file, (err, buf) => {
    if (err) return fail(res, 404, 'Not found');
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
    res.end(buf);
  });
}

function csvCell(v) { const s = String(v ?? ''); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; }
function exportCsv() {
  const rows = [['Item', 'Agenda', 'Status', 'Decision', 'Country', 'Attendance', 'Vote', 'Remarks', 'Voted at']];
  db.agenda.forEach((a, i) => {
    const opts = optionsOf(a);
    for (const c of db.countries) {
      const v = a.votes[c.code];
      rows.push([i + 1, a.title, a.status, a.decision, c.name, c.present ? 'Present' : 'Absent',
        a.choiceSet === 'none' ? 'n/a' : v ? opts[v.choice] : 'No vote', v ? v.remarks : '', v ? v.at : '']);
    }
  });
  return '﻿' + rows.map(r => r.map(csvCell).join(',')).join('\r\n');
}

/* ---------- routes ---------- */

async function api(req, res, pathname) {
  const method = req.method;
  const ip = req.socket.remoteAddress;

  if (pathname === '/api/login' && method === 'POST') {
    if (throttled(ip)) return fail(res, 429, 'Too many attempts. Try again in a few minutes.');
    const body = await readBody(req);
    const u = db.users[clean(body.username, 40).toLowerCase()];
    if (!u || !checkPassword(String(body.password || ''), u.pass)) { noteFailure(ip); return fail(res, 401, 'Wrong username or password.'); }
    loginAttempts.delete(ip);
    const token = crypto.randomBytes(24).toString('hex');
    sessions.set(token, { username: u.username, expires: Date.now() + SESSION_HOURS * 3600e3 });
    return send(res, 200, { ok: true }, { 'Set-Cookie': `ocm=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${SESSION_HOURS * 3600}` });
  }

  if (pathname === '/api/public/meeting' && method === 'GET') {
    const m = db.meeting;
    return send(res, 200, { title: m.title, event: m.event, date: m.date, venue: m.venue, countries: db.countries.map(c => c.code) });
  }

  const user = currentUser(req);
  if (!user) return fail(res, 401, 'Please sign in.');

  if (pathname === '/api/logout' && method === 'POST') {
    sessions.delete(parseCookies(req).ocm);
    return send(res, 200, { ok: true }, { 'Set-Cookie': 'ocm=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0' });
  }
  if (pathname === '/api/state' && method === 'GET') return send(res, 200, stateFor(user));
  if (pathname === '/api/events' && method === 'GET') {
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
    res.write(`retry: 3000\nevent: update\ndata: ${version}\n\n`);
    clients.add(res);
    req.on('close', () => clients.delete(res));
    return;
  }
  if (pathname === '/api/password' && method === 'POST') {
    const body = await readBody(req);
    if (!checkPassword(String(body.current || ''), user.pass)) return fail(res, 400, 'Current password is wrong.');
    const pw = String(body.next || '');
    if (pw.length < 8) return fail(res, 400, 'Use at least 8 characters.');
    user.pass = hashPassword(pw);
    changed(user.username, 'changed own password');
    return send(res, 200, { ok: true });
  }

  /* delegate actions */
  if (pathname === '/api/attendance/checkin' && method === 'POST') {
    if (!user.country) return fail(res, 403, 'Only country accounts check in.');
    if (!db.meeting.attendanceOpen) return fail(res, 409, 'Attendance is not open.');
    const body = await readBody(req);
    const delegate = clean(body.delegate, 80);
    if (!delegate) return fail(res, 400, 'Enter the name of the representative attending.');
    const c = db.countries.find(x => x.code === user.country);
    Object.assign(c, { present: true, delegate, checkedInAt: new Date().toISOString(), markedBy: 'self' });
    changed(user.username, `checked in (${delegate})`);
    return send(res, 200, { ok: true });
  }

  let m = pathname.match(/^\/api\/agenda\/([a-f0-9]+)\/vote$/);
  if (m && method === 'POST') {
    if (!user.country) return fail(res, 403, 'Only country accounts vote.');
    const item = db.agenda.find(a => a.id === m[1]);
    if (!item) return fail(res, 404, 'Agenda item not found.');
    if (item.choiceSet === 'none') return fail(res, 409, 'This item is for information only.');
    if (item.status !== 'open') return fail(res, 409, 'Voting on this item is not open.');
    const c = db.countries.find(x => x.code === user.country);
    if (!c.present) return fail(res, 409, 'Check in for attendance before voting.');
    const body = await readBody(req);
    if (!['yes', 'abstain', 'no'].includes(body.choice)) return fail(res, 400, 'Choose one option.');
    const first = !item.votes[user.country];
    if (!first && !db.meeting.settings.allowChange) return fail(res, 409, 'Your vote is already recorded. Changes are not allowed for this meeting.');
    let remarks = item.remarksRule === 'off' ? '' : clean(body.remarks, 1000);
    if (item.remarksRule === 'required_dissent' && body.choice !== 'yes' && !remarks) return fail(res, 400, 'Please give a reason in the remarks.');
    item.votes[user.country] = { choice: body.choice, remarks, at: new Date().toISOString(), by: c.delegate || user.display };
    changed(user.username, `${first ? 'voted' : 'changed vote'} on item ${db.agenda.indexOf(item) + 1}`);
    return send(res, 200, { ok: true });
  }

  /* secretariat actions */
  if (!pathname.startsWith('/api/admin/')) return fail(res, 404, 'Not found');
  if (user.role !== 'admin') return fail(res, 403, 'Secretariat only.');
  const sub = pathname.slice('/api/admin'.length);

  if (sub === '/export.csv' && method === 'GET') {
    return send(res, 200, exportCsv(), { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="ocm-votes.csv"' });
  }
  if (sub === '/log' && method === 'GET') return send(res, 200, db.log.slice(-300).reverse());
  if ((m = sub.match(/^\/preview\/([A-Z]{2})$/)) && method === 'GET') {
    const u = Object.values(db.users).find(x => x.country === m[1]);
    if (!u) return fail(res, 404, 'Country not found.');
    return send(res, 200, stateFor(u));
  }
  if (sub === '/users' && method === 'GET') {
    return send(res, 200, Object.values(db.users).map(u => ({ username: u.username, role: u.role, country: u.country, display: u.display })));
  }

  if (method !== 'POST' && method !== 'PUT' && method !== 'DELETE') return fail(res, 405, 'Method not allowed');
  const body = method === 'DELETE' ? {} : await readBody(req);

  if (sub === '/meeting') {
    for (const k of ['title', 'event', 'date', 'venue']) if (k in body) db.meeting[k] = clean(body[k], 160);
    if ('attendanceOpen' in body) db.meeting.attendanceOpen = !!body.attendanceOpen;
    if ('notice' in body) db.meeting.notice = clean(body.notice, 300);
    if (body.settings && typeof body.settings === 'object') {
      const st = db.meeting.settings, b = body.settings;
      for (const k of ['showAgenda', 'showBreakdown', 'showProgress', 'allowChange']) if (k in b) st[k] = !!b[k];
      if (['closed', 'decided', 'hidden'].includes(b.results)) st.results = b.results;
    }
    changed(user.username, 'updated meeting settings');
    return send(res, 200, { ok: true });
  }
  if ((m = sub.match(/^\/attendance\/([A-Z]{2})$/))) {
    const c = db.countries.find(x => x.code === m[1]);
    if (!c) return fail(res, 404, 'Country not found.');
    c.present = !!body.present;
    if ('delegate' in body) c.delegate = clean(body.delegate, 80);
    c.checkedInAt = c.present ? (c.checkedInAt || new Date().toISOString()) : null;
    c.markedBy = c.present ? 'secretariat' : null;
    changed(user.username, `marked ${c.code} ${c.present ? 'present' : 'absent'}`);
    return send(res, 200, { ok: true });
  }
  if (sub === '/attendance/reset') {
    for (const c of db.countries) Object.assign(c, { present: false, checkedInAt: null, markedBy: null });
    changed(user.username, 'reset attendance');
    return send(res, 200, { ok: true });
  }
  if (sub === '/agenda' && method === 'POST') {
    const title = clean(body.title, 200);
    if (!title) return fail(res, 400, 'Enter a title.');
    db.agenda.push({ id: newId(), title, description: clean(body.description, 2000), choiceSet: CHOICE_SETS[body.choiceSet] ? body.choiceSet : 'approve', remarksRule: REMARKS_RULES.includes(body.remarksRule) ? body.remarksRule : 'optional', labels: cleanLabels(body.labels), status: 'pending', openedAt: null, closedAt: null, decision: '', votes: {} });
    changed(user.username, `added agenda item "${title}"`);
    return send(res, 200, { ok: true });
  }
  if ((m = sub.match(/^\/agenda\/([a-f0-9]+)(\/[a-z]+)?$/))) {
    const idx = db.agenda.findIndex(a => a.id === m[1]);
    if (idx < 0) return fail(res, 404, 'Agenda item not found.');
    const item = db.agenda[idx];
    const action = m[2] || '';
    if (action === '' && method === 'PUT') {
      if ('title' in body) { const t = clean(body.title, 200); if (!t) return fail(res, 400, 'Enter a title.'); item.title = t; }
      if ('description' in body) item.description = clean(body.description, 2000);
      if ('choiceSet' in body && CHOICE_SETS[body.choiceSet]) {
        if (Object.keys(item.votes).length && body.choiceSet !== item.choiceSet) return fail(res, 409, 'Votes have been cast; the choices can no longer change.');
        item.choiceSet = body.choiceSet;
      }
      if (REMARKS_RULES.includes(body.remarksRule)) item.remarksRule = body.remarksRule;
      if ('labels' in body) {
        const next = cleanLabels(body.labels);
        if (Object.keys(item.votes).length && JSON.stringify(next) !== JSON.stringify(item.labels || null)) return fail(res, 409, 'Votes have been cast; the choices can no longer change.');
        item.labels = next;
      }
      changed(user.username, `edited item ${idx + 1}`);
      return send(res, 200, { ok: true });
    }
    if (action === '' && method === 'DELETE') {
      if (Object.keys(item.votes).length) return fail(res, 409, 'Votes have been cast on this item; it cannot be deleted.');
      db.agenda.splice(idx, 1);
      changed(user.username, `deleted item "${item.title}"`);
      return send(res, 200, { ok: true });
    }
    if (action === '/move') {
      const to = idx + (body.dir === 'up' ? -1 : 1);
      if (to < 0 || to >= db.agenda.length) return send(res, 200, { ok: true });
      [db.agenda[idx], db.agenda[to]] = [db.agenda[to], db.agenda[idx]];
      changed(user.username, `moved "${item.title}" ${body.dir}`);
      return send(res, 200, { ok: true });
    }
    if (action === '/status') {
      const s = body.status;
      if (!['pending', 'open', 'closed'].includes(s)) return fail(res, 400, 'Unknown status.');
      if (s === 'open') {
        if (item.choiceSet !== 'none') for (const a of db.agenda) if (a !== item && a.status === 'open') { a.status = 'closed'; a.closedAt = new Date().toISOString(); }
        item.openedAt = new Date().toISOString(); item.closedAt = null;
      }
      if (s === 'closed') item.closedAt = new Date().toISOString();
      if (s === 'pending') { item.openedAt = null; item.closedAt = null; }
      item.status = s;
      changed(user.username, `set item ${idx + 1} to ${s}`);
      return send(res, 200, { ok: true });
    }
    if (action === '/decision') {
      if (!DECISIONS.includes(body.decision)) return fail(res, 400, 'Unknown decision.');
      item.decision = body.decision;
      changed(user.username, `recorded decision on item ${idx + 1}: ${body.decision || 'cleared'}`);
      return send(res, 200, { ok: true });
    }
  }
  if (sub === '/countries' && method === 'POST') {
    const code = clean(body.code, 3).toUpperCase(), name = clean(body.name, 80);
    if (!/^[A-Z]{2}$/.test(code)) return fail(res, 400, 'Use a two-letter country code, e.g. PH.');
    if (!name) return fail(res, 400, 'Enter the country name.');
    if (db.countries.some(c => c.code === code) || db.users[code.toLowerCase()]) return fail(res, 409, `${code} already exists.`);
    db.countries.push({ code, name, present: false, delegate: '', checkedInAt: null, markedBy: null });
    db.countries.sort((a, b) => a.name.localeCompare(b.name));
    const pw = randomPassword();
    db.users[code.toLowerCase()] = { username: code.toLowerCase(), role: 'delegate', country: code, display: `${name} representative`, pass: hashPassword(pw) };
    changed(user.username, `added country ${code}`);
    return send(res, 200, { username: code.toLowerCase(), password: pw });
  }
  if ((m = sub.match(/^\/countries\/([A-Z]{2})$/))) {
    const c = db.countries.find(x => x.code === m[1]);
    if (!c) return fail(res, 404, 'Country not found.');
    const u = db.users[c.code.toLowerCase()];
    if (method === 'PUT') {
      const name = clean(body.name, 80);
      if (!name) return fail(res, 400, 'Enter the country name.');
      c.name = name;
      if (u) u.display = `${name} representative`;
      changed(user.username, `renamed ${c.code} to ${name}`);
      return send(res, 200, { ok: true });
    }
    if (method === 'DELETE') {
      if (db.agenda.some(a => a.votes[c.code])) return fail(res, 409, `${c.name} has voted; it cannot be removed.`);
      db.countries = db.countries.filter(x => x !== c);
      if (u) { delete db.users[u.username]; for (const [t, s] of sessions) if (s.username === u.username) sessions.delete(t); }
      changed(user.username, `removed country ${c.code}`);
      return send(res, 200, { ok: true });
    }
  }
  if ((m = sub.match(/^\/users\/([a-z]+)\/reset$/))) {
    const u = db.users[m[1]];
    if (!u) return fail(res, 404, 'Account not found.');
    const pw = randomPassword();
    u.pass = hashPassword(pw);
    for (const [t, s] of sessions) if (s.username === u.username) sessions.delete(t);
    changed(user.username, `reset password of ${u.username}`);
    return send(res, 200, { password: pw });
  }
  return fail(res, 404, 'Not found');
}

/* ---------- start ---------- */

if (process.argv.includes('--seed')) {
  if (fs.existsSync(DB_FILE) && !process.argv.includes('--force')) {
    console.error(`${DB_FILE} exists. Add --force to wipe it and create new accounts.`);
    process.exit(1);
  }
  seed();
  process.exit(0);
}

load();
const server = http.createServer(async (req, res) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'same-origin');
  res.setHeader('X-Frame-Options', 'DENY');
  const { pathname } = new URL(req.url, 'http://x');
  try {
    if (pathname.startsWith('/api/')) {
      // State-changing calls must be JSON: a plain HTML form on another site cannot send that.
      if (req.method !== 'GET' && !String(req.headers['content-type'] || '').startsWith('application/json')) return fail(res, 415, 'Send JSON.');
      return await api(req, res, pathname);
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') return fail(res, 405, 'Method not allowed');
    serveStatic(req, res, pathname);
  } catch (e) {
    if (!res.headersSent) fail(res, 400, e.message === 'bad json' ? 'Bad request.' : 'Request failed.');
    else res.end();
  }
});
server.listen(PORT, () => console.log(`OCM voting app on http://localhost:${PORT}`));
process.on('SIGINT', () => { save(); process.exit(0); });
process.on('SIGTERM', () => { save(); process.exit(0); });
