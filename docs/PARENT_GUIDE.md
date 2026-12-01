# Parent guide

Open the parent app at **http://localhost:8082/parent/** (from another device: `http://<this PC's address>:8082/parent/`).
The child's app is the separate address on port **8090** and has no link to the parent app.

## First time

1. Open the parent app. It asks for a **setup code** and a new **PIN**.
2. The setup code is the 8 digits in `data/admin_setup_code.txt` in the Stillwater folder (also printed in the
   `stillwater-web` container log). It proves you control the computer, so nobody who finds the address first can take over.
3. Choose a PIN (4+ characters). The code file is deleted once you finish.

Forgot the PIN? Stop the stack, delete `data\admin.json`, start it again, and a new setup code is generated.

## What each page does

| Page | Purpose |
|---|---|
| **Overview** | Today's watch time against the limit, lock / +15 / +30 min buttons, things that need attention (low disk, nothing downloading, videos waiting), library and download numbers. |
| **Activity** | Minutes watched per day (videos vs Shorts), top channels, most watched, recent history. |
| **Screen time** | Daily limit (school days / weekends), optional separate Shorts limit, quiet hours (can cross midnight). When time is up a friendly "all done" screen and the videos themselves stop loading. |
| **Review** | Videos waiting for your approval, and suggestions from Hermes. |
| **Channels** | Per channel: *Show*, *Approve new videos first*, *Music channel*, and PinchFlat download rules (title filter, length, delete-after, cutoff date). |
| **Library** | Search every video. Hide / unhide, approve, mark as music, or delete (permanent). |
| **Settings** | The child's name and picture (and whether they may change them), Shorts feed behaviour, blocked words, download speed limit, change PIN, Hermes key. |

## How the controls work

* **Hide** removes a video from the kid app but keeps the file. **Delete** removes the file and tells PinchFlat not to download it again.
* **Approve new videos first** (per channel): everything already downloaded stays visible; only videos that arrive *after* you turn it on wait in Review.
* **Blocked words** match whole words in titles and tags, now and for future downloads.
* **Disabled channel** is hidden from the kid app *and* PinchFlat stops checking it.
* Screen-time is enforced by the server, not just the page: while locked the video files themselves are refused.
* Adding new channels is done in PinchFlat (button on the Channels page). New channels automatically get the default download rules.
