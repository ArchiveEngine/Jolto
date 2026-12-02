# Changelog

## v0.1.0: first public release

Jolto is a private, YouTube-style video app for kids that can only play what you chose to download. It plays files that
[PinchFlat](https://github.com/kieraneglin/pinchflat) has saved to your own computer, never contacts YouTube, and comes
with a separate PIN-protected parent app.

This is the first public release. It grew out of one family's setup, so it is solid in the way that setup uses it and
less tested everywhere else. See "Known limitations" before you rely on it.

### Highlights

**Kid app** (port 8090)
* A home feed, a Shorts feed, channel pages, subscriptions, search, history and likes, laid out like the video apps children already know.
* Playlists, Watch later, saved Shorts, and a Music section with play-all and shuffle.
* The home feed follows a parent setting: shuffled (a different mix each visit, spread across channels), newest first, or oldest first.
* Installable on a phone as an app (needs HTTPS; see below).
* The child's own name and picture, with a parent switch for whether they can change them.

**Parent app** (port 8082, PIN protected)
* Screen time: daily limits for school days and weekends, a separate Shorts limit, and quiet hours. The server refuses the video files themselves when time is up.
* Review mode: new videos from a channel wait for approval, and you can play one in the page before deciding.
* Channels: show or hide, approve-first, mark as music, plus PinchFlat download rules such as title filters, length limits and delete-after.
* Library: search every video, then hide, approve or delete.
* Activity: minutes watched per day, top channels, history.
* Blocked words, matched in titles and tags for current and future downloads.
* Works on a phone; the Library and Channels pages restack for narrow screens.

**Network rules**
* The apps are open to your local network by default. Each one (kid app, parent app, automation API) can instead be restricted to your Tailscale network, or to specific tailnets or people.
* Rules fail closed, and the parent app refuses to save a rule that would lock out the device you are using.
* Works with an optional Tailscale add-on (`docker-compose.tailscale.yml`) using standard Compose files, with no OS-specific scripts. Details: [docs/NETWORK.md](docs/NETWORK.md).

**Optional automation**
* A proposal-only API so an assistant such as Hermes can suggest changes. Nothing changes until a parent approves it. See [docs/HERMES_OPS.md](docs/HERMES_OPS.md).

### Getting started

You need Docker with Compose, disk space for videos, and a device on the same network (or Tailscale). Then:

```
git clone https://github.com/ArchiveEngine/Jolto.git jolto
cd jolto
cp .env.example .env
docker compose up -d --build
```

Add channels in PinchFlat at <http://localhost:8945>, set a PIN in the parent app at <http://localhost:8082/parent/>, and
open the kid app at <http://localhost:8090>. The full walk-through is in the [README](README.md), and a guide to the parent app
is in [docs/PARENT_GUIDE.md](docs/PARENT_GUIDE.md).

### Security notes

* Jolto is built for a home or family network, not the public internet. Do not expose ports 8090, 8082 or 8945 directly.
* PinchFlat's own page has no login, so it is bound to this computer only unless you change `PINCHFLAT_BIND`.
* The kid app has no login by design. Use the network rules or keep it on your LAN.
* Media files on the parent port now require a parent session.
* Your viewing data and PIN hash live in `data/`, which is never committed.

### Known limitations

* Developed and used on Windows 11 with Docker Desktop. Linux and macOS should work, since nothing is OS-specific, but they are untested.
* Phones only offer "Install app" over HTTPS. The easiest route is Tailscale; see [docs/INSTALL_AS_APP.md](docs/INSTALL_AS_APP.md). The HTTPS path inside the Tailscale add-on has had only light testing, and the service worker has not been verified on a physical phone.
* The Tailscale add-on needs a one-time sign-in to your tailnet, and network rules need it to enforce anything.
* There is no automated upgrade or migration path yet. Back up `data/` before updating.
* The older "Shorts Vault" player, parent site, manifest generator and WebDAV server remain behind the `legacy` Compose profile. They are unmaintained. Their docs are in [docs/LEGACY_SHORTS_VAULT.md](docs/LEGACY_SHORTS_VAULT.md).
* The automated tests (`web/tests`) cover the network rules and the parent API. There are no browser tests.

### Credits and licenses

Jolto is MIT licensed. It depends on [PinchFlat](https://github.com/kieraneglin/pinchflat) for downloading, uses the Fredoka
font (SIL Open Font License) for the wordmark, and has an original logo. Third-party notes are in [NOTICE.md](NOTICE.md).

Jolto is not affiliated with, endorsed by, or sponsored by YouTube or Google. It plays only files you have downloaded yourself,
and you are responsible for following the terms of the sites you download from and the rights of the creators.
