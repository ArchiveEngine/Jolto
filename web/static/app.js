// Stillwater frontend: router, shell (masthead + guide), home, watch, search,
// channel and library pages. No build step, no dependencies.

// ------------------------------------------------------------------ helpers
function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  if (attrs) {
    for (const [k, v] of Object.entries(attrs)) {
      if (v == null || v === false) continue;
      if (k === 'class') el.className = v;
      else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
      else if (k === 'html') el.innerHTML = v; // trusted SVG only
      else el.setAttribute(k, v === true ? '' : v);
    }
  }
  for (const kid of kids.flat(Infinity)) {
    if (kid == null || kid === false) continue;
    el.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
  }
  return el;
}
const link = (href, attrs, ...kids) => h('a', { href, 'data-link': '', ...attrs }, ...kids);

const ICONS = {
  menu: 'M3 18h18v-2H3v2zm0-5h18v-2H3v2zm0-7v2h18V6H3z',
  search: 'M20.87 20.17l-5.59-5.59A6.96 6.96 0 0017 10c0-3.87-3.13-7-7-7s-7 3.13-7 7 3.13 7 7 7c1.66 0 3.18-.58 4.38-1.54l5.59 5.59.9-.88zM10 16c-3.31 0-6-2.69-6-6s2.69-6 6-6 6 2.69 6 6-2.69 6-6 6z',
  mic: 'M12 3c-1.1 0-2 .9-2 2v6c0 1.1.9 2 2 2s2-.9 2-2V5c0-1.1-.9-2-2-2zm6 8h-1c0 2.76-2.24 5-5 5s-5-2.24-5-5H6c0 3.07 2.45 5.62 5.5 5.96V20h1v-3.04C15.55 16.62 18 14.07 18 11z',
  home: 'M12 4.33l7 6.12V20h-4v-6H9v6H5v-9.55l7-6.12M12 3L4 10v11h6v-6h4v6h6V10l-8-7z',
  shorts: 'M17.77 10.32l-1.2-.5L18 8.5a3.7 3.7 0 00-1.9-6.2 3.7 3.7 0 00-4 1.6l-5.4 8.2a3.7 3.7 0 001.4 5.4l1.2.5L8 18.5a3.7 3.7 0 001.9 6.2 3.7 3.7 0 004-1.6l5.3-8.2a3.7 3.7 0 00-1.4-5.4zM10 15V9l5 3-5 3z',
  subs: 'M18 2H6v1h12V2zm3 3H3v1h18V5zm0 2H3a1 1 0 00-1 1v12a1 1 0 001 1h18a1 1 0 001-1V8a1 1 0 00-1-1zm-11 11V10l6 4-6 4z',
  history: 'M14.97 16.95L10 13.87V7h2v5.76l4.03 2.49-1.06 1.7zM12 3a9 9 0 100 18 9 9 0 000-18m0-1c5.52 0 10 4.48 10 10s-4.48 10-10 10S2 17.52 2 12 6.48 2 12 2z',
  playlists: 'M22 7H2v1h20V7zm-9 5H2v-1h11v1zm0 4H2v-1h11v1zm2 3v-8l7 4-7 4z',
  later: 'M12 3a9 9 0 100 18 9 9 0 000-18m0-1c5.52 0 10 4.48 10 10s-4.48 10-10 10S2 17.52 2 12 6.48 2 12 2zm-1 5v6l5 3 .5-.83-4.5-2.67V7h-1z',
  liked: 'M18.77 11h-4.23l1.52-4.94C16.38 5.03 15.54 4 14.38 4c-.58 0-1.14.24-1.52.65L7 11H3v10h4h1h9.43c1.06 0 1.98-.67 2.19-1.61l1.34-6c.27-1.19-.67-2.39-2.19-2.39zM7 20H4v-8h3v8zm12.98-6.83l-1.34 6c-.1.48-.64.83-1.21.83H8v-8.37l5.65-6.34c.14-.16.4-.29.73-.29.62 0 1 .48.87 1l-1.52 4.94c-.15.5.21 1 .74 1h4.23c.97 0 1.52.78 1.28 1.17z',
  like: 'M18.77 11h-4.23l1.52-4.94C16.38 5.03 15.54 4 14.38 4c-.58 0-1.14.24-1.52.65L7 11H3v10h4h1h9.43c1.06 0 1.98-.67 2.19-1.61l1.34-6c.27-1.19-.67-2.39-2.19-2.39zM7 20H4v-8h3v8zm12.98-6.83l-1.34 6c-.1.48-.64.83-1.21.83H8v-8.37l5.65-6.34c.14-.16.4-.29.73-.29.62 0 1 .48.87 1l-1.52 4.94c-.15.5.21 1 .74 1h4.23c.97 0 1.52.78 1.28 1.17z',
  likeOn: 'M3 11h3v10H3V11zm18.77-2h-4.23l1.52-4.94C19.38 2.03 18.54 1 17.38 1c-.58 0-1.14.24-1.52.65L10 8v13h9.43c1.06 0 1.98-.67 2.19-1.61l1.34-6c.27-1.19-.67-2.39-2.19-2.39z',
  share: 'M15 5.63L20.66 12 15 18.37V14h-1c-3.96 0-7.14 1-9.75 3.09 1.84-4.07 5.11-6.4 9.89-7.1l.86-.13V5.63M14 3v6C6.22 10.13 3.11 15.33 2 21c2.78-3.97 6.44-6 12-6v6l8-9-8-9z',
  save: 'M22 13h-4v4h-2v-4h-4v-2h4V7h2v4h4v2zm-8-6H2v1h12V7zM2 12h8v-1H2v1zm0 4h8v-1H2v1z',
  plus: 'M19 13h-6v6h-2v-6H5v-2h6V5h2v6h6v2z',
  bell: 'M10 20h4c0 1.1-.9 2-2 2s-2-.9-2-2zm10-2.65V19H4v-1.65l2-1.88v-5.15C6 7.4 7.56 5.1 10 4.34v-.38c0-1.42 1.49-2.5 2.99-1.76.65.32 1.01 1.03 1.01 1.76v.39c2.44.75 4 3.06 4 5.98v5.15l2 1.87zm-1 .42l-2-1.88v-5.47c0-2.47-1.19-4.36-3.13-5.1-1.26-.53-2.64-.5-3.84.03C8.15 6.11 7 7.99 7 10.42v5.47l-2 1.88V18h14v-.23z',
  bellOn: 'M10 20h4c0 1.1-.9 2-2 2s-2-.9-2-2zm10-2.65V19H4v-1.65l2-1.88v-5.15C6 7.4 7.56 5.1 10 4.34v-.38c0-1.42 1.49-2.5 2.99-1.76.65.32 1.01 1.03 1.01 1.76v.39c2.44.75 4 3.06 4 5.98v5.15l2 1.87z',
  video: 'M14 13h-3v3H9v-3H6v-2h3V8h2v3h3v2zm3-7H3v12h14v-3.2l4 3.2V6l-4 3.2V6zm-1 1v12H4V7h12z',
  bellOff: 'M20 18.69L7.84 6.14 5.27 3.49 4 4.76l2.8 2.8v.01c-.52.99-.8 2.16-.8 3.42v5l-2 2v1h13.73l2 2L21 19.72l-1-1.03zM12 22c1.11 0 2-.89 2-2h-4c0 1.11.89 2 2 2zm6-7.32V11c0-3.08-1.64-5.64-4.5-6.32V4c0-.83-.67-1.5-1.5-1.5s-1.5.67-1.5 1.5v.68c-.15.03-.29.08-.42.12-.1.03-.2.07-.3.11h-.01c-.01 0-.01 0-.02.01-.23.09-.46.2-.68.31 0 0-.01 0-.01.01L18 14.68z',
  chevron: 'M7.41 8.59L12 13.17l4.59-4.58L18 10l-6 6-6-6 1.41-1.41z',
  more: 'M12 8c1.1 0 2-.9 2-2s-.9-2-2-2-2 .9-2 2 .9 2 2 2zm0 2c-1.1 0-2 .9-2 2s.9 2 2 2 2-.9 2-2-.9-2-2-2zm0 6c-1.1 0-2 .9-2 2s.9 2 2 2 2-.9 2-2-.9-2-2-2z',
  playOutline: 'M8 5v14l11-7L8 5zm2 3.86L15.03 12 10 15.14V8.86z',
  music: 'M12 3v10.55c-.59-.34-1.27-.55-2-.55-2.21 0-4 1.79-4 4s1.79 4 4 4 4-1.79 4-4V7h4V3h-6z',
  shuffle: 'M10.59 9.17L5.41 4 4 5.41l5.17 5.17 1.42-1.41zM14.5 4l2.04 2.04L4 18.59 5.41 20 17.96 7.46 20 9.5V4h-5.5zm.33 9.41l-1.41 1.41 3.13 3.13L14.5 20H20v-5.5l-2.04 2.04-3.13-3.13z',
  heart: 'M16.5 3c-1.74 0-3.41.81-4.5 2.09C10.91 3.81 9.24 3 7.5 3 4.42 3 2 5.42 2 8.5c0 3.78 3.4 6.86 8.55 11.54L12 21.35l1.45-1.32C18.6 15.36 22 12.28 22 8.5 22 5.42 19.58 3 16.5 3zm-4.4 15.55l-.1.1-.1-.1C7.14 14.24 4 11.39 4 8.5 4 6.5 5.5 5 7.5 5c1.54 0 3.04.99 3.57 2.36h1.87C13.46 5.99 14.96 5 16.5 5c2 0 3.5 1.5 3.5 3.5 0 2.89-3.14 5.74-7.9 10.05z',
  heartOn: 'M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z',
  bookmark: 'M17 3H7c-1.1 0-1.99.9-1.99 2L5 21l7-3 7 3V5c0-1.1-.9-2-2-2zm0 15l-5-2.18L7 18V5h10v13z',
  plusCircle: 'M13 7h-2v4H7v2h4v4h2v-4h4v-2h-4V7zm-1-5C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm0 18c-4.41 0-8-3.59-8-8s3.59-8 8-8 8 3.59 8 8-3.59 8-8 8z',
  close: 'M12.71 12l8.15 8.15-.71.71L12 12.71l-8.15 8.15-.71-.71L11.29 12 3.15 3.85l.71-.71L12 11.29l8.15-8.15.71.71L12.71 12z',
  check: 'M9 16.17L4.83 12l-1.42 1.41L9 19 21 7l-1.41-1.41L9 16.17z',
  play: 'M8 5v14l11-7z',
  pause: 'M6 19h4V5H6v14zm8-14v14h4V5h-4z',
  replay: 'M12 5V1L7 6l5 5V7c3.31 0 6 2.69 6 6s-2.69 6-6 6-6-2.69-6-6H4c0 4.42 3.58 8 8 8s8-3.58 8-8-3.58-8-8-8z',
  next: 'M6 18l8.5-6L6 6v12zM16 6v12h2V6h-2z',
  vol: 'M3 9v6h4l5 5V4L7 9H3zm13.5 3c0-1.77-1.02-3.29-2.5-4.03v8.05c1.48-.73 2.5-2.25 2.5-4.02zM14 3.23v2.06c2.89.86 5 3.54 5 6.71s-2.11 5.85-5 6.71v2.06c4.01-.91 7-4.49 7-8.77s-2.99-7.86-7-8.77z',
  volLow: 'M3 9v6h4l5 5V4L7 9H3zm13.5 3c0-1.77-1.02-3.29-2.5-4.03v8.05c1.48-.73 2.5-2.25 2.5-4.02z',
  mute: 'M16.5 12c0-1.77-1.02-3.29-2.5-4.03v2.21l2.45 2.45c.03-.2.05-.41.05-.63zm2.5 0c0 .94-.2 1.82-.54 2.64l1.51 1.51A8.796 8.796 0 0021 12c0-4.28-2.99-7.86-7-8.77v2.06c2.89.86 5 3.54 5 6.71zM4.27 3L3 4.27 7.73 9H3v6h4l5 5v-6.73l4.25 4.25c-.67.52-1.42.93-2.25 1.18v2.06a8.99 8.99 0 003.69-1.81L19.73 21 21 19.73l-9-9L4.27 3zM12 4L9.91 6.09 12 8.18V4z',
  cc: 'M19 4H5c-1.11 0-2 .9-2 2v12c0 1.1.89 2 2 2h14c1.1 0 2-.9 2-2V6c0-1.1-.9-2-2-2zm-8 7H9.5v-.5h-2v3h2V13H11v1c0 .55-.45 1-1 1H7c-.55 0-1-.45-1-1v-4c0-.55.45-1 1-1h3c.55 0 1 .45 1 1v1zm7 0h-1.5v-.5h-2v3h2V13H18v1c0 .55-.45 1-1 1h-3c-.55 0-1-.45-1-1v-4c0-.55.45-1 1-1h3c.55 0 1 .45 1 1v1z',
  settings: 'M19.43 12.98c.04-.32.07-.64.07-.98s-.03-.66-.07-.98l2.11-1.65c.19-.15.24-.42.12-.64l-2-3.46a.5.5 0 00-.61-.22l-2.49 1c-.52-.4-1.08-.73-1.69-.98l-.38-2.65A.488.488 0 0014 2h-4c-.25 0-.46.18-.49.42l-.38 2.65c-.61.25-1.17.59-1.69.98l-2.49-1a.566.566 0 00-.18-.03c-.17 0-.34.09-.43.25l-2 3.46c-.13.22-.07.49.12.64l2.11 1.65c-.04.32-.07.65-.07.98s.03.66.07.98l-2.11 1.65c-.19.15-.24.42-.12.64l2 3.46a.5.5 0 00.61.22l2.49-1c.52.4 1.08.73 1.69.98l.38 2.65c.03.24.24.42.49.42h4c.25 0 .46-.18.49-.42l.38-2.65c.61-.25 1.17-.59 1.69-.98l2.49 1c.06.02.12.03.18.03.17 0 .34-.09.43-.25l2-3.46c.12-.22.07-.49-.12-.64l-2.11-1.65zM12 15.5c-1.93 0-3.5-1.57-3.5-3.5s1.57-3.5 3.5-3.5 3.5 1.57 3.5 3.5-1.57 3.5-3.5 3.5z',
  theater: 'M19 7H5c-1.1 0-2 .9-2 2v6c0 1.1.9 2 2 2h14c1.1 0 2-.9 2-2V9c0-1.1-.9-2-2-2zm0 8H5V9h14v6z',
  fs: 'M7 14H5v5h5v-2H7v-3zm-2-4h2V7h3V5H5v5zm12 7h-3v2h5v-5h-2v3zM14 5v2h3v3h2V5h-5z',
  fsExit: 'M5 16h3v3h2v-5H5v2zm3-8H5v2h5V5H8v3zm6 11h2v-3h3v-2h-5v5zm2-11V5h-2v5h5V8h-3z',
  back: 'M21 11v1H5.64l6.72 6.72-.71.71-7.93-7.93 7.92-7.92.71.71L5.64 11H21z',
};
function icon(name, size = 24, cls) {
  return h('span', { class: cls || '', style: `display:inline-grid;width:${size}px;height:${size}px;flex:none`,
    html: `<svg viewBox="0 0 24 24" width="${size}" height="${size}" focusable="false"><path d="${ICONS[name]}"/></svg>` });
}
const svgEl = (name, size = 24) => icon(name, size);

const compact = n => {
  if (n == null) return null;
  if (n < 1000) return String(n);
  for (const [d, s] of [[1e9, 'B'], [1e6, 'M'], [1e3, 'K']]) {
    if (n >= d) { const x = n / d; return (x < 10 ? x.toFixed(1).replace(/\.0$/, '') : String(Math.round(x))) + s; }
  }
};
const viewsText = n => n == null ? '' : n === 0 ? 'No views' : n === 1 ? '1 view' : `${compact(n)} views`;
const subsText = n => n == null ? '' : n === 1 ? '1 subscriber' : `${compact(n)} subscribers`;
function ago(ts) {
  if (!ts) return '';
  const s = Math.max(0, Date.now() / 1000 - ts);
  const m = s / 60, hr = m / 60, d = hr / 24;
  const plural = (n, u) => `${n} ${u}${n === 1 ? '' : 's'} ago`;
  if (m < 1) return 'Just now';
  if (hr < 1) return plural(Math.floor(m), 'minute');
  if (d < 1) return plural(Math.floor(hr), 'hour');
  if (d < 7) return plural(Math.floor(d), 'day');
  if (d < 30) return plural(Math.floor(d / 7), 'week');
  if (d < 365) return plural(Math.floor(d / 30), 'month');
  return plural(Math.floor(d / 365), 'year');
}
function fmtTime(t) {
  t = Math.max(0, Math.floor(t || 0));
  const hh = Math.floor(t / 3600), mm = Math.floor((t % 3600) / 60), ss = t % 60;
  return hh ? `${hh}:${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')}` : `${mm}:${String(ss).padStart(2, '0')}`;
}
// Card metadata in the app's current style: "Channel  ▷ 87K  21h ago".
function agoShort(ts) {
  if (!ts) return '';
  const m = Math.max(0, Date.now() / 1000 - ts) / 60, hr = m / 60, d = hr / 24;
  if (m < 1) return 'Just now';
  if (hr < 1) return `${Math.floor(m)}m ago`;
  if (d < 1) return `${Math.floor(hr)}h ago`;
  if (d < 7) return `${Math.floor(d)}d ago`;
  if (d < 30) return `${Math.floor(d / 7)}w ago`;
  if (d < 365) return `${Math.floor(d / 30)}mo ago`;
  return `${Math.floor(d / 365)}y ago`;
}
const statsEl = v => h('span', { class: 'st' },
  v.views != null ? h('span', { class: 'vw' }, icon('playOutline', 12, 'tri'), compact(v.views)) : null,
  h('span', null, agoShort(v.uploaded)));
const cardMeta = (v, cls) => h('div', { class: 'meta line' }, link(`/channel/${v.channelKey}`, { class: cls || 'cn' }, v.channel), statsEl(v));

const api = {
  get: p => fetch(p).then(r => { if (!r.ok) throw new Error(r.status); return r.json(); }),
  post: (p, body, keepalive) => fetch(p, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), keepalive }).then(r => r.json()),
};
const store = {
  get(k, d) { try { const v = localStorage.getItem('sw.' + k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem('sw.' + k, JSON.stringify(v)); } catch { /* ignore */ } },
};

// -------------------------------------------------------------- tiny widgets
let toastTimer;
function toast(msg) {
  document.querySelectorAll('.toast').forEach(t => t.remove());
  const t = h('div', { class: 'toast' }, msg);
  document.body.append(t);
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.remove(), 4000);
}
function closePopovers() { document.querySelectorAll('.popover').forEach(p => p.remove()); }
document.addEventListener('click', e => { if (!e.target.closest('.popover') && !e.target.closest('[data-pop]')) closePopovers(); });
function popover(anchor, content, { align = 'left' } = {}) {
  closePopovers();
  const p = h('div', { class: 'popover' }, content);
  document.body.append(p);
  const r = anchor.getBoundingClientRect();
  const below = r.bottom + window.scrollY + 8;
  const fitsBelow = r.bottom + 8 + p.offsetHeight <= window.innerHeight - 8;
  p.style.top = (fitsBelow ? below : Math.max(window.scrollY + 8, r.top + window.scrollY - p.offsetHeight - 8)) + 'px';
  const left = align === 'right' ? r.right + window.scrollX - p.offsetWidth : r.left + window.scrollX;
  p.style.left = Math.max(8, Math.min(left, window.innerWidth - p.offsetWidth - 8)) + 'px';
  return p;
}
function dialog(title, body) {
  const close = () => scrim.remove();
  const scrim = h('div', { class: 'scrim', onclick: e => { if (e.target === scrim) close(); } },
    h('div', { class: 'dialog', role: 'dialog', 'aria-label': title },
      h('div', { class: 'dh' }, h('h2', null, title), h('button', { class: 'icon-btn', onclick: close, 'aria-label': 'Close' }, icon('close'))),
      h('div', { class: 'db' }, body)));
  document.body.append(scrim);
  return close;
}
function copyText(text) {
  const done = () => toast('Link copied to clipboard');
  if (navigator.clipboard && window.isSecureContext) navigator.clipboard.writeText(text).then(done, done);
  else {
    const ta = h('textarea', { style: 'position:fixed;opacity:0' }); ta.value = text;
    document.body.append(ta); ta.select(); try { document.execCommand('copy'); } catch { /* ignore */ } ta.remove(); done();
  }
}

// ------------------------------------------------------------------ cards
const avatarUrl = key => `/avatar/${key}`;
function avatarImg(c, cls) {
  const img = h('img', { class: cls || 'avatar', src: avatarUrl(c.channelKey || c.key), alt: '', loading: 'lazy' });
  img.onerror = () => { img.style.visibility = 'hidden'; };
  return img;
}
function thumbEl(v) {
  const img = h('img', { src: `/thumb/${v.id}`, alt: '', loading: 'lazy' });
  img.onerror = () => img.remove();
  return h('div', { class: 'thumb' }, img, v.duration ? h('span', { class: 'badge' }, fmtTime(v.duration)) : null);
}
function videoCard(v, opts = {}) {
  return h('div', { class: 'vcard' },
    link(`/watch?v=${v.id}`, null, thumbEl(v)),
    h('div', { class: 'detail' },
      link(`/channel/${v.channelKey}`, null, avatarImg(v)),
      h('div', { style: 'min-width:0' },
        link(`/watch?v=${v.id}`, null, h('h3', { class: 'title', title: v.title }, v.title)),
        cardMeta(v)),
      opts.menu ? h('button', { class: 'more-btn', 'data-pop': '', 'aria-label': 'More actions',
        onclick: e => { e.preventDefault(); e.stopPropagation(); moreMenu(e.currentTarget, v); } }, icon('more', 20)) : null));
}
function shortCard(v, ck) {
  const img = h('img', { src: `/thumb/${v.id}`, alt: '', loading: 'lazy' });
  img.onerror = () => img.remove();
  return link(`/shorts/${v.id}${ck ? '?c=' + ck : ''}`, { class: 'scard' },
    h('div', { class: 'sthumb' }, img),
    h('h3', { class: 'title' }, v.title),
    h('div', { class: 'meta' }, viewsText(v.views) || v.channel));
}
function shortsShelf(list) {
  if (!list.length) return null;
  return h('div', { class: 'shelf' },
    h('div', { class: 'shelf-title' }, icon('shorts', 24), 'Shorts'),
    h('div', { class: 'shelf-row' }, list.map(shortCard)));
}
function chipsRow(items, active, onPick) {
  const row = h('div', { class: 'chips' });
  items.forEach(label => row.append(h('button', {
    class: 'chip' + (label === active ? ' active' : ''), onclick: () => onPick(label),
  }, label)));
  return row;
}
function emptyState(title, body) { return h('div', { class: 'empty' }, h('b', null, title), body); }

// ----------------------------------------------------------------- profile
let profile = { name: '', kidCanEdit: true, hasAvatar: false, version: 0 };
async function loadProfile() { try { profile = await api.get('/api/profile'); } catch { /* keep defaults */ } }
const displayName = () => profile.name || 'You';
const initial = () => (profile.name || 'S').trim().charAt(0).toUpperCase();
function fillAvatar(el) {
  if (profile.hasAvatar) {
    const img = h('img', { src: `/profile-avatar?v=${profile.version}`, alt: '', style: 'width:100%;height:100%;border-radius:50%;object-fit:cover;display:block' });
    img.onerror = () => { el.replaceChildren(initial()); };
    el.replaceChildren(img);
  } else el.replaceChildren(initial());
}
function meAvatar(cls) {
  const el = h('div', { class: cls + ' me-avatar' });
  fillAvatar(el);
  if (cls === 'me') { el.style.cursor = 'pointer'; el.addEventListener('click', () => navigate('/feed/you')); }
  return el;
}
function refreshProfileUi() {
  document.querySelectorAll('.me-avatar, .big-avatar').forEach(fillAvatar);
  const nameEl = document.querySelector('.you-name'); if (nameEl) nameEl.textContent = displayName();
  document.querySelector('.edit-profile') && (document.querySelector('.edit-profile').hidden = !profile.kidCanEdit);
}
// Center-crop to a square and downscale in the browser so the server only ever stores a small image.
function squareJpeg(file, size = 256) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file), img = new Image();
    img.onload = () => {
      const side = Math.min(img.width, img.height), c = document.createElement('canvas');
      c.width = c.height = size;
      c.getContext('2d').drawImage(img, (img.width - side) / 2, (img.height - side) / 2, side, side, 0, 0, size, size);
      URL.revokeObjectURL(url);
      c.toBlob(b => b ? resolve(b) : reject(new Error('encode')), 'image/jpeg', 0.9);
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('decode')); };
    img.src = url;
  });
}
function openProfileEditor() {
  const big = h('div', { class: 'big big-avatar', style: 'width:96px;height:96px;font-size:40px' });
  fillAvatar(big);
  const file = h('input', { type: 'file', accept: 'image/*', hidden: true });
  const name = h('input', { type: 'text', maxlength: '40', value: profile.name, placeholder: 'Your name', 'aria-label': 'Name',
    style: 'width:100%;padding:10px 0;background:none;border:0;border-bottom:1px solid #666;color:var(--text);font:inherit;font-size:16px;outline:none' });
  const note = h('div', { style: 'color:var(--text-2);font-size:12px;margin-top:8px;min-height:16px' });
  const upd = p => { profile = p; refreshProfileUi(); fillAvatar(big); };
  file.addEventListener('change', async () => {
    const f = file.files[0]; if (!f) return;
    note.textContent = 'Uploading…';
    try {
      const blob = await squareJpeg(f);
      const r = await fetch('/api/profile/avatar', { method: 'POST', headers: { 'Content-Type': 'image/jpeg' }, body: blob });
      if (!r.ok) throw new Error(r.status);
      upd(await r.json()); note.textContent = '';
    } catch { note.textContent = 'That picture couldn’t be used. Try a different one.'; }
    file.value = '';
  });
  const close = dialog('Edit profile', h('div', null,
    h('div', { style: 'display:flex;align-items:center;gap:20px;margin:8px 0 20px' }, big,
      h('div', { style: 'display:flex;flex-direction:column;gap:8px' },
        h('button', { class: 'btn', onclick: () => file.click() }, 'Change picture'),
        h('button', { class: 'btn', onclick: async () => upd(await api.post('/api/profile/avatar/clear', {})) }, 'Remove picture'))),
    file, name, note,
    h('div', { style: 'display:flex;justify-content:flex-end;gap:8px;margin-top:20px' },
      h('button', { class: 'btn', onclick: () => close() }, 'Cancel'),
      h('button', { class: 'btn blue', onclick: async () => { upd(await api.post('/api/profile', { name: name.value })); close(); } }, 'Save'))));
  name.focus();
}

// ------------------------------------------------------------------- shell
const app = document.getElementById('app');
let shell = {};
let guideData = { channels: [] };

function buildShell() {
  const input = h('input', { type: 'text', placeholder: 'Search', 'aria-label': 'Search', autocomplete: 'off' });
  const doSearch = () => { const q = input.value.trim(); if (q) navigate(`/results?search_query=${encodeURIComponent(q)}`); };
  input.addEventListener('keydown', e => { if (e.key === 'Enter') doSearch(); });
  const bell = h('button', { class: 'icon-btn', 'data-pop': '', 'aria-label': 'Notifications', onclick: e => {
    popover(e.currentTarget, h('div', { style: 'width:320px' }, h('div', { class: 'ph' }, 'Notifications'),
      h('div', { style: 'padding:32px 16px 40px;text-align:center;color:var(--text-2);line-height:22px' }, 'Your notifications live here', h('br'), 'Subscribe to channels to hear about new videos.')), { align: 'right' });
  } }, icon('bell'));
  const header = h('header', { id: 'masthead' },
    h('div', { class: 'mh-start' },
      h('button', { class: 'icon-btn', 'aria-label': 'Guide', onclick: toggleGuide }, icon('menu')),
      link('/', { class: 'logo', 'aria-label': 'Stillwater home' },
        h('img', { src: '/icons/logo-mark.png', alt: '', width: 28, height: 28 }),
        h('span', null, 'Stillwater'))),
    h('div', { class: 'mh-center' },
      h('button', { class: 'icon-btn mback', 'aria-label': 'Back', onclick: () => document.body.classList.remove('m-search') }, icon('back')),
      h('div', { class: 'search' }, input, h('button', { 'aria-label': 'Search', onclick: doSearch }, icon('search'))),
      h('button', { class: 'icon-btn mic', 'aria-label': 'Search with your voice', onclick: () => toast('Voice search isn’t available on this device') }, icon('mic'))),
    h('div', { class: 'mh-end' }, bell,
      h('button', { class: 'icon-btn msearch-btn', 'aria-label': 'Search', onclick: () => { document.body.classList.add('m-search'); input.focus(); } }, icon('search')),
      meAvatar('me')));
  const guide = h('nav', { id: 'guide' });
  const page = h('main', { id: 'page' });
  const backdrop = h('div', { class: 'guide-backdrop', onclick: () => document.body.classList.remove('guide-overlay') });
  const bottomnav = h('nav', { id: 'bottomnav', 'aria-label': 'Main' });
  app.append(header, guide, backdrop, page, bottomnav);
  shell = { header, guide, page, input, bottomnav };
  input.addEventListener('keydown', e => { if (e.key === 'Enter') document.body.classList.remove('m-search'); });
  document.body.classList.add(store.get('guide', true) ? 'guide-open' : 'guide-mini-mode');
  window.addEventListener('keydown', e => {
    if (e.key === '/' && !/INPUT|TEXTAREA/.test(document.activeElement.tagName)) { e.preventDefault(); input.focus(); }
  });
}
function toggleGuide() {
  const b = document.body;
  if (b.classList.contains('page-watch') || window.innerWidth <= 1015 && b.classList.contains('guide-open') === false && false) {
    b.classList.toggle('guide-overlay'); return;
  }
  const open = !b.classList.contains('guide-open');
  b.classList.toggle('guide-open', open);
  b.classList.toggle('guide-mini-mode', !open);
  store.set('guide', open);
}
function renderGuide() {
  const path = location.pathname;
  const item = (href, ic, label) => link(href, { class: 'guide-item' + (path === href ? ' active' : '') }, icon(ic), h('span', null, label));
  const full = h('div', { class: 'guide-full' },
    h('div', { class: 'guide-head' }, h('button', { class: 'icon-btn', onclick: () => document.body.classList.remove('guide-overlay'), 'aria-label': 'Close guide' }, icon('menu')),
      link('/', { class: 'logo', style: 'margin-left:12px' }, h('img', { src: '/icons/logo-mark.png', alt: '', width: 28, height: 28 }), h('span', null, 'Stillwater'))),
    item('/', 'home', 'Home'), item('/shorts', 'shorts', 'Shorts'), item('/feed/subscriptions', 'subs', 'Subscriptions'),
    h('div', { class: 'guide-sep' }),
    h('div', { class: 'guide-title' }, 'Explore'),
    item('/feed/music', 'music', 'Music'),
    h('div', { class: 'guide-sep' }),
    h('div', { class: 'guide-title' }, 'You'),
    item('/feed/history', 'history', 'History'), item('/feed/playlists', 'playlists', 'Playlists'),
    item('/playlist?list=watch_later', 'later', 'Watch later'), item('/feed/liked', 'liked', 'Liked videos'));
  const subbed = guideData.channels.filter(c => c.subscribed);
  if (subbed.length) {
    full.append(h('div', { class: 'guide-sep' }), link('/feed/channels', { class: 'guide-title' }, 'Subscriptions'));
    subbed.forEach(c => full.append(link(`/channel/${c.key}`, { class: 'guide-item' + (path === `/channel/${c.key}` ? ' active' : '') },
      avatarImg(c), h('span', null, c.name))));
  }
  const mini = h('div', { class: 'guide-mini' },
    ...[['/', 'home', 'Home'], ['/shorts', 'shorts', 'Shorts'], ['/feed/subscriptions', 'subs', 'Subscriptions'], ['/feed/you', 'playlists', 'You']]
      .map(([href, ic, label]) => link(href, { class: 'mini-item' }, icon(ic), label)));
  shell.guide.replaceChildren(full, mini);
  renderBottomNav();
}
function renderBottomNav() {
  const path = location.pathname;
  const on = href => (href === '/' ? path === '/' : path.startsWith(href)) ? ' on' : '';
  const tab = (href, ic, label) => link(href, { class: 'tab-item' + on(href) }, ic, label);
  shell.bottomnav.replaceChildren(
    tab('/', icon('home'), 'Home'),
    tab('/shorts', icon('shorts'), 'Shorts'),
    tab('/feed/subscriptions', icon('subs'), 'Subscriptions'),
    tab('/feed/you', meAvatar('me-dot'), 'You'));
}
async function refreshGuide() {
  try { guideData = await api.get('/api/channels'); } catch { /* keep old */ }
  renderGuide();
}

// ------------------------------------------------------------------ router
let routeToken = 0;
let pageCleanup = null;
function navigate(url, replace) {
  history[replace ? 'replaceState' : 'pushState']({}, '', url);
  route();
}
document.addEventListener('click', e => {
  const a = e.target.closest('a[data-link]');
  if (!a || e.defaultPrevented || e.button || e.metaKey || e.ctrlKey || e.shiftKey) return;
  e.preventDefault();
  closePopovers();
  navigate(a.getAttribute('href'));
});
window.addEventListener('popstate', route);

async function route() {
  const token = ++routeToken;
  if (pageCleanup) { try { pageCleanup(); } catch { /* ignore */ } pageCleanup = null; }
  const u = new URL(location.href);
  const p = u.pathname;
  const b = document.body;
  b.classList.remove('guide-overlay');
  b.classList.toggle('page-watch', p === '/watch');
  b.classList.toggle('page-sublist', p === '/feed/channels');
  b.classList.toggle('page-shorts', p === '/shorts' || p.startsWith('/shorts/'));
  window.scrollTo(0, 0);
  if (kidStatus.shortsLocked || lockEl) applyStatus(kidStatus);
  renderGuide();
  shell.page.replaceChildren();
  try {
    let r;
    if (p === '/') r = await pageHome();
    else if (p === '/watch') r = await pageWatch(u.searchParams.get('v'));
    else if (p === '/results') r = await pageResults(u.searchParams.get('search_query') || '');
    else if (p.startsWith('/channel/')) r = await pageChannel(p.split('/')[2], u.searchParams.get('tab') || 'videos');
    else if (p === '/feed/music') r = await pageMusic(u.searchParams.get('c') || '');
    else if (p === '/feed/saved-shorts') r = await pageSavedShorts();
    else if (p === '/feed/you') r = await pageYou();
    else if (p === '/feed/subscriptions') r = await pageSubs();
    else if (p === '/feed/channels') r = await pageSubList();
    else if (p === '/feed/history') r = await pageFeed('Watch history', '/api/history', 'Nothing watched yet', 'Videos you watch will show up here.');
    else if (p === '/feed/liked') r = await pageFeed('Liked videos', '/api/liked', 'No liked videos yet', 'Videos you like will show up here.', 'liked');
    else if (p === '/feed/playlists') r = await pagePlaylists();
    else if (p === '/playlist') r = await pagePlaylist(u.searchParams.get('list'));
    else if (p === '/shorts' || p.startsWith('/shorts/')) r = await pageShorts(p.split('/')[2]);
    else r = { node: emptyState('This page isn’t available', 'Try going back to the home page.') };
    if (token !== routeToken) { r && r.cleanup && r.cleanup(); return; }
    document.title = (r.title ? r.title + ' - ' : '') + 'Stillwater';
    shell.input.value = p === '/results' ? (u.searchParams.get('search_query') || '') : shell.input.value;
    shell.page.replaceChildren(r.node);
    pageCleanup = r.cleanup || null;
    if (r.after) r.after();
  } catch (e) {
    if (token !== routeToken) return;
    console.error(e);
    shell.page.replaceChildren(String(e && e.message) === '404'
      ? emptyState('This video isn’t available', 'It may have been removed. Try going back to the home page.')
      : emptyState('Something went wrong', 'Please try again in a moment.'));
  }
}

// ------------------------------------------------------------------- pages
async function pageHome() {
  let seed = '0';
  try { seed = sessionStorage.getItem('sw.homeSeed') || String(Date.now()); sessionStorage.setItem('sw.homeSeed', seed); } catch { /* ignore */ }
  const data = await api.get('/api/home?seed=' + seed);
  guideData = { channels: data.channels }; renderGuide();
  const wrap = h('div');
  const gridHost = h('div');
  let active = 'All';
  const channelsWithVideos = [...new Set(data.videos.map(v => v.channel))].slice(0, 14);
  const chipHost = h('div');
  const paint = () => {
    chipHost.replaceChildren(chipsRow(['All', 'Music', ...channelsWithVideos], active, label => { if (label === 'Music') { navigate('/feed/music'); return; } active = label; paint(); }));
    const list = active === 'All' ? data.videos : data.videos.filter(v => v.channel === active);
    const first = list.slice(0, 8), rest = list.slice(8);
    gridHost.replaceChildren(
      list.length ? h('div', { class: 'grid' }, first.map(videoCard)) : emptyState('No videos here yet', 'New videos will appear after the next download.'),
      active === 'All' ? shortsShelf(data.shorts) : null,
      rest.length ? h('div', { class: 'grid' }, rest.map(videoCard)) : null);
  };
  paint();
  wrap.append(chipHost, gridHost);
  return { node: wrap };
}

async function pageResults(q) {
  const data = await api.get('/api/search?q=' + encodeURIComponent(q));
  const wrap = h('div', { style: 'max-width:1096px;margin:0 auto;padding:24px 24px 40px' });
  if (!data.videos.length) return { title: q, node: emptyState('No results found', 'Try different keywords.') };
  data.videos.forEach(v => wrap.append(h('div', { style: 'display:flex;gap:16px;margin-bottom:16px' },
    link(`/${v.short ? 'shorts' : 'watch?v='}${v.short ? '/' + v.id : v.id}`, { style: 'flex:none;width:min(360px,40vw)' }, thumbEl(v)),
    h('div', { style: 'min-width:0' },
      link(`/${v.short ? 'shorts/' + v.id : 'watch?v=' + v.id}`, null, h('h3', { class: 'title', style: 'font-size:18px;line-height:26px;font-weight:400;margin:0 0 4px' }, v.title)),
      h('div', { class: 'meta', style: 'font-size:12px;color:var(--text-2);margin-bottom:12px' }, statsEl(v)),
      h('div', { style: 'display:flex;align-items:center;gap:8px;font-size:12px;color:var(--text-2)' }, avatarImg(v, 'avatar'), link(`/channel/${v.channelKey}`, null, v.channel))))));
  wrap.querySelectorAll('.avatar').forEach(a => { a.style.width = a.style.height = '24px'; });
  return { title: q, node: wrap };
}

async function pageFeed(title, url, emptyTitle, emptyBody, playList) {
  const data = await api.get(url);
  const node = h('div', null, h('div', { class: 'page-title' }, title),
    playList && data.videos.some(v => !v.short) ? h('div', { style: 'padding:0 24px 8px' }, playButtons(playList)) : null,
    data.videos.length ? h('div', { class: 'grid' }, data.videos.map(videoCard)) : emptyState(emptyTitle, emptyBody));
  return { title, node };
}

async function pageYou() {
  const [hist, lib] = await Promise.all([api.get('/api/history'), api.get('/api/library')]);
  const hcard = v => link(`/watch?v=${v.id}`, { class: 'hcard' }, thumbEl(v), h('h3', { class: 'title' }, v.title), h('div', { class: 'meta' }, v.channel));
  // One Library row: thumbnail of the first video in the list, then its name and size.
  const libRow = r => {
    const thumb = h('div', { class: 'lib-thumb' + (r.short ? ' short' : '') });
    if (r.thumb) { const img = h('img', { src: `/thumb/${r.thumb}`, alt: '', loading: 'lazy' }); img.onerror = () => img.remove(); thumb.append(img); }
    else thumb.append(icon(r.key === 'liked' ? 'liked' : r.key === 'saved-shorts' ? 'shorts' : r.key === 'pl-1' ? 'later' : 'playlists', 28));
    return link(r.href, { class: 'lib-row' }, thumb,
      h('div', { class: 'lib-info' }, h('div', { class: 'lib-title' }, r.title), h('div', { class: 'lib-sub' }, `${r.count} video${r.count === 1 ? '' : 's'}`)));
  };
  const node = h('div', null,
    h('div', { class: 'you-head' }, (() => { const b = h('div', { class: 'big big-avatar' }); fillAvatar(b); return b; })(),
      h('div', null, h('h1', { class: 'you-name' }, displayName()),
        h('button', { class: 'btn edit-profile', style: 'margin-top:8px', hidden: !profile.kidCanEdit, onclick: openProfileEditor }, 'Edit profile'))),
    hist.videos.length ? h('div', { class: 'you-sec' }, h('div', { class: 'sh' }, 'History', link('/feed/history', null, 'View all')), h('div', { class: 'hrow' }, hist.videos.slice(0, 10).map(hcard))) : null,
    h('div', { class: 'you-sec' }, h('div', { class: 'sh' }, 'Library'), h('div', { class: 'lib-list' }, lib.rows.map(libRow))));
  return { title: displayName(), node };
}

// ----------------------------------------------------------- subscriptions
// "..." menu on a video card: save for later, save to a playlist, share.
function moreMenu(anchor, v) {
  const row = (ic, label, fn) => h('button', { class: 'row', onclick: () => { closePopovers(); fn(); } }, icon(ic), h('span', { class: 'n' }, label));
  popover(anchor, h('div', { style: 'min-width:240px' },
    row('later', 'Save to Watch later', async () => {
      try {
        const { playlists } = await api.get('/api/playlists');
        const wl = playlists.find(p => p.builtin === 'watch_later');
        if (wl) { await api.post('/api/playlist/save', { video: v.id, playlist: wl.id, value: true }); toast('Saved to Watch later'); }
      } catch { /* ignore */ }
    }),
    row('save', 'Save to playlist', () => openSave(anchor, v, 'right')),
    row('share', 'Share', () => openShare(v))), { align: 'right' });
}

// Channel avatar with the blue "new videos" dot.
function subAvatar(c, size) {
  const img = h('img', { class: 'avatar', src: avatarUrl(c.key), alt: '', style: `width:${size}px;height:${size}px` });
  img.onerror = () => { img.style.visibility = 'hidden'; };
  return h('div', { class: 'sub-av', style: `width:${size}px;height:${size}px` }, img, c.new ? h('span', { class: 'new-dot' }) : null);
}
const byRelevance = (a, b) => (b.new - a.new) || (b.latest - a.latest);

async function pageSubs() {
  const data = await api.get('/api/subscriptions');
  if (!data.channels.length) {
    return { title: 'Subscriptions', node: emptyState('Don’t miss new videos', 'Subscribe to a channel and its newest videos will show up here.') };
  }
  const strip = h('div', { class: 'sub-strip-wrap' },
    h('div', { class: 'sub-strip' }, [...data.channels].sort(byRelevance).map(c =>
      link(`/channel/${c.key}`, { class: 'sub-chip' }, subAvatar(c, 56), h('div', { class: 'sub-name' }, c.name)))),
    link('/feed/channels', { class: 'sub-all' }, 'All'));
  const card = v => videoCard(v, { menu: true });
  const node = h('div', { class: 'subs-page' }, strip,
    data.relevant.length ? h('div', { class: 'sub-sec' }, h('h2', null, 'Most relevant'), h('div', { class: 'car' }, data.relevant.map(card))) : null,
    data.videos.length ? h('div', { class: 'grid' }, data.videos.map(card)) : null,
    !data.relevant.length && !data.videos.length ? emptyState('No videos yet', 'New videos from your subscriptions will show up here.') : null);
  return { title: 'Subscriptions', node };
}

async function pageSubList() {
  const data = await api.get('/api/subscriptions');
  let chans = data.channels, sort = 'relevant';
  const SORTS = { relevant: 'Most relevant', activity: 'New activity', az: 'A–Z' };
  const list = h('div', { class: 'sub-list' });
  const sortBtn = h('button', { class: 'sort-btn', 'data-pop': '', onclick: e => {
    popover(e.currentTarget, h('div', { style: 'min-width:200px' }, Object.entries(SORTS).map(([k, label]) =>
      h('button', { class: 'row', onclick: () => { sort = k; closePopovers(); paint(); } },
        h('span', { style: 'width:24px;display:inline-block' }, sort === k ? '✓' : ''), h('span', { class: 'n' }, label)))));
  } });
  const bellIcon = n => n === 'all' ? 'bellOn' : n === 'none' ? 'bellOff' : 'bell';
  const notifMenu = (anchor, c, pill) => {
    const opt = (val, label, ic) => h('button', { class: 'row', onclick: async () => {
      closePopovers(); c.notif = val; pill.replaceChildren(icon(bellIcon(val), 20), icon('chevron', 16));
      try { await api.post('/api/sub-pref', { key: c.key, value: val }); } catch { /* ignore */ }
    } }, icon(ic), h('span', { class: 'n' }, label), c.notif === val ? '✓' : null);
    popover(anchor, h('div', { style: 'min-width:240px' },
      opt('all', 'All', 'bellOn'), opt('personalized', 'Personalized', 'bell'), opt('none', 'None', 'bellOff'),
      h('button', { class: 'row', style: 'border-top:1px solid var(--border)', onclick: async () => {
        closePopovers();
        try { await api.post('/api/subscribe', { key: c.key, value: false }); } catch { /* ignore */ }
        chans = chans.filter(x => x.key !== c.key); paint(); refreshGuide(); toast(`Unsubscribed from ${c.name}`);
      } }, icon('close'), h('span', { class: 'n' }, 'Unsubscribe'))), { align: 'right' });
  };
  function paint() {
    sortBtn.replaceChildren(SORTS[sort], icon('chevron', 20));
    const sorted = [...chans];
    if (sort === 'az') sorted.sort((a, b) => a.name.localeCompare(b.name));
    else if (sort === 'activity') sorted.sort((a, b) => b.latest - a.latest);
    else sorted.sort(byRelevance);
    list.replaceChildren(...sorted.map(c => {
      const pill = h('button', { class: 'bell-pill', 'data-pop': '', 'aria-label': 'Notification settings', onclick: e => { e.preventDefault(); e.stopPropagation(); notifMenu(e.currentTarget, c, pill); } },
        icon(bellIcon(c.notif), 20), icon('chevron', 16));
      return link(`/channel/${c.key}`, { class: 'sub-row' }, subAvatar(c, 48), h('div', { class: 'sub-rname' }, c.name), pill);
    }));
    if (!sorted.length) list.append(emptyState('No subscriptions yet', 'Channels you subscribe to will be listed here.'));
  }
  paint();
  const top = h('div', { class: 'sub-top' },
    h('button', { class: 'icon-btn', 'aria-label': 'Back', onclick: () => navigate('/feed/subscriptions') }, icon('back')),
    h('div', { class: 'sub-top-title' }, 'All subscriptions'),
    h('button', { class: 'icon-btn', 'aria-label': 'Search', onclick: () => { document.body.classList.add('m-search'); shell.input.focus(); } }, icon('search')));
  return { title: 'All subscriptions', node: h('div', null, top, h('div', { class: 'sub-list-wrap' }, sortBtn, list)) };
}

async function pageSavedShorts() {
  const data = await api.get('/api/saved-shorts');
  const node = h('div', null, h('div', { class: 'page-title' }, 'Saved Shorts'),
    data.videos.length
      ? h('div', { class: 'shelf' }, h('div', { class: 'shelf-row', style: 'flex-wrap:wrap' }, data.videos.map(v => shortCard(v))))
      : emptyState('No saved Shorts yet', 'Use “Save” on a Short to keep it here.'));
  return { title: 'Saved Shorts', node };
}

async function pagePlaylists() {
  const { playlists } = await api.get('/api/playlists');
  const node = h('div', null, h('div', { class: 'page-title' }, 'Playlists'),
    h('div', { class: 'grid' }, playlists.map(pl => link(`/playlist?list=${pl.builtin || pl.id}`, { class: 'vcard' },
      h('div', { class: 'thumb', style: 'display:grid;place-items:center' }, icon(pl.builtin === 'watch_later' ? 'later' : 'playlists', 48)),
      h('div', { class: 'detail' }, h('div', null, h('h3', { class: 'title' }, pl.name), h('div', { class: 'meta' }, `${pl.count} video${pl.count === 1 ? '' : 's'}`)))))));
  return { title: 'Playlists', node };
}
async function pagePlaylist(listId) {
  const { playlists } = await api.get('/api/playlists');
  const pl = playlists.find(p => String(p.builtin || p.id) === String(listId));
  if (!pl) return { node: emptyState('Playlist not found', '') };
  const data = await api.get('/api/playlist?id=' + pl.id);
  return { title: pl.name, node: h('div', null, h('div', { class: 'page-title' }, pl.name), data.videos.some(v => !v.short) ? h('div', { style: 'padding:0 24px 8px' }, playButtons(String(pl.builtin || pl.id))) : null,
    data.videos.length ? h('div', { class: 'grid' }, data.videos.map(videoCard)) : emptyState('This playlist is empty', 'Use “Save” on a video to add it here.')) };
}

async function pageChannel(key, tab) {
  const data = await api.get('/api/channel?key=' + encodeURIComponent(key));
  const c = data.channel;
  api.post('/api/seen', { key: c.key }).catch(() => {});
  const subBtn = subscribeButton(c);
  const list = tab === 'shorts' ? data.shorts : data.videos;
  const info = [subsText(c.subscribers), `${data.videos.length + data.shorts.length} videos`].filter(Boolean).join(' • ');
  const banner = h('div', { class: 'ch-banner' });
  if (c.hasBanner) { const img = h('img', { src: `/banner/${c.key}`, alt: '' }); img.onerror = () => img.remove(); banner.append(img); }
  const node = h('div', null, banner,
    h('div', { class: 'ch-head' }, avatarImg(c), h('div', null,
      h('h1', null, c.name), h('div', { class: 'sub-line' }, info, c.description ? h('div', { style: 'max-width:560px;margin-top:4px;overflow:hidden;white-space:nowrap;text-overflow:ellipsis' }, c.description) : null),
      subBtn)),
    h('div', { class: 'tabs' },
      link(`/channel/${c.key}`, { class: 'tab' + (tab !== 'shorts' ? ' active' : '') }, 'Videos'),
      link(`/channel/${c.key}?tab=shorts`, { class: 'tab' + (tab === 'shorts' ? ' active' : '') }, 'Shorts')),
    list.length
      ? (tab === 'shorts' ? h('div', { class: 'shelf', style: 'padding-top:24px' }, h('div', { class: 'shelf-row', style: 'flex-wrap:wrap' }, list.map(v => shortCard(v, c.key))))
        : h('div', { class: 'grid', style: 'padding-top:24px' }, list.map(videoCard)))
      : emptyState('Nothing here yet', ''));
  return { title: c.name, node };
}

function subscribeButton(channel, onChange) {
  const btn = h('button', { class: 'btn sub', 'aria-pressed': 'false' });
  const paint = () => {
    btn.className = 'btn sub' + (channel.subscribed ? ' on' : '');
    btn.replaceChildren(...(channel.subscribed ? [icon('bellOn', 20), 'Subscribed'] : ['Subscribe']));
  };
  btn.addEventListener('click', async () => {
    channel.subscribed = !channel.subscribed; paint();
    try { await api.post('/api/subscribe', { key: channel.key, value: channel.subscribed }); } catch { channel.subscribed = !channel.subscribed; paint(); }
    if (onChange) onChange(channel.subscribed);
    refreshGuide();
  });
  paint();
  return btn;
}

// ------------------------------------------------------------------ shorts
// Full-screen vertical feed. Scroll-snap does the swiping; only the active short
// and its neighbours hold a live <video>, everything else is a poster image.
async function pageShorts(startId) {
  const u = new URL(location.href);
  const ckey = u.searchParams.get('c') || '';
  let seed = '0';
  try { seed = sessionStorage.getItem('sw.shortsSeed') || String(Date.now()); sessionStorage.setItem('sw.shortsSeed', seed); } catch { /* ignore */ }
  const data = await api.get(`/api/shorts?seed=${seed}&start=${encodeURIComponent(startId || '')}&c=${encodeURIComponent(ckey)}`);
  const items = data.items;
  if (!items.length) return { title: 'Shorts', node: emptyState('No Shorts yet', 'New Shorts will show up after the next download.') };
  const cfg = data.settings;
  let muted = store.get('shorts.muted', cfg.startMuted);
  const cleanups = [];

  const feed = h('div', { class: 's-feed', tabindex: '0' });
  const secs = items.map((it, i) => ({ it, i, el: h('section', { class: 's-section', 'data-i': i }), video: null, hydrated: false }));
  secs.forEach(s => feed.append(s.el));
  const wrapper = h('div', { class: 's-page' }, feed);
  let active = -1;
  let soundBlocked = false;
  const restoreSound = () => {
    if (!soundBlocked) return;
    soundBlocked = false; muted = store.get('shorts.muted', cfg.startMuted);
    secs.forEach(s => { if (s.video) s.video.muted = muted; paintMute(s); });
  };
  ['pointerdown', 'keydown'].forEach(ev => { document.addEventListener(ev, restoreSound, true); cleanups.push(() => document.removeEventListener(ev, restoreSound, true)); });

  // --- per-section UI
  const paintLike = s => {
    const it = s.it, n = it.likes != null ? it.likes + (it.liked === 1 ? 1 : 0) : null;
    s.likeBtn.classList.toggle('on', it.liked === 1);
    s.likeBtn.querySelector('.s-ric').replaceChildren(icon(it.liked === 1 ? 'heartOn' : 'heart', 28));
    s.likeBtn.querySelector('.s-rlbl').textContent = n != null ? compact(n) : 'Like';
  };
  const setLike = async (s, val) => {
    s.it.liked = s.it.liked === val ? 0 : val; paintLike(s);
    try { await api.post('/api/like', { id: s.it.id, value: s.it.liked }); } catch { /* ignore */ }
  };
  const railBtn = (name, label, onclick, cls) => h('button', { class: 's-rbtn ' + (cls || ''), onclick: e => { e.stopPropagation(); onclick(e); }, 'aria-label': label },
    h('span', { class: 's-ric' }, icon(name, 28)), h('span', { class: 's-rlbl' }, label));

  function hydrate(s) {
    if (s.hydrated) return;
    s.hydrated = true;
    const it = s.it;
    const poster = h('img', { class: 's-poster', src: `/thumb/${it.id}`, alt: '' });
    poster.onerror = () => poster.remove();
    s.poster = poster;
    const tap = h('div', { class: 's-tap' });
    const flash = h('div', { class: 'center-flash' });
    const heart = h('div', { class: 's-heart' }, icon('heartOn', 96));
    const spinner = h('div', { class: 'spinner' });
    const bar = h('div', { class: 's-bar', role: 'slider', 'aria-label': 'Seek' }, h('div', { class: 's-track' }, h('div', { class: 's-played' })));
    s.flash = flash; s.spinner = spinner; s.played = bar.querySelector('.s-played'); s.bar = bar;

    const muteBtn = h('button', { class: 's-circle s-mute', 'aria-label': 'Mute', onclick: e => { e.stopPropagation(); setMuted(!muted); } });
    s.muteBtn = muteBtn;
    const searchBtn = h('button', { class: 's-circle s-searchbtn', 'aria-label': 'Search', onclick: e => { e.stopPropagation(); document.body.classList.add('m-search'); shell.input.focus(); } }, icon('search', 24));
    const top = h('div', { class: 's-top' }, muteBtn, searchBtn);

    s.likeBtn = railBtn('heart', 'Like', () => setLike(s, 1));
    const saveBtn = railBtn('bookmark', 'Save', e => openSave(e.currentTarget, it, 'right'));
    saveBtn.setAttribute('data-pop', '');
    saveBtn.querySelector('.s-ric').replaceChildren(icon('bookmark', 24));
    const shareBtn = railBtn('share', 'Share', () => openShare(it, true));
    const av = link(`/channel/${it.channelKey}`, { class: 's-rav', 'aria-label': it.channel }, avatarImg(it, 'avatar'));
    const rail = h('div', { class: 's-rail' }, s.likeBtn, saveBtn, shareBtn, av);
    paintLike(s);

    const info = h('div', { class: 's-info' },
      h('div', { class: 's-chan' }, link(`/channel/${it.channelKey}`, { class: 's-cav' }, avatarImg(it, 'avatar')),
        link(`/channel/${it.channelKey}`, { class: 's-cname' }, it.channel)),
      h('div', { class: 's-title' }, it.title));

    const stage = h('div', { class: 's-stage' }, poster, tap, flash, heart, spinner, top, h('div', { class: 's-grad' }), info, bar);
    s.stage = stage;
    s.el.replaceChildren(h('div', { class: 's-wrap' }, stage, rail));

    // tap = play/pause, double tap = like
    let lastTap = 0;
    tap.addEventListener('click', e => {
      const now = Date.now();
      if (now - lastTap < 320) {                       // double tap
        lastTap = 0; clearTimeout(s.tapTimer);
        if (s.it.liked !== 1) setLike(s, 1);
        const r = stage.getBoundingClientRect();
        heart.style.left = e.clientX - r.left + 'px'; heart.style.top = e.clientY - r.top + 'px';
        heart.classList.remove('go'); void heart.offsetWidth; heart.classList.add('go');
        return;
      }
      lastTap = now;
      clearTimeout(s.tapTimer);
      s.tapTimer = setTimeout(() => togglePlay(s), 260);
    });

    // scrubbing
    const frac = e => { const r = bar.getBoundingClientRect(); return Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)); };
    let drag = false;
    bar.addEventListener('pointerdown', e => { e.stopPropagation(); drag = true; bar.classList.add('drag'); bar.setPointerCapture(e.pointerId); seekTo(s, frac(e)); });
    bar.addEventListener('pointermove', e => { if (drag) seekTo(s, frac(e)); });
    bar.addEventListener('pointerup', () => { drag = false; bar.classList.remove('drag'); });
    bar.addEventListener('click', e => e.stopPropagation());
    paintMute(s);
  }

  function seekTo(s, f) {
    if (!s.video || !isFinite(s.video.duration)) return;
    s.video.currentTime = f * s.video.duration;
    s.played.style.width = f * 100 + '%';
  }
  function paintMute(s) {
    if (s.muteBtn) s.muteBtn.replaceChildren(icon(muted ? 'mute' : 'vol', 24));
  }
  function setMuted(m) {
    muted = m; store.set('shorts.muted', m);
    secs.forEach(s => { if (s.video) s.video.muted = m; paintMute(s); });
  }
  function togglePlay(s) {
    if (!s.video) return;
    if (s.video.paused) { s.video.play().catch(() => {}); s.flash.replaceChildren(icon('play', 40)); }
    else { s.video.pause(); s.flash.replaceChildren(icon('pause', 40)); }
    s.flash.classList.remove('go'); void s.flash.offsetWidth; s.flash.classList.add('go');
  }

  function ensureVideo(s, preload) {
    hydrate(s);
    if (s.video) { s.video.preload = preload; return; }
    const v = h('video', { class: 's-video', playsinline: '', preload, muted: muted ? '' : null, src: `/media/${s.it.id}`, 'data-vid': s.it.id });
    v.muted = muted;
    if (cfg.loop && !cfg.autoAdvance) v.loop = true;
    v.addEventListener('loadedmetadata', () => {
      // 9:16 clips fill the screen; anything wider stays letterboxed instead of being cropped.
      const r = v.videoWidth / v.videoHeight;
      v.classList.toggle('cover', r > 0.5 && r < 0.62);
    });
    v.addEventListener('timeupdate', () => { if (v.duration && !s.bar.classList.contains('drag')) s.played.style.width = (v.currentTime / v.duration) * 100 + '%'; });
    v.addEventListener('waiting', () => s.stage.classList.add('buffering'));
    v.addEventListener('playing', () => { s.stage.classList.remove('buffering', 'paused'); s.poster && s.poster.classList.add('hide'); });
    v.addEventListener('canplay', () => s.stage.classList.remove('buffering'));
    v.addEventListener('pause', () => { if (!v.ended) s.stage.classList.add('paused'); });
    v.addEventListener('ended', () => { if (cfg.autoAdvance && s.i === active) go(1); });
    s.stage.prepend(v);
    s.video = v;
  }
  function dropVideo(s) {
    if (!s.video) return;
    s.video.pause(); s.video.removeAttribute('src'); s.video.load(); s.video.remove(); s.video = null;
    s.poster && s.poster.classList.remove('hide');
    if (s.played) s.played.style.width = '0';
  }
  function saveProgress(s) {
    if (!s || !s.video || s.video.currentTime < 1) return;
    api.post('/api/progress', { id: s.it.id, pos: 0 }, true).catch(() => {});   // shorts always restart; this just records the view in History
  }

  function activate(i) {
    if (i === active) return;
    const prev = secs[active];
    if (prev) { saveProgress(prev); }
    active = i;
    secs.forEach(s => {
      const d = s.i - i;
      if (d === 0) ensureVideo(s, 'auto');
      else if (d === 1 || d === -1) ensureVideo(s, d === 1 ? 'auto' : 'metadata');
      else dropVideo(s);
      if (d !== 0 && s.video) { s.video.pause(); }
    });
    const cur = secs[i];
    cur.video.currentTime = 0;
    cur.video.muted = muted;
    cur.video.play().catch(() => {
      // The browser blocked sound before any tap. Play silently for now and flag it so the
      // first touch or key press brings the sound back (this does not change the saved choice).
      soundBlocked = true; cur.video.muted = true; muted = true; secs.forEach(paintMute);
      cur.video.play().catch(() => {});
    });
    history.replaceState({}, '', `/shorts/${cur.it.id}${ckey ? '?c=' + ckey : ''}`);
    document.title = cur.it.title + ' - Stillwater';
    api.post('/api/progress', { id: cur.it.id, pos: 0 }).catch(() => {});
  }

  // --- which section is on screen?
  const hydrateObs = new IntersectionObserver(es => es.forEach(e => { if (e.isIntersecting) hydrate(secs[+e.target.dataset.i]); }), { root: feed, rootMargin: '150% 0px' });
  secs.forEach(s => hydrateObs.observe(s.el));
  const activeObs = new IntersectionObserver(es => es.forEach(e => { if (e.isIntersecting && e.intersectionRatio >= 0.6) activate(+e.target.dataset.i); }), { root: feed, threshold: [0.6] });
  secs.forEach(s => activeObs.observe(s.el));
  cleanups.push(() => { hydrateObs.disconnect(); activeObs.disconnect(); });

  // --- navigation
  function go(d) {
    let n = active + d;
    if (n >= secs.length) n = cfg.loop ? 0 : secs.length - 1;
    if (n < 0) n = 0;
    secs[n].el.scrollIntoView({ behavior: Math.abs(n - active) > 1 ? 'auto' : 'smooth', block: 'start' });
  }
  const upBtn = h('button', { class: 's-nav up', 'aria-label': 'Previous video', onclick: () => go(-1) }, icon('next', 24));
  const downBtn = h('button', { class: 's-nav down', 'aria-label': 'Next video', onclick: () => go(1) }, icon('next', 24));
  wrapper.append(h('div', { class: 's-navs' }, upBtn, downBtn));

  const onKey = e => {
    if (/INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName) || e.ctrlKey || e.metaKey || e.altKey) return;
    const s = secs[active];
    if (e.key === 'ArrowDown' || e.key === 'PageDown') { e.preventDefault(); go(1); }
    else if (e.key === 'ArrowUp' || e.key === 'PageUp') { e.preventDefault(); go(-1); }
    else if (e.key === ' ' || e.key === 'k') { e.preventDefault(); togglePlay(s); }
    else if (e.key === 'm') setMuted(!muted);
    else if (e.key === 'ArrowLeft' && s.video) s.video.currentTime = Math.max(0, s.video.currentTime - 5);
    else if (e.key === 'ArrowRight' && s.video) s.video.currentTime += 5;
  };
  document.addEventListener('keydown', onKey);
  cleanups.push(() => document.removeEventListener('keydown', onKey));

  const pageHide = () => saveProgress(secs[active]);
  window.addEventListener('pagehide', pageHide);
  cleanups.push(() => window.removeEventListener('pagehide', pageHide));

  return {
    title: 'Shorts', node: wrapper,
    after: () => {
      const start = secs[data.startIndex];
      hydrate(start);
      start.el.scrollIntoView({ block: 'start' });
      activate(data.startIndex);
      feed.focus({ preventScroll: true });
    },
    cleanup: () => { cleanups.forEach(fn => fn()); saveProgress(secs[active]); secs.forEach(dropVideo); },
  };
}

// -------------------------------------------------------------------- queues
// A "queue" is an ordered list the watch page plays through (Music, Watch later, a playlist...).
// It travels in the URL: /watch?v=ID&list=music&seed=123&shuffle=1
const queueParams = q => q ? `&list=${encodeURIComponent(q.list)}&seed=${q.seed}&shuffle=${q.shuffle ? 1 : 0}` : '';
const watchHref = (id, q) => `/watch?v=${id}${queueParams(q)}`;

// "Play all" / "Shuffle" pair for any list the server can build a queue for.
function playButtons(list) {
  const start = async shuffle => {
    const seed = String(Date.now());
    try {
      const data = await api.get(`/api/queue?list=${encodeURIComponent(list)}&seed=${seed}&shuffle=${shuffle ? 1 : 0}`);
      if (!data.items.length) { toast('Nothing to play yet'); return; }
      navigate(watchHref(data.items[0].id, { list, seed, shuffle }));
    } catch { toast('Nothing to play yet'); }
  };
  return h('div', { style: 'display:flex;gap:12px;flex-wrap:wrap' },
    h('button', { class: 'btn', style: 'background:var(--text);color:var(--bg)', onclick: () => start(false) }, icon('play', 20), 'Play all'),
    h('button', { class: 'btn', onclick: () => start(true) }, icon('shuffle', 20), 'Shuffle'));
}

// The panel above the related videos while a queue is playing.
function queuePanel(queue, current, q) {
  const rows = h('div', { class: 'q-list' });
  queue.items.forEach((x, i) => {
    const row = link(watchHref(x.id, q), { class: 'q-row' + (x.id === current ? ' cur' : '') },
      h('span', { class: 'q-n' }, x.id === current ? icon('play', 14) : String(i + 1)),
      h('div', { class: 'q-thumb' }, (() => { const im = h('img', { src: `/thumb/${x.id}`, alt: '', loading: 'lazy' }); im.onerror = () => im.remove(); return im; })()),
      h('div', { class: 'q-info' }, h('div', { class: 'q-t' }, x.title), h('div', { class: 'q-c' }, x.channel)));
    rows.append(row);
  });
  const pos = queue.index >= 0 ? `${queue.index + 1} / ${queue.items.length}` : `${queue.items.length} videos`;
  const panel = h('div', { class: 'q-panel' },
    h('div', { class: 'q-head' }, h('div', null, h('div', { class: 'q-title' }, queue.title), h('div', { class: 'q-sub' }, (q.shuffle ? 'Shuffled • ' : '') + pos))),
    rows);
  requestAnimationFrame(() => { const cur = rows.querySelector('.cur'); if (cur) rows.scrollTop = Math.max(0, cur.offsetTop - 60); });
  return panel;
}

// ------------------------------------------------------------------- music
async function pageMusic(ckey) {
  const data = await api.get('/api/music' + (ckey ? '?c=' + encodeURIComponent(ckey) : ''));
  const listId = ckey ? 'music:' + ckey : 'music';
  const chips = h('div', { class: 'chips', style: 'padding-left:0;padding-right:0;position:static' },
    link('/feed/music', { class: 'chip' + (!ckey ? ' active' : '') }, 'All'),
    data.channels.map(c => link(`/feed/music?c=${c.key}`, { class: 'chip' + (ckey === c.key ? ' active' : '') }, c.name)));
  const head = h('div', { class: 'music-head' },
    h('div', { class: 'music-ic' }, icon('music', 40)),
    h('div', null, h('h1', null, 'Music'), h('div', { class: 'sub-line' }, `${data.videos.length + data.shorts.length} songs and videos`)),
    data.videos.length ? playButtons(listId) : null);
  const node = h('div', { class: 'music-page' }, head, chips,
    data.videos.length ? h('div', { class: 'grid', style: 'padding-left:0;padding-right:0' }, data.videos.map(videoCard)) : null,
    data.shorts.length ? h('div', { style: 'margin-top:8px' }, shortsShelf(data.shorts)) : null,
    !data.videos.length && !data.shorts.length
      ? emptyState('No music yet', 'Songs show up here automatically once channels with music videos are downloaded.') : null);
  return { title: 'Music', node };
}

// ------------------------------------------------------------------- watch
async function pageWatch(id) {
  if (!id) return { node: emptyState('No video selected', '') };
  const sp = new URL(location.href).searchParams;
  const q = sp.get('list') ? { list: sp.get('list'), seed: sp.get('seed') || '0', shuffle: sp.get('shuffle') === '1' } : null;
  const [v, rel, queue] = await Promise.all([
    api.get('/api/video?id=' + encodeURIComponent(id)),
    api.get('/api/related?id=' + encodeURIComponent(id)),
    q ? api.get(`/api/queue?list=${encodeURIComponent(q.list)}&v=${encodeURIComponent(id)}&seed=${q.seed}&shuffle=${q.shuffle ? 1 : 0}`).catch(() => null) : null,
  ]);
  const related = rel.videos;
  api.post('/api/seen', { key: v.channelKey }).catch(() => {});
  // Inside a queue, "next" is the next item in that list (and stops at the end); otherwise the top related video.
  const next = queue && queue.index >= 0 ? queue.items[queue.index + 1] : (queue ? queue.items[0] : related[0]);
  if (next) next.href = watchHref(next.id, queue ? q : null);
  const root = h('div', { class: 'watch' + (store.get('theater', false) ? ' theater' : '') });

  const player = createPlayer(v, {
    next,
    onTheater: on => { root.classList.toggle('theater', on); store.set('theater', on); },
    theater: root.classList.contains('theater'),
    onAdvance: () => next && navigate(next.href),
  });

  // like / dislike
  let liked = v.liked;
  const likeBtn = h('button', { 'aria-label': 'Like this video' });
  const dislikeBtn = h('button', { 'aria-label': 'Dislike this video' }, icon('like', 24));
  dislikeBtn.querySelector('svg').style.transform = 'rotate(180deg) scaleX(-1)';
  const paintLikes = () => {
    const n = v.likes != null ? v.likes + (liked === 1 ? 1 : 0) : null;
    likeBtn.replaceChildren(icon(liked === 1 ? 'likeOn' : 'like', 24), n != null ? compact(n) : 'Like');
    dislikeBtn.replaceChildren(icon(liked === -1 ? 'likeOn' : 'like', 24));
    dislikeBtn.querySelector('svg').style.transform = 'rotate(180deg) scaleX(-1)';
  };
  const setLike = async val => { liked = liked === val ? 0 : val; paintLikes(); try { await api.post('/api/like', { id: v.id, value: liked }); } catch { /* ignore */ } };
  likeBtn.onclick = () => setLike(1); dislikeBtn.onclick = () => setLike(-1);
  paintLikes();

  const shareBtn = h('button', { class: 'btn', onclick: () => openShare(v) }, icon('share', 24), 'Share');
  const saveBtn = h('button', { class: 'btn', 'data-pop': '', onclick: e => openSave(e.currentTarget, v) }, icon('save', 24), 'Save');

  const subs = h('div', { class: 'subs' }, subsText(v.channelInfo.subscribers));
  const owner = h('div', { class: 'w-owner' },
    h('div', { class: 'w-owner-left' },
      link(`/channel/${v.channelKey}`, null, avatarImg(v, 'avatar')),
      h('div', { class: 'names' }, link(`/channel/${v.channelKey}`, { class: 'cname' }, v.channelInfo.name), subs),
      subscribeButton(v.channelInfo)),
    h('div', { class: 'w-actions' }, h('div', { class: 'seg' }, likeBtn, dislikeBtn), shareBtn, saveBtn));

  const desc = h('div', { class: 'w-desc', onclick: () => { if (!desc.classList.contains('open')) { desc.classList.add('open'); paintDesc(); } } });
  const paintDesc = () => {
    const open = desc.classList.contains('open');
    const seen = new Set();
    const tags = open ? '' : v.tags.map(t => '#' + t.replace(/\s+/g, '')).filter(t => !seen.has(t.toLowerCase()) && seen.add(t.toLowerCase())).slice(0, 3).join(' ');
    desc.replaceChildren(
      h('div', { class: 'stats' }, [viewsText(v.views), ago(v.uploaded)].filter(Boolean).join('  '), tags ? h('span', { class: 'tags' }, '  ' + tags) : null),
      v.description ? h('div', { class: 'text' }, v.description) : null,
      v.description ? (open
        ? h('button', { class: 'more', style: 'margin-top:12px', onclick: e => { e.stopPropagation(); desc.classList.remove('open'); paintDesc(); } }, 'Show less')
        : h('span', { class: 'more' }, 'more')) : null);
  };
  paintDesc();

  const comments = h('div', { class: 'w-comments' }, h('h3', null, 'Comments'), h('p', null, 'Comments are turned off.'));
  const info = h('div', { class: 'w-info' }, h('h1', { class: 'w-title' }, v.title), owner, desc, comments);

  // related sidebar
  const side = h('div', { class: 'w-side' });
  let filter = 'All';
  const sideList = h('div'), sideChips = h('div');
  const paintSide = () => {
    sideChips.replaceChildren(chipsRow(['All', `From ${v.channelInfo.name}`, 'Related'], filter, label => { filter = label; paintSide(); }));
    let list = related;
    if (filter.startsWith('From ')) list = related.filter(x => x.channelKey === v.channelKey);
    else if (filter === 'Related') list = related.filter(x => x.channelKey !== v.channelKey);
    sideList.replaceChildren(...list.map(x => h('div', { class: 'rcard' },
      link(`/watch?v=${x.id}`, null, thumbEl(x)),
      h('div', { class: 'info' }, link(`/watch?v=${x.id}`, null, h('h3', { class: 'title', title: x.title }, x.title)),
        cardMeta(x)))));
    if (!list.length) sideList.append(h('div', { class: 'meta', style: 'color:var(--text-2);padding:12px 0' }, 'Nothing else to show here.'));
  };
  paintSide();
  side.append(...(queue && queue.items.length ? [queuePanel(queue, v.id, q)] : []), sideChips, sideList);

  root.append(h('div', { class: 'w-player' }, player.el), info, side);
  return { title: v.title, node: root, cleanup: () => player.destroy() };
}

function openShare(v, short) {
  const url = `${location.origin}/${short ? 'shorts/' : 'watch?v='}${v.id}`;
  const targets = [['Embed', '#555', '</>'], ['WhatsApp', '#25d366', 'W'], ['Facebook', '#1877f2', 'f'], ['X', '#111', 'X'], ['Email', '#d93025', '@'], ['KakaoTalk', '#fee500', 'K']];
  const input = h('input', { type: 'text', readonly: '', value: url });
  const body = h('div', null,
    h('div', { class: 'share-row' }, targets.map(([name, color, glyph]) => h('button', { class: 'share-t', onclick: () => copyText(url) },
      h('div', { class: 'dot', style: `background:${color};${name === 'KakaoTalk' ? 'color:#111' : ''}` }, glyph), name))),
    h('div', { class: 'linkbox' }, input, h('button', { class: 'btn blue', onclick: () => copyText(url) }, 'Copy')));
  dialog('Share', body);
  input.select();
}

async function openSave(anchor, v, align = 'left') {
  const { playlists } = await api.get('/api/playlists?video=' + encodeURIComponent(v.id));
  const box = h('div', { style: 'min-width:260px' }, h('div', { class: 'ph' }, 'Save video to…'));
  const rows = h('div');
  const paint = list => {
    rows.replaceChildren(...list.map(pl => {
      const cb = h('span', { class: 'cb' + (pl.has ? ' on' : '') }, icon('check', 14));
      return h('button', { class: 'row', onclick: async () => {
        pl.has = !pl.has; cb.classList.toggle('on', pl.has);
        try { await api.post('/api/playlist/save', { video: v.id, playlist: pl.id, value: pl.has }); toast(pl.has ? `Saved to ${pl.name}` : `Removed from ${pl.name}`); } catch { /* ignore */ }
      } }, cb, h('span', { class: 'n' }, pl.name));
    }));
  };
  paint(playlists);
  const formHost = h('div', { class: 'newpl' });
  const showButton = () => formHost.replaceChildren(h('button', { class: 'row', onclick: showForm }, icon('plus'), h('span', { class: 'n' }, 'Create new playlist')));
  const showForm = () => {
    const name = h('input', { type: 'text', placeholder: 'Enter playlist title…', maxlength: '100' });
    const create = h('button', { class: 'btn blue', onclick: async () => {
      const n = name.value.trim(); if (!n) return;
      const r = await api.post('/api/playlist/create', { name: n });
      await api.post('/api/playlist/save', { video: v.id, playlist: r.id, value: true });
      playlists.push({ id: r.id, name: n, has: true }); paint(playlists); showButton(); toast(`Saved to ${n}`);
    } }, 'Create');
    formHost.replaceChildren(h('div', { class: 'newform' }, name, create));
    name.focus();
  };
  showButton();
  box.append(rows, formHost);
  popover(anchor, box, { align });
}

// ------------------------------------------------------------------ player
function createPlayer(v, { next, onAdvance, onTheater, theater }) {
  const autoplayOn = () => store.get('autoplay', true);
  const video = h('video', { preload: 'auto', playsinline: '', src: `/media/${v.id}`, poster: `/thumb/${v.id}`, 'data-vid': v.id });
  v.subtitles.forEach(s => video.append(h('track', { kind: 'subtitles', src: `/sub/${v.id}/${s.idx}`, label: s.label, srclang: 'en' })));
  const el = h('div', { class: 'yt-player paused', tabindex: '0' });
  const flash = h('div', { class: 'center-flash' });
  const spinner = h('div', { class: 'spinner' });

  // progress bar
  const buf = h('div', { class: 'buf' }), hov = h('div', { class: 'hover' }), played = h('div', { class: 'played' }), knob = h('div', { class: 'knob' });
  const tip = h('div', { class: 'tip' }, '0:00');
  const progress = h('div', { class: 'progress', role: 'slider', 'aria-label': 'Seek' }, h('div', { class: 'track' }, buf, hov, played, knob, tip));
  const frac = e => { const r = progress.getBoundingClientRect(); return Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)); };
  const dur = () => (isFinite(video.duration) && video.duration) || v.duration || 0;
  let scrubbing = false;
  const setPlayedVisual = f => { played.style.width = f * 100 + '%'; knob.style.left = f * 100 + '%'; };
  progress.addEventListener('pointerdown', e => { scrubbing = true; progress.classList.add('drag'); progress.setPointerCapture(e.pointerId); const f = frac(e); setPlayedVisual(f); video.currentTime = f * dur(); });
  progress.addEventListener('pointermove', e => {
    const f = frac(e); hov.style.width = f * 100 + '%'; tip.style.left = f * 100 + '%'; tip.textContent = fmtTime(f * dur());
    if (scrubbing) { setPlayedVisual(f); video.currentTime = f * dur(); }
  });
  progress.addEventListener('pointerup', () => { scrubbing = false; progress.classList.remove('drag'); });
  progress.addEventListener('pointerleave', () => { if (!scrubbing) hov.style.width = '0'; });

  // buttons
  const playBtn = h('button', { class: 'ctl', 'aria-label': 'Play (k)' }, icon('play', 28));
  const nextBtn = next ? link(next.href || `/watch?v=${next.id}`, { class: 'ctl', 'aria-label': 'Next (SHIFT+n)', title: next.title }, icon('next', 28)) : null;
  const muteBtn = h('button', { class: 'ctl', 'aria-label': 'Mute (m)' }, icon('vol', 28));
  const vol = h('input', { type: 'range', min: '0', max: '1', step: '0.01', 'aria-label': 'Volume' });
  const timeEl = h('div', { class: 'time' }, '0:00 ', h('span', { class: 'dim' }, `/ ${fmtTime(v.duration)}`));
  const apSwitch = h('div', { class: 'switch' + (autoplayOn() ? ' on' : '') }, h('i', null, icon('play', 12)));
  const apBtn = h('button', { class: 'autoplay', title: 'Autoplay is on', 'aria-label': 'Autoplay' }, apSwitch);
  const ccBtn = v.subtitles.length ? h('button', { class: 'ctl', 'aria-label': 'Subtitles/closed captions (c)' }, icon('cc', 28)) : null;
  const setBtn = h('button', { class: 'ctl', 'aria-label': 'Settings' }, icon('settings', 28));
  const theaterBtn = h('button', { class: 'ctl', 'aria-label': 'Theater mode (t)' }, icon('theater', 28));
  const fsBtn = h('button', { class: 'ctl', 'aria-label': 'Full screen (f)' }, icon('fs', 28));
  const menu = h('div', { class: 'menu' });

  const controls = h('div', { class: 'controls' }, progress,
    h('div', { class: 'ctl-row' },
      h('div', { class: 'ctl-left' }, playBtn, nextBtn, h('div', { class: 'vol' }, muteBtn, vol), timeEl),
      h('div', { class: 'ctl-right' }, apBtn, ccBtn, setBtn, theaterBtn, fsBtn)));

  // up-next overlay
  const ring = h('div', { class: 'ring' }, h('svg', { viewBox: '0 0 48 48', html: '<circle class="bg" cx="24" cy="24" r="22"/><circle class="fg" cx="24" cy="24" r="22"/>' }), h('span', { style: 'position:absolute;inset:0;display:grid;place-items:center' }, icon('play', 28)));
  let advTimer;
  const cancelAdvance = () => { clearTimeout(advTimer); ring.classList.remove('run'); };
  const end = h('div', { class: 'endscreen' },
    next ? h('div', { class: 'upnext' }, 'Up next') : null,
    next ? h('div', { class: 'nt' }, next.title) : null,
    next ? ring : null,
    h('div', { class: 'row' },
      next ? h('button', { class: 'btn', onclick: () => { cancelAdvance(); el.classList.remove('ended'); } }, 'Cancel') : null,
      next ? h('button', { class: 'btn white', onclick: () => { cancelAdvance(); onAdvance(); } }, 'Play now') : null,
      h('button', { class: 'btn', onclick: () => { cancelAdvance(); el.classList.remove('ended'); video.currentTime = 0; video.play(); } }, icon('replay', 20), 'Replay')));

  el.append(video, h('div', { class: 'grad' }), flash, spinner, end, menu, controls);

  // ---- behaviour
  const doFlash = name => { flash.replaceChildren(icon(name, 40)); flash.classList.remove('go'); void flash.offsetWidth; flash.classList.add('go'); };
  const toggle = () => { if (video.ended) { video.currentTime = 0; } if (video.paused) { video.play().catch(() => {}); doFlash('play'); } else { video.pause(); doFlash('pause'); } };
  playBtn.onclick = toggle;
  video.addEventListener('click', () => { if (menu.classList.contains('open')) menu.classList.remove('open'); else toggle(); });
  video.addEventListener('dblclick', () => toggleFs());
  video.addEventListener('play', () => { el.classList.remove('paused', 'ended'); playBtn.replaceChildren(icon('pause', 28)); startProgressTimer(); bumpIdle(); });
  video.addEventListener('pause', () => { el.classList.add('paused'); if (!video.ended) playBtn.replaceChildren(icon('play', 28)); saveProgress(); });
  video.addEventListener('waiting', () => el.classList.add('buffering'));
  video.addEventListener('playing', () => el.classList.remove('buffering'));
  video.addEventListener('canplay', () => el.classList.remove('buffering'));
  video.addEventListener('timeupdate', () => {
    const d = dur(); if (!scrubbing && d) setPlayedVisual(video.currentTime / d);
    timeEl.replaceChildren(fmtTime(video.currentTime) + ' ', h('span', { class: 'dim' }, `/ ${fmtTime(d)}`));
  });
  video.addEventListener('progress', () => {
    const d = dur(); if (!d || !video.buffered.length) return;
    buf.style.width = (video.buffered.end(video.buffered.length - 1) / d) * 100 + '%';
  });
  video.addEventListener('ended', () => {
    el.classList.add('ended', 'paused'); playBtn.replaceChildren(icon('replay', 28)); saveProgress(true);
    if (next && autoplayOn()) { ring.classList.remove('run'); void ring.getBoundingClientRect(); ring.classList.add('run'); advTimer = setTimeout(onAdvance, 5000); }
  });
  video.addEventListener('volumechange', () => {
    vol.value = video.muted ? 0 : video.volume; vol.style.setProperty('--v', (video.muted ? 0 : video.volume) * 100 + '%');
    muteBtn.replaceChildren(icon(video.muted || video.volume === 0 ? 'mute' : video.volume < 0.5 ? 'volLow' : 'vol', 28));
    store.set('volume', { v: video.volume, m: video.muted });
  });
  const saved = store.get('volume', { v: 1, m: false });
  video.volume = saved.v; video.muted = saved.m; vol.value = saved.m ? 0 : saved.v; vol.style.setProperty('--v', (saved.m ? 0 : saved.v) * 100 + '%');
  vol.addEventListener('input', () => { video.muted = false; video.volume = parseFloat(vol.value); });
  muteBtn.onclick = () => { video.muted = !video.muted; };

  apBtn.onclick = () => { const on = !autoplayOn(); store.set('autoplay', on); apSwitch.classList.toggle('on', on); apBtn.title = `Autoplay is ${on ? 'on' : 'off'}`; };

  // fullscreen
  const toggleFs = () => { if (document.fullscreenElement) document.exitFullscreen(); else el.requestFullscreen && el.requestFullscreen().catch(() => {}); };
  fsBtn.onclick = toggleFs;
  const onFs = () => { const on = document.fullscreenElement === el; el.classList.toggle('fs', on); fsBtn.replaceChildren(icon(on ? 'fsExit' : 'fs', 28)); };
  document.addEventListener('fullscreenchange', onFs);

  // theater
  let theaterOn = !!theater;
  theaterBtn.onclick = () => { theaterOn = !theaterOn; onTheater(theaterOn); };

  // settings / captions menu
  let speed = 1, ccTrack = -1;
  const setSpeed = s => { speed = s; video.playbackRate = s; };
  const closeMenu = () => menu.classList.remove('open');
  const speedLabel = () => speed === 1 ? 'Normal' : speed;
  const ccLabel = () => ccTrack < 0 ? 'Off' : v.subtitles[ccTrack].label;
  const showMain = () => {
    menu.replaceChildren(
      h('button', { class: 'mi', onclick: showSpeed }, h('span', null, 'Playback speed'), h('span', { class: 'val' }, speedLabel() + ' ›')),
      v.subtitles.length ? h('button', { class: 'mi', onclick: showCc }, h('span', null, 'Subtitles/CC'), h('span', { class: 'val' }, ccLabel() + ' ›')) : null,
      h('button', { class: 'mi', onclick: showQuality }, h('span', null, 'Quality'), h('span', { class: 'val' }, 'Auto' + (v.height ? ` (${v.height}p)` : '') + ' ›')));
  };
  const sub = (title, rows) => menu.replaceChildren(h('button', { class: 'mh', onclick: showMain }, icon('back', 20), title), ...rows);
  const showSpeed = () => sub('Playback speed', [0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75, 2].map(s =>
    h('button', { class: 'mi', onclick: () => { setSpeed(s); showMain(); } }, h('span', null, h('span', { class: 'check' }, s === speed ? '✓' : ''), s === 1 ? 'Normal' : s))));
  const showCc = () => sub('Subtitles/CC', [-1, ...v.subtitles.map((_, i) => i)].map(i =>
    h('button', { class: 'mi', onclick: () => { setCc(i); showMain(); } }, h('span', null, h('span', { class: 'check' }, i === ccTrack ? '✓' : ''), i < 0 ? 'Off' : v.subtitles[i].label))));
  const showQuality = () => sub('Quality', [h('button', { class: 'mi', onclick: showMain }, h('span', null, h('span', { class: 'check' }, '✓'), 'Auto' + (v.height ? ` (${v.height}p)` : '')))]);
  const setCc = i => { ccTrack = i; [...video.textTracks].forEach((t, k) => { t.mode = k === i ? 'showing' : 'disabled'; }); if (ccBtn) ccBtn.style.opacity = i >= 0 ? 1 : .9; };
  setBtn.onclick = e => { e.stopPropagation(); if (menu.classList.contains('open')) closeMenu(); else { showMain(); menu.classList.add('open'); } };
  if (ccBtn) ccBtn.onclick = () => setCc(ccTrack >= 0 ? -1 : 0);
  el.addEventListener('click', e => { if (!e.target.closest('.menu') && !e.target.closest('.ctl')) closeMenu(); });

  // idle hide
  let idleTimer;
  function bumpIdle() { el.classList.remove('idle'); clearTimeout(idleTimer); idleTimer = setTimeout(() => el.classList.add('idle'), 2800); }
  el.addEventListener('mousemove', bumpIdle); el.addEventListener('pointerdown', bumpIdle);
  el.addEventListener('mouseleave', () => { if (!video.paused) el.classList.add('idle'); });

  // keyboard
  const onKey = e => {
    if (/INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName) || e.ctrlKey || e.metaKey || e.altKey) return;
    const k = e.key; let handled = true;
    if (k === ' ' || k === 'k') toggle();
    else if (k === 'ArrowLeft') { video.currentTime -= 5; }
    else if (k === 'ArrowRight') { video.currentTime += 5; }
    else if (k === 'j') video.currentTime -= 10;
    else if (k === 'l') video.currentTime += 10;
    else if (k === 'ArrowUp') { video.muted = false; video.volume = Math.min(1, video.volume + 0.05); }
    else if (k === 'ArrowDown') { video.volume = Math.max(0, video.volume - 0.05); }
    else if (k === 'm') video.muted = !video.muted;
    else if (k === 'f') toggleFs();
    else if (k === 't') theaterBtn.click();
    else if (k === 'c' && ccBtn) ccBtn.click();
    else if (k === ',' && video.paused) video.currentTime -= 1 / 30;
    else if (k === '.' && video.paused) video.currentTime += 1 / 30;
    else if (/^[0-9]$/.test(k)) video.currentTime = dur() * (parseInt(k, 10) / 10);
    else if (k === 'N' && next) onAdvance();
    else handled = false;
    if (handled) { e.preventDefault(); bumpIdle(); }
  };
  document.addEventListener('keydown', onKey);

  // resume + watch-history
  video.addEventListener('loadedmetadata', () => {
    const d = dur();
    if (v.position > 5 && d && v.position < d - 10) video.currentTime = v.position;
  }, { once: true });
  let progTimer;
  const saveProgress = (finished, keepalive) => {
    const pos = finished ? 0 : video.currentTime;
    if (!isFinite(pos)) return;
    api.post('/api/progress', { id: v.id, pos }, keepalive).catch(() => {});
  };
  const startProgressTimer = () => { clearInterval(progTimer); progTimer = setInterval(() => { if (!video.paused) saveProgress(); }, 5000); };
  const onHide = () => { if (!video.paused) saveProgress(false, true); };
  window.addEventListener('pagehide', onHide);

  video.play().catch(() => { /* autoplay blocked: user presses play */ });
  el.focus({ preventScroll: true });

  return {
    el,
    destroy() {
      clearInterval(progTimer); clearTimeout(advTimer); clearTimeout(idleTimer);
      document.removeEventListener('keydown', onKey); document.removeEventListener('fullscreenchange', onFs);
      window.removeEventListener('pagehide', onHide);
      if (video.currentTime > 1 && !video.ended) saveProgress(false, true);
      video.pause(); video.removeAttribute('src'); video.load();
    },
  };
}

// ------------------------------------------------- screen time (parent limits)
// The server decides when watching is allowed (limits, quiet hours, "lock now"). This file only
// reports watch time and shows a friendly screen; /media also refuses while locked.
let kidStatus = { locked: false, shortsLocked: false };
let lockEl = null;
function formatClock(hm) {
  if (!hm) return '';
  const [hh, mm] = hm.split(':').map(Number);
  const h12 = ((hh + 11) % 12) + 1;
  return `${h12}:${String(mm).padStart(2, '0')} ${hh < 12 ? 'AM' : 'PM'}`;
}
function applyStatus(st) {
  if (!st) return;
  kidStatus = st;
  const onShorts = location.pathname === '/shorts' || location.pathname.startsWith('/shorts/');
  const block = st.locked || (st.shortsLocked && onShorts);
  if (!block) { if (lockEl) { lockEl.remove(); lockEl = null; } return; }
  document.querySelectorAll('video').forEach(v => { try { v.pause(); } catch { /* ignore */ } });
  let msg = st.message, sub = '';
  if (!st.locked) { msg = 'No more Shorts for today.'; sub = 'You can still watch other videos.'; }
  else if (st.reason === 'quiet' && st.quietUntil) sub = `Back at ${formatClock(st.quietUntil)}.`;
  const moon = '<svg viewBox="0 0 24 24" width="72" height="72" fill="currentColor"><path d="M12 3a9 9 0 109 9c0-.46-.04-.92-.1-1.36a5.389 5.389 0 01-4.4 2.26 5.403 5.403 0 01-3.14-9.8c-.44-.06-.9-.1-1.36-.1z"/></svg>';
  const node = h('div', { id: 'lockscreen', role: 'alert' },
    h('div', { class: 'lock-card' }, h('div', { class: 'lock-ic', html: moon }), h('h1', null, msg), sub ? h('p', null, sub) : null,
      !st.locked ? h('button', { class: 'btn blue', onclick: () => navigate('/') }, 'Go to Home') : null));
  if (lockEl) lockEl.replaceWith(node); else document.body.append(node);
  lockEl = node;
}
async function refreshStatus() {
  try { applyStatus(await api.get('/api/status')); } catch { /* offline: keep the last state */ }
}
// Count the seconds a video is actually playing, tell the server every ~15 s.
const pendingWatch = new Map();
function flushWatch(keepalive) {
  for (const [id, secs] of pendingWatch) {
    if (secs < 1) continue;
    pendingWatch.delete(id);
    api.post('/api/watch-time', { id, seconds: Math.round(secs) }, keepalive).then(applyStatus).catch(() => {});
  }
}
function startScreenTime() {
  refreshStatus();
  let ticks = 0;
  setInterval(() => {
    if (document.visibilityState === 'visible') {
      document.querySelectorAll('video').forEach(v => {
        if (!v.paused && !v.ended && v.readyState >= 3 && v.dataset.vid) pendingWatch.set(v.dataset.vid, (pendingWatch.get(v.dataset.vid) || 0) + 1);
      });
    }
    if (++ticks % 15 === 0) flushWatch(false);
    if (ticks % 30 === 0) refreshStatus();
  }, 1000);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') flushWatch(true); else refreshStatus(); });
  window.addEventListener('pagehide', () => flushWatch(true));
}

// Installable app: the service worker (and "Install app") only work in a secure context, i.e. over HTTPS or localhost.
if ('serviceWorker' in navigator && window.isSecureContext) navigator.serviceWorker.register('/sw.js').catch(() => {});

// -------------------------------------------------------------------- boot
buildShell();
Promise.all([loadProfile(), refreshGuide()]).finally(() => { refreshProfileUi(); route(); startScreenTime(); });
