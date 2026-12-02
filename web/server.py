#!/usr/bin/env python3
"""Stillwater web: catalog API + static frontend + media streaming in one service.

Reads PinchFlat's SQLite DB and per-video metadata.json.gz (both read-only),
builds an in-memory catalog of *downloaded* videos, and serves:
  /api/*            JSON catalog + local user state (likes, subs, playlists, history)
  /media/<id>       the video file (HTTP Range supported)
  /thumb/<id>       video thumbnail
  /avatar/<chan>    channel icon
  everything else   static frontend (SPA fallback to index.html)

User state lives in /data/state.db and is never written to PinchFlat's data.
"""
import gzip
import hashlib
import json
import mimetypes
import os
import re
import sqlite3
import sys
import threading
import time
from datetime import datetime, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, unquote, urlparse

import admin
import netpolicy

PF_DB = os.environ.get("PF_DB", "/pinchflat/db/pinchflat.db")
PF_ROOT = os.environ.get("PF_ROOT", "/pinchflat")          # maps PinchFlat's /config
DOWNLOADS = os.environ.get("DOWNLOADS", "/downloads")
DATA = os.environ.get("DATA_DIR", "/data")
STATIC = os.path.join(os.path.dirname(os.path.abspath(__file__)), "static")
PORT = int(os.environ.get("PORT", "8090"))
PARENT_PORT = int(os.environ.get("PARENT_PORT", "8091"))
PARENT_STATIC = os.path.join(os.path.dirname(os.path.abspath(__file__)), "parent")
REINDEX_SECONDS = int(os.environ.get("REINDEX_SECONDS", "600"))

CATALOG = {"videos": {}, "channels": {}, "all": {}, "all_channels": {}, "built": 0}
BUILD_LOCK = threading.Lock()
CAT_LOCK = threading.Lock()
STATE_LOCK = threading.Lock()


def log(*a):
    print(time.strftime("%H:%M:%S"), *a, flush=True)


# ----------------------------------------------------------------- state db
def state_db():
    os.makedirs(DATA, exist_ok=True)
    c = sqlite3.connect(os.path.join(DATA, "state.db"), timeout=10)
    c.row_factory = sqlite3.Row
    c.executescript(
        """
        create table if not exists likes(video_id text primary key, value integer not null);
        create table if not exists subs(channel text primary key, at integer not null);
        create table if not exists playlists(id integer primary key autoincrement, name text not null, builtin text unique);
        create table if not exists playlist_items(playlist_id integer, video_id text, at integer,
            primary key(playlist_id, video_id));
        create table if not exists history(video_id text primary key, pos real, at integer);
        create table if not exists sub_prefs(channel text primary key, notif text not null);
        create table if not exists sub_seen(channel text primary key, at integer not null);
        create table if not exists kv(key text primary key, value text not null);
        create table if not exists watch_time(day text, video_id text, seconds real not null default 0, short integer not null default 0,
            primary key(day, video_id));
        create table if not exists limit_extra(day text primary key, extra integer not null);
        create table if not exists sessions(token_hash text primary key, exp integer not null);
        create table if not exists proposals(id integer primary key autoincrement, kind text not null, target text, payload text,
            reason text, status text not null, source text, created integer, decided integer, error text);
        create table if not exists ops_log(at integer, method text, path text, status integer);
        """
    )
    for builtin, name in (("watch_later", "Watch later"), ("favorites", "Favorites")):
        c.execute("insert or ignore into playlists(name, builtin) values(?,?)", (name, builtin))
    c.commit()
    return c


# ------------------------------------------------------------------ profile
PROFILE_PATH = os.path.join(DATA, "profile.json")
AVATAR_PATH = os.path.join(DATA, "profile-avatar")
AVATAR_MAX = 1_500_000
IMAGE_TYPES = ((bytes.fromhex("ffd8ff"), "image/jpeg"), (bytes.fromhex("89504e470d0a1a0a"), "image/png"))


def sniff_image(data):
    for magic, ctype in IMAGE_TYPES:
        if data.startswith(magic):
            return ctype
    if data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return "image/webp"
    return None


def load_profile():
    base = {"name": "", "kidCanEdit": True, "avatarType": None, "version": 0}
    try:
        with open(PROFILE_PATH, encoding="utf-8") as f:
            base.update(json.load(f))
    except Exception:
        pass
    return base


def save_profile(p):
    os.makedirs(DATA, exist_ok=True)
    tmp = PROFILE_PATH + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(p, f)
    os.replace(tmp, PROFILE_PATH)


def profile_json():
    p = load_profile()
    return {"name": p["name"], "kidCanEdit": bool(p["kidCanEdit"]),
            "hasAvatar": bool(p["avatarType"]) and os.path.isfile(AVATAR_PATH), "version": p["version"]}


# -------------------------------------------------------------------- music
# A video counts as Music if ANY of: its channel is listed in data/music.json,
# YouTube categorised it "Music", or its title looks like a song. data/music.json
# (all keys optional) lets the parent side tune this without touching code:
#   {"channels": ["Danny Go!"], "include": ["<video id>"], "exclude": ["<video id>"]}
MUSIC_RE = re.compile(
    r"\b(songs?|music|nursery|rhymes?|karaoke|sing[- ]?along|lyrics|lullab(?:y|ies)|theme song|official (?:music )?video)\b", re.I)


def load_music_cfg():
    try:
        with open(os.path.join(DATA, "music.json"), encoding="utf-8") as f:
            c = json.load(f)
    except Exception:
        c = {}
    return {"channels": set(c.get("channels") or []), "include": set(c.get("include") or []), "exclude": set(c.get("exclude") or [])}


def is_music(vid, title, chan, categories, cfg):
    if vid in cfg["exclude"]:
        return False
    return (vid in cfg["include"] or chan in cfg["channels"] or "Music" in (categories or [])
            or bool(MUSIC_RE.search(title or "")))


# ------------------------------------------------------------------ indexing
def pf_connect():
    try:
        return sqlite3.connect(f"file:{PF_DB}?mode=ro", uri=True, timeout=10)
    except sqlite3.Error:
        return sqlite3.connect(f"file:{PF_DB}?mode=ro&immutable=1", uri=True, timeout=10)


def to_host(path):
    """PinchFlat stores container paths; map them into this container."""
    if not path:
        return None
    if path.startswith("/config/"):
        return os.path.join(PF_ROOT, path[len("/config/"):])
    return path  # /downloads/... is mounted at the same path


def parse_iso(s):
    try:
        return int(datetime.strptime(s, "%Y-%m-%dT%H:%M:%SZ").replace(tzinfo=timezone.utc).timestamp())
    except Exception:
        return 0


def load_settings():
    try:
        with open(os.path.join(DOWNLOADS, "settings.json"), encoding="utf-8") as f:
            return json.load(f)
    except Exception:
        return {}


META_CACHE = {}


def load_meta(path):
    """metadata.json.gz files are big; parse once and cache the few fields the app uses (keyed by mtime)."""
    try:
        mt = os.path.getmtime(path)
    except OSError:
        return {}
    hit = META_CACHE.get(path)
    if hit and hit[0] == mt:
        return hit[1]
    try:
        with gzip.open(path, "rt", encoding="utf-8") as f:
            m = json.load(f)
    except Exception:
        m = {}
    keep = {k: m.get(k) for k in ("description", "view_count", "like_count", "tags", "categories", "chapters",
                                  "width", "height", "channel", "channel_follower_count", "duration")}
    META_CACHE[path] = (mt, keep)
    return keep


def build_catalog():
    settings = load_settings()
    hidden = set(settings.get("hiddenVideos") or [])
    disabled = set(settings.get("disabledChannels") or [])
    music_cfg = load_music_cfg()
    rules = admin.load_rules()
    db = pf_connect()
    db.row_factory = sqlite3.Row

    sources = {r["id"]: r for r in db.execute("select * from sources")}
    meta_paths = {
        r["media_item_id"]: r["metadata_filepath"]
        for r in db.execute("select media_item_id, metadata_filepath from media_metadata")
    }
    rows = db.execute(
        """select id, media_id, title, media_filepath, source_id, thumbnail_filepath, description,
                  uploaded_at, duration_seconds, short_form_content, livestream, subtitle_filepaths, media_downloaded_at
           from media_items
           where media_filepath is not null and culled_at is null"""
    ).fetchall()

    videos, channels, all_videos, all_channels = {}, {}, {}, {}
    for r in rows:
        src = sources.get(r["source_id"])
        if not src:
            continue
        chan = src["custom_name"] or src["collection_name"]
        mp = to_host(r["media_filepath"])
        if not mp or not os.path.isfile(mp):
            continue
        rel = r["media_filepath"][len("/downloads/"):] if r["media_filepath"].startswith("/downloads/") else r["media_filepath"]

        meta = {}
        mf = to_host(meta_paths.get(r["id"]))
        if mf and os.path.isfile(mf):
            meta = load_meta(mf)

        vid = r["media_id"]
        thumb = to_host(r["thumbnail_filepath"])
        if not (thumb and os.path.isfile(thumb)):
            thumb = None
        uploaded = parse_iso(r["uploaded_at"] or "")
        subs = []
        try:
            for sp in json.loads(r["subtitle_filepaths"] or "[]"):
                p = to_host(sp[1] if isinstance(sp, list) and len(sp) > 1 else sp)
                if p and os.path.isfile(p) and p.lower().endswith(".vtt"):
                    subs.append(p)
        except Exception:
            pass
        v = {
            "id": vid,
            "title": r["title"],
            "description": r["description"] or meta.get("description") or "",
            "channel": chan,
            "source_id": r["source_id"],
            "duration": r["duration_seconds"] or meta.get("duration") or 0,
            "short": bool(r["short_form_content"]),
            "uploaded": uploaded,
            "added": parse_iso(r["media_downloaded_at"] or "") or uploaded,
            "views": meta.get("view_count"),
            "likes": meta.get("like_count"),
            "tags": list({t.strip().lower(): t.strip() for t in (meta.get("tags") or []) if isinstance(t, str) and t.strip()}.values()),
            "categories": meta.get("categories") or [],
            "chapters": meta.get("chapters") or [],
            "width": meta.get("width"),
            "height": meta.get("height"),
            "music": is_music(vid, r["title"], chan, meta.get("categories"), music_cfg),
            "rel": rel,
            "path": mp,
            "thumb_path": thumb,
            "subs": subs,
        }
        # Visibility: why (if at all) the kid app should not show this video.
        if chan in disabled:
            status = "disabled"
        elif rel in hidden:
            status = "hidden"
        elif rules["blocked"] and rules["blocked"].search((r["title"] or "") + " " + " ".join(v["tags"])):
            status = "blocked"
        elif chan in rules["review"] and vid not in rules["approved"]:
            status = "pending"
        else:
            status = "ok"
        v["status"] = status
        all_videos[vid] = v

        info = all_channels.setdefault(chan, {"display": None, "counts": {}, "bytes": 0, "lastAdded": 0, "source_ids": set()})
        key = ("ok_short" if v["short"] else "ok_long") if status == "ok" else status
        info["counts"][key] = info["counts"].get(key, 0) + 1
        try:
            info["bytes"] += os.path.getsize(mp)
        except OSError:
            pass
        info["lastAdded"] = max(info["lastAdded"], v["added"])
        info["source_ids"].add(r["source_id"])
        if not info["display"] and meta.get("channel"):
            info["display"] = meta["channel"]
        if status != "ok":
            continue
        videos[vid] = v

        ch = channels.setdefault(
            chan,
            {"name": chan, "display": None, "source_ids": set(), "subscribers": None,
             "avatar": None, "banner": None, "description": ""},
        )
        ch["source_ids"].add(r["source_id"])
        if not ch["display"] and meta.get("channel"):
            ch["display"] = meta["channel"]
        if meta.get("channel_follower_count"):
            ch["subscribers"] = meta["channel_follower_count"]

    for name, ch in channels.items():
        for sid in ch["source_ids"]:
            s = sources[sid]
            av = to_host(s["poster_filepath"])
            bn = to_host(s["banner_filepath"])
            if not ch["avatar"] and av and os.path.isfile(av):
                ch["avatar"] = av
            if not ch["banner"] and bn and os.path.isfile(bn):
                ch["banner"] = bn
            if not ch["description"] and s["description"]:
                ch["description"] = s["description"]
            if not ch["display"]:
                ch["display"] = s["collection_name"]
        ch["source_ids"] = sorted(ch["source_ids"])
    for name, info in all_channels.items():
        if not info["display"]:
            info["display"] = next((sources[i]["collection_name"] for i in info["source_ids"] if i in sources), name)
        info["source_ids"] = sorted(info["source_ids"])
    db.close()
    return {"videos": videos, "channels": channels, "all": all_videos, "all_channels": all_channels, "built": int(time.time())}


def reindex_sync():
    """Rebuild now (used after a parent change). Cheap thanks to META_CACHE."""
    with BUILD_LOCK:
        cat = build_catalog()
        with CAT_LOCK:
            CATALOG.update(cat)
    return cat


request_reindex = reindex_sync


def reindex_loop():
    while True:
        try:
            cat = reindex_sync()
            log(f"catalog: {len(cat['videos'])} visible of {len(cat['all'])} videos, {len(cat['channels'])} channels")
        except Exception as e:  # keep serving the previous catalog
            log("reindex failed:", repr(e))
        time.sleep(REINDEX_SECONDS)


# ------------------------------------------------------------------ helpers
def chan_key(name):
    return hashlib.sha1(name.encode("utf-8")).hexdigest()[:10]


def video_card(v):
    ch = CATALOG["channels"].get(v["channel"], {})
    return {
        "id": v["id"],
        "title": v["title"],
        "channel": ch.get("display") or v["channel"],
        "channelKey": chan_key(v["channel"]),
        "duration": v["duration"],
        "short": v["short"],
        "uploaded": v["uploaded"],
        "views": v["views"],
        "music": v["music"],
    }


def channel_json(ch, subscribed=False):
    return {
        "key": chan_key(ch["name"]),
        "name": ch["display"] or ch["name"],
        "subscribers": ch["subscribers"],
        "hasAvatar": bool(ch["avatar"]),
        "hasBanner": bool(ch["banner"]),
        "description": ch["description"],
        "subscribed": subscribed,
    }


def channel_by_key(key):
    for ch in CATALOG["channels"].values():
        if chan_key(ch["name"]) == key:
            return ch
    return None


def related_for(v, limit=24):
    """Same channel first, then shared tags/categories, then a stable shuffle."""
    cand = [x for x in CATALOG["videos"].values() if x["id"] != v["id"] and x["short"] == v["short"]]
    tags = set(t.lower() for t in v["tags"])
    seed = v["id"]

    def score(x):
        s = 0
        if x["channel"] == v["channel"]:
            s += 50
        s += 3 * len(tags & set(t.lower() for t in x["tags"]))
        jitter = int(hashlib.md5((seed + x["id"]).encode()).hexdigest()[:6], 16) / 0xFFFFFF
        return s + jitter * 10

    cand.sort(key=score, reverse=True)
    return cand[:limit]


# ------------------------------------------------------------------ handler
class Handler(BaseHTTPRequestHandler):
    portal = "kid"   # "parent" on the parent port (see ParentHandler)
    protocol_version = "HTTP/1.1"
    server_version = "Stillwater"

    def log_message(self, fmt, *args):
        pass

    # --- response helpers
    def send_json(self, obj, status=200, headers=None):
        body = json.dumps(obj, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        for hk, hv in (headers or {}).items():
            self.send_header(hk, hv)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(body)

    def send_error_json(self, status, msg):
        self.send_json({"error": msg}, status)

    def send_file(self, path, cache="public, max-age=3600", ctype=None):
        try:
            st = os.stat(path)
        except OSError:
            return self.send_error_json(404, "not found")
        size = st.st_size
        ctype = ctype or mimetypes.guess_type(path)[0] or "application/octet-stream"
        start, end, status = 0, size - 1, 200
        rng = self.headers.get("Range")
        if rng:
            m = re.match(r"bytes=(\d*)-(\d*)$", rng.strip())
            if m:
                s, e = m.groups()
                if s == "" and e != "":
                    start = max(0, size - int(e))
                else:
                    start = int(s) if s else 0
                    if e:
                        end = min(int(e), size - 1)
                if start > end or start >= size:
                    self.send_response(416)
                    self.send_header("Content-Range", f"bytes */{size}")
                    self.send_header("Content-Length", "0")
                    self.end_headers()
                    return
                status = 206
        length = end - start + 1
        self.send_response(status)
        self.send_header("Content-Type", ctype)
        self.send_header("Accept-Ranges", "bytes")
        self.send_header("Content-Length", str(length))
        self.send_header("Cache-Control", cache)
        self.send_header("Last-Modified", self.date_time_string(st.st_mtime))
        if status == 206:
            self.send_header("Content-Range", f"bytes {start}-{end}/{size}")
        self.end_headers()
        if self.command == "HEAD":
            return
        try:
            with open(path, "rb") as f:
                f.seek(start)
                left = length
                while left > 0:
                    chunk = f.read(min(262144, left))
                    if not chunk:
                        break
                    self.wfile.write(chunk)
                    left -= len(chunk)
        except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError):
            self.close_connection = True

    def read_body(self):
        n = int(self.headers.get("Content-Length") or 0)
        if n <= 0 or n > 65536:
            return {}
        try:
            return json.loads(self.rfile.read(n) or b"{}")
        except Exception:
            return {}

    def read_raw(self, limit):
        n = int(self.headers.get("Content-Length") or 0)
        if n <= 0 or n > limit:
            return None
        return self.rfile.read(n)

    # --- routing
    def do_HEAD(self):
        self.do_GET()

    def net_gate(self, p):
        """Apply the network access policy (netpolicy.py). True when the request was refused."""
        surface = "kid" if self.portal == "kid" else ("ops" if p.startswith("/ops/") else "parent")
        ok, why, _ = netpolicy.allowed(surface, netpolicy.real_ip(self.client_address[0], self.headers.get("X-Forwarded-For")))
        if ok:
            return False
        if surface == "ops" or p.startswith(("/api/", "/admin/api/")):
            self.send_error_json(403, why)
            return True
        page = ("<!doctype html><meta charset=utf-8><meta name=viewport content='width=device-width,initial-scale=1'>"
                "<title>Not available</title><body style='font:16px system-ui;margin:12vh 24px;text-align:center'>"
                "<h2>Not available here</h2><p>%s</p></body>" % why).encode("utf-8")
        self.send_response(403)
        self.send_header("Content-Type", "text/html; charset=utf-8")
        self.send_header("Content-Length", str(len(page)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(page)
        return True

    def do_GET(self):
        u = urlparse(self.path)
        p = unquote(u.path)
        q = parse_qs(u.query)
        if self.net_gate(p):
            return
        try:
            parent = self.portal == "parent"
            pool = CATALOG["all"] if parent else CATALOG["videos"]
            if parent:
                if p.startswith("/admin/api/"):
                    return admin.handle_admin(self, "GET", p, q, {})
                if p.startswith("/ops/v1/"):
                    return admin.handle_ops(self, "GET", p, q, {})
                if p == "/":
                    self.send_response(302)
                    self.send_header("Location", "/parent/")
                    self.send_header("Content-Length", "0")
                    self.end_headers()
                    return
                if p == "/parent" or p.startswith("/parent/"):
                    return self.parent_static(p)
                if p.startswith("/api/"):
                    return self.send_error_json(404, "not on this port")
            elif p.startswith(("/admin", "/ops", "/parent")):
                return self.send_error_json(404, "not found")
            if p == "/api/status" and not parent:
                return self.send_json(admin.status_cached())
            if p.startswith("/api/"):
                return self.api_get(p, q)
            if parent and p.startswith(("/media/", "/thumb/", "/sub/")):
                with admin.conn() as _c:
                    if not admin.session_ok(self, _c):
                        return self.send_error_json(401, "login required")
            if p.startswith("/media/"):
                v = pool.get(p[7:])
                if v and not parent:
                    st = admin.status_cached()
                    if st["locked"] or (st["shortsLocked"] and v["short"]):
                        return self.send_error_json(403, "locked")
                return self.send_file(v["path"], "public, max-age=86400") if v else self.send_error_json(404, "no video")
            if p.startswith("/thumb/"):
                v = pool.get(p[7:])
                if v and v["thumb_path"]:
                    return self.send_file(v["thumb_path"])
                return self.send_error_json(404, "no thumb")
            if p.startswith("/avatar/") or p.startswith("/banner/"):
                kind = "avatar" if p.startswith("/avatar/") else "banner"
                ch = channel_by_key(p.split("/", 2)[2])
                if ch and ch[kind]:
                    return self.send_file(ch[kind])
                return self.send_error_json(404, "no image")
            if p == "/profile-avatar":
                prof = load_profile()
                if prof["avatarType"] and os.path.isfile(AVATAR_PATH):
                    return self.send_file(AVATAR_PATH, "no-cache", prof["avatarType"])
                return self.send_error_json(404, "no avatar")
            if p.startswith("/sub/"):
                _, _, vid, idx = p.split("/", 3)
                v = pool.get(vid)
                if v and idx.isdigit() and int(idx) < len(v["subs"]):
                    return self.send_file(v["subs"][int(idx)])
                return self.send_error_json(404, "no subtitle")
            if parent:
                return self.send_error_json(404, "not found")
            return self.static(p)
        except Exception as e:
            log("GET error", self.path, repr(e))
            try:
                self.send_error_json(500, "server error")
            except Exception:
                pass

    def do_POST(self):
        u = urlparse(self.path)
        p = unquote(u.path)
        if self.net_gate(p):
            return
        try:
            parent = self.portal == "parent"
            if parent:
                if p == "/admin/api/profile/avatar":          # raw image body, needs a parent session
                    with admin.conn() as c:
                        ok = admin.session_ok(self, c) and bool(self.headers.get("X-SW"))
                    if not ok:
                        return self.send_error_json(401, "login required")
                    return self.profile_post("/api/profile/avatar", {})
                if p.startswith("/admin/api/"):
                    return admin.handle_admin(self, "POST", p, parse_qs(u.query), self.read_body())
                if p.startswith("/ops/v1/"):
                    return admin.handle_ops(self, "POST", p, parse_qs(u.query), self.read_body())
                return self.send_error_json(404, "not on this port")
            if p.startswith(("/admin", "/ops", "/parent")):
                return self.send_error_json(404, "not found")
            if p == "/api/watch-time":
                b = self.read_body()
                return self.send_json(admin.add_watch_time(str(b.get("id", "")), b.get("seconds", 0)))
            # The avatar upload is a raw image body that its handler reads itself.
            return self.api_post(p, {} if p == "/api/profile/avatar" else self.read_body())
        except Exception as e:
            log("POST error", self.path, repr(e))
            self.send_error_json(500, "server error")

    def parent_static(self, p):
        rel = p[len("/parent"):].lstrip("/") or "index.html"
        full = os.path.normpath(os.path.join(PARENT_STATIC, rel))
        if not full.startswith(PARENT_STATIC) or not os.path.isfile(full):
            return self.send_error_json(404, "not found")
        self.send_file(full, "no-cache")

    def static(self, p):
        rel = p.lstrip("/") or "index.html"
        full = os.path.normpath(os.path.join(STATIC, rel))
        if not full.startswith(STATIC) or not os.path.isfile(full):
            full = os.path.join(STATIC, "index.html")  # SPA fallback
        self.send_file(full, "no-cache")

    # --- API
    def api_get(self, p, q):
        vids = CATALOG["videos"]
        with STATE_LOCK:
            db = state_db()
            try:
                subs = {r["channel"] for r in db.execute("select channel from subs")}
                return self._api_get(p, q, db, subs)
            finally:
                db.close()

    def _api_get(self, p, q, db, subs):
        vids = CATALOG["videos"]
        subbed_keys = {chan_key(c) for c in subs}

        if p == "/api/profile":
            return self.send_json(profile_json())

        if p == "/api/home":
            order = load_settings().get("allDefaultOrder", "shuffle")
            seed = (q.get("seed") or ["0"])[0]
            longs = sorted((v for v in vids.values() if not v["short"]), key=lambda v: v["uploaded"], reverse=True)
            shorts = sorted((v for v in vids.values() if v["short"]), key=lambda v: v["uploaded"], reverse=True)
            if order == "reverse":
                longs.reverse(); shorts.reverse()
            elif order not in ("static",):
                # Shuffled, stable for a given seed (the browser keeps one per session), then spread channels
                # out so one channel's batch of uploads doesn't fill the top rows.
                mix = lambda v: hashlib.md5((seed + v["id"]).encode()).hexdigest()
                longs.sort(key=mix); shorts.sort(key=mix)
                spread, rest = [], longs
                while rest:
                    i = next((k for k, v in enumerate(rest[:12]) if not spread or v["channel"] != spread[-1]["channel"]), 0)
                    spread.append(rest.pop(i))
                longs = spread
            return self.send_json({
                "videos": [video_card(v) for v in longs],
                "shorts": [video_card(v) for v in shorts[:20]],
                "channels": [channel_json(c, chan_key(c["name"]) in subbed_keys) for c in CATALOG["channels"].values()],
            })

        if p == "/api/video":
            v = vids.get((q.get("id") or [""])[0])
            if not v:
                return self.send_error_json(404, "no video")
            ch = CATALOG["channels"][v["channel"]]
            like = db.execute("select value from likes where video_id=?", (v["id"],)).fetchone()
            hist = db.execute("select pos from history where video_id=?", (v["id"],)).fetchone()
            saved = [r["playlist_id"] for r in db.execute("select playlist_id from playlist_items where video_id=?", (v["id"],))]
            out = video_card(v)
            out.update({
                "description": v["description"],
                "likes": v["likes"],
                "tags": v["tags"][:20],
                "chapters": v["chapters"],
                "width": v["width"], "height": v["height"],
                "subtitles": [{"idx": i, "label": "English" if i == 0 else f"Track {i+1}"} for i in range(len(v["subs"]))],
                "channelInfo": channel_json(ch, v["channel"] in subs),
                "liked": like["value"] if like else 0,
                "position": hist["pos"] if hist else 0,
                "savedIn": saved,
            })
            return self.send_json(out)

        if p == "/api/related":
            v = vids.get((q.get("id") or [""])[0])
            if not v:
                return self.send_error_json(404, "no video")
            return self.send_json({"videos": [video_card(x) for x in related_for(v)]})

        if p == "/api/search":
            term = (q.get("q") or [""])[0].strip().lower()
            words = [w for w in re.split(r"\s+", term) if w]
            res = []
            if words:
                for v in vids.values():
                    ch = CATALOG["channels"][v["channel"]]
                    hay = " ".join([v["title"], ch["display"] or "", " ".join(v["tags"])]).lower()
                    if all(w in hay for w in words):
                        res.append(v)
            res.sort(key=lambda v: v["uploaded"], reverse=True)
            return self.send_json({"videos": [video_card(v) for v in res[:200]]})

        if p == "/api/shorts":
            cfg = load_settings()
            start = (q.get("start") or [""])[0]
            ckey = (q.get("c") or [""])[0]
            seed = (q.get("seed") or ["0"])[0]
            items = [v for v in vids.values() if v["short"]]
            order = cfg.get("allDefaultOrder", "shuffle")
            if ckey:
                items = [v for v in items if chan_key(v["channel"]) == ckey]
                items.sort(key=lambda v: v["uploaded"], reverse=True)
            elif order == "reverse":
                items.sort(key=lambda v: v["uploaded"])
            elif order == "static":
                items.sort(key=lambda v: v["uploaded"], reverse=True)
            else:  # shuffle, stable for a given seed so scrolling back is predictable
                items.sort(key=lambda v: hashlib.md5((seed + v["id"]).encode()).hexdigest())
            idx = next((i for i, v in enumerate(items) if v["id"] == start), -1)
            if idx > 0 and not ckey and order not in ("reverse", "static"):
                items.insert(0, items.pop(idx))
                idx = 0
            likes = {r["video_id"]: r["value"] for r in db.execute("select video_id, value from likes")}
            out = []
            for v in items:
                c = video_card(v)
                c.update({"likes": v["likes"], "liked": likes.get(v["id"], 0),
                          "subscribed": v["channel"] in subs, "width": v["width"], "height": v["height"]})
                out.append(c)
            return self.send_json({
                "items": out,
                "startIndex": max(idx, 0),
                "settings": {"loop": cfg.get("loopFeed", True), "autoAdvance": bool(cfg.get("autoAdvance", False)),
                             "startMuted": bool(cfg.get("startMuted", False))},
            })

        if p == "/api/music":
            ckey = (q.get("c") or [""])[0]
            mus = [v for v in vids.values() if v["music"]]
            counts = {}
            for v in mus:
                counts[v["channel"]] = counts.get(v["channel"], 0) + 1
            chans = sorted(({"key": chan_key(n), "name": CATALOG["channels"][n]["display"] or n, "count": c}
                            for n, c in counts.items()), key=lambda c: -c["count"])
            if ckey:
                mus = [v for v in mus if chan_key(v["channel"]) == ckey]
            mus.sort(key=lambda v: v["uploaded"], reverse=True)
            return self.send_json({
                "videos": [video_card(v) for v in mus if not v["short"]],
                "shorts": [video_card(v) for v in mus if v["short"]],
                "channels": chans,
            })

        if p == "/api/queue":
            lst = (q.get("list") or [""])[0]
            cur = (q.get("v") or [""])[0]
            seed = (q.get("seed") or ["0"])[0]
            shuffle = (q.get("shuffle") or ["0"])[0] == "1"
            title, items = "Queue", []
            if lst == "music" or lst.startswith("music:"):
                title = "Music"
                items = [v for v in vids.values() if v["music"] and not v["short"]]
                if lst != "music":
                    items = [v for v in items if chan_key(v["channel"]) == lst[6:]]
                items.sort(key=lambda v: v["uploaded"], reverse=True)
            elif lst == "liked":
                title = "Liked videos"
                ids = [r["video_id"] for r in db.execute("select video_id from likes where value=1")]
                items = [vids[i] for i in ids if i in vids and not vids[i]["short"]]
            else:
                pl = db.execute("select id, name from playlists where builtin=? or id=?",
                                (lst, int(lst) if lst.isdigit() else -1)).fetchone()
                if not pl:
                    return self.send_error_json(404, "no such list")
                title = pl["name"]
                ids = [r["video_id"] for r in db.execute("select video_id from playlist_items where playlist_id=? order by at desc", (pl["id"],))]
                items = [vids[i] for i in ids if i in vids and not vids[i]["short"]]
            if shuffle:
                items.sort(key=lambda v: hashlib.md5((seed + v["id"]).encode()).hexdigest())
                k = next((i for i, v in enumerate(items) if v["id"] == cur), -1)
                if k > 0:
                    items.insert(0, items.pop(k))
            idx = next((i for i, v in enumerate(items) if v["id"] == cur), -1)
            return self.send_json({"title": title, "items": [video_card(v) for v in items], "index": idx})

        if p == "/api/saved-shorts":
            ids = [r["video_id"] for r in db.execute("select video_id from playlist_items group by video_id order by max(at) desc")]
            return self.send_json({"videos": [video_card(vids[i]) for i in ids if i in vids and vids[i]["short"]]})

        if p == "/api/library":
            # One row per list on the You page: title, how many videos, and the first (newest) video for its thumbnail.
            def row(key, title, ids, href, short=False):
                ids = [i for i in ids if i in vids]
                return {"key": key, "title": title, "count": len(ids), "thumb": ids[0] if ids else None, "href": href, "short": short}
            saved = [r["video_id"] for r in db.execute("select video_id from playlist_items group by video_id order by max(at) desc")]
            liked = [r["video_id"] for r in db.execute("select video_id from likes where value=1 order by rowid desc")]
            rows = [
                row("saved-shorts", "Saved Shorts", [i for i in saved if i in vids and vids[i]["short"]], "/feed/saved-shorts", True),
                row("liked", "Liked videos", liked, "/feed/liked"),
            ]
            for r in db.execute("select id, name, builtin from playlists order by (builtin = 'watch_later') desc, (builtin is null), id"):
                ids = [x["video_id"] for x in db.execute("select video_id from playlist_items where playlist_id=? order by at desc", (r["id"],))]
                rows.append(row("pl-%d" % r["id"], r["name"], ids, "/playlist?list=%s" % (r["builtin"] or r["id"])))
            # Order: Saved Shorts, Liked videos, Watch later, then everything else (Favorites, the child's own playlists).
            return self.send_json({"rows": rows})

        if p == "/api/channels":
            return self.send_json({"channels": [channel_json(c, chan_key(c["name"]) in subbed_keys)
                                                for c in sorted(CATALOG["channels"].values(), key=lambda c: (c["display"] or c["name"]).lower())]})

        if p == "/api/channel":
            ch = channel_by_key((q.get("key") or [""])[0])
            if not ch:
                return self.send_error_json(404, "no channel")
            mine = sorted((v for v in vids.values() if v["channel"] == ch["name"]), key=lambda v: v["uploaded"], reverse=True)
            return self.send_json({
                "channel": channel_json(ch, ch["name"] in subs),
                "videos": [video_card(v) for v in mine if not v["short"]],
                "shorts": [video_card(v) for v in mine if v["short"]],
            })

        if p == "/api/subscriptions":
            seen = {r["channel"]: r["at"] for r in db.execute("select channel, at from sub_seen")}
            subat = {r["channel"]: r["at"] for r in db.execute("select channel, at from subs")}
            prefs = {r["channel"]: r["notif"] for r in db.execute("select channel, notif from sub_prefs")}
            watched = {r["video_id"] for r in db.execute("select video_id from history")}
            chans = []
            for name in subs:
                ch = CATALOG["channels"].get(name)
                if not ch:
                    continue
                mine = [v for v in vids.values() if v["channel"] == name]
                since = seen.get(name, subat.get(name, 0))
                chans.append({**channel_json(ch, True), "new": any(v["added"] > since for v in mine),
                              "latest": max((v["uploaded"] for v in mine), default=0),
                              "notif": prefs.get(name, "personalized")})
            feed = sorted((v for v in vids.values() if v["channel"] in subs and not v["short"]),
                          key=lambda v: v["uploaded"], reverse=True)
            relevant = [v for v in feed if v["id"] not in watched][:12]
            rel_ids = {v["id"] for v in relevant}
            return self.send_json({"channels": chans, "relevant": [video_card(v) for v in relevant],
                                   "videos": [video_card(v) for v in feed if v["id"] not in rel_ids]})

        if p == "/api/playlists":
            vid = (q.get("video") or [""])[0]
            out = []
            for r in db.execute("select id, name, builtin from playlists order by (builtin is null), id"):
                n = db.execute("select count(*) from playlist_items where playlist_id=?", (r["id"],)).fetchone()[0]
                has = bool(vid and db.execute("select 1 from playlist_items where playlist_id=? and video_id=?", (r["id"], vid)).fetchone())
                out.append({"id": r["id"], "name": r["name"], "builtin": r["builtin"], "count": n, "has": has})
            return self.send_json({"playlists": out})

        if p == "/api/playlist":
            pid = int((q.get("id") or ["0"])[0] or 0)
            pl = db.execute("select id, name from playlists where id=?", (pid,)).fetchone()
            if not pl:
                return self.send_error_json(404, "no playlist")
            ids = [r["video_id"] for r in db.execute("select video_id from playlist_items where playlist_id=? order by at desc", (pid,))]
            return self.send_json({"id": pl["id"], "name": pl["name"], "videos": [video_card(vids[i]) for i in ids if i in vids]})

        if p == "/api/liked":
            ids = [r["video_id"] for r in db.execute("select video_id from likes where value=1 order by rowid desc")]
            return self.send_json({"videos": [video_card(vids[i]) for i in ids if i in vids]})

        if p == "/api/history":
            ids = [r["video_id"] for r in db.execute("select video_id from history order by at desc limit 200")]
            return self.send_json({"videos": [video_card(vids[i]) for i in ids if i in vids]})

        return self.send_error_json(404, "unknown endpoint")

    def api_post(self, p, body):
        if p.startswith("/api/profile"):
            return self.profile_post(p, body)
        with STATE_LOCK:
            db = state_db()
            try:
                now = int(time.time())
                if p == "/api/like":
                    vid, val = body.get("id"), int(body.get("value", 0))
                    if vid not in CATALOG["videos"] or val not in (-1, 0, 1):
                        return self.send_error_json(400, "bad request")
                    if val == 0:
                        db.execute("delete from likes where video_id=?", (vid,))
                    else:
                        db.execute("insert or replace into likes values(?,?)", (vid, val))
                elif p == "/api/subscribe":
                    ch = channel_by_key(body.get("key", ""))
                    if not ch:
                        return self.send_error_json(400, "bad request")
                    if body.get("value"):
                        db.execute("insert or ignore into subs values(?,?)", (ch["name"], now))
                        db.execute("insert or replace into sub_seen values(?,?)", (ch["name"], now))
                    else:
                        db.execute("delete from subs where channel=?", (ch["name"],))
                        db.execute("delete from sub_prefs where channel=?", (ch["name"],))
                        db.execute("delete from sub_seen where channel=?", (ch["name"],))
                elif p == "/api/playlist/save":
                    vid, pid = body.get("video"), int(body.get("playlist", 0))
                    if vid not in CATALOG["videos"] or not db.execute("select 1 from playlists where id=?", (pid,)).fetchone():
                        return self.send_error_json(400, "bad request")
                    if body.get("value"):
                        db.execute("insert or ignore into playlist_items values(?,?,?)", (pid, vid, now))
                    else:
                        db.execute("delete from playlist_items where playlist_id=? and video_id=?", (pid, vid))
                elif p == "/api/playlist/create":
                    name = str(body.get("name", "")).strip()[:100]
                    if not name:
                        return self.send_error_json(400, "bad request")
                    cur = db.execute("insert into playlists(name) values(?)", (name,))
                    db.commit()
                    return self.send_json({"id": cur.lastrowid, "name": name})
                elif p == "/api/seen":
                    ch = channel_by_key(body.get("key", ""))
                    if not ch:
                        return self.send_error_json(400, "bad request")
                    if db.execute("select 1 from subs where channel=?", (ch["name"],)).fetchone():
                        db.execute("insert or replace into sub_seen values(?,?)", (ch["name"], now))
                elif p == "/api/sub-pref":
                    ch = channel_by_key(body.get("key", ""))
                    val = body.get("value")
                    if not ch or val not in ("all", "personalized", "none"):
                        return self.send_error_json(400, "bad request")
                    db.execute("insert or replace into sub_prefs values(?,?)", (ch["name"], val))
                elif p == "/api/progress":
                    vid = body.get("id")
                    if vid not in CATALOG["videos"]:
                        return self.send_error_json(400, "bad request")
                    db.execute("insert or replace into history values(?,?,?)", (vid, float(body.get("pos", 0)), now))
                else:
                    return self.send_error_json(404, "unknown endpoint")
                db.commit()
                return self.send_json({"ok": True})
            finally:
                db.close()


def _profile_post(self, p, body):
    with STATE_LOCK:
        prof = load_profile()
        if self.portal == "kid" and not prof["kidCanEdit"]:
            return self.send_error_json(403, "profile editing is turned off")
        if p == "/api/profile/avatar":
            data = self.read_raw(AVATAR_MAX)
            ctype = sniff_image(data) if data else None
            if not ctype:
                return self.send_error_json(400, "unsupported or too-large image")
            os.makedirs(DATA, exist_ok=True)
            with open(AVATAR_PATH, "wb") as f:
                f.write(data)
            prof["avatarType"] = ctype
        elif p == "/api/profile/avatar/clear":
            prof["avatarType"] = None
            try:
                os.remove(AVATAR_PATH)
            except OSError:
                pass
        elif p == "/api/profile":
            if "name" in body:
                prof["name"] = re.sub(r"\s+", " ", str(body["name"])).strip()[:40]
            if "kidCanEdit" in body:
                prof["kidCanEdit"] = bool(body["kidCanEdit"])
        else:
            return self.send_error_json(404, "unknown endpoint")
        prof["version"] = int(time.time())
        save_profile(prof)
    return self.send_json(profile_json())


Handler.profile_post = _profile_post


class ParentHandler(Handler):
    portal = "parent"


def main():
    admin.S = sys.modules[__name__]
    mimetypes.add_type("text/vtt", ".vtt")
    mimetypes.add_type("application/manifest+json", ".webmanifest")
    state_db().close()
    threading.Thread(target=reindex_loop, daemon=True).start()
    admin.ensure_setup_code()
    psrv = ThreadingHTTPServer(("0.0.0.0", PARENT_PORT), ParentHandler)
    psrv.daemon_threads = True
    threading.Thread(target=psrv.serve_forever, daemon=True).start()
    srv = ThreadingHTTPServer(("0.0.0.0", PORT), Handler)
    srv.daemon_threads = True
    log(f"Stillwater web listening on :{PORT} (kid) and :{PARENT_PORT} (parent)")
    srv.serve_forever()


if __name__ == "__main__":
    sys.exit(main())
