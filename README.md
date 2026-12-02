<p align="center">
  <img src="assets/logo/jolto-logo.svg" alt="Jolto logo" width="120">
</p>

# Jolto

**A private, YouTube-style video app for your kids that can only play what you chose to download.**

Jolto looks and feels like the video apps children already know: a home feed, a Shorts feed, channels, search,
playlists, "watch later", likes. The difference is that there is nothing to wander into. It plays only the files that
[PinchFlat](https://github.com/kieraneglin/pinchflat) has downloaded to your own computer. It never contacts YouTube.
There are no ads, no comments, no recommendations from the outside world, and no way for a child to type their way to
something you didn't pick.

You, the parent, get a separate PIN-protected app on its own port for screen-time limits, reviewing new videos before
they appear, seeing what was watched, and choosing which channels are in.

> *Jolto is not affiliated with, endorsed by, or sponsored by YouTube or Google. "YouTube" is a trademark of Google LLC.
> Jolto contains no YouTube code or assets and does not connect to YouTube to play anything: it plays files you have
> downloaded yourself. Make sure your use of downloaded content complies with the terms of the sites you download from and
> the rights of the creators.*

## Screenshots

*Taken from a demo install with invented channels and generated videos. No real content or child data.*

**The child's app**

<p>
  <img src="docs/screenshots/kid-home.png" alt="Jolto kid home feed" width="640">
  <img src="docs/screenshots/kid-home-mobile.png" alt="Jolto kid home on a phone" width="160">
</p>

**The parent's app**

<p>
  <img src="docs/screenshots/parent-overview.png" alt="Parent overview: screen time and items needing attention" width="400">
  <img src="docs/screenshots/parent-review.png" alt="Reviewing new videos before they appear" width="400">
</p>
<p>
  <img src="docs/screenshots/parent-channels.png" alt="Per-channel controls" width="400">
  <img src="docs/screenshots/parent-time.png" alt="Screen-time limits" width="400">
  <img src="docs/screenshots/parent-library-mobile.png" alt="Parent library on a phone" width="160">
</p>

## What you get

**For the child** (port 8090)
* Home feed, Shorts feed (swipe or scroll), channel pages, subscriptions, search, history, likes
* Playlists, Watch later, saved Shorts, a Music section with "play all" and shuffle
* Fully offline once downloaded; installable on a phone like an app
* Their own name and picture (you decide whether they may change them)

**For the parent** (port 8082, protected by a PIN)
* **Screen time:** daily limits (school days and weekends), a separate Shorts limit, quiet hours. When time is up the video
  files themselves stop loading; it is enforced by the server, not just the page.
* **Review mode:** new videos from a channel wait for your approval first. You can play a video right in the page before
  deciding.
* **Channels:** show or hide, approve-first, mark as music, and PinchFlat download rules such as title filters,
  length limits and delete-after.
* **Library:** search everything, hide, approve, delete.
* **Activity:** minutes watched per day, top channels, history.
* **Blocked words:** matched in titles and tags, now and for future downloads.
* **Network rules:** by default the apps are open to your local network. You can restrict each one to your Tailscale
  network, or to specific tailnets or people. See [docs/NETWORK.md](docs/NETWORK.md).
* **Optional automation:** a proposal-only API so an assistant such as Hermes can suggest changes (hide this, approve
  that) that you then approve. It can't change anything on its own. See [docs/HERMES_OPS.md](docs/HERMES_OPS.md).

## What you need

* A computer that stays on, with [Docker](https://docs.docker.com/get-docker/) (Docker Desktop is fine) and Docker Compose
* Disk space for the videos
* A device on the same network (or Tailscale) to watch on

It has been developed and run on Windows 11 with Docker Desktop. Everything runs in containers with standard Compose
files and no OS-specific scripts, so Linux and macOS should work, but those haven't been tested yet.

## Quick start

```
git clone https://github.com/ArchiveEngine/Jolto.git jolto
cd jolto
cp .env.example .env          # on Windows PowerShell: Copy-Item .env.example .env
```

Open `.env` and set at least `TZ` (your timezone, so screen-time limits use your local clock) and, if you want videos
somewhere other than `./downloads`, `DOWNLOADS_PATH`. Then:

```
docker compose up -d --build
```

1. **Add channels in PinchFlat** at <http://localhost:8945>. Create a media profile, then add the channels or
   playlists you want (PinchFlat has its own documentation for this). Downloads start in the background.
2. **Open the parent app** at <http://localhost:8082/parent/>. The first visit asks for a setup code, which is the number in
   `data/admin_setup_code.txt` (it proves you own the computer). Then choose a PIN and set a screen-time limit.
3. **Open the kid app** at <http://localhost:8090>. Videos appear after the first downloads finish and the catalog scan
   runs; give it a few minutes.
4. From a phone or tablet on your network, use `http://<this computer's address>:8090`.

Forgot the PIN? Stop the stack, delete `data/admin.json`, start it again, and a new setup code is generated.

The full walk-through of the parent app is in [docs/PARENT_GUIDE.md](docs/PARENT_GUIDE.md).

## Putting it on a phone as an app

Phones only offer "Install app" over HTTPS, and a plain `http://192.168.x.x` address doesn't qualify. The easiest free
route is Tailscale, which gives you a real certificate and keeps everything private to your own devices. Steps are in
[docs/INSTALL_AS_APP.md](docs/INSTALL_AS_APP.md).

## Keeping it private

Jolto is meant for a home or family network, not the public internet.

* PinchFlat's own page has no login, so it is bound to this computer only by default (`PINCHFLAT_BIND` in `.env`).
* The kid app has no login by design. Restrict who can reach it with the network rules above, or keep it on your LAN.
* The parent app needs the PIN; while the screen-time lock is on, video files are refused by the server.
* Never expose ports 8090, 8082 or 8945 directly to the internet. If you want outside access, use Tailscale or a
  reverse proxy with its own authentication.
* Your viewing data (likes, history, playlists, PIN hash) lives in the `data/` folder next to the project and is never
  committed. Back it up if you care about it.

## How it fits together

| Part | What it does |
|---|---|
| `pinchflat` | Downloads the channels you choose ([PinchFlat](https://github.com/kieraneglin/pinchflat), unmodified) |
| `web` | The kid app, the parent app, and the ops API. Plain Python standard library plus vanilla JavaScript, with no build step |
| `control-api` | A small Go service, internal only, that is the safe way to change PinchFlat settings and per-channel rules |
| `tailscale` (optional) | An add-on in `docker-compose.tailscale.yml` that joins your tailnet and enables the network rules |

The older "Shorts Vault" player, parent site, manifest generator and WebDAV server that Jolto replaced still exist behind
the `legacy` Compose profile. They are unmaintained; the old documentation is in
[docs/LEGACY_SHORTS_VAULT.md](docs/LEGACY_SHORTS_VAULT.md).

## Configuration

Everything is set through `.env`; every option is commented in [.env.example](.env.example). The ones most people
touch:

| Setting | Default | Meaning |
|---|---|---|
| `TZ` | `America/New_York` | Your timezone (screen time and quiet hours use it) |
| `DOWNLOADS_PATH` | `./downloads` | Where PinchFlat stores videos; any drive or NAS mount |
| `PINCHFLAT_BIND` | `127.0.0.1` | Who can open PinchFlat's page: this computer only, or `0.0.0.0` for the LAN |
| `WEB_PORT` / `PARENT_PORT` | `8090` / `8082` | Kid app and parent app ports |

## Troubleshooting

* **The kid app is empty.** PinchFlat hasn't finished a download yet, or the catalog hasn't rebuilt. Check PinchFlat's
  page, then wait a few minutes.
* **Changes to the frontend don't show.** The `web/static` and `web/parent` folders are mounted live, so a reload is
  enough. Changes to `server.py` or `admin.py` need `docker compose up -d --build web`.
* **"Install app" doesn't appear on a phone.** You are on plain HTTP. See [docs/INSTALL_AS_APP.md](docs/INSTALL_AS_APP.md).
* **You locked yourself out with a network rule.** Delete `data/network.json` and restart. See
  [docs/NETWORK.md](docs/NETWORK.md).

## Status and limits

Jolto is a young project built for one family's setup. It works well there, but expect rough edges elsewhere:
Linux and macOS are untested, the Tailscale HTTPS add-on is only lightly tested, and there is no automated upgrade path
yet. Issues and pull requests are welcome.

Automated tests live in `web/tests` (`test_netpolicy.py` for the network rules, `test_admin.py` for the parent API).
Run `test_admin.py` against a fresh install only, because it creates and resets state.

## License

MIT, see [LICENSE](LICENSE). Bundled fonts and other third-party notes are in [NOTICE.md](NOTICE.md).
