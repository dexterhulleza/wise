'use strict';
/* Front end for the OC meeting attendance and voting app. Plain JS, no build step. */

const $app = document.getElementById('app');
let S = null;                  // state from the server
const ui = {
  drafts: {},                  // agendaId -> { choice, remarks, dirty }
  open: new Set(),             // expanded result panels
  connected: false,
  modal: null,                 // html string
  loginError: '',
  users: null,
};

const DECISION = { approved: 'Approved', not_approved: 'Not approved', deferred: 'Deferred', noted: 'Noted' };
const ICON = { yes: '✓', abstain: '–', no: '✕' };
const ORDER = ['yes', 'abstain', 'no'];

/* ---------- helpers ---------- */
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const time = iso => iso ? new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '';
const opts = item => S.choiceSets[item.choiceSet].options;
const country = code => S.countries.find(c => c.code === code);
const isAdmin = () => S && S.me.role === 'admin';
const pct = (n, d) => d ? Math.round((n / d) * 100) : 0;

async function api(path, body, method) {
  const res = await fetch(path, {
    method: method || (body === undefined ? 'GET' : 'POST'),
    headers: { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
    credentials: 'same-origin',
  });
  const ct = res.headers.get('content-type') || '';
  const data = ct.includes('json') ? await res.json() : await res.text();
  if (!res.ok) { const e = new Error((data && data.error) || 'Request failed'); e.status = res.status; throw e; }
  return data;
}

let toastTimer;
function toast(msg, bad) {
  document.querySelector('.toast')?.remove();
  const t = document.createElement('div');
  t.className = 'toast' + (bad ? ' bad' : '');
  t.textContent = msg;
  document.body.appendChild(t);
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.remove(), 2800);
}
async function act(fn, okMsg) {
  try { await fn(); if (okMsg) toast(okMsg); await refresh(); }
  catch (e) { if (e.status === 401) return showLogin(); toast(e.message, true); }
}

/* ---------- data flow ---------- */
let es = null, refreshing = null, again = false;
async function refresh() {
  if (refreshing) { again = true; return refreshing; }
  refreshing = (async () => {
    try { S = await api('/api/state'); render(); }
    catch (e) { if (e.status === 401) showLogin(); }
    finally { refreshing = null; if (again) { again = false; refresh(); } }
  })();
  return refreshing;
}
function connect() {
  if (es) es.close();
  es = new EventSource('/api/events');
  es.addEventListener('update', e => { ui.connected = true; if (!S || Number(e.data) !== S.version) refresh(); else setLive(); });
  es.onopen = () => { ui.connected = true; setLive(); };
  es.onerror = () => { ui.connected = false; setLive(); };
}
function setLive() {
  const el = document.querySelector('.live');
  if (!el) return;
  el.classList.toggle('off', !ui.connected);
  el.querySelector('span').textContent = ui.connected ? 'Live' : 'Reconnecting…';
}

/* ---------- render with focus preservation ---------- */
function render() {
  const a = document.activeElement;
  const keep = a && a.id ? { id: a.id, s: a.selectionStart, e: a.selectionEnd, y: window.scrollY } : { y: window.scrollY };
  const hash = location.hash.slice(1);
  if (isAdmin() && hash === 'display') $app.innerHTML = viewDisplay();
  else $app.innerHTML = header() + `<main class="wrap">${isAdmin() ? viewAdmin(hash) : viewDelegate()}</main>` + (ui.modal ? `<div class="modal-bg" data-act="close-modal"><div class="modal" role="dialog" aria-modal="true">${ui.modal}</div></div>` : '');
  if (keep.id) {
    const el = document.getElementById(keep.id);
    if (el) { el.focus({ preventScroll: true }); try { if (keep.s != null) el.setSelectionRange(keep.s, keep.e); } catch {} }
  }
  window.scrollTo(0, keep.y);
}

function header() {
  const me = S.me;
  const who = me.country ? `<span class="cc">${esc(me.country)}</span>` : '';
  return `<header class="top"><div class="top-in">
    <div class="mark">OCM<i></i></div>
    <div class="title"><b>${esc(S.meeting.title)}</b><span>${esc(S.meeting.event)}${S.meeting.venue ? ' · ' + esc(S.meeting.venue) : ''}${S.meeting.date ? ' · ' + esc(S.meeting.date) : ''}</span></div>
    <div class="me">
      <span class="live ${ui.connected ? '' : 'off'}"><i></i><span>${ui.connected ? 'Live' : 'Reconnecting…'}</span></span>
      <div class="who">${esc(me.country ? country(me.country).name : 'Secretariat')}<small>${esc(me.username)}</small></div>
      ${who}
      <button class="btn-ghost-w" data-act="password" title="Change password" aria-label="Change password">🔑<span class="lbl-long"> Password</span></button>
      <button class="btn-ghost-w" data-act="logout">Sign out</button>
    </div></div></header>`;
}

function stats() {
  const m = S.meeting;
  const votable = S.agenda.filter(a => a.choiceSet !== 'none');
  const done = votable.filter(a => a.status === 'closed').length;
  const open = S.agenda.find(a => a.status === 'open');
  return `<section class="stats">
    <div class="stat"><div class="k">Attendance</div><div class="v">${m.present}<small> / ${m.total} present</small></div><div class="meter"><i style="width:${pct(m.present, m.total)}%"></i></div></div>
    <div class="stat"><div class="k">Quorum (${m.quorum})</div><div class="v">${m.quorumMet ? '<span style="color:var(--yes)">Met</span>' : '<span style="color:var(--warn)">Not yet</span>'}</div><div class="small muted">${m.attendanceOpen ? 'Attendance is open' : 'Attendance is closed'}</div></div>
    <div class="stat"><div class="k">Items decided</div><div class="v">${done}<small> / ${votable.length}</small></div><div class="meter"><i style="width:${pct(done, votable.length)}%"></i></div></div>
    <div class="stat"><div class="k">Now</div><div class="v" style="font-size:16px;line-height:1.35;margin-top:6px">${open ? `Item ${open.no}: ${esc(open.title)}` : '<span class="muted">No item open</span>'}</div></div>
  </section>`;
}

function statusChip(a) {
  if (a.status === 'open') return `<span class="chip open">${a.choiceSet === 'none' ? 'Under discussion' : 'Voting open'}</span>`;
  if (a.status === 'closed') return a.decision ? decisionChip(a.decision) : `<span class="chip closed">${a.choiceSet === 'none' ? 'Done' : 'Voting closed'}</span>`;
  return a.choiceSet === 'none' ? '<span class="chip info">For information</span>' : '<span class="chip">Upcoming</span>';
}
function decisionChip(d) {
  const cls = d === 'approved' ? 'yes' : d === 'not_approved' ? 'no' : d === 'deferred' ? 'warn' : 'info';
  return `<span class="chip ${cls}">${DECISION[d]}</span>`;
}

function tallyBars(a) {
  const t = a.tally, o = opts(a), max = Math.max(1, t.yes + t.abstain + t.no);
  return `<div class="tally">${ORDER.map(k => `<div class="bar ${k}"><span>${esc(o[k])}</span><div class="t"><i style="width:${pct(t[k], max)}%"></i></div><b>${t[k]}</b></div>`).join('')}</div>`;
}
function indicativeText(a) {
  const o = opts(a);
  return { for: `Majority ${o.yes.toLowerCase()} (of votes cast, abstentions excluded)`, against: `Majority ${o.no.toLowerCase()} (of votes cast, abstentions excluded)`, tied: 'Tied', none: 'No votes for or against' }[a.indicative];
}
function votesTable(a) {
  const o = opts(a);
  const rows = S.countries.map(c => {
    const v = a.votes[c.code];
    return `<tr><td><span class="cc">${c.code}</span></td><td>${esc(c.name)}${v ? `<div class="tiny muted">${esc(v.by)} · ${time(v.at)}</div>` : ''}</td>
      <td>${v ? `<span class="chip ${v.choice}">${ICON[v.choice]} ${esc(o[v.choice])}</span>` : `<span class="muted small">${c.present ? 'No vote' : 'Absent'}</span>`}</td>
      <td>${v && v.remarks ? `<span class="remark">“${esc(v.remarks)}”</span>` : '<span class="muted">—</span>'}</td></tr>`;
  }).join('');
  return `<div class="scroll-x"><table class="tbl"><thead><tr><th></th><th>Country</th><th>Vote</th><th>Remarks</th></tr></thead><tbody>${rows}</tbody></table></div>`;
}

/* ---------- delegate ---------- */
function viewDelegate() {
  const me = country(S.me.country);
  let checkin;
  if (me.present) {
    checkin = `<div class="voted-note"><span class="cc">${me.code}</span><div><b>Present</b> · ${esc(me.delegate || 'Representative')}${me.checkedInAt ? ` · checked in ${time(me.checkedInAt)}` : ''}${me.markedBy === 'secretariat' ? ' (by the Secretariat)' : ''}</div></div>`;
  } else if (S.meeting.attendanceOpen) {
    checkin = `<div class="card" style="border-color:#93c5fd">
      <div class="row" style="align-items:flex-start"><span class="cc lg">${me.code}</span><div style="flex:1;min-width:220px">
        <h2>Confirm your attendance</h2><p class="muted small" style="margin:4px 0 12px">Roll call for ${esc(me.name)}. You must be present to vote on agenda items.</p>
        <form data-form="checkin" class="row" style="align-items:flex-end">
          <div style="flex:1;min-width:200px"><label class="f" for="delegate">Name of representative attending</label><input class="input" id="delegate" name="delegate" autocomplete="name" value="${esc(me.delegate)}" placeholder="e.g. Ms. Siti Rahman" required></div>
          <button class="btn primary lg" type="submit">✓ I am present</button>
        </form></div></div></div>`;
  } else {
    checkin = `<div class="notice blue"><b>ⓘ</b><div><b>Attendance has not opened yet.</b> The Secretariat opens the roll call at the start of the meeting; this page updates by itself.</div></div>`;
  }
  const items = S.agenda.map(a => delegateItem(a, me)).join('');
  return `${stats()}<div class="stack">${checkin}<section><div class="row" style="margin:6px 0 10px"><h2 style="font-size:18px">Agenda</h2><span class="muted small">${S.agenda.length} items</span></div>${items || '<p class="muted">No agenda items yet.</p>'}</section></div>`;
}

function delegateItem(a, me) {
  let body = '';
  if (a.status === 'open' && a.choiceSet !== 'none') {
    if (!me.present) body = `<div class="notice">Confirm your attendance above before voting on this item.</div>`;
    else body = voteForm(a);
  } else if (a.status === 'open') {
    body = `<div class="notice blue">This item is being discussed now. No vote is needed.</div>`;
  } else if (a.status === 'closed' && a.choiceSet !== 'none') {
    const o = opts(a), mine = a.myVote;
    const isOpen = ui.open.has(a.id);
    body = `<div class="grid2"><div>${tallyBars(a)}<div class="tiny muted" style="margin-top:8px">${indicativeText(a)} · ${a.voted} of ${S.countries.length} voted</div></div>
      <div class="small"><div><span class="muted">Your vote:</span> ${mine ? `<span class="chip ${mine.choice}">${ICON[mine.choice]} ${esc(o[mine.choice])}</span>` : '<span class="muted">none</span>'}</div>
      ${mine && mine.remarks ? `<div class="remark" style="margin-top:6px">“${esc(mine.remarks)}”</div>` : ''}
      <div style="margin-top:6px"><span class="muted">Decision:</span> ${a.decision ? decisionChip(a.decision) : '<span class="muted">to be announced by the Chair</span>'}</div></div></div>
      <button class="btn sm" style="margin-top:12px" data-act="toggle" data-id="${a.id}">${isOpen ? 'Hide' : 'Show'} country votes and remarks</button>
      ${isOpen ? `<div style="margin-top:12px">${votesTable(a)}</div>` : ''}`;
  }
  return `<article class="item ${a.status === 'open' ? 'is-open' : ''}" id="item-${a.id}">
    <div class="item-h"><div class="num">${a.no}</div><div style="flex:1;min-width:0"><div class="row"><h3 style="flex:1;min-width:180px">${esc(a.title)}</h3>${statusChip(a)}</div>${a.description ? `<p>${esc(a.description)}</p>` : ''}</div></div>
    ${body ? `<div class="item-b">${body}</div>` : ''}</article>`;
}

function voteForm(a) {
  const o = opts(a), mine = a.myVote;
  const d = ui.drafts[a.id] || (ui.drafts[a.id] = { choice: mine ? mine.choice : '', remarks: mine ? mine.remarks : '', dirty: false });
  if (!d.dirty && mine) { d.choice = mine.choice; d.remarks = mine.remarks; }
  const changed = mine && (d.choice !== mine.choice || d.remarks !== mine.remarks);
  return `${mine ? `<div class="voted-note">✓ <div>Vote recorded: <b>${esc(o[mine.choice])}</b> at ${time(mine.at)}. You can change it until voting closes.</div></div>` : ''}
    <div class="choices" role="radiogroup" aria-label="Your vote">
      ${ORDER.map(k => `<button type="button" role="radio" aria-checked="${d.choice === k}" class="choice ${k} ${d.choice === k ? 'sel' : ''}" data-act="choose" data-id="${a.id}" data-choice="${k}"><span class="ic">${ICON[k]}</span>${esc(o[k])}</button>`).join('')}
    </div>
    <label class="f" for="rem-${a.id}" style="margin-top:14px">Remarks <span class="muted" style="font-weight:400">(optional)</span></label>
    <textarea id="rem-${a.id}" data-draft="${a.id}" maxlength="1000" placeholder="Add a remark, condition or reservation for the record">${esc(d.remarks)}</textarea>
    <div class="row" style="margin-top:12px"><span class="tiny muted">${a.voted} of ${S.meeting.present} present have voted</span><span class="spacer"></span>
      <button class="btn primary" data-act="vote" data-id="${a.id}" ${!d.choice || (mine && !changed) ? 'disabled' : ''}>${mine ? 'Update vote' : 'Submit vote'}</button></div>`;
}

/* ---------- secretariat ---------- */
const TABS = [['attendance', 'Attendance'], ['agenda', 'Agenda & voting'], ['results', 'Results'], ['accounts', 'Accounts']];
function viewAdmin(hash) {
  const tab = TABS.some(t => t[0] === hash) ? hash : 'attendance';
  const counts = { attendance: `${S.meeting.present}/${S.meeting.total}`, agenda: S.agenda.length };
  return `${stats()}<nav class="tabs">${TABS.map(([k, l]) => `<button class="${k === tab ? 'on' : ''}" data-act="tab" data-tab="${k}">${l}${counts[k] != null ? `<span class="count">${counts[k]}</span>` : ''}</button>`).join('')}
    <span class="spacer"></span><button data-act="display">Projector view ↗</button></nav>
    ${{ attendance: adminAttendance, agenda: adminAgenda, results: adminResults, accounts: adminAccounts }[tab]()}`;
}

function adminAttendance() {
  const m = S.meeting;
  const cards = S.countries.map(c => `<div class="ccard ${c.present ? 'present' : ''}">
      <span class="cc lg">${c.code}</span>
      <div style="flex:1;min-width:0"><div class="nm">${esc(c.name)}</div>
        <div class="st"><span class="dot"></span>${c.present ? `Present · ${time(c.checkedInAt)}` : 'Not checked in'}</div>
        ${c.delegate ? `<div class="tiny muted" style="margin-top:2px">${esc(c.delegate)}${c.markedBy === 'secretariat' ? ' · marked by Secretariat' : ''}</div>` : ''}
        <div class="row" style="margin-top:10px;gap:6px">${c.present
          ? `<button class="btn sm" data-act="mark" data-code="${c.code}" data-present="0">Mark absent</button>`
          : `<button class="btn sm green" data-act="mark" data-code="${c.code}" data-present="1">Mark present</button>`}
          <button class="btn sm" data-act="edit-delegate" data-code="${c.code}">Name</button></div>
      </div></div>`).join('');
  return `<div class="card"><div class="row">
      <label class="switch"><input type="checkbox" data-act="attendance-toggle" ${m.attendanceOpen ? 'checked' : ''}><i></i>${m.attendanceOpen ? 'Roll call open: representatives can check in' : 'Roll call closed'}</label>
      <span class="spacer"></span>
      <span class="chip ${m.quorumMet ? 'yes' : 'warn'}">${m.quorumMet ? 'Quorum met' : `Quorum needs ${m.quorum}`}</span>
      <button class="btn sm red" data-act="reset-attendance">Reset attendance</button></div>
      <p class="small muted" style="margin:10px 0 0">Open the roll call at the start of the meeting. Each representative confirms attendance from their own account; you can also mark a country present or absent here. Only countries marked present can vote.</p></div>
    <div class="cgrid" style="margin-top:14px">${cards}</div>`;
}

function adminAgenda() {
  const items = S.agenda.map((a, i) => {
    const votable = a.choiceSet !== 'none';
    let ctl = '';
    if (a.status === 'pending') ctl = `<button class="btn sm green" data-act="status" data-id="${a.id}" data-status="open">${votable ? '▶ Open voting' : '▶ Start item'}</button>`;
    if (a.status === 'open') ctl = `<button class="btn sm primary" data-act="status" data-id="${a.id}" data-status="closed">■ ${votable ? 'Close voting' : 'Mark done'}</button>`;
    if (a.status === 'closed') ctl = `<button class="btn sm" data-act="status" data-id="${a.id}" data-status="open">Reopen</button>`;
    ctl += `<button class="icon-btn" title="Move up" data-act="move" data-id="${a.id}" data-dir="up" ${i === 0 ? 'disabled' : ''}>↑</button>
      <button class="icon-btn" title="Move down" data-act="move" data-id="${a.id}" data-dir="down" ${i === S.agenda.length - 1 ? 'disabled' : ''}>↓</button>
      <button class="icon-btn" title="Edit" data-act="edit-item" data-id="${a.id}">✎</button>
      ${a.voted ? '' : `<button class="icon-btn" title="Delete" data-act="delete-item" data-id="${a.id}">🗑</button>`}
      ${a.status !== 'pending' && !a.voted ? `<button class="btn sm" data-act="status" data-id="${a.id}" data-status="pending">Reset</button>` : ''}`;
    let live = '';
    if (votable && a.status !== 'pending') {
      const o = opts(a);
      const chips = S.countries.map(c => {
        const v = a.votes[c.code];
        const cls = v ? v.choice : c.present ? '' : 'out';
        return `<span class="${cls}" title="${esc(c.name)}${v ? ': ' + esc(o[v.choice]) : c.present ? ': not yet voted' : ': absent'}">${c.code}${v ? ' ' + ICON[v.choice] : ''}</span>`;
      }).join('');
      const remarks = Object.entries(a.votes).filter(([, v]) => v.remarks);
      live = `<div class="grid2" style="margin-top:14px">
          <div>${tallyBars(a)}<div class="tiny muted" style="margin-top:8px">${a.voted} of ${S.meeting.present} present voted · ${indicativeText(a)}</div><div class="voters">${chips}</div></div>
          <div>${a.status === 'closed' ? `<label class="f" for="dec-${a.id}">Decision of the Committee</label>
            <select id="dec-${a.id}" data-act="decision" data-id="${a.id}"><option value="">— Record the decision —</option>${Object.entries(DECISION).map(([k, l]) => `<option value="${k}" ${a.decision === k ? 'selected' : ''}>${l}</option>`).join('')}</select>` : '<div class="notice blue small">Votes appear here as they arrive. Close voting to record the decision.</div>'}
          ${remarks.length ? `<div style="margin-top:12px"><div class="f">Remarks (${remarks.length})</div>${remarks.map(([code, v]) => `<div class="small" style="margin-top:6px"><span class="cc">${code}</span> <span class="remark">“${esc(v.remarks)}”</span></div>`).join('')}</div>` : ''}</div></div>`;
    }
    return `<div class="card ${a.status === 'open' ? 'is-open' : ''}" style="${a.status === 'open' ? 'border-color:#86efac;box-shadow:0 0 0 3px rgba(34,197,94,.12)' : ''}">
      <div class="aitem"><div class="num" style="${a.status === 'open' ? 'background:#16a34a;color:#fff' : ''}">${a.no}</div>
        <div style="min-width:0"><div class="row"><h3 style="font-size:16px">${esc(a.title)}</h3>${statusChip(a)}</div>
          <div class="small muted" style="margin-top:3px">${esc(a.description)}</div>
          <div class="tiny muted" style="margin-top:4px">Choices: ${esc(S.choiceSets[a.choiceSet].label)}${a.openedAt ? ` · opened ${time(a.openedAt)}` : ''}${a.closedAt ? ` · closed ${time(a.closedAt)}` : ''}</div></div>
        <div class="ctl">${ctl}</div></div>${live}</div>`;
  }).join('');
  return `<div class="row" style="margin-bottom:12px"><p class="small muted" style="margin:0;flex:1;min-width:240px">Open one item at a time. Opening an item closes any other item that is open for voting. Representatives can change their vote until you close it.</p>
    <button class="btn primary" data-act="add-item">＋ Add agenda item</button></div>${items}`;
}

function adminResults() {
  const rows = S.agenda.filter(a => a.choiceSet !== 'none').map(a => {
    const t = a.tally, sum = t.yes + t.abstain + t.no, o = opts(a), isOpen = ui.open.has(a.id);
    return `<tr><td><b>${a.no}</b></td><td><b>${esc(a.title)}</b><div class="tiny muted">${esc(o.yes)} / ${esc(o.abstain)} / ${esc(o.no)}</div></td><td>${statusChip(a)}</td>
      <td style="color:var(--yes);font-weight:700">${t.yes}</td><td style="color:var(--abs);font-weight:700">${t.abstain}</td><td style="color:var(--no);font-weight:700">${t.no}</td>
      <td><div class="stackbar"><i class="y" style="width:${pct(t.yes, sum)}%"></i><i class="a" style="width:${pct(t.abstain, sum)}%"></i><i class="n" style="width:${pct(t.no, sum)}%"></i></div></td>
      <td><button class="btn sm" data-act="toggle" data-id="${a.id}">${isOpen ? 'Hide' : 'Details'}</button></td></tr>
      ${isOpen ? `<tr><td></td><td colspan="7" style="background:#fbfcfe">${votesTable(a)}</td></tr>` : ''}`;
  }).join('');
  return `<div class="card"><div class="row" style="margin-bottom:10px"><h2>Voting results</h2><span class="spacer"></span>
      <a class="btn sm" href="/api/admin/export.csv">⬇ Export CSV</a><button class="btn sm" data-act="print">Print</button></div>
    <div class="scroll-x"><table class="tbl"><thead><tr><th>#</th><th>Agenda item</th><th>Status</th><th>For</th><th>Abst.</th><th>Against</th><th style="min-width:130px">Split</th><th></th></tr></thead><tbody>${rows}</tbody></table></div></div>`;
}

function adminAccounts() {
  if (!ui.users) { api('/api/admin/users').then(u => { ui.users = u; render(); }).catch(() => {}); return '<div class="card muted">Loading accounts…</div>'; }
  return `<div class="card"><h2>Accounts</h2><p class="small muted" style="margin:4px 0 12px">One account per country representative. Resetting a password signs that account out and shows a new password once; pass it to the representative privately.</p>
    <div class="scroll-x"><table class="tbl"><thead><tr><th>Username</th><th>Account</th><th>Role</th><th></th></tr></thead><tbody>
    ${ui.users.map(u => `<tr><td><code>${esc(u.username)}</code></td><td>${u.country ? `<span class="cc">${u.country}</span> ` : ''}${esc(u.display)}</td><td>${u.role === 'admin' ? 'Secretariat' : 'Country representative'}</td>
      <td style="text-align:right"><button class="btn sm" data-act="reset-pw" data-user="${esc(u.username)}">Reset password</button></td></tr>`).join('')}
    </tbody></table></div></div>`;
}

/* ---------- projector ---------- */
function viewDisplay() {
  const votable = S.agenda.filter(a => a.choiceSet !== 'none');
  const a = S.agenda.find(x => x.status === 'open') || [...votable].reverse().find(x => x.status === 'closed');
  const m = S.meeting;
  const head = `<div class="hd"><div class="mark">OCM<i></i></div><div><div class="sub">${esc(m.event)}</div><div style="font-size:22px;font-weight:700">${esc(m.title)}</div></div>
    <span class="spacer"></span><div style="text-align:right"><div style="font-size:34px;font-weight:800">${m.present}/${m.total}</div><div class="sub" style="font-size:15px">present · quorum ${m.quorumMet ? 'met' : 'not met'}</div></div>
    <button class="btn-ghost-w" data-act="tab" data-tab="agenda" style="margin-left:14px">Exit</button></div>`;
  if (!a) {
    const grid = S.countries.map(c => `<div class="vg ${c.present ? 'done' : 'absent'}"><span>${c.code}</span><span style="font-size:13px;font-weight:600">${c.present ? 'Present' : '—'}</span></div>`).join('');
    return `<div class="display">${head}<div><div class="sub">Roll call</div><h1>${m.attendanceOpen ? 'Representatives, please confirm your attendance' : 'Waiting for the next agenda item'}</h1></div><div class="vgrid">${grid}</div></div>`;
  }
  if (a.choiceSet === 'none') return `<div class="display">${head}<div><div class="sub">Agenda item ${a.no}</div><h1>${esc(a.title)}</h1><p class="sub">${esc(a.description)}</p></div></div>`;
  const o = opts(a), closed = a.status === 'closed';
  const grid = S.countries.map(c => {
    const v = a.votes[c.code];
    const cls = !c.present && !v ? 'absent' : v ? (closed ? v.choice : 'done') : '';
    const label = v ? (closed ? ICON[v.choice] : '✓') : c.present ? '…' : '—';
    return `<div class="vg ${cls}" title="${esc(c.name)}"><span>${c.code}</span><span>${label}</span></div>`;
  }).join('');
  const boxes = closed
    ? `<div class="big">${ORDER.map(k => `<div class="box ${k}"><div class="n">${a.tally[k]}</div><div class="l">${esc(o[k])}</div></div>`).join('')}</div>
       ${a.decision ? `<div style="font-size:30px;font-weight:800">Decision: ${DECISION[a.decision]}</div>` : ''}`
    : `<div class="big"><div class="box" style="grid-column:span 3"><div class="n">${a.voted}<span style="font-size:40px;opacity:.6"> / ${m.present}</span></div><div class="l">votes received. Results are shown when voting closes.</div></div></div>`;
  return `<div class="display">${head}<div><div class="sub">Agenda item ${a.no} · ${closed ? 'Voting closed' : '<span style="color:#4ade80">● Voting open</span>'}</div><h1>${esc(a.title)}</h1></div>${boxes}<div class="vgrid">${grid}</div></div>`;
}

/* ---------- login ---------- */
function showLogin() {
  S = null;
  if (es) { es.close(); es = null; }
  $app.innerHTML = `<div class="login">
    <section class="hero"><div><div class="eyebrow">WorldSkills ASEAN Special Edition</div>
      <h1>1st Organizing Committee Meeting</h1>
      <p>Attendance and voting for country representatives. Sign in with the account issued to your delegation.</p></div>
      <div class="codes">${['BN', 'KH', 'ID', 'LA', 'MY', 'MM', 'PH', 'SG', 'TH', 'TL', 'VN'].map(c => `<span>${c}</span>`).join('')}</div></section>
    <section class="form"><form data-form="login" autocomplete="on">
      <h2>Sign in</h2><p class="muted small" style="margin:0 0 20px">Use your country code as the username, e.g. <code>ph</code>.</p>
      <label class="f" for="u">Username</label><input class="input" id="u" name="username" autocomplete="username" autocapitalize="none" required>
      <label class="f" for="p" style="margin-top:14px">Password</label><input class="input" id="p" name="password" type="password" autocomplete="current-password" required>
      <button class="btn primary lg block" style="margin-top:20px" type="submit">Sign in</button>
      ${ui.loginError ? `<div class="err">${esc(ui.loginError)}</div>` : ''}
      <p class="tiny muted" style="margin-top:24px">Lost your password? Ask the Meeting Secretariat to reset it.</p>
    </form></section></div>`;
}

/* ---------- modals ---------- */
function itemModal(a) {
  const cs = a ? a.choiceSet : 'approve';
  ui.modal = `<h2>${a ? 'Edit agenda item' : 'Add agenda item'}</h2><form data-form="item" data-id="${a ? a.id : ''}">
    <label class="f" for="it-title">Title</label><input class="input" id="it-title" name="title" value="${esc(a ? a.title : '')}" required maxlength="200">
    <label class="f" for="it-desc" style="margin-top:12px">Description / proposed resolution</label><textarea id="it-desc" name="description" maxlength="2000">${esc(a ? a.description : '')}</textarea>
    <label class="f" for="it-cs" style="margin-top:12px">Choices</label><select id="it-cs" name="choiceSet" ${a && a.voted ? 'disabled' : ''}>${Object.entries(S.choiceSets).map(([k, v]) => `<option value="${k}" ${cs === k ? 'selected' : ''}>${esc(v.label)}</option>`).join('')}</select>
    <div class="row" style="margin-top:18px;justify-content:flex-end"><button type="button" class="btn" data-act="close-modal">Cancel</button><button class="btn primary" type="submit">Save</button></div></form>`;
  render();
  document.getElementById('it-title')?.focus();
}

/* ---------- events ---------- */
document.addEventListener('click', e => {
  const t = e.target.closest('[data-act]');
  if (!t) return;
  const d = t.dataset;
  switch (d.act) {
    case 'close-modal': if (e.target === t) { ui.modal = null; render(); } break;
    case 'logout': api('/api/logout', {}).finally(() => { ui.users = null; showLogin(); }); break;
    case 'tab': location.hash = d.tab; break;
    case 'display': location.hash = 'display'; break;
    case 'print': window.print(); break;
    case 'toggle': ui.open.has(d.id) ? ui.open.delete(d.id) : ui.open.add(d.id); render(); break;
    case 'choose': {
      const dr = ui.drafts[d.id]; dr.choice = d.choice; dr.dirty = true; render(); break;
    }
    case 'vote': {
      const dr = ui.drafts[d.id];
      act(async () => { await api(`/api/agenda/${d.id}/vote`, { choice: dr.choice, remarks: dr.remarks }); dr.dirty = false; }, 'Vote recorded');
      break;
    }
    case 'mark': act(() => api(`/api/admin/attendance/${d.code}`, { present: d.present === '1' })); break;
    case 'edit-delegate': {
      const c = country(d.code);
      ui.modal = `<h2>Representative for ${esc(c.name)}</h2><form data-form="delegate" data-code="${c.code}"><label class="f" for="dl">Name</label><input class="input" id="dl" name="delegate" value="${esc(c.delegate)}" maxlength="80">
        <div class="row" style="margin-top:18px;justify-content:flex-end"><button type="button" class="btn" data-act="close-modal">Cancel</button><button class="btn primary" type="submit">Save</button></div></form>`;
      render(); document.getElementById('dl')?.focus(); break;
    }
    case 'reset-attendance': if (confirm('Mark every country absent?')) act(() => api('/api/admin/attendance/reset', {}), 'Attendance reset'); break;
    case 'status': {
      const a = S.agenda.find(x => x.id === d.id);
      if (d.status === 'closed' && a.choiceSet !== 'none' && a.voted < S.meeting.present && !confirm(`${S.meeting.present - a.voted} present countries have not voted. Close voting anyway?`)) break;
      act(() => api(`/api/admin/agenda/${d.id}/status`, { status: d.status }));
      break;
    }
    case 'move': act(() => api(`/api/admin/agenda/${d.id}/move`, { dir: d.dir })); break;
    case 'add-item': itemModal(null); break;
    case 'edit-item': itemModal(S.agenda.find(x => x.id === d.id)); break;
    case 'delete-item': if (confirm('Delete this agenda item?')) act(() => api(`/api/admin/agenda/${d.id}`, undefined, 'DELETE'), 'Item deleted'); break;
    case 'reset-pw':
      if (!confirm(`Create a new password for ${d.user}? The old one stops working.`)) break;
      api(`/api/admin/users/${d.user}/reset`, {}).then(r => {
        ui.modal = `<h2>New password for <code>${esc(d.user)}</code></h2><p class="muted small">Shown once. Pass it to the representative privately.</p>
          <div style="font:700 26px ui-monospace,monospace;background:var(--soft);padding:14px;border-radius:10px;text-align:center;letter-spacing:1px">${esc(r.password)}</div>
          <div class="row" style="margin-top:18px;justify-content:flex-end"><button class="btn primary" data-act="close-modal">Done</button></div>`;
        render();
      }).catch(err => toast(err.message, true));
      break;
    case 'password':
      ui.modal = `<h2>Change password</h2><form data-form="password"><label class="f" for="pw0">Current password</label><input class="input" id="pw0" name="current" type="password" autocomplete="current-password" required>
        <label class="f" for="pw1" style="margin-top:12px">New password (8+ characters)</label><input class="input" id="pw1" name="next" type="password" autocomplete="new-password" minlength="8" required>
        <div class="row" style="margin-top:18px;justify-content:flex-end"><button type="button" class="btn" data-act="close-modal">Cancel</button><button class="btn primary" type="submit">Change</button></div></form>`;
      render(); document.getElementById('pw0')?.focus(); break;
  }
});

document.addEventListener('change', e => {
  const t = e.target;
  if (t.dataset.act === 'attendance-toggle') act(() => api('/api/admin/meeting', { attendanceOpen: t.checked }), t.checked ? 'Roll call opened' : 'Roll call closed');
  if (t.dataset.act === 'decision') act(() => api(`/api/admin/agenda/${t.dataset.id}/decision`, { decision: t.value }), 'Decision recorded');
});

document.addEventListener('input', e => {
  const id = e.target.dataset.draft;
  if (!id) return;
  const dr = ui.drafts[id]; dr.remarks = e.target.value; dr.dirty = true;
  const a = S.agenda.find(x => x.id === id);
  const btn = document.querySelector(`[data-act="vote"][data-id="${id}"]`);
  if (btn) btn.disabled = !dr.choice || (a.myVote && dr.choice === a.myVote.choice && dr.remarks === a.myVote.remarks);
});

document.addEventListener('submit', async e => {
  const f = e.target.closest('form[data-form]');
  if (!f) return;
  e.preventDefault();
  const v = Object.fromEntries(new FormData(f));
  const kind = f.dataset.form;
  if (kind === 'login') {
    try { await api('/api/login', { username: v.username, password: v.password }); ui.loginError = ''; start(); }
    catch (err) { ui.loginError = err.message; showLogin(); document.getElementById('u').value = v.username; document.getElementById('p').focus(); }
    return;
  }
  if (kind === 'checkin') return act(() => api('/api/attendance/checkin', { delegate: v.delegate }), 'Attendance confirmed');
  const done = () => { ui.modal = null; };
  if (kind === 'item') {
    const id = f.dataset.id;
    return act(async () => { id ? await api(`/api/admin/agenda/${id}`, v, 'PUT') : await api('/api/admin/agenda', v); done(); }, 'Agenda saved');
  }
  if (kind === 'delegate') {
    const c = country(f.dataset.code);
    return act(async () => { await api(`/api/admin/attendance/${c.code}`, { present: c.present, delegate: v.delegate }); done(); }, 'Saved');
  }
  if (kind === 'password') return act(async () => { await api('/api/password', v); done(); }, 'Password changed');
});

document.addEventListener('keydown', e => { if (e.key === 'Escape' && ui.modal) { ui.modal = null; render(); } });
window.addEventListener('hashchange', () => S && render());

async function start() {
  try { S = await api('/api/state'); render(); connect(); }
  catch (e) { showLogin(); }
}
start();
