#!/bin/bash
set -euo pipefail

DOWNLOADS=/downloads
OUT="$DOWNLOADS/manifest.json"
INTERVAL="${MANIFEST_INTERVAL:-300}"
DEFAULT_CHANNEL_LIMIT_GB="${DEFAULT_CHANNEL_LIMIT_GB:-3}"
HOME_SWIPE_DIRECTION="${HOME_SWIPE_DIRECTION:-left}"
NEXT_SWIPE_DIRECTION="${NEXT_SWIPE_DIRECTION:-up}"
SHORTS_MAX_DURATION_SECONDS="${SHORTS_MAX_DURATION_SECONDS:-180}"
PINCHFLAT_DB="/pinchflat-db/pinchflat.db"
CONTROL_API_INTERNAL_URL="${CONTROL_API_INTERNAL_URL:-http://control-api:6066}"
CONTROL_API_PORT="${CONTROL_API_PORT:-6066}"

# Writes the player's gesture-direction config once at startup. This is a
# deliberately parent-set, server-side preference (see README "Gesture
# directions") -- not something exposed as a client-side control -- so it
# stays consistent no matter which device the feed is opened on.
#
# controlApiPort lets player/app.js derive control-api's URL from the one
# webdav URL it already has (same host, this port) instead of a parent
# having to type a second address into the kid's device -- see
# player/app.js's controlApiUrl(). Read from the same CONTROL_API_PORT
# value docker-compose.yml hands to control-api's own port mapping, so it
# can't drift from the real port even if a parent customizes it.
write_config() {
  jq -n --arg home "$HOME_SWIPE_DIRECTION" --arg next "$NEXT_SWIPE_DIRECTION" --argjson controlApiPort "$CONTROL_API_PORT" \
    '{homeSwipeDirection:$home, nextSwipeDirection:$next, controlApiPort:$controlApiPort}' > "$DOWNLOADS/config.json.tmp"
  mv "$DOWNLOADS/config.json.tmp" "$DOWNLOADS/config.json"
}

# Resolves the "channel directory" for a video file within a given root:
# the directory containing it, with one trailing "Season <number>"-style
# segment stripped if present. This matches Pinchflat's (and other
# *arr-style tools') convention of faking a TV-show season/episode layout
# for Plex/Jellyfin, where the real channel boundary is one level above
# the season folder -- e.g. shows/SpongeBob/Season 2026/episode.mp4
# belongs to "SpongeBob", not "shows" or "Season 2026". Falls back to a
# flat one-folder-per-channel layout (no Season subfolder) just as well.
# Takes an explicit root (rather than assuming $DOWNLOADS) so the same
# logic works for imported libraries mounted elsewhere.
resolve_channel_dir() {
  local dir base
  dir=$(dirname "$1")
  base=$(basename "$dir")
  case "$base" in
    [Ss]eason\ [0-9]*) dir=$(dirname "$dir") ;;
  esac
  printf '%s\n' "$dir"
}

channel_name_for_dir() {
  local dir="$1" root="$2"
  if [ "$dir" = "$root" ]; then
    echo "(root)"
  else
    basename "$dir"
  fi
}

# Catalogs every video under $1 (a root directory), writing manifest
# entries into $3 with paths prefixed by $2 so they match how that root is
# mounted on the webdav side (e.g. an import root mounted at /imports/1
# server-side is served at /data/imports/1, so its entries need an
# "imports/1/" path prefix to resolve correctly for the player).
scan_root() {
  local root="$1" url_prefix="$2" items_file="$3" favorites_file="${4:-}" titles_file="${5:-}"
  [ -d "$root" ] || return 0

  find "$root" -type f \( -iname '*.mp4' -o -iname '*.mkv' -o -iname '*.webm' \) ! -name 'manifest.json' | while IFS= read -r f; do
    local rel manifest_path channel_dir channel dims width height duration mtime is_short thumb channel_icon cand is_favorite title
    rel="${f#"$root"/}"
    manifest_path="${url_prefix}${rel}"

    is_favorite=false
    if [ -n "$favorites_file" ] && grep -qxF "$manifest_path" "$favorites_file"; then
      is_favorite=true
    fi
    title=""
    if [ -n "$titles_file" ]; then
      title=$(awk -F'\x1f' -v p="$manifest_path" '$1==p{print $2; exit}' "$titles_file")
    fi
    channel_dir=$(resolve_channel_dir "$f")
    channel=$(channel_name_for_dir "$channel_dir" "$root")

    # Pinchflat (and similarly-styled downloaders) drop a per-video
    # thumbnail next to the file itself, e.g. "<name>-thumb.jpg" -- reuse
    # it instead of generating our own with ffmpeg. ".jpg" (matching stem
    # exactly) covers imported libraries that use a plainer convention.
    thumb=""
    for cand in "${f%.*}-thumb.jpg" "${f%.*}-thumb.webp" "${f%.*}.jpg"; do
      if [ -f "$cand" ]; then
        thumb="${url_prefix}${cand#"$root"/}"
        break
      fi
    done

    # Channel-level artwork Pinchflat writes once per show/channel folder
    # for Plex/Jellyfin (poster.jpg is the square/portrait one, closest to
    # a channel icon; banner/fanart are wide fallbacks if no poster).
    channel_icon=""
    for cand in "$channel_dir/poster.jpg" "$channel_dir/banner.jpg" "$channel_dir/fanart.jpg"; do
      if [ -f "$cand" ]; then
        channel_icon="${url_prefix}${cand#"$root"/}"
        break
      fi
    done

    dims=$(ffprobe -v error -select_streams v:0 -show_entries stream=width,height -of csv=p=0 "$f" 2>/dev/null || echo "0,0")
    width=$(echo "$dims" | cut -d, -f1)
    height=$(echo "$dims" | cut -d, -f2)
    width=${width:-0}
    height=${height:-0}

    duration=$(ffprobe -v error -show_entries format=duration -of csv=p=0 "$f" 2>/dev/null || echo "0")
    duration=${duration%%.*}
    duration=${duration:-0}

    # ffprobe returns 0x0/0 for a file that's still being written (e.g.
    # Pinchflat's "<name>.temp.mp4" / "<name>.f137.mp4" partials while a
    # download is in progress). 0 >= 0 and 0 <= SHORTS_MAX_DURATION_SECONDS
    # both hold, so without this check every in-progress download would be
    # misclassified as a Short until the next scan re-probes it with real
    # dimensions. Skip it from the manifest entirely instead.
    if [ "$width" -eq 0 ] && [ "$height" -eq 0 ] && [ "$duration" -eq 0 ]; then
      continue
    fi

    mtime=$(stat -c %Y "$f" 2>/dev/null || echo 0)

    # Matches YouTube's own Shorts definition: vertical *or square*, and
    # under the duration cutoff. Orientation alone over-counts (a portrait
    # video can still be a full-length upload); duration alone
    # under-counts the other way (a snappy landscape clip isn't a Short
    # either). Both signals together are what actually matters.
    is_short=false
    if [ "$height" -ge "$width" ] && [ "$duration" -le "$SHORTS_MAX_DURATION_SECONDS" ]; then
      is_short=true
    fi

    jq -n \
      --arg path "$manifest_path" \
      --arg channel "$channel" \
      --arg thumb "$thumb" \
      --arg channelIcon "$channel_icon" \
      --arg title "$title" \
      --argjson width "$width" \
      --argjson height "$height" \
      --argjson duration "$duration" \
      --argjson short "$is_short" \
      --argjson mtime "$mtime" \
      --argjson favorite "$is_favorite" \
      '{path:$path, channel:$channel, thumb:$thumb, channelIcon:$channelIcon, title:$title, width:$width, height:$height, duration:$duration, short:$short, mtime:$mtime, favorite:$favorite}'
  done >> "$items_file"
}

# Scans the Pinchflat-managed downloads root plus any configured import
# libraries. Import roots are read-only, cataloging-only -- they never
# appear in enforce_channel_quotas or sweep_orphaned_sidecars below, by
# construction, not just by the :ro mount.
build_manifest() {
  local items_file i favorites_file titles_file
  items_file=$(mktemp)
  : > "$items_file"

  # Imports are read-only, pre-existing libraries never managed by
  # Pinchflat, so they never have a media_items row to favorite (or title-
  # lookup) in the first place -- only the main downloads root gets a
  # favorites_file/titles_file.
  favorites_file=$(mktemp)
  load_favorited_paths > "$favorites_file"
  titles_file=$(mktemp)
  load_titles > "$titles_file"

  scan_root "$DOWNLOADS" "" "$items_file" "$favorites_file" "$titles_file"
  for i in 1 2 3; do
    scan_root "/imports/$i" "imports/$i/" "$items_file"
  done
  rm -f "$favorites_file" "$titles_file"

  if [ -s "$items_file" ]; then
    jq -s 'sort_by(-.mtime)' "$items_file" > "$OUT.tmp"
  else
    echo '[]' > "$OUT.tmp"
  fi
  mv "$OUT.tmp" "$OUT"
  rm -f "$items_file"
}

# Looks up a video's Pinchflat media_item id + source_id by its exact
# on-disk path. Safe to read concurrently with Pinchflat's own process --
# its DB is already in WAL mode (see the .db-shm/.db-wal files alongside
# pinchflat.db), which is designed for exactly this. Prints "id source_id"
# on a match, nothing if there's no row (e.g. the DB mount is missing, or
# the file somehow isn't Pinchflat-managed).
lookup_pinchflat_media() {
  local videopath="$1" escaped
  [ -f "$PINCHFLAT_DB" ] || return 0
  escaped=$(printf '%s' "$videopath" | sed "s/'/''/g")
  sqlite3 -readonly -separator ' ' "$PINCHFLAT_DB" \
    "SELECT id, source_id FROM media_items WHERE media_filepath = '$escaped' LIMIT 1;" 2>/dev/null
}

# Videos the parent app has favorited (control-api's favoriteHandler,
# PATCHing Pinchflat's own prevent_culling field -- see control-api/main.go)
# so enforce_channel_quotas below never picks one as a prune candidate, no
# matter how old. Queried live from Pinchflat's own DB rather than a
# separate list Stillwater maintains itself, so there's exactly one source
# of truth -- can't drift from what Pinchflat's own Retention Period
# culling respects, because it's the same flag.
#
# Prints one $DOWNLOADS-relative path per line, matching the format used
# everywhere else in this script (manifest paths, hiddenVideos, etc.) --
# Pinchflat's own media_filepath is absolute, so the $DOWNLOADS/ prefix is
# stripped here rather than by every caller. Missing DB mount just means
# nothing is favorited yet, not an error -- quota enforcement must still
# run.
load_favorited_paths() {
  [ -f "$PINCHFLAT_DB" ] || return 0
  sqlite3 -readonly -separator ' ' "$PINCHFLAT_DB" \
    "SELECT media_filepath FROM media_items WHERE prevent_culling = 1 AND media_filepath IS NOT NULL;" 2>/dev/null \
    | sed "s|^$DOWNLOADS/||"
}

# Video titles, for the kid player's optional Caption overlay (see
# player/app.js's buildSlide) -- Pinchflat's media_items table has a plain
# "title" column (confirmed via the real pinchflat.db schema), so this is a
# straight read, no yt-dlp sidecar/metadata.json.gz parsing needed. Queried
# once per run the same way load_favorited_paths preloads culling
# protection, rather than one query per file. \x1f (unit separator) is the
# field delimiter -- a real title can contain spaces, commas, or pipes, but
# never this control character, so it can't be misread as part of the path
# or vice versa the way a comma/tab-separated line could. Only the main
# downloads root has a title to look up (imports have no Pinchflat DB row,
# same reasoning as load_favorited_paths).
load_titles() {
  [ -f "$PINCHFLAT_DB" ] || return 0
  sqlite3 -readonly -separator $'\x1f' "$PINCHFLAT_DB" \
    "SELECT media_filepath, title FROM media_items WHERE media_filepath IS NOT NULL AND title IS NOT NULL;" 2>/dev/null \
    | sed "s|^$DOWNLOADS/||"
}

# Deletes one video through Pinchflat's own "Delete and Ignore" action
# (proxied by control-api, since the CSRF/session handshake belongs in a
# real HTTP client, not bash -- see control-api/main.go's
# deleteMediaViaPinchflat) rather than an in-place `rm`. This matters
# because Pinchflat tracks "is this downloaded" in its own DB independent
# of the filesystem: a raw `rm` leaves it thinking the file is still
# there (understating disk usage in its own UI) and, worse, doesn't set
# the `prevent_download` flag that stops it from silently re-fetching the
# "missing" file on the source's next indexing pass.
#
# Returns 1 and deletes nothing if the lookup or the delete call fails --
# deliberately no fallback to `rm` here. Leaving a channel briefly over
# budget for one more cycle is a better outcome than reintroducing the
# exact drift this exists to close.
delete_via_pinchflat() {
  local videopath="$1" lookup id source_id http_status

  lookup=$(lookup_pinchflat_media "$videopath")
  if [ -z "$lookup" ]; then
    echo "[quota] skip (no Pinchflat media_item found): $videopath" >&2
    return 1
  fi
  id=$(echo "$lookup" | awk '{print $1}')
  source_id=$(echo "$lookup" | awk '{print $2}')

  http_status=$(curl -s -o /dev/null -w '%{http_code}' -X POST \
    "$CONTROL_API_INTERNAL_URL/internal/pinchflat-delete-media" \
    -H 'Content-Type: application/json' \
    -d "{\"sourceId\":$source_id,\"mediaId\":$id}")

  if [ "$http_status" != "200" ]; then
    echo "[quota] skip (control-api delete failed, HTTP $http_status): $videopath (source=$source_id media=$id)" >&2
    return 1
  fi
}

# Rolling per-channel disk cap. Channel boundaries use the same
# resolve_channel_dir() logic as build_manifest, so this operates on each
# actual channel (e.g. shows/SpongeBob), not on a shared root folder that
# happens to contain multiple channels. If a channel's total size is over
# its limit, its oldest videos get deleted (via delete_via_pinchflat
# above, which also takes care of that video's thumbnail/subtitles/nfo)
# until back under budget. The single newest video in a channel is always
# kept even if it alone exceeds the limit -- a channel that's briefly over
# budget is a better outcome than a channel folder that goes empty right
# after downloading something.
#
# Default limit is $DEFAULT_CHANNEL_LIMIT_GB (see .env). A channel can
# override it by dropping a plain text file named .quota-gb containing
# just a number (e.g. "5") into its own channel directory (the same
# directory identified by resolve_channel_dir -- for Pinchflat that's
# shows/<Channel>/, not inside a Season subfolder).
enforce_channel_quotas() {
  local channel_dirs_file channel_dir limit_gb limit_bytes total_bytes override favorites_file

  # Parent-favorited videos (see load_favorited_paths) are never a prune
  # candidate, no matter how old -- loaded once per run rather than
  # re-queried per video below.
  favorites_file=$(mktemp)
  load_favorited_paths > "$favorites_file"

  channel_dirs_file=$(mktemp)
  find "$DOWNLOADS" -type f \( -iname '*.mp4' -o -iname '*.mkv' -o -iname '*.webm' \) -print0 \
    | while IFS= read -r -d '' f; do resolve_channel_dir "$f"; done \
    | sort -u > "$channel_dirs_file"

  while IFS= read -r channel_dir; do
    [ -n "$channel_dir" ] || continue

    limit_gb="$DEFAULT_CHANNEL_LIMIT_GB"
    if [ -f "$channel_dir/.quota-gb" ]; then
      override=$(tr -d '[:space:]' < "$channel_dir/.quota-gb")
      case "$override" in
        ''|*[!0-9.]*) : ;; # not a valid number -- ignore, keep default
        *) limit_gb="$override" ;;
      esac
    fi
    limit_bytes=$(awk -v gb="$limit_gb" 'BEGIN { printf "%d", gb * 1024 * 1024 * 1024 }')

    total_bytes=$(find "$channel_dir" -type f ! -name '.quota-gb' -printf '%s\n' | awk '{sum+=$1} END {print sum+0}')
    [ "$total_bytes" -le "$limit_bytes" ] && continue

    find "$channel_dir" -type f \( -iname '*.mp4' -o -iname '*.mkv' -o -iname '*.webm' \) -printf '%T@ %p\n' \
      | sort -n \
      | while read -r _mtime videopath; do
          [ "$total_bytes" -le "$limit_bytes" ] && break

          relpath="${videopath#"$DOWNLOADS"/}"
          if grep -qxF "$relpath" "$favorites_file"; then
            echo "[quota] skip (favorited): $relpath"
            continue
          fi

          remaining=$(find "$channel_dir" -type f \( -iname '*.mp4' -o -iname '*.mkv' -o -iname '*.webm' \) | wc -l)
          [ "$remaining" -le 1 ] && break

          stem="${videopath%.*}"
          freed=0
          for sibling in "$stem"*; do
            [ -f "$sibling" ] || continue
            size=$(stat -c %s "$sibling" 2>/dev/null || echo 0)
            freed=$((freed + size))
          done

          if delete_via_pinchflat "$videopath"; then
            total_bytes=$((total_bytes - freed))
            echo "[quota] $(channel_name_for_dir "$channel_dir" "$DOWNLOADS"): removed $(basename "$stem")* via Pinchflat (over ${limit_gb}GB limit)"
          fi
        done
  done < "$channel_dirs_file"
  rm -f "$channel_dirs_file" "$favorites_file"
}

# Cleans up sidecar files (thumbnails, subtitles, .info.json, etc.) left
# behind with no matching video. Pinchflat's own deletion paths (its
# Retention Period culling, and the "Delete and Ignore" action
# delete_via_pinchflat above uses) already clean up everything *they*
# know about for a given media item, so this is mostly a safety net now --
# it exists for anything left behind by a path that isn't Pinchflat-aware
# (a file dropped in by hand, an older Pinchflat version's layout, etc.),
# and runs every cycle regardless of what deleted the video.
#
# Only directories that directly contain at least one video are treated as
# "episode directories" where the orphan concept applies. Show/season-root
# folders (e.g. shows/SpongeBob/tvshow.nfo, one level above the Season
# subfolders that actually hold videos) have no video directly in them, so
# every file there would look "unmatched" by definition -- that's Plex/
# Jellyfin/Kodi show-level artwork and metadata, not an orphan, and must be
# left alone. This bit us once already: an earlier version of this
# function deleted a real tvshow.nfo before this guard was added.
sweep_orphaned_sidecars() {
  find "$DOWNLOADS" -type f ! -iname '*.mp4' ! -iname '*.mkv' ! -iname '*.webm' ! -name 'manifest.json' ! -name 'config.json' ! -name '.quota-gb' -print0 \
    | while IFS= read -r -d '' sidecar; do
        local dir matched video has_video
        dir=$(dirname "$sidecar")

        has_video=0
        for video in "$dir"/*.mp4 "$dir"/*.mkv "$dir"/*.webm; do
          [ -f "$video" ] && { has_video=1; break; }
        done
        [ "$has_video" -eq 1 ] || continue

        matched=0
        for video in "$dir"/*.mp4 "$dir"/*.mkv "$dir"/*.webm; do
          [ -f "$video" ] || continue
          case "$sidecar" in
            "${video%.*}"*) matched=1; break ;;
          esac
        done
        if [ "$matched" -eq 0 ]; then
          rm -f "$sidecar"
          echo "[quota] removed orphaned sidecar: $(basename "$sidecar")"
        fi
      done
}

main_loop() {
  write_config
  while true; do
    build_manifest
    enforce_channel_quotas
    sweep_orphaned_sidecars
    sleep "$INTERVAL"
  done
}

# RUN_LOOP=0 lets this file be sourced for testing individual functions
# (e.g. enforce_channel_quotas) without kicking off the infinite loop.
if [ "${RUN_LOOP:-1} " = "1 " ]; then
  main_loop
fi
