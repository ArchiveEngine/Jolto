const STORAGE_KEY = 'shortsVaultBaseUrl';
const overlay = document.getElementById('setupOverlay');
const app = document.getElementById('app');

const OPPOSITE = { left: 'right', right: 'left', up: 'down', down: 'up' };

// How many slides on either side of the current one stay mounted in a feed.
// Keeps DOM/memory cost flat no matter how large the library gets.
const FEED_WINDOW = 5;

const ICONS = {
  shorts: '<svg viewBox="0 0 24 24"><rect x="7" y="2" width="10" height="20" rx="2"></rect></svg>',
  videos: '<svg viewBox="0 0 24 24"><rect x="2" y="6" width="20" height="12" rx="2"></rect></svg>',
  all: '<svg viewBox="0 0 24 24"><path d="M4 7h9l-2-2M20 7l-3 3M4 17h9l-2 2M20 17l-3-3" fill="none" stroke-linecap="round" stroke-linejoin="round"></path></svg>',
  channelPlaceholder: '<svg viewBox="0 0 24 24"><circle cx="12" cy="8" r="4"></circle><path d="M4 21c0-4.4 3.6-8 8-8s8 3.6 8 8" fill="none"></path></svg>',
  volumeOn: '<svg viewBox="0 0 24 24"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" fill="none"></polygon><path d="M15.5 8.5a5 5 0 0 1 0 7" fill="none" stroke-linecap="round"></path><path d="M18.5 5.5a9 9 0 0 1 0 13" fill="none" stroke-linecap="round"></path></svg>',
  volumeOff: '<svg viewBox="0 0 24 24"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" fill="none"></polygon><path d="M17 9l6 6M23 9l-6 6" fill="none" stroke-linecap="round"></path></svg>',
  star: '<svg viewBox="0 0 24 24"><path d="M12 3l2.6 5.6 6.1.6-4.6 4.1 1.3 6-5.4-3.2-5.4 3.2 1.3-6-4.6-4.1 6.1-.6z" fill="none" stroke-linejoin="round"></path></svg>',
  starFilled: '<svg viewBox="0 0 24 24"><path d="M12 3l2.6 5.6 6.1.6-4.6 4.1 1.3 6-5.4-3.2-5.4 3.2 1.3-6-4.6-4.1 6.1-.6z" fill="currentColor" stroke-linejoin="round"></path></svg>',
  playTriangle: '<svg viewBox="0 0 24 24"><polygon points="6,4 20,12 6,20"></polygon></svg>',
  pauseBars: '<svg viewBox="0 0 24 24"><rect x="6" y="5" width="4" height="14" rx="1"></rect><rect x="14" y="5" width="4" height="14" rx="1"></rect></svg>',
};

const state = {
  base: null,
  config: { homeSwipeDirection: 'left', nextSwipeDirection: 'up', controlApiPort: null },
  // Layout defaults here mirror control-api's own normalize() defaults --
  // exercised only if settings.json is genuinely unreachable (control-api
  // down but webdav up); the same on-by-default/preserve-prior-appearance
  // reasoning applies (see control-api/main.go's Settings struct comment).
  settings: {
    pickerEnabled: true, allDefaultOrder: 'shuffle', disabledChannels: [], hiddenVideos: [],
    loopFeed: true, startMuted: true, resumePlaying: true, autoAdvance: false, combinedFeed: false,
    scrubEnabled: false, scrubPositionY: 95, scrubSeekMode: 'both', scrubVisibility: 'always',
    muteEnabled: true, mutePositionX: 50, mutePositionY: 50, muteVisibility: 'pause',
    channelLabelEnabled: true, channelLabelPositionX: 6, channelLabelPositionY: 90, channelLabelShowIcon: false, channelLabelOpenChannel: false, channelLabelVisibility: 'always',
    favoriteEnabled: false, favoritePositionX: 20, favoritePositionY: 8, favoriteConfirm: false, favoriteVisibility: 'always',
    captionEnabled: false, captionPositionX: 6, captionPositionY: 80, captionSize: 'medium', captionVisibility: 'always',
    pauseEnabled: false, pausePositionX: 50, pausePositionY: 32, pauseVisibility: 'pause',
  },
  items: { shorts: [], videos: [], all: [] },
  currentIndex: {},
  lastFeed: { mode: 'shorts', channel: null },
  // A feed left via "go home" is paused and kept alive (detached, not
  // rebuilt) here, so Resume can pick the exact same video back up at the
  // exact same currentTime instead of rebuilding the feed from scratch --
  // which, for "All", would also reshuffle and show a different video.
  pausedFeed: null,
  // Populated by warmupPreload() -- {mode: {order, item, video}} for
  // whichever mode(s) tapping a home-screen tile leads straight into (see
  // warmupPreload's own comment for why this is skipped when the channel
  // picker is on). A mode's entry persists across repeated home-screen
  // visits, not just a single one -- it's only replaced once enterFeed()
  // has actually consumed it (reusing its item order and its <video>
  // element, already buffering in the background, instead of recomputing
  // a fresh shuffle and starting a cold fetch from zero).
  pendingPreload: {},
};

function escapeHtml(str) {
  return str.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function shuffle(arr) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

// A plain uniform shuffle of a channel-skewed library still produces long
// same-channel runs purely by chance (a real shuffle of this library's
// ~86%-from-one-channel split measured a run of 24 in a row) -- correct
// randomness, but reads as "plays through a channel before switching."
// Picking uniformly among channels that still have videos left (rather
// than uniformly among videos) keeps every channel in the rotation for as
// long as possible instead of letting the biggest one dominate every draw.
function shuffleAcrossChannels(items) {
  const byChannel = new Map();
  for (const item of items) {
    if (!byChannel.has(item.channel)) byChannel.set(item.channel, []);
    byChannel.get(item.channel).push(item);
  }
  const buckets = [...byChannel.values()].map(shuffle);
  const result = [];
  while (buckets.length) {
    const i = Math.floor(Math.random() * buckets.length);
    result.push(buckets[i].shift());
    if (buckets[i].length === 0) buckets.splice(i, 1);
  }
  return result;
}

// The item order enterFeed uses for a channel-less ("All") entry --
// pulled out so warmupPreload() below can compute the exact same order
// ahead of time and enterFeed can reuse it, rather than each computing
// its own (and, for "shuffle", landing on two different random orders).
function computeFeedOrder(mode, forceOrder) {
  if (forceOrder === 'static') return [...state.items[mode]];
  if (forceOrder === 'reverse') return [...state.items[mode]].reverse();
  return shuffleAcrossChannels(state.items[mode]);
}

function getBaseUrl() {
  return localStorage.getItem(STORAGE_KEY);
}

// Keyboard equivalents of the swipe gestures, for desktop use/testing.
// Arrow keys mirror whatever a swipe in that direction would do on the
// current screen; Escape always means "go home," independent of the
// configured gesture directions -- a guaranteed way out that doesn't
// require remembering which arrow is bound to what this session.
let nav = { type: 'home', feed: null };

function setNav(type, feed) {
  nav = { type, feed: feed || null };
}

// Shared by every "swipe/press home" gesture (feed, picker, empty state) so
// leaving a feed always pauses it in place first -- picker/empty-state have
// no feed to pause (nav.feed is null there), so this is a safe no-op call
// site for those too.
function goHome() {
  if (nav.feed) {
    nav.feed._pauseCurrent();
    state.pausedFeed = nav.feed;
  }
  renderHome();
}

// Shared by every "swipe/press resume" gesture. Reattaches the exact paused
// feed DOM (same video elements, same currentTime) if there is one;
// otherwise this is a fresh Resume with nothing paused yet, so it falls
// back to building the feed normally.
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
    if (nav.type !== 'home') { e.preventDefault(); goHome(); }
    return;
  }

  const homeDir = state.config.homeSwipeDirection;
  const resumeDir = OPPOSITE[homeDir];

  if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
    const dir = e.key === 'ArrowLeft' ? 'left' : 'right';
    if (nav.type === 'home' && dir === resumeDir) {
      e.preventDefault();
      resumeFeed();
    } else if (nav.type !== 'home' && dir === homeDir) {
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

// Android's back button/gesture (and iOS Safari's edge-swipe-back) only
// fires a `popstate` event inside the page if there's browser history for
// it to consume -- with none pushed, the very first back press just
// closes the app/tab outright, which is exactly what real usage reported:
// a kid repeatedly tapping Android's back button kept accidentally
// exiting Stillwater entirely. Pushing a dummy history entry gives the
// browser something to consume instead of closing the app; re-pushing one
// immediately inside the handler keeps every SUBSEQUENT back press caught
// the same way too, rather than the trap only working once. Treated
// identically to the Escape key above -- "go home," the same guaranteed
// way out -- except back is now trapped even from home itself, since the
// whole point is that this app should never let the OS exit it in the
// kid's hands. Internal swipe/tap navigation never touches browser
// history at all, so this can't misfire against the app's own gestures --
// only a real hardware/OS-level back action ever reaches this.
function armBackTrap() {
  history.pushState({ stillwaterBackTrap: true }, '');
}
window.addEventListener('popstate', () => {
  armBackTrap();
  if (nav.type !== 'home') goHome();
});
armBackTrap();

document.getElementById('saveBaseUrl').addEventListener('click', () => {
  const val = document.getElementById('baseUrlInput').value.trim().replace(/\/$/, '');
  if (!val) return;
  localStorage.setItem(STORAGE_KEY, val);
  overlay.remove();
  loadFeed();
});

function assetUrl(base, relPath) {
  const encoded = relPath.split('/').map(encodeURIComponent).join('/');
  return `${base}/${encoded}`;
}

// Derives control-api's base URL from the webdav base URL this app already
// has (same host, just a different port), instead of asking a parent to
// type a second address into the kid's own device -- this app is otherwise
// deliberately read-only against webdav alone (see README "kid-facing side
// stays free of settings UI"), so favoriting is the one action that needs
// it. The port comes from config.json's controlApiPort (see
// manifest-generator's write_config()); 6066 matches docker-compose.yml's
// own default for control-api's port mapping, for an older
// manifest-generator build that predates this field.
function controlApiUrl() {
  const port = state.config.controlApiPort || 6066;
  const u = new URL(state.base);
  u.port = String(port);
  return u.origin;
}

// ---- Layout: shared helpers for the six optional player overlays (scrub
// bar, mute, channel label, favorite, caption, pause button), all
// parent-configured from settings.json's Layout fields via the parent
// app's "Layout" screen (see control-api/main.go's Settings struct).
// x/y is always the percent position of the element's own CENTER point --
// exactly the coordinate system the parent's drag-and-drop editor uses
// (left/top % + a CSS translate(-50%,-50%)), so what a parent arranges is
// pixel-for-pixel what a kid sees, no separate conversion to drift out of
// sync between the two apps.
function positionOverlayEl(el, xPct, yPct) {
  el.style.left = xPct + '%';
  el.style.top = yPct + '%';
}

// "pause" visibility generalizes the exact mechanism the mute icon always
// had hardcoded into its own CSS (.slide.paused .muteIcon) -- a shared
// class so any of the six elements can opt into "only show once actually
// paused," not just mute specifically.
function applyOverlayVisibility(el, visibility, fallback) {
  const resolved = (visibility === 'always' || visibility === 'pause') ? visibility : fallback;
  el.classList.toggle('pauseOnly', resolved === 'pause');
}

async function loadFeed() {
  const base = getBaseUrl();
  state.base = base;
  let items;
  try {
    const [manifestRes, configRes, settingsRes] = await Promise.all([
      fetch(`${base}/manifest.json`, { cache: 'no-store' }),
      fetch(`${base}/config.json`, { cache: 'no-store' }).catch(() => null),
      fetch(`${base}/settings.json`, { cache: 'no-store' }).catch(() => null),
    ]);
    items = await manifestRes.json();
    if (configRes && configRes.ok) {
      const cfg = await configRes.json();
      if (cfg.homeSwipeDirection === 'left' || cfg.homeSwipeDirection === 'right') {
        state.config.homeSwipeDirection = cfg.homeSwipeDirection;
      }
      if (cfg.nextSwipeDirection === 'up' || cfg.nextSwipeDirection === 'down') {
        state.config.nextSwipeDirection = cfg.nextSwipeDirection;
      }
      if (typeof cfg.controlApiPort === 'number') {
        state.config.controlApiPort = cfg.controlApiPort;
      }
    }
    if (settingsRes && settingsRes.ok) {
      const s = await settingsRes.json();
      if (typeof s.pickerEnabled === 'boolean') state.settings.pickerEnabled = s.pickerEnabled;
      if (s.allDefaultOrder === 'shuffle' || s.allDefaultOrder === 'static' || s.allDefaultOrder === 'reverse') state.settings.allDefaultOrder = s.allDefaultOrder;
      if (Array.isArray(s.disabledChannels)) state.settings.disabledChannels = s.disabledChannels;
      if (Array.isArray(s.hiddenVideos)) state.settings.hiddenVideos = s.hiddenVideos;
      if (typeof s.loopFeed === 'boolean') state.settings.loopFeed = s.loopFeed;
      if (typeof s.startMuted === 'boolean') state.settings.startMuted = s.startMuted;
      if (typeof s.resumePlaying === 'boolean') state.settings.resumePlaying = s.resumePlaying;
      if (typeof s.autoAdvance === 'boolean') state.settings.autoAdvance = s.autoAdvance;
      if (typeof s.combinedFeed === 'boolean') state.settings.combinedFeed = s.combinedFeed;

      // Layout -- see control-api/main.go's Settings struct for the full
      // field list/defaults. Each value is only accepted if it's actually
      // one of the recognized options; anything else (including an older
      // settings.json that predates a given field) falls through to this
      // app's own hardcoded default above, the same pattern allDefaultOrder
      // already uses.
      if (typeof s.scrubEnabled === 'boolean') state.settings.scrubEnabled = s.scrubEnabled;
      if (typeof s.scrubPositionY === 'number') state.settings.scrubPositionY = s.scrubPositionY;
      if (s.scrubSeekMode === 'both' || s.scrubSeekMode === 'drag') state.settings.scrubSeekMode = s.scrubSeekMode;
      if (s.scrubVisibility === 'always' || s.scrubVisibility === 'pause') state.settings.scrubVisibility = s.scrubVisibility;

      if (typeof s.muteEnabled === 'boolean') state.settings.muteEnabled = s.muteEnabled;
      if (typeof s.mutePositionX === 'number') state.settings.mutePositionX = s.mutePositionX;
      if (typeof s.mutePositionY === 'number') state.settings.mutePositionY = s.mutePositionY;
      if (s.muteVisibility === 'always' || s.muteVisibility === 'pause') state.settings.muteVisibility = s.muteVisibility;

      if (typeof s.channelLabelEnabled === 'boolean') state.settings.channelLabelEnabled = s.channelLabelEnabled;
      if (typeof s.channelLabelPositionX === 'number') state.settings.channelLabelPositionX = s.channelLabelPositionX;
      if (typeof s.channelLabelPositionY === 'number') state.settings.channelLabelPositionY = s.channelLabelPositionY;
      if (typeof s.channelLabelShowIcon === 'boolean') state.settings.channelLabelShowIcon = s.channelLabelShowIcon;
      if (typeof s.channelLabelOpenChannel === 'boolean') state.settings.channelLabelOpenChannel = s.channelLabelOpenChannel;
      if (s.channelLabelVisibility === 'always' || s.channelLabelVisibility === 'pause') state.settings.channelLabelVisibility = s.channelLabelVisibility;

      if (typeof s.favoriteEnabled === 'boolean') state.settings.favoriteEnabled = s.favoriteEnabled;
      if (typeof s.favoritePositionX === 'number') state.settings.favoritePositionX = s.favoritePositionX;
      if (typeof s.favoritePositionY === 'number') state.settings.favoritePositionY = s.favoritePositionY;
      if (typeof s.favoriteConfirm === 'boolean') state.settings.favoriteConfirm = s.favoriteConfirm;
      if (s.favoriteVisibility === 'always' || s.favoriteVisibility === 'pause') state.settings.favoriteVisibility = s.favoriteVisibility;

      if (typeof s.captionEnabled === 'boolean') state.settings.captionEnabled = s.captionEnabled;
      if (typeof s.captionPositionX === 'number') state.settings.captionPositionX = s.captionPositionX;
      if (typeof s.captionPositionY === 'number') state.settings.captionPositionY = s.captionPositionY;
      if (s.captionSize === 'small' || s.captionSize === 'medium' || s.captionSize === 'large') state.settings.captionSize = s.captionSize;
      if (s.captionVisibility === 'always' || s.captionVisibility === 'pause') state.settings.captionVisibility = s.captionVisibility;

      if (typeof s.pauseEnabled === 'boolean') state.settings.pauseEnabled = s.pauseEnabled;
      if (typeof s.pausePositionX === 'number') state.settings.pausePositionX = s.pausePositionX;
      if (typeof s.pausePositionY === 'number') state.settings.pausePositionY = s.pausePositionY;
      if (s.pauseVisibility === 'always' || s.pauseVisibility === 'pause') state.settings.pauseVisibility = s.pauseVisibility;
    }
  } catch (err) {
    app.innerHTML = `<div id="emptyState">Couldn't load manifest.json from<br>${base}<br><br>${err}</div>`;
    return;
  }

  // Parent-controlled exclusions -- a disabled channel or an individually
  // hidden video never reaches the kid-facing feed, regardless of what's
  // physically on disk. See parent/app.js and control-api for how these
  // get set; this app only ever reads them.
  const visible = items.filter(i =>
    !state.settings.disabledChannels.includes(i.channel) &&
    !state.settings.hiddenVideos.includes(i.path));

  state.items.shorts = visible.filter(i => i.short);
  state.items.videos = visible.filter(i => !i.short);
  state.items.all = visible;
  renderHome();
}

// Renders the app's one always-static screen: two plain halves, each with
// a small, deliberately bounded tap zone (icon + label only, not the full
// half) so the rest of the screen stays inert. This is the one place a
// future client-side control could live, per the "artfully and
// deliberately placed on the home screen" decision -- nothing today needs
// one beyond the gesture-direction legend itself, which is read from
// server-set config, not editable here.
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

  // combinedFeed (see parent app's Settings -> "Home Screen") swaps the
  // Shorts/Videos split for one full-width tile leading into a single
  // mixed feed -- see README "Combined feed". `.homeFull` instead of
  // reusing `.homeHalf` for the lone tile so its `:first-child`
  // border-bottom rule (meant to divide the two halves) doesn't draw a
  // stray line under it.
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
    document.getElementById('goAll').addEventListener('click', (e) => { e.preventDefault(); openMode('all'); });
  } else {
    document.getElementById('goShorts').addEventListener('click', (e) => { e.preventDefault(); openMode('shorts'); });
    document.getElementById('goVideos').addEventListener('click', (e) => { e.preventDefault(); openMode('videos'); });
  }

  attachHorizontalSwipe(document.getElementById('homeScreen'), (dir) => {
    if (dir === resumeDir) resumeFeed();
  });
  setNav('home');
  warmupPreload();
}

// Speculatively starts downloading the exact video that would play if a
// home-screen tile were tapped right now, so the long pause the launch
// used to have (the current slide only ever preloaded metadata, not
// actual video data -- see buildSlide below) is already over by the time
// a real tap happens.
//
// Deliberately does NOT tear down and redo an already-pending preload just
// because the home screen rendered again -- bouncing home and back
// without actually tapping a tile would otherwise risk landing on a
// *different* shuffled video than whatever had already been quietly
// buffering (the very thing preloading is meant to avoid), and would
// throw away buffered progress on the one that hasn't been picked yet for
// no reason. A mode only gets a fresh preload (and a fresh shuffle) once
// its previous one has actually been consumed by entering that feed (see
// enterFeed) -- so "shuffle" still reshuffles every time a feed is
// actually opened, exactly as before; it just no longer reshuffles on
// every idle trip back to the home screen. Switching to whichever tile
// *wasn't* tapped still benefits: that one has been buffering, undisturbed,
// since the first time it was warmed up.
//
// Skipped entirely when the channel picker is on: tapping a tile leads to
// the picker, not straight into a feed, so there's no single deterministic
// "the video that's about to play" to guess at, and that extra screen
// already buys real time on its own.
function warmupPreload() {
  if (state.settings.pickerEnabled) return;

  const modes = state.settings.combinedFeed ? ['all'] : ['shorts', 'videos'];
  for (const mode of modes) {
    if (state.pendingPreload[mode]) continue;
    if (state.items[mode].length === 0) continue;
    const order = computeFeedOrder(mode, state.settings.allDefaultOrder);
    // Mirrors enterFeed's own nextDir-based reversal below -- the first
    // item *shown* isn't always order[0]; it's whichever end of `order`
    // ends up first once that same reversal is applied.
    const item = state.config.nextSwipeDirection === 'down' ? order[order.length - 1] : order[0];

    const video = document.createElement('video');
    video.src = assetUrl(state.base, item.path);
    video.preload = 'auto';
    video.muted = true;
    // Off-screen, not display:none -- browsers commonly deprioritize or
    // skip buffering media that isn't actually rendered, which would
    // defeat the point of warming this up early.
    video.style.cssText = 'position:absolute; width:1px; height:1px; left:-9999px; top:-9999px;';
    document.body.appendChild(video);

    state.pendingPreload[mode] = { order, item, video };
  }
}

// Entry point from the home screen's Shorts/Videos (or combined "Watch")
// tap. Skips straight to the feed if there's nothing (or nothing to
// choose between) so the picker never shows up empty or as a single
// pointless "All" row.
function openMode(mode) {
  const items = state.items[mode];
  const channelCount = new Set(items.map(i => i.channel)).size;
  if (!state.settings.pickerEnabled) {
    enterFeed(mode, null, state.settings.allDefaultOrder);
  } else if (items.length === 0 || channelCount <= 1) {
    enterFeed(mode, null);
  } else {
    renderChannelPicker(mode);
  }
}

// The picker screen between Shorts/Videos and the actual feed: a plain
// list, "All" pinned on top, then one row per channel with its icon (from
// Pinchflat's own poster.jpg) and video count. Deliberately just a list --
// no further per-video picker -- to keep this to one extra screen instead
// of two.
// Formats seconds as m:ss for a duration badge -- same shape a real
// YouTube/Instagram thumbnail badge uses.
function formatDuration(seconds) {
  const m = Math.floor(seconds / 60);
  const s = Math.floor(seconds % 60);
  return `${m}:${String(s).padStart(2, '0')}`;
}

// Entry point for tapping a channel label mid-playback (channelLabelOpenChannel
// setting). Pauses the current feed in place first -- same mechanism goHome()
// uses -- so backing out via a home swipe, then a resume swipe, picks up
// exactly where the kid left off, the same guarantee goHome()/resumeFeed()
// already give everywhere else.
function openChannelVideoList(mode, channel) {
  if (nav.feed) {
    nav.feed._pauseCurrent();
    state.pausedFeed = nav.feed;
  }
  renderChannelVideoList(mode, channel);
}

// A browsable page of one channel's own videos -- a grid for Shorts
// (mirrors Instagram's profile grid: thumbnail only, no title per tile) or
// a list for Videos (mirrors a YouTube channel page: thumbnail + title per
// row) -- rather than dropping straight into the swipeable feed the way
// the channel picker's own row does. Tapping a specific video enters the
// feed already scrolled to it, still swipeable through the rest of the
// channel from there.
function renderChannelVideoList(mode, channel) {
  const homeDir = state.config.homeSwipeDirection;
  const items = state.items[mode].filter(i => i.channel === channel);
  const iconHtml = items[0]?.channelIcon
    ? `<img src="${assetUrl(state.base, items[0].channelIcon)}" alt="">`
    : ICONS.channelPlaceholder;

  // enterFeed builds its own item order from this exact same filter (see
  // its own rawItems), then reverses it when nextSwipeDirection is "down"
  // -- so the logical index a tap here means has to be translated the same
  // way, or "tap video #3" would land on the wrong actual video once the
  // feed applies that same reversal on top.
  const openAt = (index) => {
    const nextDir = state.config.nextSwipeDirection;
    const n = items.length;
    const feedIndex = nextDir === 'down' ? (n - 1 - index) : index;
    state.currentIndex[`${mode}::${channel}`] = feedIndex;
    enterFeed(mode, channel);
  };

  const durationBadge = (it) => Number.isFinite(it.duration) && it.duration > 0
    ? `<span class="thumbDuration">${formatDuration(it.duration)}</span>` : '';

  const header = `
    <div class="channelListHeader">
      <span class="channelIcon">${iconHtml}</span>
      <span class="channelName">${escapeHtml(channel)}</span>
      <span class="channelCount">${items.length}</span>
    </div>`;

  const body = mode === 'shorts'
    ? `<div class="channelGridBody">
        ${items.map((it, i) => `
          <a href="#" class="gridTile" data-index="${i}">
            ${it.thumb ? `<img src="${assetUrl(state.base, it.thumb)}" alt="">` : ''}
            ${durationBadge(it)}
          </a>`).join('')}
      </div>`
    : `<div class="channelListBody">
        ${items.map((it, i) => `
          <a href="#" class="channelListRow" data-index="${i}">
            <span class="listThumb">
              ${it.thumb ? `<img src="${assetUrl(state.base, it.thumb)}" alt="">` : ''}
              ${durationBadge(it)}
            </span>
            <span class="listTitle">${escapeHtml(it.title || it.channel)}</span>
          </a>`).join('')}
      </div>`;

  app.innerHTML = `<div id="channelVideoList" class="${mode === 'shorts' ? 'channelGrid' : 'channelListScreen'}">${header}${body}</div>`;

  document.querySelectorAll('#channelVideoList [data-index]').forEach(el => {
    el.addEventListener('click', (e) => {
      e.preventDefault();
      openAt(Number(el.dataset.index));
    });
  });

  attachHorizontalSwipe(document.getElementById('channelVideoList'), (dir) => {
    if (dir === homeDir) goHome();
  });
  setNav('picker');
}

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

  const row = (iconHtml, label, count, id) => `
    <a href="#" class="channelRow" data-id="${escapeHtml(id)}">
      <span class="channelIcon">${iconHtml}</span>
      <span class="channelName">${escapeHtml(label)}</span>
      <span class="channelCount">${count}</span>
    </a>`;

  const iconHtmlFor = (icon) => icon
    ? `<img src="${assetUrl(state.base, icon)}" alt="">`
    : ICONS.channelPlaceholder;

  app.innerHTML = `
    <div id="channelPicker">
      <div class="pickerList">
        ${row(ICONS.all, 'All', items.length, '__all__')}
        ${channels.map(c => row(iconHtmlFor(c.icon), c.name, c.count, c.name)).join('')}
      </div>
    </div>
  `;

  document.querySelectorAll('#channelPicker .channelRow').forEach(el => {
    el.addEventListener('click', (e) => {
      e.preventDefault();
      const id = el.dataset.id;
      enterFeed(mode, id === '__all__' ? null : id);
    });
  });

  attachHorizontalSwipe(document.getElementById('channelPicker'), (dir) => {
    if (dir === homeDir) goHome();
  });
  setNav('picker');
}

function enterFeed(mode, channel, forceOrder) {
  // A fresh build always replaces whatever was paused -- resumeFeed() is
  // the only path that should ever reattach a pausedFeed.
  state.pausedFeed = null;
  state.lastFeed = { mode, channel };
  const nextDir = state.config.nextSwipeDirection;
  const homeDir = state.config.homeSwipeDirection;
  const feedKey = `${mode}::${channel || '*all*'}`;

  // A specific channel keeps the existing predictable newest-first order.
  // For "All" (no channel), the picker's own row always reshuffles on
  // every visit so a big combined feed doesn't feel stale -- forceOrder
  // only comes from the picker-disabled path in openMode(), which lets a
  // parent pin that entry point to "static" (newest-first), "reverse"
  // (oldest-first -- manifest.json is already sorted newest-first, so this
  // is just that array reversed), or shuffle instead. "reverse" exists for
  // predictability's sake, not general appeal -- see README/Settings copy.
  //
  // A pending preload (see warmupPreload) takes priority over computing a
  // fresh order: it's the exact order + first item that's already been
  // quietly buffering since the home screen rendered, and recomputing here
  // -- even with identical settings -- would reshuffle "shuffle" to a
  // different order and strand the video that was actually preloaded.
  let rawItems, preloaded;
  if (channel) {
    rawItems = state.items[mode].filter(i => i.channel === channel);
  } else if (state.pendingPreload[mode]) {
    preloaded = state.pendingPreload[mode];
    delete state.pendingPreload[mode];
    rawItems = preloaded.order;
  } else {
    rawItems = computeFeedOrder(mode, forceOrder);
  }

  // Reversing render order (rather than inverting scroll math) lets the
  // browser's own native scroll-snap handle both directions -- swiping
  // "down" over reversed content lands on the same next/previous
  // semantics as swiping "up" over forward content.
  const items = nextDir === 'down' ? [...rawItems].reverse() : rawItems;

  if (items.length === 0) {
    const kindLabel = mode === 'shorts' ? 'portrait ' : mode === 'videos' ? 'landscape ' : '';
    app.innerHTML = `<div id="emptyState">No ${kindLabel}videos found yet.<br>Check back after Pinchflat downloads something.</div>`;
    attachHorizontalSwipe(app, (dir) => { if (dir === homeDir) goHome(); });
    setNav('picker');
    return;
  }

  app.innerHTML = `<div class="feed" id="feed"></div>`;
  const feed = document.getElementById('feed');

  // `distance` (logical index minus centerIndex) controls preload: only the
  // current slide and its immediate neighbors proactively fetch anything.
  // Mounting the full +-FEED_WINDOW window with every video eagerly
  // preloading at once (up to 11 elements) can exhaust the browser's
  // per-origin connection limit (6 for plain HTTP/1.1, which is what
  // webdav serves) -- the one video actually being watched can end up
  // queued behind ten it isn't, which is what produced multi-second (up to
  // ~20s) stalls before the first frame of a freshly opened feed. Kept in
  // sync with the real centerIndex on every reconcile via
  // updatePreloadPriorities() below, not just at mount time.
  const buildSlide = (item, distance, reuseVideo) => {
    const slide = document.createElement('div');
    slide.className = 'slide';

    // reuseVideo (from a matching warmupPreload -- see mountAt) is the
    // actual <video> element that's been buffering off-screen since the
    // home screen rendered. Reparenting it here, without ever touching
    // .src, keeps whatever it already downloaded; creating a fresh element
    // for the same URL would start the fetch over from zero, defeating
    // the entire point of preloading it.
    const video = reuseVideo || document.createElement('video');
    if (reuseVideo) {
      video.removeAttribute('style');
    } else {
      video.src = assetUrl(state.base, item.path);
      video.preload = Math.abs(distance) <= 1 ? 'metadata' : 'none';
    }
    if (item.thumb) video.poster = assetUrl(state.base, item.thumb);
    // Repeat (video.loop) is the default; when auto-advance is on instead,
    // the video plays through once and 'ended' below moves to the next
    // slide the same way a manual swipe would, rather than looping in
    // place forever.
    video.loop = !state.settings.autoAdvance;
    video.muted = state.settings.startMuted;
    video.playsInline = true;
    slide.appendChild(video);

    // Every overlay element positions itself as a percent of THIS box, not
    // the full slide -- matching the video's own `max-height:100%;
    // max-width:100%` centered scaling exactly (same aspect-ratio, same
    // containing block, same auto-margin centering technique), so an
    // overlay's percent position always lands relative to the actual
    // visible video content, never inside the letterboxed black bars a
    // video whose aspect ratio doesn't match the screen's leaves on either
    // axis. This is pure CSS (see .overlayBox in style.css) -- no JS
    // geometry math or resize listener needed, since the browser recomputes
    // it live along with the video's own layout on any real device/screen.
    // Falls back to a generic portrait ratio if a video's dimensions are
    // missing (e.g. ffprobe couldn't read them) rather than an invalid
    // `0 / 0` aspect-ratio.
    const overlayBox = document.createElement('div');
    overlayBox.className = 'overlayBox';
    overlayBox.style.aspectRatio = (item.width && item.height) ? `${item.width} / ${item.height}` : '9 / 16';
    slide.appendChild(overlayBox);

    // Shown only if the video actually stalls (waiting fires whenever
    // playback halts for lack of data -- both the initial launch and any
    // mid-playback rebuffer -- and playing fires once it resumes), not on
    // every slide transition. A slide that starts smoothly (the common
    // case now that the first one is usually preloaded) never shows this
    // at all.
    const spinner = document.createElement('div');
    spinner.className = 'bufferSpinner';
    slide.appendChild(spinner);
    video.addEventListener('waiting', () => slide.classList.add('buffering'));
    video.addEventListener('playing', () => slide.classList.remove('buffering'));

    if (state.settings.autoAdvance) {
      video.addEventListener('ended', () => {
        // Guard against a stale/off-screen video somehow still firing
        // 'ended' (shouldn't happen -- IO pauses anything not intersecting
        // -- but cheap to check): only the actual current slide should
        // trigger an advance. Reuses the exact same scroll -> settle
        // handler -> reconcileWindow path a manual swipe takes, rather
        // than duplicating that logic here.
        if (mounted.get(centerIndex)?.querySelector('video') === video) {
          feed.scrollBy({ top: feed.clientHeight, behavior: 'smooth' });
        }
      });
    }

    // ---- Layout: the six optional overlays a parent can independently
    // enable/reposition/visibility-toggle from the parent app's "Layout"
    // screen. Mute and Channel Label existed unconditionally before this
    // system; their settings default to preserving that exact prior
    // appearance (see control-api's normalize()), so an install predating
    // this feature looks identical after upgrading -- see the Settings
    // struct's own doc comment in control-api/main.go for the full
    // reasoning per field.

    // Scrub bar -- off by default, brand new.
    if (state.settings.scrubEnabled) {
      const scrubZone = document.createElement('div');
      scrubZone.className = 'scrubZone';
      const scrubTrack = document.createElement('div');
      scrubTrack.className = 'scrubTrack';
      const scrubFill = document.createElement('div');
      scrubFill.className = 'scrubFill';
      scrubTrack.appendChild(scrubFill);
      scrubZone.appendChild(scrubTrack);
      positionOverlayEl(scrubZone, 50, state.settings.scrubPositionY);
      applyOverlayVisibility(scrubZone, state.settings.scrubVisibility, 'always');

      const updateFill = () => {
        if (video.duration) scrubFill.style.width = (video.currentTime / video.duration * 100) + '%';
      };
      video.addEventListener('timeupdate', updateFill);

      // "Drag only" (scrubSeekMode 'drag') only seeks once the pointer
      // actually moves, so a plain tap does nothing; "Tap & Drag" (the
      // default) also seeks immediately on pointerdown, so a single tap
      // jumps straight there.
      const seekFromClientX = (clientX) => {
        const rect = scrubTrack.getBoundingClientRect();
        const pct = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
        if (video.duration) video.currentTime = pct * video.duration;
        updateFill();
      };
      const dragOnly = state.settings.scrubSeekMode === 'drag';
      scrubZone.addEventListener('pointerdown', (e) => {
        scrubZone.setPointerCapture(e.pointerId);
        if (!dragOnly) seekFromClientX(e.clientX);
        const onMove = (ev) => seekFromClientX(ev.clientX);
        const onUp = () => {
          scrubZone.removeEventListener('pointermove', onMove);
          scrubZone.removeEventListener('pointerup', onUp);
        };
        scrubZone.addEventListener('pointermove', onMove);
        scrubZone.addEventListener('pointerup', onUp);
      });
      // Stops attachHorizontalSwipe (bound on the feed, an ancestor) from
      // also reading a horizontal scrub drag as a "swipe home" gesture --
      // it measures raw touchstart/mousedown -> touchend/mouseup
      // displacement independently of the pointer events above.
      ['touchstart', 'touchend', 'mousedown', 'mouseup'].forEach(evt => {
        scrubZone.addEventListener(evt, (e) => e.stopPropagation());
      });

      overlayBox.appendChild(scrubZone);
    }

    // Mute -- already existed unconditionally; defaults preserve its exact
    // prior look (centered, shown only while paused).
    if (state.settings.muteEnabled) {
      const muteBtn = document.createElement('button');
      muteBtn.className = 'muteIcon';
      muteBtn.innerHTML = video.muted ? ICONS.volumeOff : ICONS.volumeOn;
      muteBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        video.muted = !video.muted;
        muteBtn.innerHTML = video.muted ? ICONS.volumeOff : ICONS.volumeOn;
      });
      positionOverlayEl(muteBtn, state.settings.mutePositionX, state.settings.mutePositionY);
      applyOverlayVisibility(muteBtn, state.settings.muteVisibility, 'pause');
      overlayBox.appendChild(muteBtn);
    }

    // Channel label -- already existed unconditionally (plain text,
    // bottom-left, always visible, no navigation); same preserve-on-
    // upgrade reasoning as Mute above.
    if (state.settings.channelLabelEnabled) {
      const label = document.createElement('div');
      label.className = 'label';
      if (state.settings.channelLabelShowIcon && item.channelIcon) {
        const icon = document.createElement('img');
        icon.className = 'labelIcon';
        icon.src = assetUrl(state.base, item.channelIcon);
        icon.alt = '';
        label.appendChild(icon);
      }
      const nameSpan = document.createElement('span');
      nameSpan.textContent = item.channel;
      label.appendChild(nameSpan);
      if (state.settings.channelLabelOpenChannel) {
        label.classList.add('labelTappable');
        // Opens a browsable page of this channel's own videos (grid for
        // Shorts, list for Videos -- see openChannelVideoList) rather than
        // dropping straight into the channel's feed the way a picker row
        // does; picking a specific video from there is what actually opens
        // the feed.
        label.addEventListener('click', (e) => {
          e.stopPropagation();
          openChannelVideoList(state.lastFeed.mode, item.channel);
        });
      }
      positionOverlayEl(label, state.settings.channelLabelPositionX, state.settings.channelLabelPositionY);
      applyOverlayVisibility(label, state.settings.channelLabelVisibility, 'always');
      overlayBox.appendChild(label);
    }

    video.addEventListener('click', () => { video.paused ? video.play() : video.pause(); });
    video.addEventListener('play', () => slide.classList.remove('paused'));
    video.addEventListener('pause', () => slide.classList.add('paused'));

    // Favorite -- parent-controlled, off by default. Calls the exact same
    // control-api route the parent app's own review screen already uses,
    // which sets Pinchflat's native prevent_culling flag directly (see
    // control-api/main.go's favoriteHandler). One source of truth either
    // way: favoriting here or from the parent app protects the video from
    // Retention Period culling identically.
    if (state.settings.favoriteEnabled) {
      let favorited = item.favorite === true;
      // With favoriteConfirm on, a first tap only arms the button (shown
      // via .confirming) instead of committing immediately -- guards
      // against an accidental tap permanently exempting a video from
      // culling. A second tap within confirmTimer's window commits; letting
      // it expire un-arms the button with no effect, same as never tapping.
      let confirming = false;
      let confirmTimer = null;
      // Icon-only -- a label ("Favorite"/"Favorited"/"Tap again?") made this
      // a wide pill that clipped off-screen near an edge (center-anchored
      // positioning, same reasoning as every other overlay -- see
      // control-api's FavoritePositionX doc comment). The confirming/
      // favorited states already have their own background color + pulse
      // (see .favBtn.confirming/.favorited in style.css), so the icon
      // alone (filled star = favorited) is enough signal without text.
      const favBtn = document.createElement('button');
      favBtn.className = 'favBtn';
      const setFavBtnState = () => {
        favBtn.classList.toggle('favorited', favorited);
        favBtn.classList.toggle('confirming', confirming);
        favBtn.innerHTML = favorited ? ICONS.starFilled : ICONS.star;
        favBtn.setAttribute('aria-label', confirming ? 'Tap again to confirm favorite' : favorited ? 'Favorited' : 'Favorite');
      };
      setFavBtnState();
      favBtn.addEventListener('click', async () => {
        if (state.settings.favoriteConfirm && !confirming) {
          confirming = true;
          setFavBtnState();
          clearTimeout(confirmTimer);
          confirmTimer = setTimeout(() => { confirming = false; setFavBtnState(); }, 3000);
          return;
        }
        clearTimeout(confirmTimer);
        confirming = false;
        const nowFavorited = !favorited;
        favBtn.disabled = true;
        try {
          const res = await fetch(`${controlApiUrl()}/api/videos/favorite`, {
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
      positionOverlayEl(favBtn, state.settings.favoritePositionX, state.settings.favoritePositionY);
      applyOverlayVisibility(favBtn, state.settings.favoriteVisibility, 'always');
      overlayBox.appendChild(favBtn);
    }

    // Caption -- off by default, brand new. item.title comes from
    // Pinchflat's own title column (see manifest-generator's load_titles);
    // an imported library or a video Pinchflat hasn't indexed has no
    // title, so the caption is skipped entirely rather than showing a
    // blank box.
    if (state.settings.captionEnabled && item.title) {
      const caption = document.createElement('div');
      const size = ['small', 'medium', 'large'].includes(state.settings.captionSize) ? state.settings.captionSize : 'medium';
      caption.className = `captionEl size-${size}`;
      caption.textContent = item.title;
      positionOverlayEl(caption, state.settings.captionPositionX, state.settings.captionPositionY);
      applyOverlayVisibility(caption, state.settings.captionVisibility, 'always');
      overlayBox.appendChild(caption);
    }

    // Pause button -- off by default, brand new. Same action as tapping
    // the video itself. Shows a play triangle while paused (the state
    // it's actually seen in by default, per pauseVisibility's "pause"
    // fallback -- "tap to resume") and a pause glyph if a parent switches
    // it to Always.
    if (state.settings.pauseEnabled) {
      const pauseBtn = document.createElement('button');
      pauseBtn.className = 'pauseBtn';
      const setPauseIcon = () => { pauseBtn.innerHTML = video.paused ? ICONS.playTriangle : ICONS.pauseBars; };
      setPauseIcon();
      video.addEventListener('play', setPauseIcon);
      video.addEventListener('pause', setPauseIcon);
      pauseBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        video.paused ? video.play() : video.pause();
      });
      positionOverlayEl(pauseBtn, state.settings.pausePositionX, state.settings.pausePositionY);
      applyOverlayVisibility(pauseBtn, state.settings.pauseVisibility, 'pause');
      overlayBox.appendChild(pauseBtn);
    }

    return slide;
  };

  // Windowed circular feed: only FEED_WINDOW slides on either side of the
  // current one ever exist in the DOM, keyed by an unbounded "logical"
  // index rather than a position in `items`. wrap() maps that logical index
  // into `items` with modulo, so index -1 resolves to the last video and
  // index n resolves to the first -- looping in both directions falls out
  // of the indexing itself, with no sentinel slide or scroll-jump needed.
  // This also keeps memory/DOM cost flat no matter how large the library
  // gets, since at most 2*FEED_WINDOW+1 <video> elements ever exist.
  const n = items.length;
  const loop = state.settings.loopFeed && n > 1;
  const wrap = (i) => ((i % n) + n) % n;

  const mounted = new Map(); // logicalIndex -> slide element
  let centerIndex = wrap(state.currentIndex[feedKey] || 0);

  // Pause-only -- purely visual, so it's safe to act on immediately
  // regardless of whether a scroll-snap settle animation is still in
  // flight (unlike window reconciliation below, which isn't). This used to
  // also call .play() on entering view, but that fired mid-scroll (as soon
  // as a slide crossed 75% visible, well before the snap animation
  // finished), racing the settle handler below -- which resets
  // currentTime=0 and plays again once scrolling actually settles. The gap
  // between those two (roughly the snap animation's remaining duration +
  // the 120ms debounce) is what showed up as "plays for about a second,
  // then visibly restarts" on every swipe. Starting playback is now
  // exclusively the job of the settle handler (for a genuine slide change),
  // the explicit initial-play call after the first mount below, and
  // _resumeCurrent (for coming back from a paused feed) -- one trigger per
  // case instead of two racing for the same video.
  const io = new IntersectionObserver(entries => {
    entries.forEach(entry => {
      if (!entry.isIntersecting) entry.target.pause();
    });
  }, { threshold: 0.75 });

  // Re-evaluates every currently-mounted slide's preload priority against
  // the current centerIndex -- called after every reconcile (including the
  // very first one) so the "current + immediate neighbors only" window
  // keeps up as the user scrolls, rather than staying fixed to whatever
  // was near the *original* center.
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
    const item = items[wrap(logicalIndex)];
    // One-shot: `preloaded` is cleared the moment it's used, so if this
    // same logical index is later unmounted (scrolled far away) and
    // remounted (scrolled back), the second mountAt call for it creates a
    // normal fresh video rather than trying to reuse an element that's
    // already attached elsewhere with its own listeners already wired up.
    // Keyed on logicalIndex === centerIndex specifically, not just item
    // identity -- in a library smaller than the feed window, wrap()
    // can map more than one logicalIndex to the same item, and only the
    // actual starting slide should ever get the reused element.
    let reuseVideo = null;
    if (logicalIndex === centerIndex && preloaded && item === preloaded.item) {
      reuseVideo = preloaded.video;
      preloaded = null;
    }
    const slide = buildSlide(item, logicalIndex - centerIndex, reuseVideo);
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
        state.currentIndex[feedKey] = wrap(newCenter);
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

// Recognizes a horizontal drag/swipe -- touch for phones, mouse for
// desktop testing -- and reports its direction once it clears a distance
// threshold and is clearly more horizontal than vertical (so it doesn't
// misfire during ordinary vertical scrolling).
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

if (getBaseUrl()) {
  overlay.remove();
  loadFeed();
}
