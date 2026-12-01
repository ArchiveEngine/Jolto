> **Stillwater** is a self-hosted, YouTube-style web app that plays only the videos PinchFlat has downloaded to your own computer, with a PIN-protected parent app (screen-time limits, review-before-visible, activity, blocked words) and an optional proposal-only API for an automation helper such as Hermes. Start with `docs/PARENT_GUIDE.md`; see `docs/NETWORK.md` to restrict it to your Tailscale network and `docs/HERMES_OPS.md` for the automation API. The kid app is on port 8090, the parent app on 8082. The older "Shorts Vault" player, its parent site, the manifest generator and webdav are retired (`docker compose --profile legacy up -d`); the sections below describe that original design.
>
> *Not affiliated with, endorsed by, or sponsored by YouTube or Google. "YouTube" is a trademark of Google LLC. Stillwater contains no YouTube code or assets and does not connect to YouTube to play anything: it plays files you have downloaded yourself. Make sure your use of downloaded content complies with the terms of the sites and the rights of the creators.*

# Shorts Vault

Auto-download approved YouTube channels (including Shorts) to a folder on a
computer you own, and browse the Shorts with a TikTok-style vertical swipe
feed from anywhere — no Plex app, no APK install, no vendor lock-in required.

**Nothing here requires Plex.** Plex is never mentioned in the stack below —
this project just needs a folder. If you happen to already run Plex, you can
point it at the same `downloads/` folder to *also* browse the long-form
videos there, but that's entirely optional and unrelated to the Shorts
feed described here.

## Assumed starting point: nothing

This is written for someone with no existing software at all. The only hard
requirement is **Docker** (Docker Desktop on Windows/Mac, Docker Engine on
Linux — see [Docker's install docs](https://docs.docker.com/get-docker/))
running on a computer that stays on. Everything else below is a *role*, not
a specific product — a recommended default is given for each, with
alternatives.

## Components (each one is swappable)

| Role | What it does | Default used here | Alternatives |
|---|---|---|---|
| Downloader | Watches an approved channel list, saves new videos/Shorts | [Pinchflat](https://github.com/kieraneglin/pinchflat) | [TubeSync](https://github.com/meeb/tubesync), or a plain `yt-dlp` + cron/Task Scheduler script |
| File server | Serves the downloads folder + a file listing over the network | [hacdias/webdav](https://github.com/hacdias/webdav) | `rclone serve webdav`, Caddy (`file_server` + webdav module), nginx with CORS |
| Catalog | Turns the folder contents into the list the player reads | our own `manifest-generator` script | n/a — this is intentionally minimal glue, not a product |
| Player | The vertical swipe feed | a static web page (`player/`) — any browser, any OS | n/a — deliberately dependency-free so there's nothing to swap |
| Parent controls | Lets a parent toggle the channel picker, disable channels, hide videos | a static web page (`parent/`) + `control-api` backend | n/a — see "Parent controls" below |
| Remote access | Lets your phone reach the server when you're not home | see below | see below |

The only contract between these pieces is: the downloader writes files into
`downloads/`, the catalog script reads that folder and writes
`manifest.json` into it, and the file server serves both. Swap any single
row without touching the others. `control-api` is the one exception to
"file server serves everything" — see "Parent controls" below for why it
exists as a separate write-capable service instead of just another file
under `downloads/`.

## Remote access — pick one, none of this repo cares which

Nothing in `docker-compose.yml` or the player assumes a specific remote-access
product. The server just binds ports on `0.0.0.0`; how your phone reaches
those ports when you're away from home is entirely up to you.

| Option | Vendor dependency | Notes |
|---|---|---|
| **Tailscale** (what we used as the working example) | Third-party coordination server (free tier) | Easiest setup, stable hostnames via MagicDNS; also the one we found a real free-HTTPS path through — see "Installing the player as a real fullscreen app" |
| **ZeroTier** | Third-party coordination server (free tier) | Same idea as Tailscale, different company |
| **Netbird** | None — self-hostable | Open-source Tailscale-alike; you can run the coordination server yourself for a fully independent setup |
| **Self-hosted WireGuard** (e.g. `wg-easy`) | None | Fully independent, more manual key/config management |
| **Cloudflare Tunnel** | Cloudflare (free tier) + a domain | No VPN client needed on the phone, but traffic passes through a third party |
| **Port-forward + DDNS + reverse proxy (Let's Encrypt)** | Your domain registrar only | Most "traditional" self-hosted approach; directly exposes a port to the internet, so it demands the most careful firewalling |

Whichever you pick, the only thing it needs to do is get an HTTPS (or HTTP,
if you trust the transport already) connection from your phone to the
`webdav` container's port. Everywhere in this repo that says "your server's
address," substitute whatever hostname/IP that remote-access option gives
you.

## Setup

### Option A: the setup wizard (recommended if you're not comfortable editing config files)

`wizard/` is a self-contained setup wizard — a single program with no
dependency of its own beyond Docker. Run it (double-click on Windows, or
`./shortsvault-wizard` from a terminal) and it opens a page in your browser
that walks you through everything below: checking for Docker, checking for
Tailscale (or letting you skip if you're using something else), and writing
`.env`/`webdav/config.yml` for you before running `docker compose up -d`
and reporting the address to open on your phone.

Building it yourself (until prebuilt downloads exist): with
[Go](https://go.dev/dl/) installed, `cd wizard && go build .`, then run the
resulting binary from the repo (or anywhere — it finds this folder on its
own by looking for `docker-compose.yml` nearby).

### Option B: by hand

1. Install Docker.
2. Pick a remote-access option from the table above and get it running
   between the server and your phone.
3. `cp .env.example .env` and fill in your timezone/ports.
4. `cp webdav/config.yml.example webdav/config.yml`.
5. `docker compose up -d`
6. Open Pinchflat at `http://<server>:8945`, add your approved channels as
   sources. **Check how Pinchflat names its Shorts vs. regular-video
   subfolders in your actual output** — the manifest generator doesn't rely
   on that naming (it checks real video dimensions via `ffprobe`), so it
   should work regardless, but it's worth a glance the first time.
7. On the phone, open a browser to the player (see "Hosting the player"
   below), enter your server's remote-access address when prompted, and
   optionally "Add to Home Screen" for a fullscreen app-like feel.

## Hosting the player

`docker compose up -d` now serves both static sites for you as part of
the same stack: `player/` on `PLAYER_PORT` (default `8081`) and `parent/`
on `PARENT_PORT` (default `8082`), each its own plain `nginx:alpine`
container mounting its folder read-only. This is the zero-effort default
alongside everything else — no separate terminal command to remember,
and both restart automatically along with the rest of the stack.

Alternatives, if you'd rather not run them in-stack: since `player/` is
fully static (HTML/CSS/JS, no build step, no framework), you can instead
enable **GitHub Pages** on this repo pointed at `player/` — anyone who
forks it gets a working player immediately, and each household just
points their own copy at their own server address (stored in the
browser's `localStorage`, nothing is hardcoded or shared between users) —
or serve either folder with any other static file server you prefer.

`parent/` (see "Parent controls" below) is kept as its own
container/port, entirely separate from `player/`'s. Keep it off any link
a kid device would ever see; it's meant to be bookmarked directly on the
parent's own device instead.

## Installing the player as a real fullscreen app

"Add to Home Screen" only actually launches fullscreen (no address bar)
if three separate things are all true — missing any one of them silently
falls back to a plain bookmark that opens in a normal browser tab, with
no error to tell you which piece is missing:

1. **A valid web app manifest with icons.** `player/manifest.webmanifest`
   needs an `icons` array with at least a 192×192 entry — Chrome/Android
   won't consider a site "installable" without one, and a non-installable
   site just gets a bookmark instead.
2. **The manifest served with the right content type.** Plain `nginx:alpine`
   doesn't know the `.webmanifest` extension out of the box and serves it
   as `application/octet-stream`, which some browsers silently ignore.
   `player-nginx.conf` (mounted into the `player` container — see
   `docker-compose.yml`) fixes this by mapping it to
   `application/manifest+json`. Kept at the project root rather than
   inside `player/` itself, since anything inside `player/` is served as
   a static file and a config file has no business being web-accessible.
3. **A secure context — real HTTPS, or `localhost`.** This is the one
   that actually matters most and is easy to miss: a plain private-network
   address like `http://100.x.x.x:8081` is **not** a secure context no
   matter how correct the manifest is, and Chrome/Android will keep
   showing the address bar as a trust indicator on an installed PWA
   served over plain HTTP, full stop. Confirmed directly via
   `window.isSecureContext` — `false` on the bare Tailscale IP, `true`
   once served through Tailscale Serve below.

**Getting HTTPS without any of this project's own auth/security model
changing**: [Tailscale Serve](https://tailscale.com/kb/1312/serve) gives
any device on your own tailnet a real, trusted-CA HTTPS certificate for
its MagicDNS name, reachable only by other devices on that same tailnet —
nothing becomes publicly reachable, unlike its sibling feature **Funnel**
(which does expose a service to the public internet and would be a real
problem here, since `webdav`/`control-api` have no auth of their own by
design — see "Security model"). One-time setup: enable "HTTPS
Certificates" for your tailnet at the link `tailscale serve` prints if
it's not on yet, then:

```
tailscale serve --bg --https=443 http://localhost:8081
```

This persists across reboots (it's stored in `tailscaled`'s own state,
not a foreground process) and gives you a stable URL like
`https://your-device-name.your-tailnet.ts.net/` to use instead of the
bare Tailscale IP. Re-running "Add to Home Screen" against that URL is
required even if you already tried it against the old address — the
manifest is only read at the moment the shortcut is created, not
retroactively, so a stale shortcut needs removing and recreating.

**Browser compatibility, once all three of the above are fixed:**
Chrome installs and launches genuinely fullscreen. **DuckDuckGo's browser
does not** — it fails with "Failed to fetch, couldn't load manifest.json"
even against a fully correct setup, traced to `net::ERR_BLOCKED_BY_CLIENT`
(a client-side content blocker intercepting the request, not a server or
manifest problem — confirmed by reproducing the identical error
independently of this project, against a manifest already verified
correct by `curl`). Most likely DuckDuckGo's own built-in tracker/privacy
blocking flagging the fetch to an unfamiliar `.ts.net` hostname. Worth
trying DuckDuckGo's per-site "Privacy Protection" toggle (shield/fire icon
near the address bar) before giving up on it, but Chrome is the
recommended browser for actually installing this app given its far more
mature PWA support.

## Connecting a YouTube account (optional)

Instead of adding channels to Pinchflat one at a time, you can optionally
connect an existing YouTube account and import its subscriptions as a
checklist to approve from. This is entirely opt-in — the wizard offers it
as a skippable step during setup, and it's also available any time
afterward from the dashboard (just run the wizard again once setup is
complete and it'll show the dashboard instead of restarting the whole
flow).

**Worth deciding deliberately, not just clicking through:** connecting an
account means this tool now knows which Google account it's talking to,
stored as a token on this machine. If you'd rather this whole project stay
fully anonymous — no Google account linked, ever — skip this and keep
adding channels manually in Pinchflat. Neither path is "more correct"; it's
a real privacy tradeoff and different households may land differently on
it.

**What "approve" does and doesn't do:** the checklist lets you pick which
subscribed channels to approve, then hands you back their URLs to copy and
paste into Pinchflat's own Add Source screen yourself. It does not
auto-create Pinchflat sources — Pinchflat has no API for that, only a web
UI, and automating an undocumented internal form felt like the wrong
tradeoff (it could silently break on any Pinchflat update with no warning).
This is one extra manual step per batch in exchange for nothing here being
built against an unsupported integration point.

If you want to use this feature, you'll need your own free Google Cloud
OAuth client — the wizard can't ship a shared one, since a public client
used by many different households would need to go through Google's app
verification process to avoid a scary "unverified app" warning. Setup
(one-time, a few minutes):

1. Go to the [Google Cloud Console](https://console.cloud.google.com/),
   create a new project (or reuse one).
2. Under **APIs & Services → Library**, enable the **YouTube Data API v3**.
3. Under **APIs & Services → Credentials**, create an **OAuth client ID**
   of type **Desktop app**. Note the Client ID and Client Secret.
4. You do *not* need to pre-register a redirect URI — Desktop app clients
   use a loopback address (`http://127.0.0.1:<port>`) and Google accepts
   any port on that type without listing it in advance.
5. Paste the Client ID and Client Secret into the wizard's "YouTube
   account" step (or the dashboard, if setup is already done).

This only grants read-only access to the connected account's subscriptions
(`youtube.readonly` scope) — nothing here can post, upload, or modify
anything on that account. Disconnecting from the wizard/dashboard revokes
the token with Google, not just deletes it locally.

## Per-channel disk limits — read this before adding a channel

**A single approved channel can be enough to fill a disk.** A prolific
channel (kids' cartoons are a common example) can have thousands of
existing videos, some of them large, and by default the downloader will
try to grab the entire back catalog the moment you add it — not just new
uploads. On a family's normal computer, that can mean the disk quietly
fills up and the machine slows to a crawl or stops working entirely,
with no obvious cause from the parent's side.

Two independent defenses are in place, and it's worth understanding both:

1. **Pinchflat's own per-source settings**: a **Download Cutoff Date**
   (only downloads videos published after this date — set it to today to
   skip the entire back catalog and only grab new uploads going forward)
   and a **Retention Period (days)** (auto-deletes media a set number of
   days after it was downloaded). Both are now automated by the parent
   app's Settings panel (see "Parent controls" below) for any genuinely
   new channel — a fresh install defaults new channels to a 1-year cutoff
   specifically to guard against this — with a per-channel override file
   (`.cutoff-date`, mirroring `.quota-gb` below) for a specific channel
   that needs something different. Setting either by hand, straight from
   Pinchflat's own web UI, still works exactly as before and is never
   overwritten once set.
2. **A rolling per-channel size cap, built into this project** as a
   backstop in case a channel wasn't configured per (1), or turns out
   bigger than expected. The `manifest-generator` container checks each
   channel's folder size on every rescan (`MANIFEST_INTERVAL`) and, if a
   channel is over its limit, deletes that channel's *oldest* videos (and
   their thumbnails/sidecar files) until it's back under budget. The
   single newest video in a channel is always kept, even if it alone is
   bigger than the limit — a channel briefly over budget is a better
   outcome than a channel folder going empty right after something
   downloads.

**This is a rolling window, not a one-time backfill limit.** Once a
channel is at its cap, new videos keep coming in and old ones keep getting
quietly deleted to make room — it does not just stop downloading forever.
If you want a channel to stop growing entirely instead, use Pinchflat's own
"Download Media" toggle on that source.

**Configuring the limit:**
- Default is **3GB per channel**, set via `DEFAULT_CHANNEL_LIMIT_GB` in
  `.env` (or the wizard's Configuration step / dashboard).
- To override a specific channel, drop a plain text file named
  **`.quota-gb`** containing just a number (e.g. `5`) into that channel's
  own subfolder under `downloads/`. No restart needed — it's picked up on
  the next rescan.

## Deleting through Pinchflat, not around it

Quota pruning above doesn't delete files directly. Pinchflat tracks "is
this downloaded" in its own database independent of what's actually on
disk, so an outside `rm` leaves that database thinking the file is still
there — understating disk usage in Pinchflat's own UI, and, worse,
leaving nothing to stop Pinchflat from silently re-downloading the
"missing" file the next time it indexes that channel.

Instead, `manifest-generator` looks up the video's Pinchflat `media_item`
ID (a read-only SQLite query against Pinchflat's own DB — safe alongside
Pinchflat's own process since that DB is already in WAL mode) and asks
`control-api` to delete it through Pinchflat's own **"Delete and
Ignore"** action (the same one available by hand from a media item's
Actions dropdown in Pinchflat's UI). That action deletes every file
Pinchflat's own DB knows about for that item *and* sets its
`prevent_download` flag — the same flag Pinchflat's own Retention Period
feature relies on internally — so the video is excluded from ever being
re-fetched, not just missing until the next sync.

If the lookup or the delete call fails for any reason, that video is
skipped for this cycle rather than falling back to deleting it directly —
a channel staying briefly over budget one more cycle is preferable to
silently reintroducing the drift this exists to avoid.

`control-api` reaches Pinchflat at `PINCHFLAT_INTERNAL_URL` (default
`http://pinchflat:8945`, the service's name on the compose network — not
the host-mapped port), and needs no credentials since Pinchflat's own
basic-auth plug is a no-op unless configured, same as the rest of this
stack.

The parent app's "Manage hidden videos" screen uses this same mechanism
for its **"Free up space"** button — `control-api` does the same
media-item lookup itself (it has its own read-only mount of Pinchflat's
DB) and calls the same "Delete and Ignore" action. A path under
`imports/` (an imported library) is rejected before ever touching the
DB — those are read-only by design everywhere else in this project, and
the parent app disables the button for such a row rather than letting it
hit an error.

## Bringing in an existing video library

Many people already have a folder of videos before ever touching this
project — a prior archive, something ripped/converted by hand, whatever.
You can bring those in without merging them into Pinchflat's own managed
downloads folder, and specifically without ever risking automatic deletion
of something you already own and curated.

There are three optional import slots — `IMPORT_LIBRARY_1`,
`IMPORT_LIBRARY_2`, `IMPORT_LIBRARY_3` in `.env` — each pointing at an
absolute path anywhere on disk (a different drive, a NAS share, whatever).
Two guarantees apply to anything in these folders, both by construction,
not just as a policy note:

- **Mounted read-only at the Docker level.** Nothing in this stack can
  write to or delete from an imported library, full stop, regardless of
  any bug that might exist elsewhere in the quota or cleanup logic.
- **Never touched by the per-channel quota or orphan sweep.** Those only
  ever walk the Pinchflat-managed downloads folder — an imported library
  keeps whatever size it already is, forever, unless you change it
  yourself.

Folder structure inside an import slot can be whatever you already have —
the same channel-folder-detection logic used for Pinchflat's own layout
(each immediate subfolder becomes one "channel" in the feed, with the same
`Season <year>`-stripping fallback) applies here too, so a reasonably
normal existing layout should just work. Leave a slot blank in `.env` to
not use it.

## Where videos actually live on disk

`DOWNLOADS_PATH` in `.env` (or the wizard's Configuration step) controls
where Pinchflat's own managed downloads folder lives — defaults to a
folder next to this repo, but can point anywhere: a different drive, a
NAS path mounted on this machine, etc. This is separate from where the
repo/`docker-compose.yml` itself lives.

## Security model — read this before exposing anything

- `webdav/config.yml.example` ships with **no authentication**. The
  intended boundary is whatever remote-access network you chose above:
  only devices admitted to that network can reach the file server's port
  at all. **Never port-forward this port directly on your router** unless
  you've deliberately chosen the port-forward/reverse-proxy option above
  and added your own auth/TLS in front of it.
- If you want a second layer of auth regardless, there's a commented-out
  `users:` block in the config — but note the web player's `<video>` tags
  can't attach an `Authorization` header, so turning it on trades away the
  seamless experience for the browser's native login prompt.
- `control-api` (the parent-controls backend) also ships with **no
  authentication**, on the same reasoning: the private remote-access
  network is the actual boundary, same as Pinchflat's own admin UI at
  `:8945` having none either. Unlike `webdav`, it *is* write-capable
  (it's the only thing in this stack that is) — it can only read/write a
  single `settings.json` file, nothing else, but treat its port with the
  same care as Pinchflat's: never port-forward it directly.

## Parent controls

`parent/` is a static site — same visual language as `player/`, same
screens (home, channel picker, feed), but built from the *full* catalog
(nothing pre-filtered out) with edit affordances layered on: a gear icon
on the home screen opens Settings, channel-picker rows get a checkbox,
and feed slides get a Hide button. It's never linked from the kid
player (`player/`) — that's deliberate, per the standing rule that the
kid-facing side stays free of any settings surface.

It talks to two servers, entered once in its own setup screen (stored
separately from the kid player's, even if you open both apps in the same
browser): the existing `webdav` file server (read-only, same as the kid
app), and a new `control-api` service — the one write-capable piece in
this whole stack, since `webdav/config.yml.example` is deliberately
read-only (see "Security model"). It owns a single `settings.json` file
in `DOWNLOADS_PATH`, readable by both player apps through `webdav` like
`manifest.json`/`config.json` already are, writable only through
`control-api`'s `GET`/`PUT /api/settings`.

`control-api` is built from source by its own `Dockerfile`
(`control-api/build: ./control-api` in `docker-compose.yml`), not pulled as
a pre-built image -- but `docker compose up -d` alone does **not** rebuild
an already-running container just because `control-api/main.go` changed.
Adding or editing a `Settings` field there (e.g. a new toggle in the
Settings panel) needs an explicit `docker compose up -d --build control-api`
(or `docker compose build control-api` first) for the change to actually
take effect. Skipping this looks exactly like "the setting doesn't save" --
the old binary silently drops any field it doesn't know about when decoding
a `PUT`, and the parent app's save flow (`saveSettings()`) then overwrites
its local `state.settings` with that incomplete response.

`manifest-generator` is the same story (`manifest-generator/build: ./manifest-generator`)
-- editing `generate.sh` (e.g. what it writes into `config.json`, or a new
field it reads from Pinchflat's DB like the Layout screen's Caption
titles) needs `docker compose up -d --build manifest-generator` too.
`player/` and `parent/` don't have this problem: they're plain
`nginx:alpine` bind-mounting their folder read-only, so an edited
`app.js`/`style.css` takes effect on the very next page load, no rebuild
or even a container restart needed.

The Settings screen itself is organized into two groups, **Global** (app-wide
playback/navigation behavior) and **Channel Defaults** (anything that mirrors
a per-channel override on the gear-icon screen), and most on/off settings are
a two-label segmented switch rather than a checkbox + explanatory sentence —
each state names itself directly (e.g. "Show Channels" / "Straight to
Feed"), so there's usually nothing left to explain.

**Global:**
- **Home Screen** — "Shorts / Videos" (the default) keeps the home
  screen's existing two-tile split; "Combined Feed" replaces both with one
  full-width "Watch" tile leading into a single feed mixing Shorts and
  Videos together (`combinedFeed` in `settings.json`). Both player apps'
  home screen, channel picker, and feed code already operate on whichever
  item list a `mode` string points at (`shorts`/`videos`/`all`), so this is
  a third parallel list rather than a special case threaded through
  everything else — the channel picker, swipe gestures, shuffle, and
  Repeat/Playback Order settings all work identically either way.
- **Channel Selection** — "Show Channels" shows the channel list (or All)
  before Shorts/Videos drops into a feed; "Straight to Feed" skips it.
- **Playback Order** — only takes effect when Channel Selection is
  "Straight to Feed" (otherwise the channel/All screen decides). Three
  options, not two: Shuffled, Newest First, and **Newest Last** (oldest
  first). Newest Last is a niche choice for most households, but it exists
  specifically for kids who need an unusual-but-stable order rather than
  the two more broadly useful ones — predictability over general appeal.
- **Repeat** — one card, two toggles side by side, labeled **Video** and
  **Feed** rather than being two separately-worded settings (they used the
  same "repeat forever vs. play through once" language before this pass
  and were genuinely easy to confuse; now each has its own wording since
  they're visually side by side and no longer need to share it). *Video*:
  "Infinite Loop" (the default) repeats a single video forever
  (`video.loop`); "Next Video" plays it once and its `ended` event triggers
  the same `feed.scrollBy` a manual swipe would (`autoAdvance`). *Feed*:
  "Infinite Scroll" (the default) wraps the whole list around at both ends
  (`loopFeed` — implemented as a windowed circular feed keyed by an
  unbounded logical index, so looping falls out of the indexing itself, no
  sentinel slide involved); "Stop at End" stops after the last video
  instead. Both player apps implement Feed the same way, so the parent's
  own feed view always matches what the kid feed does.
- **Audio Options** — start each video muted (the default, tap to
  unmute) or with sound on.
- **Return from Menu** — swiping back into a paused feed from the home
  menu returns to it already playing (the default), or comes back paused
  so a kid can look before it starts.
- **Download speed limit** — caps Pinchflat's own download bandwidth
  (`download_throughput_limit`, its global `Setting` field — the same one
  its own Settings page exposes with a "4.2M" placeholder) so downloads
  don't compete with everyday internet use on the household network. A
  plain number optionally suffixed `K` (KB/s) or `M` (MB/s); blank means
  no limit. Lives in Pinchflat's own DB, not `settings.json` — saved
  through `control-api`'s `/api/pinchflat-settings` (a separate PUT from
  the rest of this screen, both fired together by the same Save button)
  rather than `updateSourceViaPinchflat`, since this is the one global
  Setting rather than a per-source field.

**Layout** — its own button on the parent app's home screen (top-left,
mirroring the Settings gear on top-right), not part of this Settings
screen at all, since arranging things is a visual task better done by
dragging than by typing: six optional overlays can sit on top of the kid
feed's video — a scrub bar, the mute icon, the channel name label, a
favorite star, a caption (the video's own title), and a Pause Button —
each independently switched on or off, dragged to wherever a parent
wants it, and given its own Always-visible or Only-visible-while-paused
choice.

The screen itself mirrors a kid's phone screen at roughly its real
proportions: tap a button on it to switch it on or off, drag it to move
it, and whichever one was touched last shows its own extra options below
the preview. Three presets — **Clean**, **Shorts**, **Instagram** — jump
to a fixed starting arrangement; from there, nothing actually reaches
`settings.json` until **Save** is pressed, so trying a preset (or
dragging something around) costs nothing to undo by simply not saving
and leaving the screen — the same "leaving discards" convention the
regular Settings screen already uses.

Position is stored as the percent (0–100) location of each element's own
*center* point, not a corner — the exact coordinate system the Layout
screen's drag-and-drop itself uses, so what a parent arranges is
pixel-for-pixel what the kid sees, with no separate conversion step for
the two apps to drift out of sync on.

**Mute and the channel name label already existed before this feature.**
Their fields default to preserving that exact prior appearance (mute
centered, only visible while paused; the channel label bottom-left,
always visible, no icon, no tap action) specifically so an existing
install looks unchanged right after upgrading — a parent has to visit
Layout and deliberately change something before either one's look ever
moves. Scrub Bar, Favorite, Caption, and Pause Button are all new and
default off.

- **Scrub Bar** — a thin seek line. **Seek by** chooses whether a plain
  tap also jumps to that point ("Tap & Drag") or only an actual drag
  gesture moves playback ("Drag only") — in that mode a plain tap does
  nothing.
- **Mute** — the existing center mute icon, now repositionable and
  independently set to Always or Only-when-paused instead of hardcoded
  to the latter.
- **Channel Label** — the channel name text. **Show icon** adds the
  channel's own icon (the same artwork the channel picker already uses)
  next to the name; **Tap opens channel** makes tapping the label take
  the kid straight into a feed of just that channel — the same feed the
  channel picker's own row already opens, not a separate code path.
- **Favorite** — a star a kid can tap to protect a video from Pinchflat's
  Retention Period culling, calling the exact same `control-api` route
  (`/api/videos/favorite`) the parent app's own review-screen star
  already uses (see "Per-video favorite" below) — one source of truth
  either way. **Require confirmation** makes a first tap only ask "Tap
  again?"; a second tap within a few seconds actually commits, guarding
  against an accidental tap permanently protecting the wrong video.
- **Caption** — the video's own title (Pinchflat's `title` field, read
  straight from its database by `manifest-generator`'s `load_titles`).
  Skipped entirely for a video with no title — an imported library, or
  one Pinchflat hasn't indexed yet — rather than showing a blank box.
  **Text size**: Small, Medium, or Large.
- **Pause Button** — a play/pause control that does the same thing as
  tapping the video itself. Shows a play triangle while paused (the
  state it's actually seen in by default, since it defaults to Only when
  paused — "tap to resume") or a pause glyph if switched to Always.

None of the six needs its own new server, config file, or auth model —
every field lives on the same `settings.json` `control-api` already
owns, read by the kid player the same way `pickerEnabled`/`loopFeed`/etc.
already are (see the settings table below for the exact field names).
The kid player itself learns `control-api`'s address without a parent
typing a second one into the kid's device — see `CONTROL_API_PORT` in
the settings table.

**Channel Defaults** (applied automatically the *first time* `control-api`
ever sees a given Pinchflat source — tracked via a `knownChannelSourceIds`
list in `settings.json` so this only ever happens once per channel, and only
if that channel doesn't already have its own value set. Changing a default
later never overwrites a channel that already exists, or one a parent
deliberately set to "no filter"/"no limit" — only genuinely new channels, or
every channel that existed the first time this feature ran, pick it up):
- **Block titles containing** — a word/phrase blocklist rather than a raw
  regex field: type a word, press Enter, get a chip; the parent app builds
  the actual `title_filter_regex` Pinchflat uses behind the scenes
  (case-insensitive, each word regex-escaped so ordinary punctuation in a
  title can't be misread as regex syntax). **Generated as a negative
  lookahead** (`(?i)^(?!.*(w1|w2|...)).*$`), not a plain alternation —
  confirmed from Pinchflat's own source that `title_filter_regex` is a
  must-match/allow-list filter (a video is only downloaded if its title
  *matches* the pattern), so a plain `(?i)(w1|w2|...)` would do the
  opposite of a blocklist: restrict downloads to only videos containing
  one of the words. (Real incident, 2026-08-15: several channels' default
  filter ended up as the plain-alternation form and silently blocked
  nearly all of their content, fixed in this pass.) The generated pattern sits
  behind a collapsed "Show generated pattern" disclosure — and it's a real
  `<textarea>`, not just a preview: editing it directly there works too and
  overrides the word list, so the chips give a non-technical parent an
  easy starting point without blocking a more advanced one from writing
  something the word list can't express. A pattern that doesn't decompose
  back into chips (hand-written, or set directly in Pinchflat's own UI)
  shows with an empty chip row and the disclosure auto-opened, rather than
  silently looking like nothing is set.
- **Default video length limit** — the same dual-handle slider as the
  per-channel screen (drag a handle to its end for "no limit" on that
  side).
- **Default retention (days)** — auto-deletes a channel's videos this many
  days after they're downloaded, mapping straight to Pinchflat's own
  `retention_period_days` (the same field its own Retention Period setting
  exposes). Blank means no automatic expiry.
- **New channel initial catalog download** — a single-handle stepped
  slider, *not* a value a channel gets "reset to" later (see below), with
  27 stops: **Today**, then **1–6 Days**, **1–3 Weeks**, **1–11 Months**,
  **1–4 Years**, **All**, and finally **Custom** (reveals a date picker for
  a specific calendar date instead of a relative offset). Every stop
  except **All** and **Custom** sets a brand-new channel's
  `download_cutoff_date` to that far back *from the day it was first
  seen* — e.g. "1 Month" always means "the last month of content as of
  whenever this channel gets added," not a fixed date that goes stale the
  moment the slider is set. **All** leaves it unset, matching Pinchflat's
  own default of grabbing everything the channel ever posted; **Custom**
  uses the fixed calendar date from the picker instead, the one stop that
  *isn't* relative to first-seen. A fresh install starts at **1 Year**
  rather than **All** — unlike this app's other Channel Defaults, leaving
  this one at "no opinion" is the dangerous choice, not the safe one (see
  "Per-channel disk limits"): a single prolific channel added without
  thinking can fill a disk before anyone notices. Whichever stop is
  active, this is the automated version of the manual step called out in
  "Per-channel disk limits" above as the single most error-prone part of
  adding a channel by hand.
  - **Per-channel override**: drop a plain text file named
    **`.cutoff-date`** into that channel's own subfolder under
    `downloads/` (same convention as `.quota-gb` above) containing either
    a relative value (`today`, `6mo`, `1y`, `all`, ...) or a literal
    `YYYY-MM-DD` date. Takes precedence over the global slider for that
    one channel. Same one-shot timing as every other Channel Default,
    though: it's only consulted the moment `control-api` sees a channel
    for the *first* time, so it needs to exist before that (Pinchflat
    computes a new source's directory name from its own `custom_name`/
    `collection_name` before ever downloading anything, so the folder can
    be created and the file dropped in ahead of the first download).
    Dropping it on an already-known channel, or an unrecognized value
    inside it, has no effect — the latter is logged and the global
    default is used instead, same "degrade gracefully, don't guess"
    pattern as everywhere else here.

Block titles containing/Default video length limit/Default retention also
appear on each channel's own gear-icon settings screen (reached from the
channel picker), reading/writing Pinchflat's real
`title_filter_regex`/`min_duration_seconds`/`max_duration_seconds`/
`retention_period_days` fields directly through the same form-encoded PATCH
its own Edit page uses (`control-api`'s `/api/channels/settings`) — these
apply at Pinchflat's own indexing step, so a matching video is never
downloaded in the first place, unlike Hide (which only ever affects videos
already downloaded). A channel's own screen also has a **"Reset to global
default"** button that repositions the chips, the slider, and the
retention field to match the settings above (still requires hitting Save
to commit, same as if a parent had set them by hand) — `download_cutoff_date`
is deliberately left out of that button, since (per above) it has no
ongoing "default value" to reset to, only a first-seen-only auto-apply.

A channel's own screen also has a **"Skip videos before"** date field
(`download_cutoff_date` directly, same PATCH route) for setting or
changing a specific channel's cutoff by hand at any time, independent of
whether the global toggle above ever applied one automatically.

**Per-channel enable/disable** (from the channel picker's checkbox, not the
Settings screen) — reversible, so one bad channel doesn't mean turning off
the whole app. A disabled channel's videos never reach the kid player, but
stay visible (unchecked) in the parent app so it can be turned back on just
as easily. Disabling also flips Pinchflat's own per-source `download_media`
toggle off for that channel (and back on when re-enabled) through
`control-api`'s `updateSourceViaPinchflat` — so "disabled" here means it
stops consuming disk too, not just that it stops appearing in the kid feed.
Best-effort: a channel with no matching Pinchflat source (an imported
library) is just skipped, logged, not treated as an error.

**Channel status** (from the channel's own gear-icon screen, not the
picker checkbox above) — a heavier off-switch, mapping to Pinchflat's own
`enabled` field rather than `download_media`: **Fully Paused** stops
Pinchflat from indexing the source at all (it never even checks for new
videos), where the picker's Enable/Disable only stops it from downloading
what it finds during indexing that still runs. Existing videos already on
disk are untouched and keep showing in the kid feed either way — this is
for a channel a parent wants fully gone without deleting its history, not
a substitute for the picker checkbox for everyday use. The two toggles are
independent (setting one never touches the other) and a paused channel
shows a **Paused** badge back on the picker screen so it isn't easy to
forget about. Bundled into the channel settings screen's existing Save
button alongside title filter/duration/retention/cutoff, rather than its
own separate commit point.

**Per-video hide** — reversible, and by itself *not* a delete. Hiding
just keeps a video out of the manifest the kid feed builds from,
regardless of the file's fate on disk — recoverable any time from
Settings → "Manage hidden videos".

**"Free up space"**, reached from a hidden video's row in that same
screen — actually deletes the file, through Pinchflat's own "Delete and
Ignore" action rather than directly (see "Deleting through Pinchflat"),
so Pinchflat's own DB stays in sync and the video is excluded from ever
being re-fetched, not just missing until the next sync. Confirmed
before it runs, since unlike Hide this can't be undone.

**Per-video favorite**, a star button next to Hide on every slide in the
parent app's own feed view — protects that video from ever being chosen
by the automatic per-channel quota sweep (see "Automatic per-channel
disk quota" below) *and* from Pinchflat's own Retention Period culling,
since both read the same flag: favoriting writes directly to Pinchflat's
native `prevent_culling` field (the same one its own Edit page exposes
as "Prevent Automatic Deletion") through `control-api`'s
`/api/videos/favorite`, rather than a separate list Stillwater would
have to keep in sync itself. Deliberately protection only -- doesn't
change what the kid feed shows or how often it plays.

**Deleted videos**, reached from Settings — a live query against
Pinchflat's own DB (`control-api`'s `/api/videos/deleted`) for every
media item this app has deleted-and-ignored, sortable by delete date or
channel. Not a list Stillwater maintains itself (same reasoning as
favorites above): Pinchflat clears the local file, thumbnail, and even
its own `media_filepath` on delete, so title/channel/delete date is all
that's left in its DB, and a thumbnail is pulled from YouTube's own CDN
using the video's original ID instead. Each row's "Restore" clears
Pinchflat's `prevent_download` flag and immediately kicks off a
redownload through its own `force_download` action (confirmed from
Pinchflat's source that `force_download` bypasses `prevent_download`
regardless, so the clear is for correctness going forward, not strictly
required for the redownload itself).

Every server-side setting lives in `.env` (see the sections above for
each), except the four the parent app controls live in `settings.json`
instead (see "Parent controls").

| Setting | Lives in | Default | Controls |
|---|---|---|---|
| `TZ` | `.env` | `America/New_York` | Pinchflat's scheduler/log timestamps |
| `PINCHFLAT_PORT` | `.env` | `8945` | Host port for Pinchflat's own web UI |
| `WEBDAV_PORT` | `.env` | `6065` | Host port for the file server |
| `CONTROL_API_PORT` | `.env` | `6066` | Host port for the parent-controls backend. Also published into `config.json` (as `controlApiPort`, via `manifest-generator`) so the kid player can derive `control-api`'s full URL from the one webdav address it already has, for the Layout screen's kid-facing Favorite button — no second address is ever typed into the kid's device |
| `PLAYER_PORT` | `.env` | `8081` | Host port for the kid-facing player site |
| `PARENT_PORT` | `.env` | `8082` | Host port for the parent-controls site |
| `PINCHFLAT_INTERNAL_URL` | `.env` | `http://pinchflat:8945` | Where `control-api` reaches Pinchflat to delete media (see "Deleting through Pinchflat") |
| `DOWNLOADS_PATH` | `.env` | `./downloads` | Where Pinchflat's managed downloads actually live on disk |
| `IMPORT_LIBRARY_1/2/3` | `.env` | (blank/unused) | Read-only existing-library folders, exempt from quota/sweep |
| `MANIFEST_INTERVAL` | `.env` | `300` (seconds) | How often the catalog/quota/orphan-sweep cycle runs |
| `DEFAULT_CHANNEL_LIMIT_GB` | `.env`, override via `.quota-gb` per channel | `3` | Rolling per-channel disk cap |
| `HOME_SWIPE_DIRECTION` | `.env` | `left` | Which swipe direction exits a feed to the home screen |
| `NEXT_SWIPE_DIRECTION` | `.env` | `up` | Which swipe direction advances to the next video |
| `SHORTS_MAX_DURATION_SECONDS` | `.env` | `180` | Duration cutoff (combined with orientation) for the Shorts/Videos split |
| Google Client ID / Secret | `.wizard-data/google.json`, not `.env` | none | Enables the optional YouTube-account subscription import |
| `pickerEnabled` | `settings.json`, via parent app's Settings panel | `true` | Whether Shorts/Videos leads to the channel picker or a feed directly |
| `allDefaultOrder` | `settings.json`, via parent app's Settings panel ("Playback Order") | `shuffle` | Play order when `pickerEnabled` is off — `shuffle`, `static` (Newest First), or `reverse` (Newest Last / oldest first) |
| `disabledChannels` | `settings.json`, via parent app's channel picker | `[]` | Channels excluded from the kid feed |
| `hiddenVideos` | `settings.json`, via parent app's Hide button / hidden-videos manager | `[]` | Individual videos excluded from the kid feed |
| `loopFeed` | `settings.json`, via parent app's Settings panel | `true` | Whether a feed wraps around at both ends (last video loops to the first, and first loops back to the last) instead of just stopping |
| `startMuted` | `settings.json`, via parent app's Settings panel | `true` | Whether each video starts with sound off (tap to unmute) or with sound on |
| `resumePlaying` | `settings.json`, via parent app's Settings panel ("Return from Menu") | `true` | Whether swiping back into a paused feed resumes playback automatically or comes back paused |
| `autoAdvance` | `settings.json`, via parent app's Settings panel | `false` | Off: a video repeats itself forever. On: it plays once and auto-advances to the next video |
| `combinedFeed` | `settings.json`, via parent app's Settings panel ("Home Screen") | `false` | Off: separate Shorts/Videos home-screen tiles. On: one "Watch" tile leading into a single feed mixing both |
| `download_throughput_limit` (Pinchflat's own field) | Pinchflat's DB, via parent app's Settings panel ("Download speed limit") | (none) | Caps download bandwidth, e.g. `"500K"`/`"4.2M"` |
| `download_media` (Pinchflat's own field) | Pinchflat's DB, synced automatically from `disabledChannels` | `true` | Whether that channel's source keeps downloading new media — flipped off/on by `control-api` whenever a channel is disabled/re-enabled in the parent app |
| `enabled` (Pinchflat's own field) | Pinchflat's DB, via parent app's per-channel gear icon ("Channel status") | `true` | Whether that source is indexed by Pinchflat at all — a heavier pause than `download_media`, which still lets indexing run |
| `title_filter_regex` (Pinchflat's own field) | Pinchflat's DB, via parent app's per-channel gear icon | (none) | **Allow-list, not exclude**: only downloads videos on that channel whose title *matches* this pattern (confirmed from Pinchflat's own `matches_source_title_regex` query). The parent app's "Block titles containing" chip builder compensates by generating a negative-lookahead pattern so it behaves like a blocklist from the parent's point of view |
| `min_duration_seconds` / `max_duration_seconds` (Pinchflat's own fields) | Pinchflat's DB, via parent app's per-channel gear icon (dual-handle slider) | (none) | Skip indexing videos on that channel outside this length range |
| `retention_period_days` (Pinchflat's own field) | Pinchflat's DB, via parent app's per-channel gear icon | (none) | Auto-delete this channel's videos this many days after download |
| `download_cutoff_date` (Pinchflat's own field) | Pinchflat's DB, via parent app's per-channel gear icon ("Skip videos before") | (none) | Skip indexing any video on that channel published before this date |
| `defaultMinDurationSeconds` / `defaultMaxDurationSeconds` | `settings.json`, via parent app's Settings panel (same slider) | `null` (no default) | Applied automatically the first time a channel is seen, only if it doesn't already have its own min/max set |
| `defaultTitleFilterRegex` | `settings.json`, via parent app's Settings panel (word/phrase blocklist builder) | `""` (no default) | Applied automatically the first time a channel is seen, only if it doesn't already have its own title filter set |
| `defaultRetentionPeriodDays` | `settings.json`, via parent app's Settings panel | `null` (no default) | Applied automatically the first time a channel is seen, only if it doesn't already have its own retention set |
| `defaultCutoffMode` | `settings.json`, via parent app's Settings panel ("New channel initial catalog download" slider); override via `.cutoff-date` per channel | `"1y"` on a fresh install (see "Per-channel disk limits" — a full-backlog default is how a channel silently fills a disk); `""`/unrecognized values fall back to `"all"` (no cutoff) instead, so an existing install is never retroactively restricted | `"today"`, a relative offset (`"Nd"`/`"Nw"`/`"Nmo"`/`"Ny"`), `"all"` (unset — full back catalog), or `"custom"` (use `defaultCutoffDate` instead). Every value except `"all"`/`"custom"` is computed relative to the day a new channel is first seen, not a fixed date |
| `defaultCutoffDate` | `settings.json`, via parent app's Settings panel (date picker shown only on the "Custom" stop) | `""` (no date chosen) | Only consulted when `defaultCutoffMode` is `"custom"` |
| `knownChannelSourceIds` | `settings.json`, managed automatically by `control-api` | `[]` | Internal bookkeeping — which Pinchflat sources have already had a chance to receive the defaults above; not user-facing |
| `layoutPreset` | `settings.json`, via parent app's Layout screen | `""` | Purely which preset chip the Layout screen highlights when reopened — the kid player itself never reads this, only the resolved per-element fields below |
| `scrubEnabled` / `scrubPositionY` / `scrubSeekMode` / `scrubVisibility` | `settings.json`, via parent app's Layout screen | off | Scrub bar: on/off, vertical position (percent from top), seek behavior (`both`/`drag`), and Always/Only-when-paused visibility |
| `muteEnabled` / `mutePositionX` / `mutePositionY` / `muteVisibility` | `settings.json`, via parent app's Layout screen | on, centered, only when paused (today's pre-Layout look, preserved on upgrade) | Mute icon: on/off, position, and visibility |
| `channelLabelEnabled` / `channelLabelPositionX` / `channelLabelPositionY` / `channelLabelShowIcon` / `channelLabelOpenChannel` / `channelLabelVisibility` | `settings.json`, via parent app's Layout screen | on, bottom-left, always visible, no icon, no tap action (today's pre-Layout look, preserved on upgrade) | Channel label: on/off, position, optional channel icon, optional tap-to-open-that-channel's-feed, and visibility |
| `favoriteEnabled` / `favoritePositionX` / `favoritePositionY` / `favoriteConfirm` / `favoriteVisibility` | `settings.json`, via parent app's Layout screen | off | Kid-facing favorite button: on/off, position, tap-twice-to-confirm, and visibility (see "Per-video favorite" above for what favoriting actually does) |
| `captionEnabled` / `captionPositionX` / `captionPositionY` / `captionSize` / `captionVisibility` | `settings.json`, via parent app's Layout screen | off | Caption overlay (the video's title): on/off, position, text size (`small`/`medium`/`large`), and visibility |
| `pauseEnabled` / `pausePositionX` / `pausePositionY` / `pauseVisibility` | `settings.json`, via parent app's Layout screen | off | Pause Button: on/off, position, and visibility |

Wishlist — Pinchflat-native options confirmed to exist (from its own
source, `lib/pinchflat/sources/source.ex` and `lib/pinchflat/settings/setting.ex`)
that aren't surfaced in the parent app yet, roughly in order of likely
usefulness. All the per-source ones are legal to PATCH the same way
`title_filter_regex`/duration are, through `updateSourceViaPinchflat` —
mechanically small additions, mainly a design/UI question of whether a
given parent actually wants each one:
- **`force_index` / `force_metadata_refresh` / `force_redownload_pending` /
  `sync_files_on_disk`** (per-source actions) — "check this channel now"
  buttons, convenience rather than safety.
- **`apprise_server`** (global, `Setting` schema) — Pinchflat can push a
  notification (via Apprise) on events like a new download; could
  translate into "notify me when new videos are ready to review" without
  needing to poll either app.

None of the `settings.json` fields are exposed as client-side controls in
the *kid* player — only `parent/` can change them, per the standing rule
that the kid-facing side stays free of settings UI.

## Known gaps / next steps

- The manifest generator's channel grouping assumes the downloader writes
  one top-level subfolder per source. Verify this against your real output
  if you swap downloaders.
- No unmute-by-default: videos start muted (required for autoplay on
  mobile browsers); tapping a video toggles mute.

## Picking a channel

Tapping Shorts or Videos on the home screen goes to a channel picker
(skipped automatically if there's only zero or one channel in that mode) —
**All** on top, then one row per channel with its icon and video count.
Icons and thumbnails are read straight from what Pinchflat already saves
for Plex/Jellyfin (`poster.jpg` per channel folder, `<name>-thumb.jpg` per
video) rather than generated separately — if you swap downloaders, check
it saves something equivalent, or the picker just falls back to a plain
placeholder icon per channel.

**All** reshuffles every time you open it, so a big combined feed doesn't
always show the same videos on top. Picking a single channel keeps the
existing predictable newest-first order. There's deliberately no second
picker to choose an individual video — selecting All or a channel drops
straight into the same swipeable feed as before.

## Reducing the pause when a feed first opens

Launching straight into a feed used to have a real, noticeable pause —
the current slide's own preload logic (see "Picking a channel" -- distance
`<= 1` gets `metadata`, everything else `none`) only ever preloaded
*metadata*, not actual video bytes, for `<= 1`, so the very first frame
still had to start a cold fetch the moment `.play()` was called.

The kid app now gets a head start on this: the first time its home screen
renders, `warmupPreload()` in `player/app.js` computes the exact item
order tapping Shorts/Videos (or the combined "Watch" tile) would use right
now — reusing the same shuffle/static/reverse logic `enterFeed` itself
uses, so it's guaranteed to land on the same first video, not just a
guess — and starts a real `preload="auto"` fetch for it in a hidden
(off-screen, not `display:none`, since some browsers deprioritize
buffering on media that isn't actually rendered) `<video>` element. When a
tap actually happens, `enterFeed` reuses that *exact same element*
(reparenting it into the real slide rather than creating a fresh one with
the same `src`) so nothing gets re-fetched from zero — confirmed live:
only one network request for the video file total, `readyState`/`buffered`
already populated by the time it's shown.

Deliberately does **not** redo this on every trip back to the home
screen, only once a mode's previous preload has actually been consumed by
opening that feed — bouncing home and back without tapping anything would
otherwise risk reshuffling to a *different* video than whatever had
already been buffering (defeating the whole point) and throw away
progress on the tile that wasn't picked yet, for nothing. "Shuffle" still
reshuffles every time a feed is actually opened, same as always; it just
doesn't reshuffle on idle visits home. Whichever tile *isn't* tapped keeps
quietly buffering the whole time, so switching to it later benefits too.

Skipped entirely when the channel picker is on (`pickerEnabled`): tapping
a tile leads to the picker, not straight into a feed, so there's no single
deterministic "video about to play" to warm up, and the extra screen
already buys real time on its own.

As a fallback for whatever pause preloading doesn't fully cover (a very
large file, a slow moment on the network, or simply the channel-picker
path above), every slide in both player apps now shows a small spinner
whenever its video's own `waiting`/`playing` events say it's actually
stalled — not on every slide transition, so a slide that starts smoothly
never shows it at all. This also covers a mid-playback rebuffer, which
previously had no visual feedback either.
