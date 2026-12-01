// Parent control site. Deliberately a separate app/URL from player/app.js
// (never linked from it) so the kid-facing player stays free of any
// settings surface -- see README "kid-facing side stays free of settings
// UI". This app mirrors the kid app's own screens (home, channel picker,
// feed) using the same full manifest.json, but shows everything
// (including disabled channels and hidden videos) and layers edit
// affordances on top, so a parent always sees exactly what state things
// are actually in.
const MEDIA_KEY = 'shortsVaultParentMediaUrl';
const CONTROL_KEY = 'shortsVaultParentControlUrl';
const overlay = document.getElementById('setupOverlay');
const app = document.getElementById('app');

const OPPOSITE = { left: 'right', right: 'left', up: 'down', down: 'up' };

// How many slides on either side of the current one stay mounted in a feed.
const FEED_WINDOW = 5;

const ICONS = {
  shorts: '<svg viewBox="0 0 24 24"><rect x="7" y="2" width="10" height="20" rx="2"></rect></svg>',
  videos: '<svg viewBox="0 0 24 24"><rect x="2" y="6" width="20" height="12" rx="2"></rect></svg>',
  all: '<svg viewBox="0 0 24 24"><path d="M4 7h9l-2-2M20 7l-3 3M4 17h9l-2 2M20 17l-3-3" fill="none" stroke-linecap="round" stroke-linejoin="round"></path></svg>',
  channelPlaceholder: '<svg viewBox="0 0 24 24"><circle cx="12" cy="8" r="4"></circle><path d="M4 21c0-4.4 3.6-8 8-8s8 3.6 8 8" fill="none"></path></svg>',
  gear: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="3"></circle><path d="M19.4 13a7.97 7.97 0 0 0 0-2l2-1.5-2-3.5-2.4 1a8 8 0 0 0-1.7-1L15 3h-4l-.3 2.5a8 8 0 0 0-1.7 1l-2.4-1-2 3.5L6.6 11a7.97 7.97 0 0 0 0 2l-2 1.5 2 3.5 2.4-1a8 8 0 0 0 1.7 1L11 21h4l.3-2.5a8 8 0 0 0 1.7-1l2.4 1 2-3.5z" fill="none"></path></svg>',
  back: '<svg viewBox="0 0 24 24"><path d="M15 4l-8 8 8 8" fill="none" stroke-linecap="round" stroke-linejoin="round"></path></svg>',
  eye: '<svg viewBox="0 0 24 24"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7z" fill="none"></path><circle cx="12" cy="12" r="3"></circle></svg>',
  eyeOff: '<svg viewBox="0 0 24 24"><path d="M3 3l18 18M10.6 10.6a3 3 0 0 0 4.2 4.2M9.9 5.1A10.7 10.7 0 0 1 12 5c6.5 0 10 7 10 7a15.6 15.6 0 0 1-3.1 4M6.1 6.1A15.6 15.6 0 0 0 2 12s3.5 7 10 7a10.4 10.4 0 0 0 3.9-.7" fill="none" stroke-linecap="round"></path></svg>',
  volumeOn: '<svg viewBox="0 0 24 24"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" fill="none"></polygon><path d="M15.5 8.5a5 5 0 0 1 0 7" fill="none" stroke-linecap="round"></path><path d="M18.5 5.5a9 9 0 0 1 0 13" fill="none" stroke-linecap="round"></path></svg>',
  volumeOff: '<svg viewBox="0 0 24 24"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" fill="none"></polygon><path d="M17 9l6 6M23 9l-6 6" fill="none" stroke-linecap="round"></path></svg>',
  star: '<svg viewBox="0 0 24 24"><path d="M12 3l2.6 5.6 6.1.6-4.6 4.1 1.3 6-5.4-3.2-5.4 3.2 1.3-6-4.6-4.1 6.1-.6z" fill="none" stroke-linejoin="round"></path></svg>',
  starFilled: '<svg viewBox="0 0 24 24"><path d="M12 3l2.6 5.6 6.1.6-4.6 4.1 1.3 6-5.4-3.2-5.4 3.2 1.3-6-4.6-4.1 6.1-.6z" fill="currentColor" stroke-linejoin="round"></path></svg>',
  layout: '<svg viewBox="0 0 24 24"><rect x="3" y="3" width="7" height="7" rx="1.5"></rect><rect x="14" y="3" width="7" height="7" rx="1.5"></rect><rect x="3" y="14" width="7" height="7" rx="1.5"></rect><rect x="14" y="14" width="7" height="7" rx="1.5"></rect></svg>',
  playTriangle: '<svg viewBox="0 0 24 24"><polygon points="6,4 20,12 6,20"></polygon></svg>',
  pauseBars: '<svg viewBox="0 0 24 24"><rect x="6" y="5" width="4" height="14" rx="1"></rect><rect x="14" y="5" width="4" height="14" rx="1"></rect></svg>',
};

// Dual-handle range slider for a video-length limit (min AND max on one
// track), used by both the global default (renderSettings) and per-channel
// (renderChannelSettings) screens. Built from two overlapping native
// <input type="range"> elements -- the standard dependency-free trick for
// this: each thumb stays independently draggable via CSS (see style.css's
// .durationSlider* rules, which make everything but the thumbs
// click-through). A handle sitting at its extreme (0 for the low one,
// DURATION_SLIDER_MAX for the high one) represents "no limit on that
// side" and reads back as null, the same convention the fields already
// use in settings.json/Pinchflat.
const DURATION_SLIDER_MAX = 3600; // seconds (1 hour) -- generous upper bound for a "Videos" channel
const DURATION_SLIDER_STEP = 5;

function formatDurationLabel(seconds) {
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

function buildDurationSlider(containerId, lowVal, highVal) {
  const low = lowVal ?? 0;
  const high = highVal ?? DURATION_SLIDER_MAX;
  return `
    <div class="durationSlider" id="${containerId}" data-low="${low}" data-high="${high}">
      <div class="durationSliderLabels">
        <span class="durationSliderLowLabel">${low <= 0 ? 'No minimum' : formatDurationLabel(low)}</span>
        <span class="durationSliderHighLabel">${high >= DURATION_SLIDER_MAX ? 'No maximum' : formatDurationLabel(high)}</span>
      </div>
      <div class="durationSliderTrack">
        <div class="durationSliderRange"></div>
        <input type="range" class="durationSliderInput durationSliderLow" min="0" max="${DURATION_SLIDER_MAX}" step="${DURATION_SLIDER_STEP}" value="${low}" aria-label="Minimum length">
        <input type="range" class="durationSliderInput durationSliderHigh" min="0" max="${DURATION_SLIDER_MAX}" step="${DURATION_SLIDER_STEP}" value="${high}" aria-label="Maximum length">
      </div>
    </div>
  `;
}

// Wires up a slider previously inserted via buildDurationSlider -- keeps
// the two handles from crossing (clamping whichever one just moved rather
// than letting them swap, so "low" never becomes the numerically larger
// one), updates the highlighted range bar and labels live, and keeps the
// container's data-low/data-high (read back by readDurationSlider on Save)
// in sync.
function wireDurationSlider(containerId) {
  const container = document.getElementById(containerId);
  const lowInput = container.querySelector('.durationSliderLow');
  const highInput = container.querySelector('.durationSliderHigh');
  const range = container.querySelector('.durationSliderRange');
  const lowLabel = container.querySelector('.durationSliderLowLabel');
  const highLabel = container.querySelector('.durationSliderHighLabel');

  function update(movedInput) {
    let low = Number(lowInput.value);
    let high = Number(highInput.value);
    if (low > high) {
      if (movedInput === lowInput) { low = high; lowInput.value = low; }
      else { high = low; highInput.value = high; }
    }
    container.dataset.low = low;
    container.dataset.high = high;
    const pct = v => (v / DURATION_SLIDER_MAX) * 100;
    range.style.left = pct(low) + '%';
    range.style.right = (100 - pct(high)) + '%';
    // When the handles are close together, raise the low one above the
    // high one so a click near the pair grabs the one the user is more
    // likely reaching for (dragging the minimum up) instead of always the
    // same input regardless of which handle is actually closer.
    lowInput.style.zIndex = high - low <= DURATION_SLIDER_STEP ? 3 : 1;
    lowLabel.textContent = low <= 0 ? 'No minimum' : formatDurationLabel(low);
    highLabel.textContent = high >= DURATION_SLIDER_MAX ? 'No maximum' : formatDurationLabel(high);
  }

  lowInput.addEventListener('input', () => update(lowInput));
  highInput.addEventListener('input', () => update(highInput));
  update(); // paint the initial range bar/labels/z-index before any drag
}

// Reads back {min, max} (nullable) from a slider built/wired above.
function readDurationSlider(containerId) {
  const container = document.getElementById(containerId);
  const low = Number(container.dataset.low);
  const high = Number(container.dataset.high);
  return {
    min: low <= 0 ? null : low,
    max: high >= DURATION_SLIDER_MAX ? null : high,
  };
}

// Single-handle stepped slider for "New channel initial catalog download"
// (renderSettings' Channel Defaults) -- each stop's value is exactly what
// control-api's DefaultCutoffMode expects (see cutoffDateForMode in
// main.go): "today", a relative offset ("Nd"/"Nw"/"Nmo"/"Ny"), "all" (no
// cutoff), or "custom" (paired with the date picker revealed alongside
// this slider, see renderSettings).
const CUTOFF_STOPS = [
  { value: 'today', label: 'Today' },
  ...[1, 2, 3, 4, 5, 6].map(n => ({ value: `${n}d`, label: `${n} Day${n > 1 ? 's' : ''}` })),
  ...[1, 2, 3].map(n => ({ value: `${n}w`, label: `${n} Week${n > 1 ? 's' : ''}` })),
  ...Array.from({ length: 11 }, (_, i) => i + 1).map(n => ({ value: `${n}mo`, label: `${n} Month${n > 1 ? 's' : ''}` })),
  ...[1, 2, 3, 4].map(n => ({ value: `${n}y`, label: `${n} Year${n > 1 ? 's' : ''}` })),
  { value: 'all', label: 'All' },
  { value: 'custom', label: 'Custom' },
];

// Maps a stored DefaultCutoffMode back to its stop index. Falls back to
// "All" for anything unrecognized -- covers both a brand-new settings.json
// (mode === 'none' server-side default before this field existed) and this
// field's own earlier "none"/"date" values from before the slider replaced
// the three-way toggle, always landing on the least-destructive option
// (full back catalog) rather than guessing at intent.
function cutoffStopIndex(value) {
  const i = CUTOFF_STOPS.findIndex(s => s.value === value);
  return i === -1 ? CUTOFF_STOPS.findIndex(s => s.value === 'all') : i;
}

function buildCutoffSlider(containerId, value) {
  const idx = cutoffStopIndex(value);
  return `
    <div class="cutoffSlider" id="${containerId}" data-value="${CUTOFF_STOPS[idx].value}">
      <div class="cutoffSliderLabel">${CUTOFF_STOPS[idx].label}</div>
      <input type="range" class="cutoffSliderInput" min="0" max="${CUTOFF_STOPS.length - 1}" step="1" value="${idx}" aria-label="How far back to include in a new channel's initial download">
    </div>
  `;
}

// onChange fires with the new stop's value on every drag step -- used by
// renderSettings to show/hide the "Start date" field only while the
// handle sits on "Custom".
function wireCutoffSlider(containerId, onChange) {
  const container = document.getElementById(containerId);
  const input = container.querySelector('.cutoffSliderInput');
  const label = container.querySelector('.cutoffSliderLabel');
  input.addEventListener('input', () => {
    const stop = CUTOFF_STOPS[Number(input.value)];
    container.dataset.value = stop.value;
    label.textContent = stop.label;
    if (onChange) onChange(stop.value);
  });
}

function readCutoffSlider(containerId) {
  return document.getElementById(containerId).dataset.value;
}

// N-way segmented toggle (2 options for a plain on/off, 3+ for something
// like Playback Order) -- every state is always shown as its own label,
// so most settings no longer need a separate hint sentence explaining
// what "on" means. `options` is [{value, label}]; `compact` shrinks the
// label/padding for side-by-side use (see the Repeat card).
function buildSegmentedToggle(id, options, value, compact) {
  const n = options.length;
  const gapPx = 3;
  return `
    <div class="seg${compact ? ' segCompact' : ''}" id="${id}" style="grid-template-columns: repeat(${n}, 1fr);">
      <div class="segThumb" style="width: calc(${100 / n}% - ${(gapPx * (n - 1)) / n + gapPx}px);"></div>
      ${options.map(o => `<button type="button" class="segBtn${o.value === value ? ' active' : ''}" data-value="${escapeHtml(String(o.value))}">${escapeHtml(o.label)}</button>`).join('')}
    </div>
  `;
}

function wireSegmentedToggle(id) {
  const seg = document.getElementById(id);
  const thumb = seg.querySelector('.segThumb');
  const btns = [...seg.querySelectorAll('.segBtn')];
  function paint() {
    const i = btns.findIndex(b => b.classList.contains('active'));
    thumb.style.transform = `translateX(calc(${i * 100}% + ${i * 3}px))`;
  }
  paint();
  btns.forEach(btn => {
    btn.addEventListener('click', () => {
      btns.forEach(b => b.classList.toggle('active', b === btn));
      paint();
    });
  });
}

function readSegmentedToggle(id) {
  return document.querySelector(`#${id} .segBtn.active`).dataset.value;
}

// Title-filter blocklist builder: a parent types plain words/phrases as
// chips (mirrors "block titles containing ___") and this generates the
// actual Pinchflat title_filter_regex behind the scenes. IMPORTANT:
// Pinchflat's own matches_source_title_regex query only lets a video
// through when its title MATCHES this pattern (an allow-list/must-match
// filter) -- confirmed from lib/pinchflat/media/media_query.ex:
//   is_nil(source.title_filter_regex) or regexp_like(title, title_filter_regex)
// So to actually block titles containing a word, the generated pattern
// has to match everything EXCEPT those titles, via a negative lookahead:
// `(?i)^(?!.*(w1|w2|...)).*$` -- matches (survives) only when none of the
// words appear anywhere in the title. (?i) makes it case-insensitive
// (Pinchflat's regex engine is Erlang's :re, PCRE-compatible, and accepts
// this inline flag), and each word is regex-escaped so ordinary
// punctuation in a title doesn't get misread as regex syntax. A plain
// `(?i)(w1|w2|...)` alternation here -- the shape this used to generate --
// is the opposite of a blocklist: it silently limits downloads to ONLY
// videos containing one of the words. Shared by the global default
// (renderSettings) and per-channel (renderChannelSettings) screens via an
// `idPrefix` namespace.
function escapeRegexToken(s) { return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }
function unescapeRegexToken(s) { return s.replace(/\\([.*+?^${}()|[\]\\])/g, '$1'); }

function chipsToPattern(words) {
  return words.length ? `(?i)^(?!.*(${words.map(escapeRegexToken).join('|')})).*$` : '';
}

// Reverses chipsToPattern for a pattern this exact builder produced, so
// re-opening a screen shows the same chips instead of an empty list.
// There's no general way to decompose an arbitrary regex back into a word
// list -- anything that isn't in exactly this shape (hand-edited here,
// set directly in Pinchflat's own UI, or a leftover pre-fix plain
// alternation pattern) intentionally falls back to no chips, with the raw
// pattern still visible/editable in the disclosure -- deliberately not
// treated as equivalent, since a leftover plain-alternation pattern is a
// real bug (see chipsToPattern above) that should stay visible, not get
// silently re-normalized into innocent-looking chips.
function patternToChips(pattern) {
  const m = /^\(\?i\)\^\(\?!\.\*\((.+)\)\)\.\*\$$/.exec(pattern || '');
  if (!m) return [];
  const tokens = m[1].split('|');
  const words = tokens.map(unescapeRegexToken);
  if (words.some((w, i) => escapeRegexToken(w) !== tokens[i])) return [];
  return words;
}

function buildTitleFilterBuilder(idPrefix, pattern) {
  const chips = patternToChips(pattern);
  // A pattern that exists but didn't decompose into chips is something a
  // parent (or Pinchflat's own UI) wrote by hand -- open the disclosure by
  // default so it's not silently invisible behind an empty-looking chip box.
  const looksHandWritten = !!pattern && chips.length === 0;
  const chipHtml = chips.map(w => `<span class="chip" data-word="${escapeHtml(w)}">${escapeHtml(w)} <button type="button" class="chipRemove">&times;</button></span>`).join('');
  return `
    <div class="chipBox" id="${idPrefix}ChipBox">
      ${chipHtml}
      <input type="text" class="chipTextInput" id="${idPrefix}ChipInput" placeholder="Type a word or phrase, press Enter">
    </div>
    <details class="patternDisclosure"${looksHandWritten ? ' open' : ''}>
      <summary>Show generated pattern</summary>
      <textarea class="patternTextarea" id="${idPrefix}PatternText" rows="2" spellcheck="false">${escapeHtml(pattern || '')}</textarea>
      <p class="settingHint">This is the pattern that actually gets saved -- editing it here directly works too, and overrides the word list above (useful for anything the word list can't express). Adding or removing a word above regenerates this field, replacing whatever's here.</p>
    </details>
  `;
}

function wireTitleFilterBuilder(idPrefix) {
  const chipBox = document.getElementById(`${idPrefix}ChipBox`);
  const chipInput = document.getElementById(`${idPrefix}ChipInput`);
  const patternText = document.getElementById(`${idPrefix}PatternText`);

  function regenerate() {
    const words = [...chipBox.querySelectorAll('.chip')].map(c => c.dataset.word);
    patternText.value = chipsToPattern(words);
  }

  function addChip(rawWord) {
    const word = rawWord.trim();
    if (!word) return;
    const existing = [...chipBox.querySelectorAll('.chip')].map(c => c.dataset.word.toLowerCase());
    if (existing.includes(word.toLowerCase())) return;
    const span = document.createElement('span');
    span.className = 'chip';
    span.dataset.word = word;
    span.textContent = `${word} `;
    const removeBtn = document.createElement('button');
    removeBtn.type = 'button';
    removeBtn.className = 'chipRemove';
    removeBtn.innerHTML = '&times;';
    removeBtn.addEventListener('click', () => { span.remove(); regenerate(); });
    span.appendChild(removeBtn);
    chipBox.insertBefore(span, chipInput);
    regenerate();
  }

  chipBox.querySelectorAll('.chipRemove').forEach(btn => {
    btn.addEventListener('click', () => { btn.closest('.chip').remove(); regenerate(); });
  });

  chipInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      addChip(chipInput.value);
      chipInput.value = '';
    }
  });
}

function readTitleFilterPattern(idPrefix) {
  return document.getElementById(`${idPrefix}PatternText`).value.trim();
}

const state = {
  mediaBase: null,
  controlBase: null,
  config: { homeSwipeDirection: 'left', nextSwipeDirection: 'up' },
  settings: {
    pickerEnabled: true, allDefaultOrder: 'shuffle', disabledChannels: [], hiddenVideos: [], loopFeed: true, startMuted: true, resumePlaying: true, autoAdvance: false, defaultMinDurationSeconds: null, defaultMaxDurationSeconds: null, defaultTitleFilterRegex: '', defaultRetentionPeriodDays: null, defaultCutoffMode: '1y', defaultCutoffDate: '', combinedFeed: false,
    // Layout -- see control-api/main.go's Settings struct for the full
    // field list/defaults; mirrors player/app.js's own fallback literal.
    scrubEnabled: false, scrubPositionY: 92, scrubSeekMode: 'both', scrubVisibility: 'always',
    muteEnabled: true, mutePositionX: 50, mutePositionY: 50, muteVisibility: 'pause',
    channelLabelEnabled: true, channelLabelPositionX: 6, channelLabelPositionY: 90, channelLabelShowIcon: false, channelLabelOpenChannel: false, channelLabelVisibility: 'always',
    favoriteEnabled: false, favoritePositionX: 20, favoritePositionY: 8, favoriteConfirm: false, favoriteVisibility: 'always',
    captionEnabled: false, captionPositionX: 6, captionPositionY: 80, captionSize: 'medium', captionVisibility: 'always',
    pauseEnabled: false, pausePositionX: 50, pausePositionY: 32, pauseVisibility: 'pause',
  },
  // Per-channel content-filter settings, read live from Pinchflat's own DB
  // via control-api (see README "Channel settings") -- keyed by channel
  // name for the same lookup the channel picker already does by name.
  // Only channels backed by a real Pinchflat source appear here; an
  // imported library's channel simply has no entry.
  channelSettingsByName: new Map(),
  // Pinchflat-native global settings (control-api's /api/pinchflat-settings)
  // -- a separate slot from `settings` above since these live in
  // Pinchflat's own DB, not settings.json, same reasoning
  // channelSettingsByName is separate from `settings`.
  pinchflatSettings: { downloadThroughputLimit: '' },
  allItems: [],
  items: { shorts: [], videos: [], all: [] },
  lastFeed: { mode: 'shorts', channel: null },
  // A feed left via "go home" is paused and kept alive (detached, not
  // rebuilt) here, so Resume can pick the exact same video back up at the
  // exact same currentTime instead of rebuilding the feed from scratch.
  pausedFeed: null,
};

function escapeHtml(str) {
  return str.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function getMediaUrl() { return localStorage.getItem(MEDIA_KEY); }
function getControlUrl() { return localStorage.getItem(CONTROL_KEY); }

// Keyboard equivalents of the swipe gestures, for desktop use -- this is
// primarily a desktop app for the parent, so this matters more here than
// in the kid player. Arrow keys mirror whatever a swipe in that direction
// would do on the current screen; Escape is always "back" -- to Home from
// the mirrored screens (home/picker/feed, which have no deeper hierarchy),
// or to whichever screen a Back button already points to on the
// parent-only screens (Settings -> Home, Hidden videos -> Settings).
let nav = { type: 'home', feed: null, back: null };

function setNav(type, feed) {
  nav = { type, feed: feed || null, back: null };
}

function setNavExplicit(back) {
  nav = { type: 'explicit', feed: null, back };
}

// Shared by every "go home" gesture (feed, picker) so leaving a feed always
// pauses it in place first -- picker has no feed to pause (nav.feed is
// null there), so this is a safe no-op call site for that too.
function goHome() {
  if (nav.feed) {
    nav.feed._pauseCurrent();
    state.pausedFeed = nav.feed;
  }
  renderHome();
}

// Shared by every "resume" gesture. Reattaches the exact paused feed DOM
// (same video elements, same currentTime) if there is one; otherwise this
// is a fresh Resume with nothing paused yet, so it falls back to building
// the feed normally.
function resumeFeed() {
  const feed = state.pausedFeed;
  if (!feed) {
    enterFeed(state.lastFeed.mode, state.lastFeed.channel);
    return;
  }
  state.pausedFeed = null;
  app.innerHTML = '';
  app.appendChild(feed);
  feed._resumeCurrent(state.settings.resumePlaying);
  setNav('feed', feed);
}

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    e.preventDefault();
    if (nav.type === 'explicit') { nav.back(); }
    else if (nav.type !== 'home') { goHome(); }
    return;
  }

  const homeDir = state.config.homeSwipeDirection;
  const resumeDir = OPPOSITE[homeDir];

  if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
    const dir = e.key === 'ArrowLeft' ? 'left' : 'right';
    if (nav.type === 'home' && dir === resumeDir) {
      e.preventDefault();
      resumeFeed();
    } else if ((nav.type === 'picker' || nav.type === 'feed') && dir === homeDir) {
      e.preventDefault();
      goHome();
    }
    return;
  }

  if ((e.key === 'ArrowUp' || e.key === 'ArrowDown') && nav.feed) {
    e.preventDefault();
    const delta = e.key === 'ArrowDown' ? nav.feed.clientHeight : -nav.feed.clientHeight;
    nav.feed.scrollBy({ top: delta, behavior: 'smooth' });
  }
});

document.getElementById('saveUrls').addEventListener('click', () => {
  const media = document.getElementById('mediaUrlInput').value.trim().replace(/\/$/, '');
  const control = document.getElementById('controlUrlInput').value.trim().replace(/\/$/, '');
  if (!media || !control) return;
  localStorage.setItem(MEDIA_KEY, media);
  localStorage.setItem(CONTROL_KEY, control);
  overlay.remove();
  loadAll();
});

function assetUrl(base, relPath) {
  const encoded = relPath.split('/').map(encodeURIComponent).join('/');
  return `${base}/${encoded}`;
}

// Writes the full settings object back through control-api -- the one
// write-capable service in the stack (webdav stays read-only). Callers
// mutate state.settings first, then await this.
async function saveSettings() {
  const res = await fetch(`${state.controlBase}/api/settings`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(state.settings),
  });
  if (!res.ok) throw new Error(`control-api PUT failed: ${res.status}`);
  state.settings = await res.json();
}

// Writes Pinchflat's own global download_throughput_limit through
// control-api's /api/pinchflat-settings -- a separate call from
// saveSettings() above since this value lives in Pinchflat's DB, not
// settings.json (same reasoning /api/channels/settings is separate from
// /api/settings for per-channel fields).
async function savePinchflatSettings() {
  const res = await fetch(`${state.controlBase}/api/pinchflat-settings`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(state.pinchflatSettings),
  });
  if (!res.ok) throw new Error(await res.text());
  state.pinchflatSettings = await res.json();
}

async function loadAll() {
  const mediaBase = getMediaUrl();
  const controlBase = getControlUrl();
  state.mediaBase = mediaBase;
  state.controlBase = controlBase;

  try {
    const [manifestRes, configRes, settingsRes, channelsRes, pinchflatSettingsRes] = await Promise.all([
      fetch(`${mediaBase}/manifest.json`, { cache: 'no-store' }),
      fetch(`${mediaBase}/config.json`, { cache: 'no-store' }).catch(() => null),
      fetch(`${controlBase}/api/settings`, { cache: 'no-store' }).catch(() => null),
      fetch(`${controlBase}/api/channels`, { cache: 'no-store' }).catch(() => null),
      fetch(`${controlBase}/api/pinchflat-settings`, { cache: 'no-store' }).catch(() => null),
    ]);
    state.allItems = await manifestRes.json();
    if (configRes && configRes.ok) {
      const cfg = await configRes.json();
      if (cfg.homeSwipeDirection === 'left' || cfg.homeSwipeDirection === 'right') {
        state.config.homeSwipeDirection = cfg.homeSwipeDirection;
      }
      if (cfg.nextSwipeDirection === 'up' || cfg.nextSwipeDirection === 'down') {
        state.config.nextSwipeDirection = cfg.nextSwipeDirection;
      }
    }
    if (settingsRes && settingsRes.ok) {
      state.settings = await settingsRes.json();
    }
    // Not fatal if this fails (e.g. an older control-api build without the
    // /api/channels route yet) -- the channel picker just shows no gear
    // icons in that case, same "degrade gracefully" pattern as config.json.
    if (channelsRes && channelsRes.ok) {
      const channels = await channelsRes.json();
      state.channelSettingsByName = new Map(channels.map(c => [c.channel, c]));
    }
    // Not fatal if this fails either -- same degrade-gracefully reasoning
    // as channelsRes above (an older control-api build without this route
    // yet). The Settings screen's throughput field just shows blank.
    if (pinchflatSettingsRes && pinchflatSettingsRes.ok) {
      state.pinchflatSettings = await pinchflatSettingsRes.json();
    }
  } catch (err) {
    app.innerHTML = `<div id="emptyState">Couldn't load from<br>${mediaBase}<br>or<br>${controlBase}<br><br>${err}</div>`;
    return;
  }

  // Unlike the kid app, nothing is filtered out here -- a parent needs to
  // see disabled channels and hidden videos in order to manage/undo them.
  state.items.shorts = state.allItems.filter(i => i.short);
  state.items.videos = state.allItems.filter(i => !i.short);
  state.items.all = state.allItems;
  renderHome();
}

function renderHome() {
  const homeDir = state.config.homeSwipeDirection;
  const resumeDir = OPPOSITE[homeDir];
  const nextDir = state.config.nextSwipeDirection;
  const prevDir = OPPOSITE[nextDir];
  const arrowChar = { up: '&uarr;', down: '&darr;', left: '&larr;', right: '&rarr;' };

  const bySlot = {};
  bySlot[nextDir] = { label: 'Next', arrow: arrowChar[nextDir] };
  bySlot[prevDir] = { label: 'Previous', arrow: arrowChar[prevDir] };
  bySlot[homeDir] = { label: 'Home', arrow: arrowChar[homeDir] };
  bySlot[resumeDir] = { label: 'Resume', arrow: arrowChar[resumeDir] };

  // combinedFeed swaps the Shorts/Videos split for one full-width tile --
  // see README "Combined feed": mixes both into a single feed instead of
  // keeping them in separate home-screen sections. Reuses the existing
  // `.homeHalf`/`.tapZone` look via a dedicated `.homeFull` class rather
  // than just rendering a single `.homeHalf` -- that class's own
  // `:first-child` border-bottom rule (meant to divide the two halves)
  // would otherwise draw a stray line under a lone tile.
  const homeTiles = state.settings.combinedFeed
    ? `<div class="homeFull">
        <a href="#" class="tapZone" id="goAll">${ICONS.all}<span>Watch</span></a>
      </div>`
    : `<div class="homeHalf">
        <a href="#" class="tapZone" id="goShorts">${ICONS.shorts}<span>Shorts</span></a>
      </div>
      <div class="homeHalf">
        <a href="#" class="tapZone" id="goVideos">${ICONS.videos}<span>Videos</span></a>
      </div>`;

  app.innerHTML = `
    <div id="homeScreen">
      <button id="openLayout" class="layoutBtn" aria-label="Layout">${ICONS.layout}</button>
      <button id="openSettings" class="gearBtn" aria-label="Settings">${ICONS.gear}</button>
      ${homeTiles}
      <div class="compass">
        <div class="compassItem compass-up"><span class="arrow">${bySlot.up.arrow}</span><small>${bySlot.up.label}</small></div>
        <div class="compassItem compass-down"><span class="arrow">${bySlot.down.arrow}</span><small>${bySlot.down.label}</small></div>
        <div class="compassItem compass-left"><span class="arrow">${bySlot.left.arrow}</span><small>${bySlot.left.label}</small></div>
        <div class="compassItem compass-right"><span class="arrow">${bySlot.right.arrow}</span><small>${bySlot.right.label}</small></div>
      </div>
    </div>
  `;

  if (state.settings.combinedFeed) {
    document.getElementById('goAll').addEventListener('click', (e) => { e.preventDefault(); renderChannelPicker('all'); });
  } else {
    document.getElementById('goShorts').addEventListener('click', (e) => { e.preventDefault(); renderChannelPicker('shorts'); });
    document.getElementById('goVideos').addEventListener('click', (e) => { e.preventDefault(); renderChannelPicker('videos'); });
  }
  document.getElementById('openSettings').addEventListener('click', renderSettings);
  document.getElementById('openLayout').addEventListener('click', renderLayout);

  attachHorizontalSwipe(document.getElementById('homeScreen'), (dir) => {
    if (dir === resumeDir) resumeFeed();
  });
  setNav('home');
}

// Mirrors the kid app's channel picker, but always shown (a parent needs
// to reach a disabled channel to re-enable it, so there's no
// skip-when-trivial logic here) and built from the full, unfiltered item
// list. Each channel row gets a checkbox reflecting enabled/disabled
// state; toggling writes through immediately.
function renderChannelPicker(mode) {
  const homeDir = state.config.homeSwipeDirection;
  const items = state.items[mode];

  const channelMap = new Map();
  items.forEach(item => {
    if (!channelMap.has(item.channel)) {
      channelMap.set(item.channel, { name: item.channel, icon: item.channelIcon || '', count: 0 });
    }
    channelMap.get(item.channel).count++;
  });
  const channels = [...channelMap.values()].sort((a, b) => a.name.localeCompare(b.name));

  const iconHtmlFor = (icon) => icon
    ? `<img src="${assetUrl(state.mediaBase, icon)}" alt="">`
    : ICONS.channelPlaceholder;

  const allRow = `
    <div class="channelRow" data-id="__all__">
      <span class="channelIcon">${ICONS.all}</span>
      <span class="channelName">All</span>
      <span class="channelCount">${items.length}</span>
    </div>`;

  const channelRow = (c) => {
    const enabled = !state.settings.disabledChannels.includes(c.name);
    // Only channels backed by a real Pinchflat source have content filters
    // to configure -- an imported library's channel has no entry in
    // channelSettingsByName, so it gets no gear icon rather than one that
    // would just fail against control-api.
    const cs = state.channelSettingsByName.get(c.name);
    const hasChannelSettings = !!cs;
    const gearBtn = hasChannelSettings
      ? `<button class="channelGearBtn" data-channel="${escapeHtml(c.name)}" aria-label="Channel settings for ${escapeHtml(c.name)}">${ICONS.gear}</button>`
      : '';
    // Distinct from the checkbox's Enable/Disable (which only stops new
    // downloads) -- this reflects Pinchflat's own `enabled` field, the
    // heavier "stopped indexing entirely" state set from the channel's own
    // gear-icon screen (see renderChannelSettings' "Channel status").
    const pausedBadge = cs && !cs.enabled ? '<span class="channelPausedBadge">Paused</span>' : '';
    return `
      <div class="channelRow${enabled ? '' : ' channelDisabled'}" data-id="${escapeHtml(c.name)}">
        <input type="checkbox" class="channelToggle" data-channel="${escapeHtml(c.name)}" ${enabled ? 'checked' : ''} aria-label="Enable ${escapeHtml(c.name)}">
        <span class="channelIcon">${iconHtmlFor(c.icon)}</span>
        <span class="channelName">${escapeHtml(c.name)}</span>
        ${pausedBadge}
        <span class="channelCount">${c.count}</span>
        ${gearBtn}
      </div>`;
  };

  app.innerHTML = `
    <div id="channelPicker">
      <div class="pickerList">
        ${allRow}
        ${channels.map(channelRow).join('')}
      </div>
    </div>
  `;

  document.querySelectorAll('#channelPicker .channelToggle').forEach(cb => {
    cb.addEventListener('click', (e) => e.stopPropagation());
    cb.addEventListener('change', async () => {
      const name = cb.dataset.channel;
      const disabled = new Set(state.settings.disabledChannels);
      if (cb.checked) disabled.delete(name); else disabled.add(name);
      state.settings.disabledChannels = [...disabled];
      cb.closest('.channelRow').classList.toggle('channelDisabled', !cb.checked);
      // control-api mirrors this onto Pinchflat's own download_media
      // toggle server-side (see settingsHandler's PUT case) -- disabling a
      // channel here also pauses it from downloading further, not just
      // hiding it from the kid feed, so nothing extra to do on this side.
      try { await saveSettings(); } catch (err) { console.error(err); }
    });
  });

  document.querySelectorAll('#channelPicker .channelGearBtn').forEach(btn => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      renderChannelSettings(mode, btn.dataset.channel);
    });
  });

  document.querySelectorAll('#channelPicker .channelRow').forEach(row => {
    row.addEventListener('click', () => {
      const id = row.dataset.id;
      enterFeed(mode, id === '__all__' ? null : id);
    });
  });

  attachHorizontalSwipe(document.getElementById('channelPicker'), (dir) => {
    if (dir === homeDir) goHome();
  });
  setNav('picker');
}

// Per-channel content filters, PATCHed straight through to Pinchflat's own
// Source fields (control-api's /api/channels/settings) -- see README
// "Channel settings". These apply at Pinchflat's own indexing step, before
// a video is ever downloaded, unlike Hide (which only affects the kid
// feed after the fact).
function renderChannelSettings(mode, channelName) {
  const cs = state.channelSettingsByName.get(channelName);

  app.innerHTML = `
    <div id="channelSettingsScreen">
      <div class="screenHeader">
        <button class="backBtn" id="channelSettingsBack" aria-label="Back">${ICONS.back}</button>
        <h1>${escapeHtml(channelName)}</h1>
      </div>
      <div class="settingsBody">
        <div class="row">
          <div class="rowLabel">Channel status</div>
          ${buildSegmentedToggle('channelEnabledToggle', [
            { value: 'active', label: 'Active' },
            { value: 'paused', label: 'Fully Paused' },
          ], cs.enabled ? 'active' : 'paused')}
        </div>
        <p class="settingHint">Fully Paused stops Pinchflat from checking this channel for new videos at all -- heavier than the channel picker's Enable/Disable, which only stops new downloads (indexing still runs). Existing videos and history are kept either way; switch back to Active any time.</p>

        <div class="row" id="channelTitleFilterRow">
          <div class="rowLabel">Block titles containing</div>
          ${buildTitleFilterBuilder('channelTitleFilter', cs.titleFilterRegex)}
        </div>
        <p class="settingHint">Skips any video whose title has one of these words -- checked before it's ever downloaded, not just hidden afterward. Not case-sensitive.</p>

        <div class="row">
          <div class="rowLabel">Video length limit</div>
          ${buildDurationSlider('channelDurationSlider', cs.minDurationSeconds, cs.maxDurationSeconds)}
        </div>
        <p class="settingHint">Skip videos outside this range. Drag a handle all the way to its end for no limit on that side.</p>
        <button id="resetToGlobalBtn" class="linkBtn" type="button">Reset to global default</button>

        <div class="row">
          <div class="rowLabel">Retention (days)</div>
          <input type="number" min="1" step="1" class="plainInput" id="channelRetentionInput" placeholder="No automatic expiry" value="${cs.retentionPeriodDays ?? ''}">
        </div>
        <p class="settingHint">Auto-deletes this channel's videos this many days after they're downloaded. Leave blank for no automatic expiry.</p>

        <div class="row">
          <div class="rowLabel">Skip videos before</div>
          <input type="date" class="plainInput" id="channelCutoffInput" value="${cs.downloadCutoffDate || ''}">
        </div>
        <p class="settingHint">Only downloads videos published on or after this date -- everything before it is skipped entirely. Leave blank for no cutoff.</p>

        <button id="saveChannelSettingsBtn" class="primaryBtn">Save</button>
        <span id="channelSettingsSavedMsg" class="savedMsg"></span>
        <p class="settingHint">Changes only affect videos Pinchflat hasn't indexed yet -- anything already downloaded stays as-is.</p>
      </div>
    </div>
  `;

  wireSegmentedToggle('channelEnabledToggle');
  wireTitleFilterBuilder('channelTitleFilter');
  wireDurationSlider('channelDurationSlider');

  document.getElementById('channelSettingsBack').addEventListener('click', () => renderChannelPicker(mode));

  // Client-side only -- repositions the handles/chips/fields to whatever
  // the global defaults currently are (see renderSettings). Still requires
  // hitting Save below to actually commit, same as if a parent had set
  // them by hand -- keeps this screen's one existing "commit point" (Save
  // covers title filter + both duration ends + retention together) rather
  // than adding a second, inconsistent one. download_cutoff_date is
  // deliberately excluded here -- unlike the others, its "default" isn't a
  // stable value to reset to, only a one-time auto-apply-on-first-seen
  // behavior (see applyDefaultsToNewChannels), so there's nothing
  // meaningful for this button to reposition it to.
  document.getElementById('resetToGlobalBtn').addEventListener('click', () => {
    const slider = document.getElementById('channelDurationSlider');
    slider.outerHTML = buildDurationSlider('channelDurationSlider', state.settings.defaultMinDurationSeconds, state.settings.defaultMaxDurationSeconds);
    wireDurationSlider('channelDurationSlider');

    const filterRow = document.getElementById('channelTitleFilterRow');
    filterRow.innerHTML = `
      <div class="rowLabel">Block titles containing</div>
      ${buildTitleFilterBuilder('channelTitleFilter', state.settings.defaultTitleFilterRegex)}
    `;
    wireTitleFilterBuilder('channelTitleFilter');

    document.getElementById('channelRetentionInput').value = state.settings.defaultRetentionPeriodDays ?? '';
  });

  document.getElementById('saveChannelSettingsBtn').addEventListener('click', async () => {
    const titleFilterRegex = readTitleFilterPattern('channelTitleFilter');
    const { min, max } = readDurationSlider('channelDurationSlider');
    const retentionRaw = document.getElementById('channelRetentionInput').value.trim();
    const retentionPeriodDays = retentionRaw === '' ? null : parseInt(retentionRaw, 10);
    const downloadCutoffDate = document.getElementById('channelCutoffInput').value;
    const enabled = readSegmentedToggle('channelEnabledToggle') === 'active';
    const msg = document.getElementById('channelSettingsSavedMsg');

    const payload = {
      sourceId: cs.sourceId,
      titleFilterRegex,
      minDurationSeconds: min,
      maxDurationSeconds: max,
      retentionPeriodDays,
      downloadCutoffDate,
      enabled,
    };

    try {
      const res = await fetch(`${state.controlBase}/api/channels/settings`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      if (!res.ok) throw new Error(await res.text());
      cs.titleFilterRegex = titleFilterRegex;
      cs.minDurationSeconds = payload.minDurationSeconds;
      cs.maxDurationSeconds = payload.maxDurationSeconds;
      cs.retentionPeriodDays = payload.retentionPeriodDays;
      cs.downloadCutoffDate = payload.downloadCutoffDate;
      cs.enabled = payload.enabled;
      msg.textContent = 'Saved';
    } catch (err) {
      msg.textContent = 'Failed to save';
      console.error(err);
    }
    setTimeout(() => { msg.textContent = ''; }, 2000);
  });

  setNavExplicit(() => renderChannelPicker(mode));
}

function enterFeed(mode, channel) {
  // A fresh build always replaces whatever was paused -- resumeFeed() is
  // the only path that should ever reattach a pausedFeed.
  state.pausedFeed = null;
  state.lastFeed = { mode, channel };
  const nextDir = state.config.nextSwipeDirection;
  const homeDir = state.config.homeSwipeDirection;

  const rawItems = channel ? state.items[mode].filter(i => i.channel === channel) : state.items[mode];
  const items = nextDir === 'down' ? [...rawItems].reverse() : rawItems;

  if (items.length === 0) {
    app.innerHTML = `<div id="emptyState">No videos here.</div>`;
    attachHorizontalSwipe(app, (dir) => { if (dir === homeDir) goHome(); });
    setNav('picker');
    return;
  }

  app.innerHTML = `<div class="feed" id="feed"></div>`;
  const feed = document.getElementById('feed');

  // `distance` (logical index minus centerIndex) controls preload: only the
  // current slide and its immediate neighbors proactively fetch anything --
  // see player/app.js's buildSlide for the full reasoning (mounting the
  // full +-FEED_WINDOW window with every video eagerly preloading at once
  // can exhaust the browser's per-origin connection limit, stalling the
  // one video actually being watched behind ten it isn't).
  const buildSlide = (item, distance) => {
    const slide = document.createElement('div');
    slide.className = 'slide';

    const video = document.createElement('video');
    video.src = assetUrl(state.mediaBase, item.path);
    if (item.thumb) video.poster = assetUrl(state.mediaBase, item.thumb);
    // Repeat (video.loop) is the default; when auto-advance is on instead,
    // the video plays through once and 'ended' below moves to the next
    // slide the same way a manual swipe would, rather than looping in
    // place forever.
    video.loop = !state.settings.autoAdvance;
    video.muted = state.settings.startMuted;
    video.playsInline = true;
    video.preload = Math.abs(distance) <= 1 ? 'metadata' : 'none';
    slide.appendChild(video);

    // Shown only if the video actually stalls (waiting fires whenever
    // playback halts for lack of data, playing once it resumes), not on
    // every slide transition -- see player/app.js's buildSlide for the
    // same treatment and the reasoning behind it (the kid app additionally
    // preloads the first slide from the home screen, which this admin
    // view has no equivalent entry point for -- it always shows the
    // channel picker first, which already buys real time on its own).
    const spinner = document.createElement('div');
    spinner.className = 'bufferSpinner';
    slide.appendChild(spinner);
    video.addEventListener('waiting', () => slide.classList.add('buffering'));
    video.addEventListener('playing', () => slide.classList.remove('buffering'));

    if (state.settings.autoAdvance) {
      video.addEventListener('ended', () => {
        // Guard against a stale/off-screen video somehow still firing
        // 'ended' -- only the actual current slide should trigger an
        // advance. Reuses the exact same scroll -> settle handler ->
        // reconcileWindow path a manual swipe takes, rather than
        // duplicating that logic here.
        if (mounted.get(centerIndex)?.querySelector('video') === video) {
          feed.scrollBy({ top: feed.clientHeight, behavior: 'smooth' });
        }
      });
    }

    const label = document.createElement('div');
    label.className = 'label';
    label.textContent = item.channel;
    slide.appendChild(label);

    // Tap pauses/resumes; the mute toggle only appears while paused, so a
    // stray tap during normal playback can't silently mute the video.
    const muteBtn = document.createElement('button');
    muteBtn.className = 'muteIcon';
    muteBtn.innerHTML = video.muted ? ICONS.volumeOff : ICONS.volumeOn;
    muteBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      video.muted = !video.muted;
      muteBtn.innerHTML = video.muted ? ICONS.volumeOff : ICONS.volumeOn;
    });
    slide.appendChild(muteBtn);

    video.addEventListener('click', () => { video.paused ? video.play() : video.pause(); });
    video.addEventListener('play', () => slide.classList.remove('paused'));
    video.addEventListener('pause', () => slide.classList.add('paused'));

    const hidden = state.settings.hiddenVideos.includes(item.path);
    const hideBtn = document.createElement('button');
    hideBtn.className = 'hideBtn' + (hidden ? ' hidden' : '');
    hideBtn.innerHTML = hidden ? `${ICONS.eyeOff}<span>Unhide</span>` : `${ICONS.eye}<span>Hide</span>`;
    hideBtn.addEventListener('click', async () => {
      const list = new Set(state.settings.hiddenVideos);
      const nowHidden = !list.has(item.path);
      if (nowHidden) list.add(item.path); else list.delete(item.path);
      state.settings.hiddenVideos = [...list];
      hideBtn.classList.toggle('hidden', nowHidden);
      hideBtn.innerHTML = nowHidden ? `${ICONS.eyeOff}<span>Unhide</span>` : `${ICONS.eye}<span>Hide</span>`;
      try { await saveSettings(); } catch (err) { console.error(err); }
    });
    slide.appendChild(hideBtn);

    // Protects from generate.sh's quota sweep AND Pinchflat's own
    // Retention Period culling -- both read the same flag (prevent_culling)
    // this writes to directly via control-api, rather than a separate list
    // Stillwater would have to keep in sync itself. item.favorite comes
    // from the manifest (manifest-generator reads the same flag), not
    // settings.json. Doesn't change what the kid feed shows or how often
    // it plays, just whether it can ever be auto-removed.
    let favorited = item.favorite === true;
    const favBtn = document.createElement('button');
    const setFavBtnState = () => {
      favBtn.classList.toggle('favorited', favorited);
      favBtn.innerHTML = favorited ? `${ICONS.starFilled}<span>Favorited</span>` : `${ICONS.star}<span>Favorite</span>`;
    };
    favBtn.className = 'favBtn';
    setFavBtnState();
    favBtn.addEventListener('click', async () => {
      const nowFavorited = !favorited;
      favBtn.disabled = true;
      try {
        const res = await fetch(`${state.controlBase}/api/videos/favorite`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ path: item.path, favorite: nowFavorited }),
        });
        if (!res.ok) throw new Error(await res.text());
        favorited = nowFavorited;
        item.favorite = nowFavorited;
        setFavBtnState();
      } catch (err) {
        console.error(err);
      } finally {
        favBtn.disabled = false;
      }
    });
    slide.appendChild(favBtn);

    return slide;
  };

  // Same windowed circular feed as the kid player (see player/app.js) --
  // this app is meant to mirror exactly what the kid feed does, loop
  // setting included, not just expose the toggle for it. Only FEED_WINDOW
  // slides on either side of the current one ever exist in the DOM, keyed
  // by an unbounded "logical" index; wrap() maps that into `items` with
  // modulo so looping in both directions falls out of the indexing itself.
  const n = items.length;
  const loop = state.settings.loopFeed && n > 1;
  const wrap = (i) => ((i % n) + n) % n;

  const mounted = new Map(); // logicalIndex -> slide element
  let centerIndex = 0;

  // Pause-only -- see player/app.js's identical io/updatePreloadPriorities
  // for the full reasoning. This used to also .play() on entering view,
  // but that fired mid-scroll, racing the settle handler below (which
  // resets currentTime=0 and plays again once scrolling actually settles)
  // -- the gap between those two showed up as "plays for about a second,
  // then visibly restarts" on every swipe. Starting playback is now
  // exclusively the settle handler's job (genuine slide change), the
  // explicit initial-play call after the first mount below, and
  // _resumeCurrent (coming back from a paused feed).
  const io = new IntersectionObserver(entries => {
    entries.forEach(entry => {
      if (!entry.isIntersecting) entry.target.pause();
    });
  }, { threshold: 0.75 });

  // Re-evaluates every currently-mounted slide's preload priority against
  // the current centerIndex -- called after every reconcile (including the
  // very first one) so "current + immediate neighbors only" keeps up as
  // the user scrolls, rather than staying fixed to the original center.
  function updatePreloadPriorities() {
    for (const [idx, slide] of mounted) {
      slide.querySelector('video').preload = Math.abs(idx - centerIndex) <= 1 ? 'metadata' : 'none';
    }
  }

  // Inserting/removing slides above the current one shifts everything
  // already scrolled past, which would otherwise show up as a visible
  // jump. Rather than nudge scrollTop per mutation (which compounds any
  // drift if it lands mid-flight of a snap-settle animation), reconcile
  // recomputes the absolute correct scrollTop once, after every mutation
  // is done -- self-correcting regardless of what scrollTop was before.
  function mountAt(logicalIndex) {
    const slide = buildSlide(items[wrap(logicalIndex)], logicalIndex - centerIndex);
    slide.dataset.logicalIndex = String(logicalIndex);

    let refSlide = null;
    for (const [idx, el] of mounted) {
      if (idx > logicalIndex && (refSlide === null || idx < Number(refSlide.dataset.logicalIndex))) {
        refSlide = el;
      }
    }
    if (refSlide) feed.insertBefore(slide, refSlide);
    else feed.appendChild(slide);

    mounted.set(logicalIndex, slide);
    io.observe(slide.querySelector('video'));
  }

  function unmount(logicalIndex) {
    const slide = mounted.get(logicalIndex);
    if (!slide) return;
    io.unobserve(slide.querySelector('video'));
    slide.remove();
    mounted.delete(logicalIndex);
  }

  function reconcileWindow() {
    let low = centerIndex - FEED_WINDOW;
    let high = centerIndex + FEED_WINDOW;
    if (!loop) {
      low = Math.max(0, low);
      high = Math.min(n - 1, high);
    }
    for (const idx of [...mounted.keys()]) {
      if (idx < low || idx > high) unmount(idx);
    }
    for (let idx = low; idx <= high; idx++) {
      if (!mounted.has(idx)) mountAt(idx);
    }
    updatePreloadPriorities();
    feed.scrollTop = (centerIndex - low) * feed.clientHeight;
  }

  // Initial build shares reconcileWindow's mount/scrollTop logic instead of
  // duplicating it (mounted starts empty, so its unmount pass is just a
  // no-op) -- one code path for both means preload prioritization can't
  // drift between "first opening a feed" and "later reconciles."
  reconcileWindow();

  // Kick off playback for the actual starting slide explicitly. The
  // IntersectionObserver above no longer plays on entering view (see its
  // comment), and setting scrollTop just above is frequently a no-op
  // (already 0 for a fresh feed), so no 'scroll' event fires to reach the
  // settle handler below either -- without this, the very first video
  // would never start until the user's first swipe.
  const startVideo = mounted.get(centerIndex)?.querySelector('video');
  if (startVideo) { startVideo.currentTime = 0; startVideo.play().catch(() => {}); }

  // Which slide is centered is only trustworthy once scroll-snap has fully
  // settled -- reconciling mid-scroll (e.g. off raw IntersectionObserver
  // ratios) races the browser's own snap-settle animation for control of
  // scrollTop and made the window oscillate. Debouncing off the native
  // 'scroll' event and reading the final resting position avoids most of
  // that; disabling scroll-snap for the one frame in which we mutate the
  // DOM and nudge scrollTop covers the rest, since snap was otherwise still
  // reasserting itself against our compensation immediately afterward.
  let settleTimer = null;
  feed.addEventListener('scroll', () => {
    clearTimeout(settleTimer);
    settleTimer = setTimeout(() => {
      const mountedLow = Math.min(...mounted.keys());
      const newCenter = mountedLow + Math.round(feed.scrollTop / feed.clientHeight);
      if (newCenter !== centerIndex) {
        centerIndex = newCenter;
        feed.style.scrollSnapType = 'none';
        reconcileWindow();
        requestAnimationFrame(() => { feed.style.scrollSnapType = ''; });
        // Landing on a genuinely different slide always restarts it, even
        // on a re-visit within the mounted window -- unlike goHome()/
        // resumeFeed(), which must NOT reset this same video's position.
        const video = mounted.get(centerIndex)?.querySelector('video');
        if (video) { video.currentTime = 0; video.play().catch(() => {}); }
      }
    }, 120);
  });

  // Exposed on the element itself (rather than kept as closure-only state)
  // so goHome()/resumeFeed() -- called from outside this closure, e.g. the
  // top-level keydown handler -- can pause/resume the right video without
  // needing their own access to `mounted`/`centerIndex`.
  feed._pauseCurrent = () => {
    mounted.get(centerIndex)?.querySelector('video')?.pause();
  };
  feed._resumeCurrent = (autoplay) => {
    // Detaching/reattaching a scrollable element resets its scrollTop to 0
    // in most browsers, which would leave the real current slide scrolled
    // out of view -- making the IntersectionObserver see it as not
    // intersecting and immediately pause it right back (an issue
    // regardless of `autoplay`, since it also determines which video is
    // even shown). Restore position first so it's actually the visible
    // slide once reattached, not just the correct one logically.
    const low = Math.min(...mounted.keys());
    feed.scrollTop = (centerIndex - low) * feed.clientHeight;
    if (autoplay) mounted.get(centerIndex)?.querySelector('video')?.play().catch(() => {});
  };

  attachHorizontalSwipe(feed, (dir) => { if (dir === homeDir) goHome(); });
  setNav('feed', feed);
}

// Settings panel: the two global toggles that decide whether the kid app
// shows the channel picker at all. No kid-app equivalent, so navigation
// here is an explicit back button rather than a swipe gesture.
function renderSettings() {
  const s = state.settings;
  const hiddenCount = s.hiddenVideos.length;

  app.innerHTML = `
    <div id="settingsScreen">
      <div class="screenHeader">
        <button class="backBtn" id="settingsBack" aria-label="Back">${ICONS.back}</button>
        <h1>Settings</h1>
      </div>
      <div class="settingsBody">
        <div class="eyebrow">Global</div>

        <div class="row">
          <div class="rowLabel">Home Screen</div>
          ${buildSegmentedToggle('combinedFeedToggle', [
            { value: 'split', label: 'Shorts / Videos' },
            { value: 'combined', label: 'Combined Feed' },
          ], s.combinedFeed ? 'combined' : 'split')}
          <p class="settingHint">Combined Feed replaces the Shorts/Videos split with a single "Watch" tile mixing both into one feed.</p>
        </div>

        <div class="row">
          <div class="rowLabel">Channel Selection</div>
          ${buildSegmentedToggle('pickerToggle', [
            { value: 'show', label: 'Show Channels' },
            { value: 'feed', label: 'Straight to Feed' },
          ], s.pickerEnabled ? 'show' : 'feed')}
        </div>

        <div class="row" id="orderRow" style="${s.pickerEnabled ? 'display:none' : ''}">
          <div class="rowLabel">Playback Order</div>
          ${buildSegmentedToggle('orderToggle', [
            { value: 'shuffle', label: 'Shuffled' },
            { value: 'static', label: 'Newest First' },
            { value: 'reverse', label: 'Newest Last' },
          ], s.allDefaultOrder)}
          <p class="settingHint">Only matters when Channel Selection is "Straight to Feed" -- otherwise the channel/All screen decides.</p>
        </div>

        <div class="row">
          <div class="rowLabel">Repeat</div>
          <div class="repeatGrid">
            <div class="repeatCol">
              <div class="repeatCaption">Video</div>
              ${buildSegmentedToggle('videoRepeatToggle', [
                { value: 'loop', label: 'Infinite Loop' },
                { value: 'once', label: 'Next Video' },
              ], s.autoAdvance ? 'once' : 'loop', true)}
            </div>
            <div class="repeatCol">
              <div class="repeatCaption">Feed</div>
              ${buildSegmentedToggle('feedRepeatToggle', [
                { value: 'loop', label: 'Infinite Scroll' },
                { value: 'once', label: 'Stop at End' },
              ], s.loopFeed ? 'loop' : 'once', true)}
            </div>
          </div>
          <p class="settingHint"><strong>Video</strong>: does one video repeat forever, or move on once it ends? <strong>Feed</strong>: does the whole list wrap back to the start, or stop after the last video?</p>
        </div>

        <div class="row">
          <div class="rowLabel">Audio Options</div>
          ${buildSegmentedToggle('audioToggle', [
            { value: 'muted', label: 'Start Muted' },
            { value: 'sound', label: 'Start with Sound' },
          ], s.startMuted ? 'muted' : 'sound')}
        </div>

        <div class="row">
          <div class="rowLabel">Return from Menu</div>
          ${buildSegmentedToggle('resumeToggle', [
            { value: 'play', label: 'Return Playing' },
            { value: 'pause', label: 'Return Paused' },
          ], s.resumePlaying ? 'play' : 'pause')}
        </div>

        <div class="row">
          <div class="rowLabel">Download speed limit</div>
          <input type="text" class="plainInput" id="throughputLimitInput" placeholder="e.g. 500K or 4.2M -- blank for unlimited" value="${escapeHtml(state.pinchflatSettings.downloadThroughputLimit)}">
        </div>
        <p class="settingHint">Caps how fast Pinchflat downloads, so it doesn't compete with everyday internet use on this network. A number, optionally followed by K (KB/s) or M (MB/s) -- Pinchflat's own format. Leave blank for no limit.</p>

        <div class="eyebrow">Channel Defaults</div>
        <p class="settingHint" style="margin: -4px 2px 12px;">Applied automatically the first time a new channel shows up -- only if that channel doesn't already have its own setting. Never touches a channel that already exists.</p>

        <div class="row" id="defaultTitleFilterRow">
          <div class="rowLabel">Block titles containing</div>
          ${buildTitleFilterBuilder('defaultTitleFilter', s.defaultTitleFilterRegex)}
        </div>

        <div class="row">
          <div class="rowLabel">Default video length limit</div>
          ${buildDurationSlider('defaultDurationSlider', s.defaultMinDurationSeconds, s.defaultMaxDurationSeconds)}
        </div>

        <div class="row">
          <div class="rowLabel">Default retention (days)</div>
          <input type="number" min="1" step="1" class="plainInput" id="defaultRetentionInput" placeholder="No automatic expiry" value="${s.defaultRetentionPeriodDays ?? ''}">
        </div>

        <div class="row">
          <div class="rowLabel">New channel initial catalog download</div>
          ${buildCutoffSlider('defaultCutoffSlider', s.defaultCutoffMode)}
        </div>
        <div class="row" id="defaultCutoffDateRow" style="${s.defaultCutoffMode === 'custom' ? '' : 'display:none'}">
          <div class="rowLabel">Start date</div>
          <input type="date" class="plainInput" id="defaultCutoffDateInput" value="${s.defaultCutoffDate || ''}">
        </div>
        <p class="settingHint" style="margin: -4px 2px 12px;">Select the earliest post date  to include in the initial download.  Never touches a channel that already exists.</p>

        <button id="saveSettingsBtn" class="primaryBtn">Save</button>
        <span id="savedMsg" class="savedMsg"></span>

        <button id="openHidden" class="linkBtn">Manage hidden videos (${hiddenCount})</button>
        <button id="openDeleted" class="linkBtn">Deleted videos</button>
        <button id="changeServers" class="linkBtn">Change server addresses</button>
      </div>
    </div>
  `;

  wireSegmentedToggle('combinedFeedToggle');
  wireSegmentedToggle('pickerToggle');
  wireSegmentedToggle('orderToggle');
  wireSegmentedToggle('videoRepeatToggle');
  wireSegmentedToggle('feedRepeatToggle');
  wireSegmentedToggle('audioToggle');
  wireSegmentedToggle('resumeToggle');
  wireCutoffSlider('defaultCutoffSlider', (value) => {
    document.getElementById('defaultCutoffDateRow').style.display = value === 'custom' ? '' : 'none';
  });
  wireTitleFilterBuilder('defaultTitleFilter');
  wireDurationSlider('defaultDurationSlider');

  document.getElementById('settingsBack').addEventListener('click', renderHome);
  document.querySelectorAll('#pickerToggle .segBtn').forEach(btn => {
    btn.addEventListener('click', () => {
      document.getElementById('orderRow').style.display = btn.dataset.value === 'show' ? 'none' : '';
    });
  });
  document.getElementById('openHidden').addEventListener('click', renderHiddenManager);
  document.getElementById('openDeleted').addEventListener('click', renderDeletedVideos);
  // The setup overlay only shows itself when no addresses are saved yet --
  // this is the only way back into it if one was mistyped, since there's
  // otherwise no in-app way to reach it again once saved.
  document.getElementById('changeServers').addEventListener('click', () => {
    localStorage.removeItem(MEDIA_KEY);
    localStorage.removeItem(CONTROL_KEY);
    location.reload();
  });
  document.getElementById('saveSettingsBtn').addEventListener('click', async () => {
    state.settings.combinedFeed = readSegmentedToggle('combinedFeedToggle') === 'combined';
    state.settings.pickerEnabled = readSegmentedToggle('pickerToggle') === 'show';
    state.settings.allDefaultOrder = readSegmentedToggle('orderToggle');
    state.settings.autoAdvance = readSegmentedToggle('videoRepeatToggle') === 'once';
    state.settings.loopFeed = readSegmentedToggle('feedRepeatToggle') === 'loop';
    state.settings.startMuted = readSegmentedToggle('audioToggle') === 'muted';
    state.settings.resumePlaying = readSegmentedToggle('resumeToggle') === 'play';
    state.settings.defaultTitleFilterRegex = readTitleFilterPattern('defaultTitleFilter');
    const defaults = readDurationSlider('defaultDurationSlider');
    state.settings.defaultMinDurationSeconds = defaults.min;
    state.settings.defaultMaxDurationSeconds = defaults.max;
    const retentionRaw = document.getElementById('defaultRetentionInput').value.trim();
    state.settings.defaultRetentionPeriodDays = retentionRaw === '' ? null : parseInt(retentionRaw, 10);
    state.settings.defaultCutoffMode = readCutoffSlider('defaultCutoffSlider');
    state.settings.defaultCutoffDate = document.getElementById('defaultCutoffDateInput').value;
    state.pinchflatSettings.downloadThroughputLimit = document.getElementById('throughputLimitInput').value.trim();
    const msg = document.getElementById('savedMsg');
    try {
      // Two independent backends (settings.json vs Pinchflat's own DB) --
      // run both and only report success if neither rejected the request,
      // rather than silently dropping one on the floor if the other fails.
      await Promise.all([saveSettings(), savePinchflatSettings()]);
      msg.textContent = 'Saved';
    } catch (err) {
      msg.textContent = 'Failed to save';
      console.error(err);
    }
    setTimeout(() => { msg.textContent = ''; }, 2000);
  });
  setNavExplicit(renderHome);
}

// ---- Layout: drag-and-drop editor for the kid player's six optional
// overlays (scrub bar, mute, channel label, favorite, caption, pause
// button). See control-api/main.go's Settings struct for the full
// per-element field list this reads/writes -- x/y is always the percent
// position of the element's own CENTER point, matched exactly by
// player/app.js's positionOverlayEl so what's arranged here is
// pixel-for-pixel what a kid sees.
const LAYOUT_IDS = ['scrub', 'mute', 'channel', 'favorite', 'caption', 'pause'];
const LAYOUT_LABELS = { scrub: 'Scrub Bar', mute: 'Mute', channel: 'Channel Label', favorite: 'Favorite', caption: 'Caption', pause: 'Pause Button' };
const LAYOUT_PRESET_NAMES = { clean: 'Clean', shorts: 'Shorts', instagram: 'Instagram' };

// Fixed starting points a parent can jump to -- editing anything afterward
// (drag, toggle, an option below) just keeps building on top of whichever
// preset was tapped last, there's no separate "custom" slot to manage:
// the working draft below only actually reaches settings.json once Save
// is pressed, so picking a preset to try it is always free to undo by
// simply not saving, the same "leaving discards" convention this app
// already uses everywhere else (see the Settings screen's own Save button).
const LAYOUT_PRESETS = {
  clean: {
    scrub:    { on: false, y: 92, seekMode: 'both', visibility: 'always' },
    mute:     { on: false, x: 88, y: 9, visibility: 'pause' },
    channel:  { on: false, x: 6, y: 90, showIcon: true, openChannel: false, visibility: 'always' },
    favorite: { on: false, x: 80, y: 68, confirm: false, visibility: 'always' },
    caption:  { on: false, x: 6, y: 82, size: 'medium', visibility: 'always' },
    pause:    { on: false, x: 50, y: 32, visibility: 'pause' },
  },
  shorts: {
    scrub:    { on: true, y: 97, seekMode: 'both', visibility: 'always' },
    mute:     { on: true, x: 88, y: 9, visibility: 'pause' },
    channel:  { on: true, x: 6, y: 87, showIcon: true, openChannel: true, visibility: 'always' },
    favorite: { on: true, x: 80, y: 68, confirm: false, visibility: 'always' },
    caption:  { on: true, x: 6, y: 79, size: 'medium', visibility: 'always' },
    pause:    { on: true, x: 50, y: 32, visibility: 'pause' },
  },
  instagram: {
    scrub:    { on: true, y: 3, seekMode: 'drag', visibility: 'always' },
    mute:     { on: true, x: 88, y: 92, visibility: 'pause' },
    channel:  { on: true, x: 6, y: 83, showIcon: true, openChannel: true, visibility: 'always' },
    favorite: { on: true, x: 80, y: 72, confirm: true, visibility: 'always' },
    caption:  { on: true, x: 6, y: 90, size: 'small', visibility: 'always' },
    pause:    { on: true, x: 50, y: 68, visibility: 'pause' },
  },
};

// Reads the six elements' current settings.json fields into the shape the
// editor below works with. Mute/Channel Label read their *bool/*float64
// fields with a !==false / ?? fallback -- see the Settings struct's own
// doc comment for why those two default to their pre-Layout appearance
// (true/on) rather than to false like every other new element here.
function buildLayoutDraft() {
  const s = state.settings;
  return {
    scrub:    { on: !!s.scrubEnabled, y: s.scrubPositionY ?? 92, seekMode: s.scrubSeekMode === 'drag' ? 'drag' : 'both', visibility: s.scrubVisibility === 'pause' ? 'pause' : 'always' },
    mute:     { on: s.muteEnabled !== false, x: s.mutePositionX ?? 50, y: s.mutePositionY ?? 50, visibility: s.muteVisibility === 'always' ? 'always' : 'pause' },
    channel:  { on: s.channelLabelEnabled !== false, x: s.channelLabelPositionX ?? 6, y: s.channelLabelPositionY ?? 90, showIcon: !!s.channelLabelShowIcon, openChannel: !!s.channelLabelOpenChannel, visibility: s.channelLabelVisibility === 'pause' ? 'pause' : 'always' },
    favorite: { on: !!s.favoriteEnabled, x: s.favoritePositionX ?? 20, y: s.favoritePositionY ?? 8, confirm: !!s.favoriteConfirm, visibility: s.favoriteVisibility === 'pause' ? 'pause' : 'always' },
    caption:  { on: !!s.captionEnabled, x: s.captionPositionX ?? 6, y: s.captionPositionY ?? 80, size: ['small', 'medium', 'large'].includes(s.captionSize) ? s.captionSize : 'medium', visibility: s.captionVisibility === 'pause' ? 'pause' : 'always' },
    pause:    { on: !!s.pauseEnabled, x: s.pausePositionX ?? 50, y: s.pausePositionY ?? 32, visibility: s.pauseVisibility === 'always' ? 'always' : 'pause' },
  };
}

// The reverse of buildLayoutDraft -- copies a finished draft back onto
// state.settings so saveSettings()'s normal whole-object PUT picks it up
// alongside every other setting, same as the Settings screen's own Save
// button does for its own fields.
function applyLayoutDraftToSettings(draft) {
  const s = state.settings;
  s.scrubEnabled = draft.scrub.on; s.scrubPositionY = draft.scrub.y; s.scrubSeekMode = draft.scrub.seekMode; s.scrubVisibility = draft.scrub.visibility;
  s.muteEnabled = draft.mute.on; s.mutePositionX = draft.mute.x; s.mutePositionY = draft.mute.y; s.muteVisibility = draft.mute.visibility;
  s.channelLabelEnabled = draft.channel.on; s.channelLabelPositionX = draft.channel.x; s.channelLabelPositionY = draft.channel.y; s.channelLabelShowIcon = draft.channel.showIcon; s.channelLabelOpenChannel = draft.channel.openChannel; s.channelLabelVisibility = draft.channel.visibility;
  s.favoriteEnabled = draft.favorite.on; s.favoritePositionX = draft.favorite.x; s.favoritePositionY = draft.favorite.y; s.favoriteConfirm = draft.favorite.confirm; s.favoriteVisibility = draft.favorite.visibility;
  s.captionEnabled = draft.caption.on; s.captionPositionX = draft.caption.x; s.captionPositionY = draft.caption.y; s.captionSize = draft.caption.size; s.captionVisibility = draft.caption.visibility;
  s.pauseEnabled = draft.pause.on; s.pausePositionX = draft.pause.x; s.pausePositionY = draft.pause.y; s.pauseVisibility = draft.pause.visibility;
}

function renderLayout() {
  const draft = buildLayoutDraft();
  let selectedId = null;

  app.innerHTML = `
    <div id="layoutScreen">
      <div class="screenHeader">
        <button class="backBtn" id="layoutBack" aria-label="Back">${ICONS.back}</button>
        <h1>Layout</h1>
      </div>
      <div class="settingsBody">
        <div class="layoutChipRow" id="layoutChipRow"></div>
        <div class="layoutPhoneWrap">
          <div class="layoutPhone">
            <div class="layoutPhoneScreen" id="layoutPhoneScreen">
              <div class="layoutVideoBox" id="layoutVideoBox">
                <div class="layoutFakeVideo" id="layoutFakeVideo"></div>
                <div id="layoutElLayer"></div>
              </div>
            </div>
          </div>
        </div>
        <p class="settingHint" style="text-align:center;">Drag any button to move it. Tap once to switch it on or off. The last one you touch shows its options below.</p>
        <div id="layoutPanel"></div>
        <button id="layoutSaveBtn" class="primaryBtn">Save</button>
        <span id="layoutSavedMsg" class="savedMsg"></span>
      </div>
    </div>
  `;

  const elLayer = document.getElementById('layoutElLayer');
  // Drag math reads this box's rect, not the outer phone screen's -- it's
  // the letterboxed video-aspect-ratio box (see .layoutVideoBox in
  // style.css), matching exactly what player/app.js's .overlayBox does for
  // the real kid player, so a percent position means the same thing in
  // both apps regardless of the phone frame's own outer proportions.
  const videoBox = document.getElementById('layoutVideoBox');
  const chipRow = document.getElementById('layoutChipRow');
  const panel = document.getElementById('layoutPanel');

  // A real thumbnail if the library has one, purely so the preview isn't
  // just an empty gradient -- arrangement doesn't depend on it.
  const thumbItem = state.allItems.find(i => i.thumb);
  if (thumbItem) {
    const bg = document.getElementById('layoutFakeVideo');
    bg.style.backgroundImage = `url("${assetUrl(state.mediaBase, thumbItem.thumb)}")`;
    bg.style.backgroundSize = 'cover';
    bg.style.backgroundPosition = 'center';
  }

  // The Channel Label/Caption previews below use the actual LONGEST real
  // channel name/title in the library, not a short generic placeholder --
  // a parent dragging these needs to see their real (possibly much wider)
  // extent to judge whether a position clips, the same reason they get a
  // visible dashed outline in .layoutElText/.layoutElCaption below instead
  // of just bare text.
  const longestChannel = state.allItems.reduce((longest, i) => (i.channel || '').length > longest.length ? i.channel : longest, 'Channel Name');
  const longestTitle = state.allItems.reduce((longest, i) => (i.title || '').length > longest.length ? i.title : longest, 'An example video title, in case a real one runs long');

  function clamp(v, min, max) { return Math.min(max, Math.max(min, v)); }

  // Every element (not just the scrub bar) is kept out of the vertical
  // center band so a parent can't park one directly over a video's main
  // subject -- real Shorts/Insta layouts keep every control hugging an
  // edge for the same reason.
  function applyPosition(id, pct) {
    const el = draft[id];
    let y = clamp(pct.y, 2, 96);
    if (y > 35 && y < 65) y = y < 50 ? 35 : 65;
    el.y = y;
    if (id !== 'scrub') el.x = clamp(pct.x, 8, 92);
  }

  function buildElNode(id) {
    const wrap = document.createElement('div');
    wrap.className = 'layoutEl';
    wrap.dataset.id = id;
    if (id === 'scrub') {
      wrap.classList.add('layoutElBarWrap');
      wrap.innerHTML = '<div class="layoutElBarTrack"></div>';
    } else if (id === 'mute' || id === 'favorite' || id === 'pause') {
      const glyph = id === 'mute' ? ICONS.volumeOff : id === 'favorite' ? ICONS.star : ICONS.pauseBars;
      wrap.innerHTML = `<div class="layoutElIcon">${glyph}</div>`;
    } else if (id === 'channel') {
      wrap.classList.add('layoutElLeftAnchor');
      wrap.innerHTML = `<div class="layoutElText"><span class="layoutElAvatar"></span><span>${escapeHtml(longestChannel)}</span></div>`;
    } else if (id === 'caption') {
      wrap.classList.add('layoutElLeftAnchor');
      wrap.innerHTML = `<div class="layoutElText layoutElCaption">${escapeHtml(longestTitle)}</div>`;
    }
    makeDraggable(wrap, id);
    elLayer.appendChild(wrap);
    return wrap;
  }
  LAYOUT_IDS.forEach(buildElNode);

  function makeDraggable(node, id) {
    node.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      node.setPointerCapture(e.pointerId);
      const startX = e.clientX, startY = e.clientY;
      let moved = false;
      selectedId = id;
      renderAll();

      function onMove(ev) {
        const dx = ev.clientX - startX, dy = ev.clientY - startY;
        if (!moved && Math.hypot(dx, dy) > 6) moved = true;
        if (moved) {
          const rect = videoBox.getBoundingClientRect();
          applyPosition(id, { x: ((ev.clientX - rect.left) / rect.width) * 100, y: ((ev.clientY - rect.top) / rect.height) * 100 });
          renderAll();
        }
      }
      function onUp() {
        node.removeEventListener('pointermove', onMove);
        node.removeEventListener('pointerup', onUp);
        if (!moved) draft[id].on = !draft[id].on;
        selectedId = id;
        renderAll();
      }
      node.addEventListener('pointermove', onMove);
      node.addEventListener('pointerup', onUp);
    });
  }

  function renderElements() {
    LAYOUT_IDS.forEach(id => {
      const data = draft[id];
      const node = elLayer.querySelector(`.layoutEl[data-id="${id}"]`);
      node.classList.toggle('off', !data.on);
      node.classList.toggle('selected', selectedId === id);
      if (id === 'scrub') {
        node.style.top = data.y + '%';
      } else {
        node.style.left = data.x + '%';
        node.style.top = data.y + '%';
      }
      if (id === 'favorite') node.querySelector('.layoutElIcon').classList.toggle('filled', data.on);
      if (id === 'channel') node.querySelector('.layoutElAvatar').style.display = data.showIcon ? '' : 'none';
    });
  }

  function renderChips() {
    chipRow.innerHTML = '';
    Object.keys(LAYOUT_PRESETS).forEach(key => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'chip';
      btn.textContent = LAYOUT_PRESET_NAMES[key];
      btn.addEventListener('click', () => {
        Object.keys(draft).forEach(id => { draft[id] = JSON.parse(JSON.stringify(LAYOUT_PRESETS[key][id])); });
        selectedId = null;
        renderAll();
      });
      chipRow.appendChild(btn);
    });
  }

  // Builds the segmented on/off + Visible controls every element shares,
  // plus whichever extra option is specific to this one -- reuses the same
  // buildSegmentedToggle/wireSegmentedToggle the rest of the app's Settings
  // screen already uses, so this looks native rather than a one-off widget.
  function renderPanel() {
    if (!selectedId) {
      panel.innerHTML = `<p class="settingHint">Tap a button on the preview to switch it on or off. Drag it to move it.</p>`;
      return;
    }
    const id = selectedId;
    const data = draft[id];
    let html = `
      <div class="row">
        <div class="rowLabel">${escapeHtml(LAYOUT_LABELS[id])}</div>
        ${buildSegmentedToggle('layoutOnToggle', [{ value: 'off', label: 'Off' }, { value: 'on', label: 'On' }], data.on ? 'on' : 'off')}
      </div>
      <div class="row">
        <div class="rowLabel">Visible</div>
        ${buildSegmentedToggle('layoutVisToggle', [{ value: 'always', label: 'Always' }, { value: 'pause', label: 'Only when paused' }], data.visibility)}
      </div>
    `;
    if (id === 'scrub') {
      html += `<div class="row"><div class="rowLabel">Seek by</div>${buildSegmentedToggle('layoutSubToggle', [{ value: 'both', label: 'Tap & Drag' }, { value: 'drag', label: 'Drag only' }], data.seekMode)}</div>`;
    } else if (id === 'channel') {
      html += `<div class="row"><div class="rowLabel">Show icon</div>${buildSegmentedToggle('layoutSubToggle', [{ value: 'off', label: 'Off' }, { value: 'on', label: 'On' }], data.showIcon ? 'on' : 'off')}</div>`;
      html += `<div class="row"><div class="rowLabel">Tap opens channel</div>${buildSegmentedToggle('layoutSubToggle2', [{ value: 'off', label: 'Off' }, { value: 'on', label: 'On' }], data.openChannel ? 'on' : 'off')}<p class="settingHint">Takes the kid straight to a feed of just this channel -- the same feed the channel picker's own row already opens.</p></div>`;
    } else if (id === 'favorite') {
      html += `<div class="row"><div class="rowLabel">Require confirmation</div>${buildSegmentedToggle('layoutSubToggle', [{ value: 'off', label: 'Off' }, { value: 'on', label: 'On' }], data.confirm ? 'on' : 'off')}<p class="settingHint">On makes a first tap only ask "Tap again?" -- a second tap within a few seconds actually favorites it.</p></div>`;
    } else if (id === 'caption') {
      html += `<div class="row"><div class="rowLabel">Text size</div>${buildSegmentedToggle('layoutSubToggle', [{ value: 'small', label: 'Small' }, { value: 'medium', label: 'Medium' }, { value: 'large', label: 'Large' }], data.size)}</div>`;
    }
    panel.innerHTML = html;

    wireSegmentedToggle('layoutOnToggle');
    wireSegmentedToggle('layoutVisToggle');
    document.querySelectorAll('#layoutOnToggle .segBtn').forEach(btn => {
      btn.addEventListener('click', () => { data.on = btn.dataset.value === 'on'; renderAll(); });
    });
    document.querySelectorAll('#layoutVisToggle .segBtn').forEach(btn => {
      btn.addEventListener('click', () => { data.visibility = btn.dataset.value; renderAll(); });
    });
    if (document.getElementById('layoutSubToggle')) {
      wireSegmentedToggle('layoutSubToggle');
      document.querySelectorAll('#layoutSubToggle .segBtn').forEach(btn => {
        btn.addEventListener('click', () => {
          const v = btn.dataset.value;
          if (id === 'scrub') data.seekMode = v;
          else if (id === 'channel') data.showIcon = v === 'on';
          else if (id === 'favorite') data.confirm = v === 'on';
          else if (id === 'caption') data.size = v;
          renderAll();
        });
      });
    }
    if (document.getElementById('layoutSubToggle2')) {
      wireSegmentedToggle('layoutSubToggle2');
      document.querySelectorAll('#layoutSubToggle2 .segBtn').forEach(btn => {
        btn.addEventListener('click', () => { data.openChannel = btn.dataset.value === 'on'; renderAll(); });
      });
    }
  }

  function renderAll() {
    renderElements();
    renderPanel();
  }

  renderChips();
  renderAll();

  document.getElementById('layoutBack').addEventListener('click', renderHome);
  document.getElementById('layoutSaveBtn').addEventListener('click', async () => {
    applyLayoutDraftToSettings(draft);
    const msg = document.getElementById('layoutSavedMsg');
    try {
      await saveSettings();
      msg.textContent = 'Saved';
    } catch (err) {
      msg.textContent = 'Failed to save';
      console.error(err);
    }
    setTimeout(() => { msg.textContent = ''; }, 2000);
  });
  setNavExplicit(renderHome);
}

// The only place to recover a hidden video without re-finding it in a
// channel feed. Looks each hidden path up against the already-loaded full
// manifest for its thumbnail/channel/label.
function renderHiddenManager() {
  const hiddenPaths = state.settings.hiddenVideos;
  const byPath = new Map(state.allItems.map(i => [i.path, i]));

  const rows = hiddenPaths.map(path => {
    const item = byPath.get(path);
    const label = item ? item.channel : '(no longer in manifest)';
    const thumbHtml = item && item.thumb
      ? `<img src="${assetUrl(state.mediaBase, item.thumb)}" alt="">`
      : ICONS.channelPlaceholder;
    // Imported libraries are read-only everywhere else in this project
    // (never touched by quota/sweep, mounted :ro at the Docker level) --
    // this button can't reach them either, so it's disabled rather than
    // left to fail against control-api.
    const isImport = path.startsWith('imports/');
    const freeUpBtn = isImport
      ? `<button class="freeUpBtn" disabled title="Imported libraries are read-only and can't be deleted this way">Free up space</button>`
      : `<button class="freeUpBtn">Free up space</button>`;
    return `
      <div class="hiddenRow" data-path="${escapeHtml(path)}">
        <span class="hiddenThumb">${thumbHtml}</span>
        <span class="hiddenLabel">
          <strong>${escapeHtml(label)}</strong>
          <small>${escapeHtml(path)}</small>
        </span>
        <span class="hiddenActions">
          <button class="unhideBtn">Unhide</button>
          ${freeUpBtn}
        </span>
      </div>`;
  }).join('') || `<p class="settingHint">No hidden videos.</p>`;

  app.innerHTML = `
    <div id="hiddenScreen">
      <div class="screenHeader">
        <button class="backBtn" id="hiddenBack" aria-label="Back">${ICONS.back}</button>
        <h1>Hidden videos</h1>
      </div>
      <div class="hiddenList">${rows}</div>
    </div>
  `;

  document.getElementById('hiddenBack').addEventListener('click', renderSettings);
  document.querySelectorAll('.unhideBtn').forEach(btn => {
    btn.addEventListener('click', async () => {
      const row = btn.closest('.hiddenRow');
      const path = row.dataset.path;
      state.settings.hiddenVideos = state.settings.hiddenVideos.filter(p => p !== path);
      try {
        await saveSettings();
        renderHiddenManager();
      } catch (err) {
        console.error(err);
      }
    });
  });
  document.querySelectorAll('.freeUpBtn:not([disabled])').forEach(btn => {
    btn.addEventListener('click', async () => {
      const row = btn.closest('.hiddenRow');
      const path = row.dataset.path;
      // Unlike Hide/Unhide (instant, fully reversible), this actually
      // deletes the file -- confirm first, same as the project's other
      // irreversible actions get a data-confirm in Pinchflat's own UI.
      if (!confirm(`Permanently delete this file to free up space?\n\n${path}\n\nThis can't be undone.`)) return;

      btn.disabled = true;
      try {
        const res = await fetch(`${state.controlBase}/api/videos/delete-file`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ path }),
        });
        if (!res.ok) throw new Error(await res.text());

        // The file's gone, so keeping it in the hide-list is just stale
        // bookkeeping -- Pinchflat's own prevent_download flag is what
        // actually keeps it from coming back now.
        state.settings.hiddenVideos = state.settings.hiddenVideos.filter(p => p !== path);
        await saveSettings();
        renderHiddenManager();
      } catch (err) {
        alert(`Couldn't delete this file: ${err.message}`);
        btn.disabled = false;
      }
    });
  });
  setNavExplicit(renderSettings);
}

// A previously deleted-and-ignored video has no local file, thumbnail, or
// manifest entry left (Pinchflat wipes those fields to null on delete) --
// so unlike renderHiddenManager, this can't cross-reference state.allItems
// and has to query Pinchflat's own DB (control-api's /api/videos/deleted)
// for whatever it still has: title, channel, and roughly when it was
// deleted. That's also why there's no local thumbnail here -- the img src
// below pulls straight from YouTube's own CDN using the video's original
// ID instead.
let deletedVideosCache = null;

function renderDeletedVideos() {
  app.innerHTML = `
    <div id="deletedScreen">
      <div class="screenHeader">
        <button class="backBtn" id="deletedBack" aria-label="Back">${ICONS.back}</button>
        <h1>Deleted videos</h1>
      </div>
      <div class="settingRow" style="padding: 0 20px;">
        <span>Sort by</span>
        <select id="deletedSort">
          <option value="date">Most recently deleted</option>
          <option value="channel">Channel</option>
        </select>
      </div>
      <div class="hiddenList" id="deletedList"><p class="settingHint">Loading&hellip;</p></div>
    </div>
  `;
  document.getElementById('deletedBack').addEventListener('click', renderSettings);
  document.getElementById('deletedSort').addEventListener('change', (e) => renderDeletedList(e.target.value));
  setNavExplicit(renderSettings);
  renderDeletedList('date');
}

// Pinchflat's updated_at (an Ecto utc_datetime) comes back from SQLite as
// "YYYY-MM-DD HH:MM:SS", not full ISO -- normalize before handing it to
// Date so this doesn't silently produce "Invalid Date" in engines that
// parse strictly.
function formatDeletedDate(raw) {
  let iso = raw.includes('T') ? raw : raw.replace(' ', 'T');
  if (!iso.endsWith('Z') && !/[+-]\d{2}:?\d{2}$/.test(iso)) iso += 'Z';
  const d = new Date(iso);
  return isNaN(d.getTime()) ? raw : d.toLocaleDateString();
}

async function renderDeletedList(sortBy) {
  const listEl = document.getElementById('deletedList');

  if (!deletedVideosCache) {
    try {
      const res = await fetch(`${state.controlBase}/api/videos/deleted`, { cache: 'no-store' });
      if (!res.ok) throw new Error(await res.text());
      deletedVideosCache = await res.json();
    } catch (err) {
      listEl.innerHTML = `<p class="settingHint">Couldn't load deleted videos: ${escapeHtml(err.message)}</p>`;
      return;
    }
  }

  const videos = [...deletedVideosCache];
  // "date" is already most-recent-first from the server; only "channel"
  // needs a client-side re-sort.
  if (sortBy === 'channel') {
    videos.sort((a, b) => a.channel.localeCompare(b.channel) || b.updatedAt.localeCompare(a.updatedAt));
  }

  listEl.innerHTML = videos.map(v => `
    <div class="hiddenRow" data-source-id="${v.sourceId}" data-media-id="${v.mediaId}">
      <span class="hiddenThumb"><img src="https://i.ytimg.com/vi/${encodeURIComponent(v.youtubeId)}/hqdefault.jpg" alt="" loading="lazy"></span>
      <span class="hiddenLabel">
        <strong>${escapeHtml(v.title)}</strong>
        <small>${escapeHtml(v.channel)} &middot; ${escapeHtml(formatDeletedDate(v.updatedAt))}</small>
      </span>
      <span class="hiddenActions">
        <button class="restoreBtn">Restore</button>
      </span>
    </div>
  `).join('') || `<p class="settingHint">No deleted videos.</p>`;

  document.querySelectorAll('.restoreBtn').forEach(btn => {
    btn.addEventListener('click', async () => {
      const row = btn.closest('.hiddenRow');
      const sourceId = Number(row.dataset.sourceId);
      const mediaId = Number(row.dataset.mediaId);
      const title = row.querySelector('strong').textContent;
      if (!confirm(`Redownload this video?\n\n${title}\n\nIt'll come back the next time Pinchflat fetches this channel.`)) return;

      btn.disabled = true;
      btn.textContent = 'Restoring…';
      try {
        const res = await fetch(`${state.controlBase}/api/videos/restore`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ sourceId, mediaId }),
        });
        if (!res.ok) throw new Error(await res.text());
        deletedVideosCache = deletedVideosCache.filter(v => !(v.sourceId === sourceId && v.mediaId === mediaId));
        renderDeletedList(document.getElementById('deletedSort').value);
      } catch (err) {
        alert(`Couldn't restore this video: ${err.message}`);
        btn.disabled = false;
        btn.textContent = 'Restore';
      }
    });
  });
}

function attachHorizontalSwipe(el, onSwipe) {
  let startX = 0, startY = 0, tracking = false;

  const start = (x, y) => { startX = x; startY = y; tracking = true; };
  const end = (x, y) => {
    if (!tracking) return;
    tracking = false;
    const dx = x - startX;
    const dy = y - startY;
    if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.5) {
      onSwipe(dx > 0 ? 'right' : 'left');
    }
  };

  el.addEventListener('touchstart', (e) => {
    const t = e.touches[0];
    start(t.clientX, t.clientY);
  }, { passive: true });
  el.addEventListener('touchend', (e) => {
    const t = e.changedTouches[0];
    end(t.clientX, t.clientY);
  }, { passive: true });

  el.addEventListener('mousedown', (e) => start(e.clientX, e.clientY));
  el.addEventListener('mouseup', (e) => end(e.clientX, e.clientY));
}

if (getMediaUrl() && getControlUrl()) {
  overlay.remove();
  loadAll();
}
