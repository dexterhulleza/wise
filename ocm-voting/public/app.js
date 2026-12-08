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
  editing: {},                 // agendaId -> true while a country changes its vote
  lastOpen: undefined,         // to alert a country when a new item opens
  previewCode: null,           // Secretariat preview: which country
  preview: null,               // Secretariat preview: that country's state
};

const DECISION = { approved: 'Approved', not_approved: 'Not approved', deferred: 'Deferred', noted: 'Noted' };
const ICON = { yes: '✓', abstain: '–', no: '✕' };
const ORDER = ['yes', 'abstain', 'no'];
const REMARKS = { optional: 'Optional', required_dissent: 'Required when abstaining or voting against', off: 'No remarks' };

/* ---------- helpers ---------- */
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const time = iso => iso ? new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '';
const opts = item => item.options;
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
    try {
      S = await api('/api/state');
      if (isAdmin() && location.hash === '#country') await loadPreview();
      alertIfNewItem();
      render();
    }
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
      <div class="who">${esc(me.country ? S.myCountry.name : 'Secretariat')}<small>${esc(me.username)}</small></div>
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

/* ---------- country (focus view) ----------
 * A country sees one thing at a time: the action in front of it now.
 * Which card shows depends on the meeting state and the Secretariat's
 * settings; the server has already removed anything they hide.
 */
function viewDelegate() {
  const me = S.myCountry, set = S.meeting.settings;
  const byId = id => S.agenda.find(a => a.id === id);
  const open = byId(S.focus.openId), last = byId(S.focus.lastClosedId);
  const n = S.meeting.agendaCount;

  let card;
  if (!me.present && S.meeting.attendanceOpen) card = cardCheckin(me);
  else if (open && open.choiceSet !== 'none' && !me.present) card = cardNotPresent(open);
  else if (open && open.choiceSet !== 'none') card = open.myVote && !ui.editing[open.id] ? cardVoted(open) : cardVote(open);
  else if (open) card = cardDiscuss(open);
  else if (last && last.choiceSet !== 'none' && (me.present || last.myVote)) card = cardResult(last);
  else if (me.present) card = cardWaiting();
  else card = cardWelcome();

  const step = open ? `Item ${open.no} of ${n}` : last ? `After item ${last.no} of ${n}` : `${n} agenda items`;
  const status = `<div class="statusline">
      <span class="cc">${me.code}</span><b>${esc(me.name)}</b>
      <span class="pill ${me.present ? 'ok' : ''}"><span class="dot ${me.present ? 'on' : ''}"></span>${me.present ? 'Present' : 'Not checked in'}</span>
      <span class="spacer"></span><span class="muted small">${step}</span>
      <span class="pill">${S.meeting.present}/${S.meeting.total} present${S.meeting.quorumMet ? ' · quorum' : ''}</span></div>`;

  const notice = S.meeting.notice ? `<div class="announce"><b>Notice from the Secretariat</b><span>${esc(S.meeting.notice)}</span></div>` : '';

  const extras = [];
  if (set.showAgenda) extras.push(drawer('agenda', `Meeting agenda`, S.agenda.length, S.agenda.map(a => `<li class="${a.status === 'open' ? 'now' : ''}"><span class="no">${a.no}</span><span class="t">${esc(a.title)}</span>${statusChip(a)}</li>`).join('')));
  const mine = S.agenda.filter(a => a.myVote);
  if (mine.length) extras.push(drawer('mine', 'My votes', mine.length, mine.map(a => `<li><span class="no">${a.no}</span><span class="t">${esc(a.title)}${a.myVote.remarks ? `<small class="remark">“${esc(a.myVote.remarks)}”</small>` : ''}</span><span class="chip ${a.myVote.choice}">${ICON[a.myVote.choice]} ${esc(opts(a)[a.myVote.choice])}</span></li>`).join('')));

  return `<div class="focus-wrap">${status}${notice}${card}${extras.length ? `<div class="drawers">${extras.join('')}</div>` : ''}</div>`;
}

function drawer(key, label, count, items) {
  const on = ui.open.has(key);
  return `<section class="drawer"><button class="drawer-h" data-act="toggle" data-id="${key}" aria-expanded="${on}"><span>${label}</span><span class="count">${count}</span><span class="spacer"></span><span class="chev">${on ? '▴' : '▾'}</span></button>${on ? `<ul class="mini">${items}</ul>` : ''}</section>`;
}

function focusHead(eyebrow, a, cls = '') {
  return `<div class="f-eyebrow ${cls}">${eyebrow}</div><h1 class="f-title">${a ? `<span class="f-no">${a.no}</span>${esc(a.title)}` : ''}</h1>`;
}

function cardCheckin(me) {
  return `<section class="focus"><div class="f-eyebrow live-dot">Roll call is open</div>
    <h1 class="f-title">Confirm your attendance</h1>
    <p class="muted">Confirm that ${esc(me.name)} is present. Only countries marked present can vote.</p>
    <form data-form="checkin" class="stack" style="margin-top:8px">
      <div><label class="f" for="delegate">Name of representative attending</label><input class="input lg" id="delegate" name="delegate" autocomplete="name" value="${esc(me.delegate)}" placeholder="Full name" required></div>
      <button class="btn primary lg block" type="submit">✓ I am present</button></form></section>`;
}

function cardNotPresent(a) {
  return `<section class="focus">${focusHead('Voting is open', a, 'live-dot')}
    <div class="notice" style="margin-top:14px">Your country is not marked present, so you cannot vote on this item. Please ask the Secretariat to mark you present.</div></section>`;
}

function remarksLabel(a, choice) {
  if (a.remarksRule === 'required_dissent') return choice && choice !== 'yes' ? 'Reason <span class="req">required</span>' : `Remarks <span class="muted" style="font-weight:400">(optional; required if you abstain or vote ${esc(opts(a).no.toLowerCase())})</span>`;
  return 'Remarks <span class="muted" style="font-weight:400">(optional)</span>';
}

function cardVote(a) {
  const o = opts(a), mine = a.myVote, set = S.meeting.settings;
  const d = ui.drafts[a.id] || (ui.drafts[a.id] = { choice: mine ? mine.choice : '', remarks: mine ? mine.remarks : '', dirty: false });
  const needReason = a.remarksRule === 'required_dissent' && d.choice && d.choice !== 'yes' && !d.remarks.trim();
  return `<section class="focus is-open">${focusHead(mine ? 'Change your vote' : 'Vote now', a, 'live-dot')}
    ${a.description ? `<div class="resolution"><div class="k">Proposal</div>${esc(a.description)}</div>` : ''}
    <div class="choices big" role="radiogroup" aria-label="Your vote">
      ${ORDER.map(k => `<button type="button" role="radio" aria-checked="${d.choice === k}" class="choice ${k} ${d.choice === k ? 'sel' : ''}" data-act="choose" data-id="${a.id}" data-choice="${k}"><span class="ic">${ICON[k]}</span>${esc(o[k])}</button>`).join('')}
    </div>
    ${a.remarksRule === 'off' ? '' : `<label class="f" for="rem-${a.id}" style="margin-top:16px">${remarksLabel(a, d.choice)}</label>
    <textarea id="rem-${a.id}" data-draft="${a.id}" maxlength="1000" placeholder="Condition, reservation or comment for the record">${esc(d.remarks)}</textarea>`}
    <button class="btn primary lg block" style="margin-top:16px" data-act="vote" data-id="${a.id}" ${!d.choice || needReason ? 'disabled' : ''}>${d.choice ? `Submit vote: ${esc(o[d.choice])}` : 'Choose an option'}</button>
    <div class="row small muted" style="margin-top:10px;justify-content:space-between">
      <span>${set.allowChange ? 'You can change your vote until voting closes.' : '<b style="color:var(--warn)">A vote cannot be changed once submitted.</b>'}</span>
      ${a.voted != null ? `<span>${a.voted} of ${S.meeting.present} have voted</span>` : ''}
      ${mine ? `<button class="btn sm" data-act="cancel-edit" data-id="${a.id}">Keep my vote</button>` : ''}</div></section>`;
}

function cardVoted(a) {
  const o = opts(a), v = a.myVote;
  return `<section class="focus done">${focusHead('Voting is open', a, 'live-dot')}
    <div class="ballot ${v.choice}"><div class="ic">${ICON[v.choice]}</div><div><div class="small muted">Your vote is recorded · ${time(v.at)}</div><div class="v">${esc(o[v.choice])}</div>${v.remarks ? `<div class="remark">“${esc(v.remarks)}”</div>` : ''}</div></div>
    <div class="row" style="margin-top:14px">${a.voted != null ? `<span class="small muted">${a.voted} of ${S.meeting.present} have voted. Waiting for voting to close.</span>` : '<span class="small muted">Waiting for voting to close.</span>'}<span class="spacer"></span>
      ${S.meeting.settings.allowChange ? `<button class="btn" data-act="edit-vote" data-id="${a.id}">Change my vote</button>` : ''}</div></section>`;
}

function cardDiscuss(a) {
  return `<section class="focus">${focusHead('Now discussing', a, 'live-dot')}
    ${a.description ? `<p class="muted">${esc(a.description)}</p>` : ''}
    <div class="notice blue">No vote is needed for this item. This screen changes when voting opens.</div></section>`;
}

function cardResult(a) {
  const o = opts(a), v = a.myVote;
  const yours = v ? `<div class="small" style="margin-top:12px"><span class="muted">Your vote:</span> <span class="chip ${v.choice}">${ICON[v.choice]} ${esc(o[v.choice])}</span></div>` : '';
  if (!a.tally) {
    return `<section class="focus">${focusHead('Voting closed', a)}
      <div class="notice blue">${a.decision ? `Decision: <b>${DECISION[a.decision]}</b>` : 'The Chair will announce the result.'}</div>${yours}
      <p class="small muted" style="margin:14px 0 0">The next item will appear here when it opens.</p></section>`;
  }
  const isOpen = ui.open.has(a.id);
  return `<section class="focus">${focusHead('Result', a)}
    ${a.decision ? `<div class="decision ${a.decision}">${DECISION[a.decision]}</div>` : '<div class="small muted" style="margin-bottom:10px">Decision to be announced by the Chair.</div>'}
    ${tallyBars(a)}${yours}
    ${a.votes ? `<button class="btn sm" style="margin-top:12px" data-act="toggle" data-id="${a.id}">${isOpen ? 'Hide' : 'Show'} country votes and remarks</button>${isOpen ? `<div style="margin-top:12px">${votesTable(a)}</div>` : ''}` : ''}
    <p class="small muted" style="margin:14px 0 0">The next item will appear here when it opens.</p></section>`;
}

function cardWaiting() {
  return `<section class="focus calm"><div class="f-eyebrow">You are checked in</div><h1 class="f-title">Waiting for the next item</h1>
    <p class="muted">Nothing needs your action right now. When the Chair opens an item, it appears here and your device will alert you.</p><div class="pulse-ring"></div></section>`;
}
function cardWelcome() {
  return `<section class="focus calm"><div class="f-eyebrow">${esc(S.meeting.event)}</div><h1 class="f-title">Welcome</h1>
    <p class="muted">The meeting will begin shortly. When the Secretariat opens the roll call, you will be asked to confirm your attendance here.</p><div class="pulse-ring"></div></section>`;
}

/* ---------- secretariat ---------- */
const TABS = [['attendance', 'Attendance'], ['agenda', 'Agenda & voting'], ['country', 'Country screen'], ['results', 'Results'], ['setup', 'Setup']];
function viewAdmin(hash) {
  const tab = TABS.some(t => t[0] === hash) ? hash : 'attendance';
  const counts = { attendance: `${S.meeting.present}/${S.meeting.total}`, agenda: S.agenda.length };
  return `${stats()}<nav class="tabs">${TABS.map(([k, l]) => `<button class="${k === tab ? 'on' : ''}" data-act="tab" data-tab="${k}">${l}${counts[k] != null ? `<span class="count">${counts[k]}</span>` : ''}</button>`).join('')}
    <span class="spacer"></span><button data-act="display">Projector view ↗</button></nav>
    ${{ attendance: adminAttendance, agenda: adminAgenda, country: adminCountryScreen, results: adminResults, setup: adminSetup }[tab]()}`;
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
          <div class="tiny muted" style="margin-top:4px">Choices: ${a.choiceSet === 'none' ? 'for information (no vote)' : esc(Object.values(a.options).join(' / '))}${a.choiceSet !== 'none' ? ` · Remarks: ${REMARKS[a.remarksRule].toLowerCase()}` : ''}${a.openedAt ? ` · opened ${time(a.openedAt)}` : ''}${a.closedAt ? ` · closed ${time(a.closedAt)}` : ''}</div></div>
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

function adminSetup() {
  const m = S.meeting;
  const rows = S.countries.map(c => `<tr>
      <td><span class="cc">${c.code}</span></td>
      <td><b>${esc(c.name)}</b></td><td><code>${c.code.toLowerCase()}</code></td>
      <td style="text-align:right;white-space:nowrap"><button class="btn sm" data-act="rename-country" data-code="${c.code}">Rename</button>
        <button class="btn sm" data-act="reset-pw" data-user="${c.code.toLowerCase()}">Reset password</button>
        <button class="icon-btn" title="Remove ${esc(c.name)}" data-act="remove-country" data-code="${c.code}">🗑</button></td></tr>`).join('');
  return `<div class="grid2" style="align-items:start">
    <div class="card"><h2>Meeting details</h2><p class="small muted" style="margin:4px 0 12px">Shown on the sign-in page, every screen header and the projector. Changes appear everywhere at once.</p>
      <form data-form="meeting" class="stack" style="gap:10px">
        <div><label class="f" for="m-title">Meeting title</label><input class="input" id="m-title" name="title" value="${esc(m.title)}" maxlength="160" required></div>
        <div><label class="f" for="m-event">Event</label><input class="input" id="m-event" name="event" value="${esc(m.event)}" maxlength="160"></div>
        <div class="row" style="align-items:flex-start"><div style="flex:1;min-width:160px"><label class="f" for="m-date">Date</label><input class="input" id="m-date" name="date" value="${esc(m.date)}" maxlength="160" placeholder="e.g. 15 January 2027"></div>
          <div style="flex:1;min-width:160px"><label class="f" for="m-venue">Venue</label><input class="input" id="m-venue" name="venue" value="${esc(m.venue)}" maxlength="160" placeholder="City or online"></div></div>
        <div class="row" style="justify-content:flex-end"><button class="btn primary" type="submit">Save details</button></div></form></div>
    <div class="card"><h2>Add a country</h2><p class="small muted" style="margin:4px 0 12px">Creates the country and its account. The username is the code in lower case; the password is shown once.</p>
      <form data-form="add-country" class="row" style="align-items:flex-end">
        <div style="width:90px"><label class="f" for="c-code">Code</label><input class="input" id="c-code" name="code" maxlength="2" placeholder="PH" required style="text-transform:uppercase"></div>
        <div style="flex:1;min-width:160px"><label class="f" for="c-name">Name</label><input class="input" id="c-name" name="name" maxlength="80" placeholder="Philippines" required></div>
        <button class="btn primary" type="submit">Add</button></form></div>
  </div>
  <div class="card" style="margin-top:14px"><div class="row"><h2>Countries and accounts</h2><span class="count chip">${S.countries.length}</span><span class="spacer"></span>
      <span class="small muted">Secretariat account: <code>${esc(S.me.username)}</code></span><button class="btn sm" data-act="password">Change my password</button></div>
    <p class="small muted" style="margin:6px 0 10px">One account per country representative. Resetting a password signs that account out and shows a new one once; pass it on privately. A country that has voted cannot be removed.</p>
    <div class="scroll-x"><table class="tbl"><thead><tr><th>Code</th><th>Country</th><th>Username</th><th></th></tr></thead><tbody>${rows}</tbody></table></div></div>`;
}

function showPassword(user, pw, title) {
  ui.modal = `<h2>${title || 'New password for'} <code>${esc(user)}</code></h2><p class="muted small">Shown once. Pass it to the representative privately.</p>
    <div style="font:700 26px ui-monospace,monospace;background:var(--soft);padding:14px;border-radius:10px;text-align:center;letter-spacing:1px">${esc(pw)}</div>
    <div class="row" style="margin-top:18px;justify-content:flex-end"><button class="btn primary" data-act="close-modal">Done</button></div>`;
  render();
}

/* ---------- Secretariat: what country screens show ---------- */
async function loadPreview() {
  if (!ui.previewCode) ui.previewCode = (S.countries.find(c => c.present) || S.countries[0]).code;
  ui.drafts = {};
  try { ui.preview = await api(`/api/admin/preview/${ui.previewCode}`); } catch { ui.preview = null; }
}
function describeNow(p) {
  const me = p.myCountry, open = p.agenda.find(a => a.id === p.focus.openId), last = p.agenda.find(a => a.id === p.focus.lastClosedId);
  if (!me.present && p.meeting.attendanceOpen) return 'Roll call: confirm attendance';
  if (open && open.choiceSet !== 'none') return !me.present ? 'Voting open, but not present: cannot vote' : open.myVote ? `Voted on item ${open.no}; waiting for close` : `Vote on item ${open.no}`;
  if (open) return `Item ${open.no} under discussion (no vote)`;
  if (last && last.choiceSet !== 'none') return last.tally ? `Result of item ${last.no}` : `Item ${last.no} closed; result not shown`;
  return me.present ? 'Waiting for the next item' : 'Welcome / waiting for roll call';
}
function adminCountryScreen() {
  const st = S.meeting.settings;
  const sw = (key, label, help) => `<label class="setting"><span class="switch"><input type="checkbox" data-setting="${key}" ${st[key] ? 'checked' : ''}><i></i></span><span><b>${label}</b><small>${help}</small></span></label>`;
  const radio = (val, label, help) => `<label class="radio"><input type="radio" name="results" data-setting="results" value="${val}" ${st.results === val ? 'checked' : ''}><span><b>${label}</b><small>${help}</small></span></label>`;
  let preview = '<div class="muted small">Loading preview…</div>';
  if (ui.preview) {
    const keep = S; S = ui.preview;
    try { preview = viewDelegate(); } finally { S = keep; }
  }
  return `<div class="cs-grid">
    <div class="stack">
      <div class="card"><h2>Notice to all countries</h2><p class="small muted" style="margin:4px 0 10px">Shown at the top of every country screen until you clear it.</p>
        <form data-form="notice" class="stack" style="gap:8px"><textarea name="notice" id="notice" maxlength="300" placeholder="e.g. Coffee break until 10:30.">${esc(S.meeting.notice)}</textarea>
        <div class="row">${['Coffee break. The meeting resumes in 15 minutes.', 'Lunch break. The meeting resumes at 13:30.', 'Please review the documents for the next item.'].map(t => `<button type="button" class="btn sm" data-act="notice-preset" data-text="${esc(t)}">${esc(t.split('.')[0])}</button>`).join('')}
          <span class="spacer"></span>${S.meeting.notice ? '<button type="button" class="btn sm red" data-act="notice-clear">Clear</button>' : ''}<button class="btn sm primary" type="submit">Send</button></div></form></div>
      <div class="card"><h2>What countries can see</h2>
        <div class="settings">
          ${sw('showAgenda', 'Show the full agenda', 'Off: countries see only the item in hand. On: a collapsed agenda list is added below it.')}
          ${sw('showProgress', 'Show voting progress', '“7 of 9 have voted” while voting is open.')}
          ${sw('allowChange', 'Allow changing a vote', 'Countries can change their vote and remarks until you close voting.')}
          ${sw('showBreakdown', 'Show country-by-country votes', 'Once a result is shown, countries can open each country’s vote and remarks.')}
        </div>
        <div class="f" style="margin-top:16px">When countries see the result of a vote</div>
        <div class="settings">
          ${radio('closed', 'As soon as voting closes', 'Tally appears on country screens when you close voting.')}
          ${radio('decided', 'After the decision is recorded', 'Tally appears once you record the Committee’s decision.')}
          ${radio('hidden', 'Never on screen', 'Countries see only their own vote; the Chair announces the result.')}
        </div></div>
    </div>
    <div class="card preview-card"><div class="row" style="margin-bottom:10px"><h2>Live preview</h2><span class="spacer"></span>
        <select id="preview-country" style="width:auto">${S.countries.map(c => `<option value="${c.code}" ${c.code === ui.previewCode ? 'selected' : ''}>${esc(c.name)}${c.present ? '' : ' (absent)'}</option>`).join('')}</select></div>
      ${ui.preview ? `<div class="small" style="margin-bottom:10px"><span class="muted">This country sees now:</span> <b>${esc(describeNow(ui.preview))}</b></div>` : ''}
      <div class="phone"><div class="phone-in" inert>${preview}</div></div></div>
  </div>`;
}

/* A country is alerted when a new item opens for it. */
function alertIfNewItem() {
  if (S && isAdmin()) document.title = `${S.meeting.title} · ${S.meeting.event}`;
  if (!S || isAdmin()) return;
  const id = S.focus.openId;
  const a = S.agenda.find(x => x.id === id);
  const needsVote = a && a.choiceSet !== 'none' && S.myCountry.present && !a.myVote;
  document.title = needsVote ? `● Vote now: item ${a.no}` : `${S.meeting.title} · ${S.meeting.event}`;
  if (ui.lastOpen !== undefined && id && id !== ui.lastOpen && needsVote) {
    try { navigator.vibrate && navigator.vibrate([120, 60, 120]); } catch {}
    try {
      const ctx = new (window.AudioContext || window.webkitAudioContext)();
      [660, 880].forEach((f, i) => { const o = ctx.createOscillator(), g = ctx.createGain(); o.frequency.value = f; g.gain.setValueAtTime(0.08, ctx.currentTime + i * 0.18); g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + i * 0.18 + 0.16); o.connect(g).connect(ctx.destination); o.start(ctx.currentTime + i * 0.18); o.stop(ctx.currentTime + i * 0.18 + 0.17); });
    } catch {}
    window.scrollTo(0, 0);
  }
  ui.lastOpen = id;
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
let publicMeeting = null;
async function showLogin() {
  S = null;
  if (es) { es.close(); es = null; }
  if (!publicMeeting) { try { publicMeeting = await api('/api/public/meeting'); } catch { publicMeeting = { title: 'Committee meeting', event: '', countries: [] }; } }
  const pm = publicMeeting;
  document.title = pm.event ? `${pm.title} · ${pm.event}` : pm.title;
  $app.innerHTML = `<div class="login">
    <section class="hero"><div><div class="eyebrow">${esc(pm.event)}</div>
      <h1>${esc(pm.title)}</h1>${pm.date || pm.venue ? `<p style="margin-bottom:12px;font-weight:600">${esc([pm.date, pm.venue].filter(Boolean).join(' · '))}</p>` : ''}
      <p>Attendance and voting for country representatives. Sign in with the account issued to your delegation.</p></div>
      <div class="codes">${pm.countries.map(c => `<span>${esc(c)}</span>`).join('')}</div></section>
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
    <div id="it-labels" ${cs === 'none' ? 'class="hidden"' : ''}><label class="f" style="margin-top:12px">Button labels <span class="muted" style="font-weight:400">(optional: leave blank for the defaults)</span></label>
      <div class="row" style="gap:8px">${ORDER.map(k => `<input class="input" style="flex:1;min-width:120px" name="label_${k}" maxlength="40" value="${esc(a && a.labels && a.labels[k] || '')}" placeholder="${esc(S.choiceSets[cs === 'none' ? 'approve' : cs].options[k])}" ${a && a.voted ? 'disabled' : ''}>`).join('')}</div></div>
    <label class="f" for="it-rr" style="margin-top:12px">Remarks from countries</label><select id="it-rr" name="remarksRule">${Object.entries(REMARKS).map(([k, l]) => `<option value="${k}" ${(a ? a.remarksRule : 'optional') === k ? 'selected' : ''}>${l}</option>`).join('')}</select>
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
    case 'logout': api('/api/logout', {}).finally(showLogin); break;
    case 'rename-country': {
      const c = country(d.code);
      ui.modal = `<h2>Rename ${esc(c.code)}</h2><form data-form="rename-country" data-code="${c.code}"><label class="f" for="cn">Country name</label><input class="input" id="cn" name="name" value="${esc(c.name)}" maxlength="80" required>
        <div class="row" style="margin-top:18px;justify-content:flex-end"><button type="button" class="btn" data-act="close-modal">Cancel</button><button class="btn primary" type="submit">Save</button></div></form>`;
      render(); document.getElementById('cn')?.focus(); break;
    }
    case 'remove-country': {
      const c = country(d.code);
      if (confirm(`Remove ${c.name} and its account? This cannot be undone.`)) act(() => api(`/api/admin/countries/${c.code}`, undefined, 'DELETE'), `${c.name} removed`);
      break;
    }
    case 'tab': location.hash = d.tab; break;
    case 'display': location.hash = 'display'; break;
    case 'print': window.print(); break;
    case 'toggle': ui.open.has(d.id) ? ui.open.delete(d.id) : ui.open.add(d.id); render(); break;
    case 'choose': {
      const dr = ui.drafts[d.id]; dr.choice = d.choice; dr.dirty = true; render(); break;
    }
    case 'vote': {
      const dr = ui.drafts[d.id];
      const a = S.agenda.find(x => x.id === d.id);
      if (!S.meeting.settings.allowChange && !confirm(`Submit "${opts(a)[dr.choice]}"? You cannot change it afterwards.`)) break;
      act(async () => { await api(`/api/agenda/${d.id}/vote`, { choice: dr.choice, remarks: dr.remarks }); dr.dirty = false; ui.editing[d.id] = false; }, 'Vote recorded');
      break;
    }
    case 'edit-vote': ui.editing[d.id] = true; delete ui.drafts[d.id]; render(); break;
    case 'cancel-edit': ui.editing[d.id] = false; delete ui.drafts[d.id]; render(); break;
    case 'notice-clear': act(() => api('/api/admin/meeting', { notice: '' }), 'Notice cleared'); break;
    case 'notice-preset': act(() => api('/api/admin/meeting', { notice: d.text }), 'Notice sent'); break;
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
      api(`/api/admin/users/${d.user}/reset`, {}).then(r => showPassword(d.user, r.password)).catch(err => toast(err.message, true));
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
  if (t.dataset.setting) { act(() => api('/api/admin/meeting', { settings: { [t.dataset.setting]: t.type === 'checkbox' ? t.checked : t.value } }), 'Country screens updated'); return; }
  if (t.id === 'it-cs') {
    document.getElementById('it-labels').classList.toggle('hidden', t.value === 'none');
    if (t.value !== 'none') ORDER.forEach(k => { const i = document.querySelector(`[name=label_${k}]`); if (i) i.placeholder = S.choiceSets[t.value].options[k]; });
    return;
  }
  if (t.id === 'preview-country') { ui.previewCode = t.value; loadPreview().then(render); return; }
  if (t.dataset.act === 'attendance-toggle') act(() => api('/api/admin/meeting', { attendanceOpen: t.checked }), t.checked ? 'Roll call opened' : 'Roll call closed');
  if (t.dataset.act === 'decision') act(() => api(`/api/admin/agenda/${t.dataset.id}/decision`, { decision: t.value }), 'Decision recorded');
});

document.addEventListener('input', e => {
  const id = e.target.dataset.draft;
  if (!id) return;
  const dr = ui.drafts[id]; dr.remarks = e.target.value; dr.dirty = true;
  const a = S.agenda.find(x => x.id === id);
  const btn = document.querySelector(`[data-act="vote"][data-id="${id}"]`);
  if (btn) btn.disabled = !dr.choice || (a.remarksRule === 'required_dissent' && dr.choice !== 'yes' && !dr.remarks.trim());
  const lbl = document.querySelector(`label[for="rem-${id}"]`);
  if (lbl) lbl.innerHTML = remarksLabel(a, dr.choice);
});

document.addEventListener('submit', async e => {
  const f = e.target.closest('form[data-form]');
  if (!f) return;
  e.preventDefault();
  const v = Object.fromEntries(new FormData(f));
  const kind = f.dataset.form;
  if (kind === 'login') {
    try { await api('/api/login', { username: v.username, password: v.password }); ui.loginError = ''; publicMeeting = null; start(); }
    catch (err) { ui.loginError = err.message; await showLogin(); document.getElementById('u').value = v.username; document.getElementById('p').focus(); }
    return;
  }
  if (kind === 'checkin') return act(() => api('/api/attendance/checkin', { delegate: v.delegate }), 'Attendance confirmed');
  const done = () => { ui.modal = null; };
  if (kind === 'item') {
    const id = f.dataset.id;
    if ('label_yes' in v) v.labels = { yes: v.label_yes, abstain: v.label_abstain, no: v.label_no };
    delete v.label_yes; delete v.label_abstain; delete v.label_no;
    return act(async () => { id ? await api(`/api/admin/agenda/${id}`, v, 'PUT') : await api('/api/admin/agenda', v); done(); }, 'Agenda saved');
  }
  if (kind === 'delegate') {
    const c = country(f.dataset.code);
    return act(async () => { await api(`/api/admin/attendance/${c.code}`, { present: c.present, delegate: v.delegate }); done(); }, 'Saved');
  }
  if (kind === 'notice') return act(() => api('/api/admin/meeting', { notice: v.notice }), v.notice ? 'Notice sent' : 'Notice cleared');
  if (kind === 'meeting') return act(() => api('/api/admin/meeting', v), 'Meeting details saved');
  if (kind === 'add-country') {
    try { const r = await api('/api/admin/countries', v); await refresh(); showPassword(r.username, r.password, 'Account created:'); }
    catch (err) { toast(err.message, true); }
    return;
  }
  if (kind === 'rename-country') return act(async () => { await api(`/api/admin/countries/${f.dataset.code}`, v, 'PUT'); done(); }, 'Renamed');
  if (kind === 'password') return act(async () => { await api('/api/password', v); done(); }, 'Password changed');
});

document.addEventListener('keydown', e => { if (e.key === 'Escape' && ui.modal) { ui.modal = null; render(); } });
window.addEventListener('hashchange', async () => { if (!S) return; if (isAdmin() && location.hash === '#country') await loadPreview(); render(); });

async function start() {
  try { S = await api('/api/state'); if (isAdmin() && location.hash === '#country') await loadPreview(); alertIfNewItem(); render(); connect(); }
  catch (e) { showLogin(); }
}
start();
