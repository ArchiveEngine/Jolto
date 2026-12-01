// Stillwater Parent app: overview, activity, screen time, review, channels, library, settings.
// Talks only to /admin/api/* on this port (PIN session cookie). No build step, no dependencies.

// ------------------------------------------------------------------ helpers
function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  if (attrs) {
    for (const [k, v] of Object.entries(attrs)) {
      if (v == null || v === false) continue;
      if (k === 'class') el.className = v;
      else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
      else if (k === 'html') el.innerHTML = v;
      else el.setAttribute(k, v === true ? '' : v);
    }
  }
  for (const kid of kids.flat(Infinity)) {
    if (kid == null || kid === false) continue;
    el.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
  }
  return el;
}
class AuthError extends Error {}
async function request(path, opts) {
  const r = await fetch(path, { credentials: 'same-origin', ...opts });
  if (r.status === 401 && !path.includes('/auth/')) throw new AuthError();
  let d = {};
  try { d = await r.json(); } catch { /* empty body */ }
  if (!r.ok) throw new Error(d.error || `Request failed (${r.status})`);
  return d;
}
const api = {
  get: p => request(p),
  post: (p, body) => request(p, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-SW': '1' }, body: JSON.stringify(body || {}) }),
};
const $app = document.getElementById('app');

let toastTimer;
function toast(msg) {
  document.querySelectorAll('.toast').forEach(t => t.remove());
  const t = h('div', { class: 'toast' }, msg);
  document.body.append(t);
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.remove(), 3500);
}
function dialog(title, body, actions, onClose) {
  const close = () => { scrim.remove(); if (onClose) onClose(); };
  const scrim = h('div', { class: 'scrim', onclick: e => { if (e.target === scrim) close(); } },
    h('div', { class: 'dialog', role: 'dialog', 'aria-label': title }, h('h2', null, title), body,
      actions ? h('div', { class: 'row', style: 'justify-content:flex-end;margin-top:16px' }, actions(close)) : null));
  document.body.append(scrim);
  return close;
}
function confirmDialog(title, text, okLabel, onOk, danger) {
  dialog(title, h('p', { class: 'muted', style: 'margin:0' }, text), close => [
    h('button', { class: 'btn', onclick: close }, 'Cancel'),
    h('button', { class: 'btn ' + (danger ? 'danger' : 'primary'), onclick: async () => { close(); await onOk(); } }, okLabel)]);
}
async function run(fn, okMsg) {
  try { const r = await fn(); if (okMsg) toast(okMsg); return r; }
  catch (e) { if (e instanceof AuthError) throw e; toast(e.message || 'Something went wrong'); return null; }
}
const fmtMin = s => { const m = Math.round((s || 0) / 60); return m >= 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${m} min`; };
function fmtAgo(ts) {
  if (!ts) return 'never';
  const s = Date.now() / 1000 - ts, m = s / 60, hr = m / 60, d = hr / 24;
  if (m < 2) return 'just now';
  if (hr < 1) return `${Math.floor(m)} min ago`;
  if (d < 1) return `${Math.floor(hr)} h ago`;
  if (d < 30) return `${Math.floor(d)} d ago`;
  return `${Math.floor(d / 30)} mo ago`;
}
const fmtDur = s => { s = Math.round(s || 0); const m = Math.floor(s / 60); return `${m}:${String(s % 60).padStart(2, '0')}`; };
function toggle(checked, onchange) {
  const input = h('input', { type: 'checkbox' }); input.checked = !!checked;
  input.addEventListener('change', () => onchange(input.checked, input));
  return h('label', { class: 'switch' }, input, h('span'));
}
const thumb = (v, extra) => { const i = h('img', { src: `/thumb/${v.id}`, alt: '', loading: 'lazy', class: v.short ? 'tall' : '' }); i.onerror = () => { i.style.visibility = 'hidden'; };
  return h('button', { class: 'thumbbtn', 'aria-label': 'Play: ' + v.title, onclick: () => playVideo(v, extra) }, i, h('span', { class: 'playbadge', html: '<svg viewBox="0 0 24 24"><path d="M8 5v14l11-7z"/></svg>' })); };
// Preview a video in a pop-up so you can judge it before approving. `extra(close)` may add action buttons.
function playVideo(v, extra) {
  const vid = h('video', { class: 'pv' + (v.short ? ' tall' : ''), controls: true, autoplay: true, playsinline: true, preload: 'metadata', poster: `/thumb/${v.id}`, src: `/media/${v.id}` });
  vid.addEventListener('error', () => toast('This video can’t be played here'));
  const meta = [v.channel, v.short ? 'Short' : (v.duration ? fmtDur(v.duration) : '')].filter(Boolean).join(' • ');
  dialog(v.title, h('div', null, vid, h('div', { class: 'muted small', style: 'margin-top:8px' }, meta)),
    close => [...(extra ? extra(close) : []), h('button', { class: 'btn', onclick: close }, 'Close')],
    () => { vid.pause(); vid.removeAttribute('src'); vid.load(); });
}
const statusPill = st => ({ ok: ['Visible', 'ok'], hidden: ['Hidden', 'bad'], pending: ['Waiting for review', 'warn'], blocked: ['Blocked word', 'bad'], disabled: ['Channel hidden', 'bad'] }[st] || [st, 'info']);

// ------------------------------------------------------------------- shell
const PAGES = [
  ['overview', 'Overview'], ['activity', 'Activity'], ['time', 'Screen time'], ['review', 'Review'],
  ['channels', 'Channels'], ['library', 'Library'], ['settings', 'Settings'],
];
let reviewCount = 0;

function shell(active, content) {
  const nav = h('div', { class: 'nav' }, PAGES.map(([k, label]) =>
    h('a', { href: '#/' + k, class: k === active ? 'on' : '' }, label, k === 'review' && reviewCount ? h('span', { class: 'badge' }, reviewCount) : null)));
  return h('div', { class: 'shell' },
    h('aside', { class: 'side' },
      h('div', { class: 'brand' }, h('img', { src: '/parent/icons/logo-mark.png', alt: '', width: 28, height: 28 }), h('span', null, 'Stillwater Parent')),
      nav,
      h('div', { class: 'foot' }, h('button', { class: 'btn sm', onclick: async () => { await run(() => api.post('/admin/api/auth/logout')); route(); } }, 'Log out'))),
    h('main', { class: 'main' }, content));
}

// ------------------------------------------------------------------- login
async function loginScreen(setup) {
  const pin = h('input', { type: 'password', placeholder: setup ? 'Choose a PIN (4+ characters)' : 'PIN', autocomplete: setup ? 'new-password' : 'current-password', inputmode: 'numeric' });
  const pin2 = h('input', { type: 'password', placeholder: 'Type the PIN again', autocomplete: 'new-password', inputmode: 'numeric' });
  const code = h('input', { type: 'text', placeholder: '8-digit setup code', inputmode: 'numeric', autocomplete: 'off' });
  const err = h('div', { class: 'small', style: 'color:var(--bad);min-height:18px' });
  const go = async () => {
    err.textContent = '';
    try {
      if (setup) {
        if (pin.value !== pin2.value) { err.textContent = 'The two PINs don’t match.'; return; }
        await api.post('/admin/api/auth/setup', { code: code.value, pin: pin.value });
      } else await api.post('/admin/api/auth/login', { pin: pin.value });
      route();
    } catch (e) { err.textContent = e.message; }
  };
  [pin, pin2, code].forEach(i => i.addEventListener('keydown', e => { if (e.key === 'Enter') go(); }));
  $app.replaceChildren(h('div', { class: 'login' }, h('div', { class: 'card stack' },
    h('div', { class: 'brand', style: 'padding:0' }, h('img', { src: '/parent/icons/logo-mark.png', alt: '', width: 28, height: 28 }), h('span', null, 'Stillwater Parent')),
    setup ? h('p', { class: 'muted small', style: 'margin:0' }, 'First time here. Choose a parent PIN. To prove you own this computer, enter the setup code from the file ', h('code', null, 'data/admin_setup_code.txt'), ' (it is also printed in the stillwater-web container log).') : h('p', { class: 'muted small', style: 'margin:0' }, 'Enter the parent PIN to continue.'),
    setup ? code : null, pin, setup ? pin2 : null, err,
    h('button', { class: 'btn primary', onclick: go }, setup ? 'Create PIN' : 'Unlock'))));
  (setup ? code : pin).focus();
}

// ------------------------------------------------------------------ overview
async function pageOverview() {
  const o = await api.get('/admin/api/overview');
  const st = o.status, lim = o.limits;
  const pct = st.limitMinutes ? Math.min(100, Math.round(100 * st.usedMinutes / st.limitMinutes)) : 0;
  const usedTxt = st.limitMinutes != null ? `${st.usedMinutes} of ${st.limitMinutes} min used` : `${fmtMin(o.today.seconds)} watched today`;
  const statusPillEl = st.locked ? h('span', { class: 'pill bad' }, 'Locked: ' + ({ parent: 'by you', quiet: 'quiet hours', limit: 'daily limit reached' }[st.reason] || st.reason)) : h('span', { class: 'pill ok' }, 'Open');
  const refresh = () => route();
  const status = h('div', { class: 'card stack' },
    h('div', { class: 'row spread wrap' }, h('h2', { style: 'margin:0' }, 'Screen time today'), statusPillEl),
    h('div', null, h('div', { style: 'font-size:24px;font-weight:700' }, usedTxt),
      st.limitMinutes != null ? h('div', { class: 'bar ' + (pct >= 100 ? 'bad' : pct >= 80 ? 'warn' : ''), style: 'margin-top:8px' }, h('i', { style: `width:${pct}%` })) : null,
      h('div', { class: 'muted small', style: 'margin-top:6px' }, `Shorts: ${fmtMin(o.today.shortsSeconds)} • Other videos: ${fmtMin(o.today.seconds - o.today.shortsSeconds)}`,
        st.extraMinutes ? ` • +${st.extraMinutes} min extra granted` : '')),
    h('div', { class: 'row wrap' },
      h('button', { class: 'btn ' + (st.reason === 'parent' ? 'primary' : ''), onclick: async () => { await run(() => api.post('/admin/api/lock', { locked: st.reason !== 'parent' }), st.reason === 'parent' ? 'Unlocked' : 'Locked now'); refresh(); } }, st.reason === 'parent' ? 'Unlock now' : 'Lock now'),
      h('button', { class: 'btn', onclick: async () => { await run(() => api.post('/admin/api/extra-time', { minutes: 15 }), '+15 minutes'); refresh(); } }, '+15 min'),
      h('button', { class: 'btn', onclick: async () => { await run(() => api.post('/admin/api/extra-time', { minutes: 30 }), '+30 minutes'); refresh(); } }, '+30 min'),
      h('a', { class: 'btn', href: '#/time', style: 'text-decoration:none' }, 'Set limits')),
    !lim.enabled && !lim.quiet.enabled ? h('div', { class: 'muted small' }, 'No daily limit or quiet hours are set yet, so watching is unlimited.') : null);

  const L = o.library;
  const stats = h('div', { class: 'grid g3' }, [
    [L.videos, 'Videos visible'], [L.shorts, 'Shorts visible'], [L.channels, 'Channels'],
    [L.pending, 'Waiting for your review'], [L.hidden + L.blocked, 'Hidden or blocked'],
  ].map(([n, label]) => h('div', { class: 'card stat' }, h('b', null, n), h('span', null, label))));

  const d = o.disk, used = d.freePct == null ? 0 : 100 - d.freePct;
  const dl = h('div', { class: 'card stack' }, h('h2', { style: 'margin:0' }, 'Downloads'),
    h('div', null, h('b', { style: 'font-size:22px' }, o.downloads.last24h), ' new videos in the last 24 hours'),
    h('div', { class: 'muted small' }, 'Last download: ', fmtAgo(o.downloads.lastAt)),
    d.freeGB != null ? h('div', null, h('div', { class: 'bar ' + (d.freePct < 10 ? 'bad' : d.freePct < 20 ? 'warn' : ''), style: 'margin-bottom:6px' }, h('i', { style: `width:${used}%` })),
      h('span', { class: 'small muted' }, `${d.freeGB} GB free of ${d.totalGB} GB`)) : null);

  const alerts = h('div', { class: 'card stack' }, h('h2', { style: 'margin:0' }, 'Needs attention'),
    o.alerts.length ? o.alerts.map(a => h('div', { class: 'alert ' + (a.level === 'warn' ? 'warn' : '') }, a.text)) : h('div', { class: 'muted' }, 'Nothing needs your attention. All good.'));

  return shell('overview', [h('div', { class: 'pagehead' }, h('div', null, h('h1', null, 'Overview'), h('div', { class: 'muted' }, 'How things are going right now'))),
    h('div', { class: 'grid g2' }, status, alerts), h('div', { style: 'height:14px' }), stats, h('div', { style: 'height:14px' }), dl]);
}

// ------------------------------------------------------------------ activity
async function pageActivity() {
  const days = +(sessionStorage.getItem('act.days') || 14);
  const a = await api.get('/admin/api/activity?days=' + days);
  const max = Math.max(30 * 60, ...a.days.map(d => d.seconds));
  const chart = h('div', { class: 'chart' }, a.days.map(d => {
    const total = d.seconds, shorts = d.shortsSeconds, longs = total - shorts;
    const dt = new Date(d.day + 'T12:00:00');
    return h('div', { class: 'col', title: `${d.day}: ${fmtMin(total)}` },
      h('div', { class: 'val' }, total >= 60 ? Math.round(total / 60) : ''),
      h('div', { class: 'stackbar', style: `height:${Math.max(2, (total / max) * 120)}px` },
        h('i', { class: 's', style: `height:${total ? (shorts / total) * 100 : 0}%` }), h('i', { class: 'l', style: `height:${total ? (longs / total) * 100 : 0}%` })),
      h('div', { class: 'lbl' }, days <= 14 ? dt.toLocaleDateString(undefined, { weekday: 'short' }) : dt.getDate()));
  }));
  const sel = h('select', { onchange: e => { sessionStorage.setItem('act.days', e.target.value); route(); } },
    [7, 14, 30].map(n => h('option', { value: n, selected: n === days }, `Last ${n} days`)));
  const sum = a.days.reduce((x, d) => x + d.seconds, 0), nonzero = a.days.filter(d => d.seconds > 0).length;
  const maxCh = Math.max(1, ...a.topChannels.map(c => c.seconds));
  return shell('activity', [h('div', { class: 'pagehead' }, h('div', null, h('h1', null, 'Activity'), h('div', { class: 'muted' }, `What ${K()} has been watching`)), sel),
    h('div', { class: 'card' }, h('div', { class: 'row spread wrap' }, h('h2', { style: 'margin:0' }, 'Minutes watched per day'),
      h('span', { class: 'muted small' }, nonzero ? `Average on days with watching: ${fmtMin(sum / nonzero)}` : 'No watching recorded yet')), chart,
      h('div', { class: 'legend' }, h('span', null, h('i', { style: 'background:var(--brand)' }), 'Videos'), h('span', null, h('i', { style: 'background:#e0a030' }), 'Shorts'))),
    h('div', { style: 'height:14px' }),
    h('div', { class: 'grid g2' },
      h('div', { class: 'card' }, h('h2', null, 'Top channels'), a.topChannels.length ? a.topChannels.map(c => h('div', { style: 'margin-bottom:10px' },
        h('div', { class: 'row spread small' }, h('span', null, c.channel), h('span', { class: 'muted' }, fmtMin(c.seconds))),
        h('div', { class: 'bar', style: 'height:6px;margin-top:3px' }, h('i', { style: `width:${(c.seconds / maxCh) * 100}%` })))) : h('div', { class: 'empty' }, 'Nothing yet')),
      h('div', { class: 'card' }, h('h2', null, 'Most watched'), a.topVideos.length ? a.topVideos.map(v =>
        h('div', { class: 'vrow' }, thumb(v), h('div', { class: 'info' }, h('div', { class: 't link', onclick: () => playVideo(v) }, v.title), h('div', { class: 'muted small' }, v.channel, ' • ', fmtMin(v.seconds))))) : h('div', { class: 'empty' }, 'Nothing yet'))),
    h('div', { style: 'height:14px' }),
    h('div', { class: 'card' }, h('h2', null, 'Recently watched'), a.recent.length ? a.recent.map(v =>
      h('div', { class: 'vrow' }, thumb(v), h('div', { class: 'info' }, h('div', { class: 't link', onclick: () => playVideo(v) }, v.title),
        h('div', { class: 'muted small' }, v.channel, v.short ? ' • Short' : '', ' • ', fmtAgo(v.at))))) : h('div', { class: 'empty' }, 'No history yet'))]);
}

// ------------------------------------------------------------------ screen time
async function pageTime() {
  const c = await api.get('/admin/api/config');
  const L = c.limits, st = c.status;
  const f = {
    enabled: toggle(L.enabled, () => {}),
    wk: h('input', { type: 'number', min: 0, max: 1440, value: L.weekdayMinutes }),
    we: h('input', { type: 'number', min: 0, max: 1440, value: L.weekendMinutes }),
    sOn: toggle(L.shortsMinutes != null, () => {}),
    sm: h('input', { type: 'number', min: 0, max: 1440, value: L.shortsMinutes != null ? L.shortsMinutes : 30 }),
    qOn: toggle(L.quiet.enabled, () => {}),
    qs: h('input', { type: 'time', value: L.quiet.start }),
    qe: h('input', { type: 'time', value: L.quiet.end }),
  };
  const save = async () => {
    const r = await run(() => api.post('/admin/api/config', { limits: {
      enabled: f.enabled.querySelector('input').checked, weekdayMinutes: +f.wk.value, weekendMinutes: +f.we.value,
      shortsMinutes: f.sOn.querySelector('input').checked ? +f.sm.value : null,
      quiet: { enabled: f.qOn.querySelector('input').checked, start: f.qs.value || '20:00', end: f.qe.value || '07:00' } } }), 'Saved');
    if (r) route();
  };
  return shell('time', [h('div', { class: 'pagehead' }, h('div', null, h('h1', null, 'Screen time'), h('div', { class: 'muted' }, 'Daily limits and quiet hours. A friendly "all done" screen appears when time is up.'))),
    h('div', { class: 'grid g2' },
      h('div', { class: 'card stack' }, h('div', { class: 'row spread' }, h('h2', { style: 'margin:0' }, 'Daily limit'), f.enabled),
        h('div', { class: 'row wrap' }, h('label', { class: 'field' }, 'School days (Mon–Fri), minutes', f.wk), h('label', { class: 'field' }, 'Weekends, minutes', f.we)),
        h('div', { class: 'row spread' }, h('span', null, 'Separate limit for Shorts'), f.sOn),
        h('label', { class: 'field' }, 'Shorts minutes per day (counts toward the total too)', f.sm),
        h('div', { class: 'muted small' }, 'Today: ', `${st.usedMinutes} min used`, st.limitMinutes != null ? ` of ${st.limitMinutes}` : '', st.extraMinutes ? ` (includes +${st.extraMinutes} extra)` : '')),
      h('div', { class: 'card stack' }, h('div', { class: 'row spread' }, h('h2', { style: 'margin:0' }, 'Quiet hours'), f.qOn),
        h('div', { class: 'muted small' }, 'No watching at all during this window (for example, bedtime). It can cross midnight.'),
        h('div', { class: 'row wrap' }, h('label', { class: 'field' }, 'Starts', f.qs), h('label', { class: 'field' }, 'Ends', f.qe)))),
    h('div', { style: 'margin-top:14px' }, h('button', { class: 'btn primary', onclick: save }, 'Save changes'))]);
}

// -------------------------------------------------------------------- review
const KIND_LABEL = { hide_video: 'Hide this video', review_channel: 'Review new videos from this channel', disable_channel: 'Stop showing this channel',
  tag_music: 'Mark as music', untag_music: 'Not music', prune_candidate: 'Delete from the library (frees space)', suggest_channel: 'Channel suggestion', note: 'Note' };
async function pageReview() {
  const r = await api.get('/admin/api/review');
  reviewCount = r.pending.length + r.proposals.length;
  const act = async (id, action, msg) => { await run(() => api.post('/admin/api/video', { id, action }), msg); route(); };
  const pendingByChan = {};
  r.pending.forEach(v => (pendingByChan[v.channel] = pendingByChan[v.channel] || []).push(v));
  const pendingCard = h('div', { class: 'card' }, h('h2', null, `Waiting for your approval (${r.pending.length})`),
    h('div', { class: 'muted small', style: 'margin:-6px 0 8px' }, 'New videos from channels set to “needs review” stay hidden until you approve them.'),
    r.pending.length ? Object.entries(pendingByChan).map(([chan, vs]) => h('div', { style: 'margin-bottom:12px' },
      h('div', { class: 'row spread wrap' }, h('b', null, chan), h('button', { class: 'btn sm', onclick: async () => { await run(() => api.post('/admin/api/approve-channel', { name: chan }), 'Approved all'); route(); } }, `Approve all ${vs.length}`)),
      vs.map(v => { const px = close => [h('button', { class: 'btn primary', onclick: () => { close(); act(v.id, 'approve', 'Approved'); } }, 'Approve'), h('button', { class: 'btn', onclick: () => { close(); act(v.id, 'hide', 'Hidden'); } }, 'Hide')];
        return h('div', { class: 'vrow' }, thumb(v, px), h('div', { class: 'info' }, h('div', { class: 't link', onclick: () => playVideo(v, px) }, v.title), h('div', { class: 'muted small' }, v.short ? 'Short' : fmtDur(v.duration), ' • added ', fmtAgo(v.added)),
        v.description ? h('div', { class: 'muted small', style: 'margin-top:2px;overflow:hidden;max-height:2.8em' }, v.description) : null),
        h('div', { class: 'acts' }, h('button', { class: 'btn sm primary', onclick: () => act(v.id, 'approve', 'Approved') }, 'Approve'), h('button', { class: 'btn sm', onclick: () => act(v.id, 'hide', 'Hidden') }, 'Hide'))); }))) : h('div', { class: 'empty' }, 'Nothing waiting. You can turn on review for a channel on the Channels page.'));

  const propCard = h('div', { class: 'card' }, h('h2', null, `Suggestions from Hermes (${r.proposals.length})`),
    h('div', { class: 'muted small', style: 'margin:-6px 0 8px' }, 'Hermes only suggests. Nothing changes until you approve it.'),
    r.proposals.length ? r.proposals.map(p => {
      const isAck = p.kind === 'suggest_channel' || p.kind === 'note';
      const decide = async d => {
        const go = async () => { const res = await run(() => api.post('/admin/api/proposal', { id: p.id, decision: d })); if (res && res.status === 'failed') toast('Could not apply: ' + res.error); route(); };
        if (d === 'approve' && p.kind === 'prune_candidate') confirmDialog('Delete this video?', 'This permanently removes the file from this computer. It will not be downloaded again.', 'Delete', go, true); else go();
      };
      return h('div', { class: 'vrow' }, p.video ? thumb(p.video) : null,
        h('div', { class: 'info' }, h('span', { class: 'pill info' }, KIND_LABEL[p.kind] || p.kind),
          h('div', { class: 't', style: 'margin-top:4px' }, p.video ? p.video.title : p.target), p.video ? h('div', { class: 'muted small' }, p.video.channel) : null,
          p.payload && p.payload.url ? h('div', { class: 'small' }, h('a', { href: p.payload.url, target: '_blank', rel: 'noopener noreferrer' }, p.payload.url)) : null,
          p.reason ? h('div', { class: 'muted small', style: 'margin-top:2px' }, '“' + p.reason + '”') : null),
        h('div', { class: 'acts' }, h('button', { class: 'btn sm ' + (p.kind === 'prune_candidate' ? 'danger' : 'primary'), onclick: () => decide('approve') }, isAck ? 'Got it' : 'Approve'),
          !isAck ? h('button', { class: 'btn sm', onclick: () => decide('reject') }, 'Dismiss') : h('button', { class: 'btn sm', onclick: () => decide('reject') }, 'Dismiss')));
    }) : h('div', { class: 'empty' }, 'No suggestions right now.'));
  return shell('review', [h('div', { class: 'pagehead' }, h('div', null, h('h1', null, 'Review'), h('div', { class: 'muted' }, 'New videos and suggestions waiting on you'))), pendingCard, h('div', { style: 'height:14px' }), propCard]);
}

// ------------------------------------------------------------------ channels
async function pageChannels() {
  const { channels } = await api.get('/admin/api/channels');
  const set = (name, patch, msg) => run(() => api.post('/admin/api/channel', { name, ...patch }), msg);
  const rows = channels.map(c => {
    const img = h('img', { src: `/avatar/${c.key}`, alt: '' }); img.onerror = () => { img.style.visibility = 'hidden'; };
    return h('div', { class: 'crow' }, img,
      h('div', { style: 'min-width:0' }, h('div', { style: 'font-weight:600' }, c.display),
        h('div', { class: 'muted small' }, `${c.videos} videos • ${c.shorts} Shorts • ${c.sizeGB} GB • last new ${fmtAgo(c.lastAdded)}`,
          c.hidden ? ` • ${c.hidden} hidden` : '', c.pending ? ` • ${c.pending} waiting` : ''),
        h('div', { class: 'toggles', style: 'margin-top:8px' },
          h('label', { class: 'tg' }, toggle(c.enabled, async on => { await set(c.name, { enabled: on }, on ? 'Channel is visible again' : 'Channel hidden and downloads paused'); }), 'Show'),
          h('label', { class: 'tg' }, toggle(c.review, async on => { await set(c.name, { review: on }, on ? 'New videos will need your approval' : 'Review turned off'); }), 'Approve new videos first'),
          h('label', { class: 'tg' }, toggle(c.music, async on => { await set(c.name, { music: on }, on ? 'Counted as music' : 'Removed from music'); }), 'Music channel'))),
      h('div', null, h('button', { class: 'btn sm', onclick: () => channelSettings(c) }, 'Download settings')));
  });
  return shell('channels', [h('div', { class: 'pagehead' }, h('div', null, h('h1', null, 'Channels'), h('div', { class: 'muted' }, 'Add new channels in PinchFlat; manage how each one behaves here')),
    h('a', { class: 'btn', href: `${location.protocol}//${location.hostname}:8945`, target: '_blank', rel: 'noopener noreferrer', style: 'text-decoration:none' }, 'Open PinchFlat to add channels')),
    h('div', { class: 'card' }, rows.length ? rows : h('div', { class: 'empty' }, 'No channels yet'))]);
}
function channelSettings(c) {
  if (!c.sources.length) { toast('PinchFlat settings are not available for this channel'); return; }
  let src = c.sources[0];
  const body = h('div', { class: 'stack' });
  const paint = () => {
    const f = {
      re: h('input', { type: 'text', value: src.titleFilterRegex || '', placeholder: 'Only download titles matching this pattern' }),
      min: h('input', { type: 'number', min: 0, value: src.minDurationSeconds ?? '', placeholder: 'none' }),
      max: h('input', { type: 'number', min: 0, value: src.maxDurationSeconds ?? '', placeholder: 'none' }),
      ret: h('input', { type: 'number', min: 0, value: src.retentionPeriodDays ?? '', placeholder: 'keep forever' }),
      cut: h('input', { type: 'date', value: src.downloadCutoffDate || '' }),
      en: toggle(src.enabled, () => {}),
    };
    body.replaceChildren(
      c.sources.length > 1 ? h('label', { class: 'field' }, 'Source', h('select', { onchange: e => { src = c.sources[+e.target.value]; paint(); } }, c.sources.map((s, i) => h('option', { value: i, selected: s === src }, `Source ${s.sourceId}`)))) : null,
      h('div', { class: 'muted small' }, 'These are PinchFlat’s own rules for what gets downloaded. They do not remove videos already on the computer.'),
      h('label', { class: 'field' }, 'Title filter (regular expression)', f.re),
      h('div', { class: 'row wrap' }, h('label', { class: 'field' }, 'Shortest video (seconds)', f.min), h('label', { class: 'field' }, 'Longest video (seconds)', f.max)),
      h('div', { class: 'row wrap' }, h('label', { class: 'field' }, 'Delete videos after (days)', f.ret), h('label', { class: 'field' }, 'Only download videos newer than', f.cut)),
      h('div', { class: 'row spread' }, h('span', null, 'Check this channel for new videos'), f.en));
    body._f = f;
  };
  paint();
  dialog(c.display + ': download settings', body, close => [h('button', { class: 'btn', onclick: close }, 'Cancel'),
    h('button', { class: 'btn primary', onclick: async () => {
      const f = body._f, num = el => (el.value === '' ? null : +el.value);
      const ok = await run(() => api.post('/admin/api/channel-settings', { sourceId: src.sourceId, titleFilterRegex: f.re.value, minDurationSeconds: num(f.min),
        maxDurationSeconds: num(f.max), retentionPeriodDays: num(f.ret), downloadCutoffDate: f.cut.value, enabled: f.en.querySelector('input').checked }), 'Saved in PinchFlat');
      if (ok) close();
    } }, 'Save')]);
}

// ------------------------------------------------------------------- library
async function pageLibrary() {
  const state = { q: '', status: '', channel: '', offset: 0 };
  const { channels } = await api.get('/admin/api/channels');
  const list = h('div'), more = h('div', { style: 'text-align:center;margin-top:12px' }), count = h('span', { class: 'muted small' });
  const q = h('input', { type: 'text', placeholder: 'Search titles, channels, tags…', style: 'flex:1;min-width:180px' });
  const chSel = h('select', { onchange: e => { state.channel = e.target.value; load(true); } }, h('option', { value: '' }, 'All channels'), channels.map(c => h('option', { value: c.name }, c.display)));
  const chips = h('div', { class: 'row wrap' });
  const STATS = [['', 'All'], ['ok', 'Visible'], ['hidden', 'Hidden'], ['pending', 'Waiting'], ['blocked', 'Blocked']];
  const paintChips = () => chips.replaceChildren(...STATS.map(([k, label]) => h('button', { class: 'chip' + (state.status === k ? ' on' : ''), onclick: () => { state.status = k; paintChips(); load(true); } }, label)));
  let timer; q.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(() => { state.q = q.value; load(true); }, 300); });
  const act = async (v, action, msg) => { const r = await run(() => api.post('/admin/api/video', { id: v.id, action }), msg); if (r) load(true); };
  const row = v => {
    const [label, tone] = statusPill(v.status);
    const acts = [];
    if (v.status === 'ok') acts.push(h('button', { class: 'btn sm', onclick: () => act(v, 'hide', 'Hidden') }, 'Hide'));
    if (v.status === 'hidden') acts.push(h('button', { class: 'btn sm primary', onclick: () => act(v, 'unhide', 'Visible again') }, 'Unhide'));
    if (v.status === 'pending') acts.push(h('button', { class: 'btn sm primary', onclick: () => act(v, 'approve', 'Approved') }, 'Approve'), h('button', { class: 'btn sm', onclick: () => act(v, 'hide', 'Hidden') }, 'Hide'));
    acts.push(h('button', { class: 'btn sm', onclick: () => act(v, v.music ? 'notmusic' : 'music', v.music ? 'Not music' : 'Marked as music') }, v.music ? '♫ Music' : 'Mark music'));
    acts.push(h('button', { class: 'btn sm danger', onclick: () => confirmDialog('Delete this video?', `“${v.title}” will be permanently removed from this computer and won’t be downloaded again.`, 'Delete', () => act(v, 'delete', 'Deleted'), true) }, 'Delete'));
    const pb = (label, action, primary) => close => h('button', { class: 'btn' + (primary ? ' primary' : ''), onclick: () => { close(); act(v, action, 'Done'); } }, label);
    const px = close => (v.status === 'pending' ? [pb('Approve', 'approve', true), pb('Hide', 'hide')] : v.status === 'ok' ? [pb('Hide', 'hide')] : v.status === 'hidden' ? [pb('Unhide', 'unhide', true)] : []).map(f => f(close));
    return h('div', { class: 'vrow' }, thumb(v, px), h('div', { class: 'info' }, h('div', { class: 't link', onclick: () => playVideo(v, px) }, v.title),
      h('div', { class: 'muted small' }, v.channel, v.short ? ' • Short' : ` • ${fmtDur(v.duration)}`, ' • added ', fmtAgo(v.added), ' ', h('span', { class: 'pill ' + tone }, label))), h('div', { class: 'acts' }, acts));
  };
  async function load(reset) {
    if (reset) { state.offset = 0; list.replaceChildren(); }
    const r = await run(() => api.get(`/admin/api/videos?q=${encodeURIComponent(state.q)}&status=${state.status}&channel=${encodeURIComponent(state.channel)}&limit=40&offset=${state.offset}`));
    if (!r) return;
    r.videos.forEach(v => list.append(row(v)));
    state.offset += r.videos.length;
    count.textContent = `${r.total} video${r.total === 1 ? '' : 's'}`;
    more.replaceChildren(state.offset < r.total ? h('button', { class: 'btn', onclick: () => load(false) }, `Show more (${r.total - state.offset} left)`) : null);
    if (!r.total) list.append(h('div', { class: 'empty' }, 'No videos match.'));
  }
  paintChips();
  setTimeout(() => load(true), 0);
  return shell('library', [h('div', { class: 'pagehead' }, h('div', null, h('h1', null, 'Library'), h('div', { class: 'muted' }, 'Find any video, hide it, or remove it')), count),
    h('div', { class: 'card stack' }, h('div', { class: 'row wrap' }, q, chSel), chips, list, more)]);
}

// ------------------------------------------------------------------ settings
function squareJpeg(file, size = 256) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file), img = new Image();
    img.onload = () => {
      const side = Math.min(img.width, img.height), cv = document.createElement('canvas');
      cv.width = cv.height = size;
      cv.getContext('2d').drawImage(img, (img.width - side) / 2, (img.height - side) / 2, side, side, 0, 0, size, size);
      URL.revokeObjectURL(url);
      cv.toBlob(b => (b ? resolve(b) : reject(new Error('encode'))), 'image/jpeg', 0.9);
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('decode')); };
    img.src = url;
  });
}
async function pageSettings() {
  const [prof, shorts, cfg, dl, ops] = await Promise.all([api.get('/admin/api/profile'), api.get('/admin/api/shorts-settings').catch(() => null),
    api.get('/admin/api/config'), api.get('/admin/api/downloads').catch(() => null), api.get('/admin/api/ops')]);

  // profile
  const name = h('input', { type: 'text', maxlength: 40, value: prof.name, placeholder: 'Child’s name' });
  const file = h('input', { type: 'file', accept: 'image/*', class: 'hidden' });
  const av = h('div', { style: 'width:64px;height:64px;border-radius:50%;background:#6b3fa0;color:#fff;display:grid;place-items:center;font-size:26px;font-weight:600;overflow:hidden;flex:none' });
  const paintAv = p => { if (p.hasAvatar) av.replaceChildren(h('img', { src: `/profile-avatar?v=${p.version}`, style: 'width:100%;height:100%;object-fit:cover' })); else av.replaceChildren((p.name || 'S').charAt(0).toUpperCase()); };
  paintAv(prof);
  file.addEventListener('change', async () => {
    if (!file.files[0]) return;
    try {
      const blob = await squareJpeg(file.files[0]);
      const r = await fetch('/admin/api/profile/avatar', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'image/jpeg', 'X-SW': '1' }, body: blob });
      if (!r.ok) throw new Error();
      const p = await r.json(); paintAv(p); toast('Picture updated');
    } catch { toast('That picture couldn’t be used'); }
    file.value = '';
  });
  const profileCard = h('div', { class: 'card stack' }, h('h2', { style: 'margin:0' }, 'Profile'),
    h('div', { class: 'row' }, av, h('div', { class: 'stack', style: 'gap:6px' }, h('button', { class: 'btn sm', onclick: () => file.click() }, 'Change picture'),
      h('button', { class: 'btn sm', onclick: async () => { const p = await run(() => api.post('/admin/api/profile', { clearAvatar: true }), 'Picture removed'); if (p) paintAv(p); } }, 'Remove picture')), file),
    h('div', { class: 'row' }, name, h('button', { class: 'btn primary', onclick: async () => { const p = await run(() => api.post('/admin/api/profile', { name: name.value }), 'Saved'); if (p) paintAv(p); } }, 'Save name')),
    h('div', { class: 'row spread' }, h('div', null, 'Let the child edit their own name and picture', h('div', { class: 'muted small' }, 'When off, the Edit profile button disappears in the child’s app.')),
      toggle(prof.kidCanEdit, async on => { await run(() => api.post('/admin/api/profile', { kidCanEdit: on }), on ? 'Profile editing allowed' : 'Profile editing locked'); })));

  // shorts feed
  const sh = shorts || {};
  const order = h('select', { onchange: async e => { await run(() => api.post('/admin/api/shorts-settings', { allDefaultOrder: e.target.value }), 'Saved'); } },
    [['shuffle', 'Shuffled (a different mix each time)'], ['static', 'Newest first'], ['reverse', 'Oldest first']].map(([v, l]) => h('option', { value: v, selected: sh.allDefaultOrder === v }, l)));
  const sw = (key, label, hint) => h('div', { class: 'row spread' }, h('div', null, label, hint ? h('div', { class: 'muted small' }, hint) : null),
    toggle(!!sh[key], async on => { await run(() => api.post('/admin/api/shorts-settings', { [key]: on }), 'Saved'); }));
  const shortsCard = h('div', { class: 'card stack' }, h('h2', { style: 'margin:0' }, 'Shorts feed'), shorts ? [
    h('label', { class: 'field' }, 'Order', order), sw('loopFeed', 'Loop back to the start at the end'), sw('autoAdvance', 'Move to the next Short when one ends', 'Otherwise each Short repeats until swiped away.'),
    sw('startMuted', 'Start with sound off')] : h('div', { class: 'muted' }, 'Not available right now (the control service did not answer).'));

  // blocked words
  let words = [...cfg.blockedWords];
  const wordBox = h('div', { class: 'row wrap' }), winput = h('input', { type: 'text', placeholder: 'Add a word or phrase…', style: 'flex:1;min-width:160px' });
  const saveWords = async () => { const r = await run(() => api.post('/admin/api/blocked-words', { words })); if (r) { words = r.words; paintWords(); } };
  const paintWords = () => wordBox.replaceChildren(...(words.length ? words.map(w => h('span', { class: 'chip' }, w, h('button', { class: 'chip', style: 'padding:0 4px;background:none', 'aria-label': 'Remove', onclick: () => { words = words.filter(x => x !== w); saveWords(); } }, '×'))) : [h('span', { class: 'muted small' }, 'No blocked words yet.')]));
  paintWords();
  const add = () => { const w = winput.value.trim(); if (w) { words.push(w); winput.value = ''; saveWords(); } };
  winput.addEventListener('keydown', e => { if (e.key === 'Enter') add(); });
  const wordsCard = h('div', { class: 'card stack' }, h('h2', { style: 'margin:0' }, 'Blocked words'),
    h('div', { class: 'muted small' }, 'Any video whose title or tags contain one of these is hidden automatically, including future downloads.'),
    h('div', { class: 'row' }, winput, h('button', { class: 'btn', onclick: add }, 'Add')), wordBox);

  // downloads
  const thr = h('input', { type: 'text', value: dl && dl.throttle ? dl.throttle : '', placeholder: 'e.g. 2M (blank = full speed)', style: 'width:200px' });
  const dlCard = h('div', { class: 'card stack' }, h('h2', { style: 'margin:0' }, 'Downloads'), dl ? [
    dl.disk.freeGB != null ? h('div', { class: 'muted' }, `${dl.disk.freeGB} GB free of ${dl.disk.totalGB} GB`) : null,
    h('div', { class: 'row wrap' }, h('label', { class: 'field' }, 'Download speed limit', thr), h('button', { class: 'btn', style: 'align-self:flex-end', onclick: async () => { await run(() => api.post('/admin/api/downloads', { downloadThroughputLimit: thr.value.trim() }), 'Saved in PinchFlat'); } }, 'Save'))]
    : h('div', { class: 'muted' }, 'Not available right now.'));

  // security + hermes
  const pin = h('input', { type: 'password', placeholder: 'Current PIN', autocomplete: 'current-password' }), npin = h('input', { type: 'password', placeholder: 'New PIN (4+ characters)', autocomplete: 'new-password' });
  const secCard = h('div', { class: 'card stack' }, h('h2', { style: 'margin:0' }, 'Parent PIN'),
    h('div', { class: 'row wrap' }, pin, npin, h('button', { class: 'btn', onclick: async () => { const r = await run(() => api.post('/admin/api/auth/change-pin', { pin: pin.value, newPin: npin.value }), 'PIN changed'); if (r) { pin.value = npin.value = ''; } } }, 'Change PIN')));
  // network access (who can open each app)
  const netCard = h('div', { class: 'card stack' }, h('h2', { style: 'margin:0' }, 'Who can open the apps'));
  try {
    const net = await api.get('/admin/api/network');
    const ts = net.tailscale;
    const LABEL = { kid: [prof.name ? prof.name + '’s app' : 'Kid app', 'The child’s app'], parent: ['Parent app', 'This page'], ops: ['Hermes', 'Automation helper (also needs its key)'] };
    netCard.append(h('div', { class: 'muted small' }, ts.available
      ? `Tailscale is connected (${ts.tailnet}). You are connecting ${net.you.class === 'tailnet' ? 'over Tailscale' + (net.you.login ? ' as ' + net.you.login : '') : 'from the local network or this computer'}.`
      : 'Tailscale isn’t connected to this server, so only “Anyone” can be used. Follow docs/NETWORK.md to switch it on.'));
    const rows = Object.keys(LABEL).map(s => {
      const r = net.policy[s];
      const sel = h('select', null,
        h('option', { value: 'any' }, 'Anyone who can reach this computer'),
        h('option', { value: 'tailnet' }, 'Only devices on my tailnet'),
        h('option', { value: 'specific' }, 'Only the tailnets / people listed'));
      sel.value = r.access;
      [...sel.options].forEach(o => { if (o.value !== 'any' && !ts.available) o.disabled = true; });
      const list = h('textarea', { rows: 3, placeholder: 'One per line: a tailnet (tail1234.ts.net) or a person (name@example.com)', style: 'width:100%' }, [...r.tailnets, ...r.logins].join('\n'));
      const sync = () => { list.style.display = sel.value === 'specific' ? '' : 'none'; };
      sel.addEventListener('change', sync); sync();
      return { s, sel, list, node: h('div', { class: 'stack', style: 'gap:6px' }, h('div', null, h('b', null, LABEL[s][0]), ' ', h('span', { class: 'muted small' }, LABEL[s][1])), sel, list) };
    });
    netCard.append(...rows.map(x => x.node));
    netCard.append(h('div', { class: 'row' }, h('button', { class: 'btn primary', onclick: async () => {
      const body = {};
      rows.forEach(x => {
        const items = x.list.value.split(/[\n,]+/).map(t => t.trim()).filter(Boolean);
        body[x.s] = { access: x.sel.value, tailnets: items.filter(t => !t.includes('@')), logins: items.filter(t => t.includes('@')) };
      });
      await run(() => api.post('/admin/api/network', body), 'Saved');
    } }, 'Save'), h('span', { class: 'muted small' }, 'A change that would lock you out of this page is refused. If you ever are locked out, delete data/network.json and restart.')));
  } catch { netCard.append(h('div', { class: 'muted' }, 'Not available right now.')); }

  const base = location.origin;
  const tokenEl = h('code', null, '•'.repeat(24));
  let shown = false;
  const hermes = h('div', { class: 'card stack' }, h('h2', { style: 'margin:0' }, 'Hermes (automation helper)'),
    h('div', { class: 'muted small' }, 'Hermes can read library status and send suggestions to the Review page. It cannot change anything by itself. Give it the address and key below.'),
    h('div', { class: 'small' }, 'Address: ', h('code', null, base + '/ops/v1/')),
    h('div', { class: 'row wrap small' }, 'Key: ', tokenEl,
      h('button', { class: 'btn sm', onclick: () => { shown = !shown; tokenEl.textContent = shown ? ops.token : '•'.repeat(24); } }, 'Show'),
      h('button', { class: 'btn sm', onclick: () => { navigator.clipboard && navigator.clipboard.writeText(ops.token).then(() => toast('Key copied'), () => toast('Copy failed')); } }, 'Copy'),
      h('button', { class: 'btn sm danger', onclick: () => confirmDialog('Make a new key?', 'The current key stops working immediately. Update Hermes with the new one.', 'Make new key', async () => { const r = await run(() => api.post('/admin/api/ops', { rotate: true }), 'New key created'); if (r) route(); }, true) }, 'New key')),
    h('details', null, h('summary', { class: 'small' }, `Recent Hermes requests (${ops.log.length})`),
      ops.log.length ? h('div', { class: 'small muted', style: 'margin-top:6px' }, ops.log.slice(0, 20).map(l => h('div', null, `${fmtAgo(l.at)} • ${l.method} ${l.path} → ${l.status}`))) : h('div', { class: 'small muted' }, 'None yet.')));

  return shell('settings', [h('div', { class: 'pagehead' }, h('div', null, h('h1', null, 'Settings'))),
    h('div', { class: 'grid g2' }, profileCard, shortsCard, wordsCard, dlCard, netCard, secCard, hermes)]);
}

// ------------------------------------------------------------------- router
let KID = '';                       // the child's profile name, when one is set
const K = () => KID || 'your child';
const ROUTES = { overview: pageOverview, activity: pageActivity, time: pageTime, review: pageReview, channels: pageChannels, library: pageLibrary, settings: pageSettings };
let token = 0;
async function route() {
  const my = ++token;
  let st;
  try { st = await api.get('/admin/api/auth/status'); } catch { $app.replaceChildren(h('div', { class: 'login' }, h('div', { class: 'card' }, 'Can’t reach the server.'))); return; }
  if (st.setup) return loginScreen(true);
  if (!st.authed) return loginScreen(false);
  try { KID = (await api.get('/admin/api/profile')).name || ''; } catch { /* keep previous */ }
  const key = (location.hash.replace(/^#\//, '') || 'overview').split('?')[0];
  const page = ROUTES[key] || pageOverview;
  try {
    const node = await page();
    if (my !== token) return;
    $app.replaceChildren(node);
    document.title = (PAGES.find(p => p[0] === key) || ['', 'Overview'])[1] + ' • Stillwater Parent';
    if (key !== 'review') api.get('/admin/api/overview').then(o => { const n = o.library.pending; if (n !== reviewCount && my === token) { reviewCount = n; const b = document.querySelector('.nav a[href="#/review"]'); if (b) { b.querySelector('.badge')?.remove(); if (n) b.append(h('span', { class: 'badge' }, n)); } } }).catch(() => {});
  } catch (e) {
    if (e instanceof AuthError) return loginScreen(false);
    if (my === token) $app.replaceChildren(shell(key, h('div', { class: 'card empty' }, 'Something went wrong: ' + e.message)));
  }
}
window.addEventListener('hashchange', route);
route();
