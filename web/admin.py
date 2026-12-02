"""Parent/admin side of Stillwater.

Runs inside the same process as the kid app but is only reachable on the parent port
(default 8082). Contains:

  * PIN login (PBKDF2) with a one-time setup code, sessions, brute-force back-off
  * screen-time limits, quiet hours, "lock now", extra time
  * watch-time accounting and the activity report
  * content rules: blocked words, review-before-visible channels, hide/approve/delete
  * proposals inbox + the bearer-token ops API that Hermes (or any agent) uses

Anything that changes PinchFlat itself goes through the internal control-api service, which
already knows how to drive PinchFlat's web forms. This module never writes PinchFlat's files.
"""
import hashlib
import hmac
import netpolicy
import json
import os
import re
import secrets
import shutil
import sqlite3
import time
import urllib.error
import urllib.request
from datetime import datetime, timedelta

from contextlib import contextmanager

S = None  # the running server module, injected by server.py (avoids a second import of it)

CONTROL_API = os.environ.get("CONTROL_API_URL", "http://control-api:6066")
PINCHFLAT_URL = os.environ.get("PINCHFLAT_URL", "http://pinchflat:8945")
SESSION_DAYS = 14
PIN_ITERATIONS = 200_000

DEFAULT_CFG = {
    "limits": {
        "enabled": False,
        "weekdayMinutes": 90,
        "weekendMinutes": 120,
        "shortsMinutes": None,           # None = Shorts share the overall limit
        "quiet": {"enabled": False, "start": "20:00", "end": "07:00"},
    },
    "rules": {"blockedWords": [], "reviewChannels": [], "approved": []},
}


def log(*a):
    S.log(*a)


@contextmanager
def conn():
    c = S.state_db()
    try:
        yield c
    finally:
        c.close()


# ------------------------------------------------------------------ storage
def kv_get(c, key, default=None):
    r = c.execute("select value from kv where key=?", (key,)).fetchone()
    if not r:
        return default
    try:
        return json.loads(r["value"])
    except Exception:
        return default


def kv_set(c, key, value):
    c.execute("insert or replace into kv(key, value) values(?,?)", (key, json.dumps(value)))
    c.commit()


def _merge(base, over):
    out = json.loads(json.dumps(base))
    for k, v in (over or {}).items():
        if isinstance(v, dict) and isinstance(out.get(k), dict):
            out[k] = _merge(out[k], v)
        else:
            out[k] = v
    return out


def get_cfg(c):
    return _merge(DEFAULT_CFG, kv_get(c, "parent_cfg", {}))


def save_cfg(c, cfg):
    kv_set(c, "parent_cfg", cfg)


def load_rules():
    """Used by the catalog builder on every reindex."""
    with conn() as c:
        r = get_cfg(c)["rules"]
    words = [w.strip() for w in r["blockedWords"] if w.strip()]
    rx = None
    if words:
        rx = re.compile("|".join(r"(?<![A-Za-z0-9])" + re.escape(w) + r"(?![A-Za-z0-9])" for w in words), re.I)
    return {"blocked": rx, "review": set(r["reviewChannels"]), "approved": set(r["approved"])}


# --------------------------------------------------------------------- time
def now_local():
    return datetime.now()


def today_str():
    return now_local().strftime("%Y-%m-%d")


def parse_hm(s, default):
    try:
        h, m = str(s).split(":")
        h, m = int(h), int(m)
        if 0 <= h < 24 and 0 <= m < 60:
            return h * 60 + m
    except Exception:
        pass
    return default


def watched_today(c):
    r = c.execute("select coalesce(sum(seconds),0) t, coalesce(sum(case when short=1 then seconds end),0) s "
                  "from watch_time where day=?", (today_str(),)).fetchone()
    return r["t"], r["s"]


def get_status(c):
    """What the kid app is allowed to do right now."""
    cfg = get_cfg(c)["limits"]
    now = now_local()
    total, shorts = watched_today(c)
    used_min = int(total // 60)
    extra = c.execute("select extra from limit_extra where day=?", (today_str(),)).fetchone()
    extra = extra["extra"] if extra else 0
    weekend = now.weekday() >= 5
    base = cfg["weekendMinutes"] if weekend else cfg["weekdayMinutes"]
    limit = (base or 0) + extra
    st = {"locked": False, "reason": None, "message": "", "shortsLocked": False,
          "usedMinutes": used_min, "limitMinutes": limit if cfg["enabled"] else None,
          "minutesLeft": None, "extraMinutes": extra, "quietUntil": None}
    if kv_get(c, "lock_now", False):
        st.update(locked=True, reason="parent", message="Taking a break for now. Ask a grown-up when it's time to watch again.")
        return st
    q = cfg["quiet"]
    if q.get("enabled"):
        a, b = parse_hm(q.get("start"), 20 * 60), parse_hm(q.get("end"), 7 * 60)
        cur = now.hour * 60 + now.minute
        inside = (a <= cur < b) if a < b else (cur >= a or cur < b)
        if inside:
            st.update(locked=True, reason="quiet", message="It's quiet time. See you in the morning!",
                      quietUntil="%02d:%02d" % (b // 60, b % 60))
            return st
    if cfg["enabled"]:
        left = limit * 60 - total
        st["minutesLeft"] = max(0, int(left // 60) + (1 if left % 60 else 0)) if left > 0 else 0
        if left <= 0:
            st.update(locked=True, reason="limit", message="That's all the screen time for today. Great watching!")
            return st
        sm = cfg.get("shortsMinutes")
        if sm is not None and shorts >= sm * 60:
            st["shortsLocked"] = True
    return st


_status_cache = {"t": 0, "v": None}


def status_cached():
    """Cheap enough to call on every media request."""
    if time.time() - _status_cache["t"] < 2 and _status_cache["v"] is not None:
        return _status_cache["v"]
    with conn() as c:
        v = get_status(c)
    _status_cache.update(t=time.time(), v=v)
    return v


def invalidate_status():
    _status_cache["t"] = 0


def add_watch_time(video_id, seconds):
    v = S.CATALOG["videos"].get(video_id)
    if not v:
        return status_cached()
    seconds = max(0.0, min(float(seconds), 60.0))
    with conn() as c:
        c.execute("insert into watch_time(day, video_id, seconds, short) values(?,?,?,?) "
                  "on conflict(day, video_id) do update set seconds = seconds + excluded.seconds",
                  (today_str(), video_id, seconds, 1 if v["short"] else 0))
        c.commit()
        st = get_status(c)
    _status_cache.update(t=time.time(), v=st)
    return st


# --------------------------------------------------------------------- auth
ADMIN_FILE = lambda: os.path.join(S.DATA, "admin.json")
SETUP_FILE = lambda: os.path.join(S.DATA, "admin_setup_code.txt")
_fails = {"n": 0, "until": 0.0}


def _hash_pin(pin, salt, iters=PIN_ITERATIONS):
    return hashlib.pbkdf2_hmac("sha256", pin.encode("utf-8"), salt, iters).hex()


def admin_configured():
    return os.path.isfile(ADMIN_FILE())


def ensure_setup_code():
    """First run: write a one-time code the parent reads from the file/log to claim the app."""
    if admin_configured():
        return
    if not os.path.isfile(SETUP_FILE()):
        os.makedirs(S.DATA, exist_ok=True)
        with open(SETUP_FILE(), "w", encoding="utf-8") as f:
            f.write("%08d\n" % secrets.randbelow(10**8))
    with open(SETUP_FILE(), encoding="utf-8") as f:
        code = f.read().strip()
    log("PARENT SETUP: open the parent app and enter setup code %s (also in data/admin_setup_code.txt)" % code)


def set_pin(pin):
    salt = secrets.token_bytes(16)
    with open(ADMIN_FILE(), "w", encoding="utf-8") as f:
        json.dump({"salt": salt.hex(), "hash": _hash_pin(pin, salt), "iterations": PIN_ITERATIONS}, f)


def check_pin(pin):
    try:
        with open(ADMIN_FILE(), encoding="utf-8") as f:
            a = json.load(f)
        return hmac.compare_digest(_hash_pin(pin, bytes.fromhex(a["salt"]), a.get("iterations", PIN_ITERATIONS)), a["hash"])
    except Exception:
        return False


def new_session(c):
    token = secrets.token_urlsafe(32)
    c.execute("insert into sessions(token_hash, exp) values(?,?)",
              (hashlib.sha256(token.encode()).hexdigest(), int(time.time()) + SESSION_DAYS * 86400))
    c.execute("delete from sessions where exp < ?", (int(time.time()),))
    c.commit()
    return token


def session_ok(handler, c):
    ck = handler.headers.get("Cookie") or ""
    m = re.search(r"(?:^|;\s*)sw_admin=([A-Za-z0-9_\-]+)", ck)
    if not m:
        return False
    r = c.execute("select exp from sessions where token_hash=?", (hashlib.sha256(m.group(1).encode()).hexdigest(),)).fetchone()
    return bool(r and r["exp"] > time.time())


def _cookie(token, max_age):
    return "sw_admin=%s; Path=/; HttpOnly; SameSite=Strict; Max-Age=%d" % (token, max_age)


# ------------------------------------------------------- control-api bridge
def capi(method, path, body=None, timeout=60):
    data = json.dumps(body).encode() if body is not None else None
    req = urllib.request.Request(CONTROL_API + path, data=data, method=method, headers={"Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            raw = r.read()
            return json.loads(raw) if raw else {}
    except urllib.error.HTTPError as e:
        raise RuntimeError("%s %s -> %s %s" % (method, path, e.code, e.read()[:200].decode("utf-8", "replace")))
    except Exception as e:
        raise RuntimeError("control-api unreachable: %s" % e)


def settings_update(fn):
    s = capi("GET", "/api/settings")
    fn(s)
    out = capi("PUT", "/api/settings", s)
    S.request_reindex()
    return out


def music_update(fn):
    path = os.path.join(S.DATA, "music.json")
    try:
        with open(path, encoding="utf-8") as f:
            m = json.load(f)
    except Exception:
        m = {}
    for k in ("channels", "include", "exclude"):
        m.setdefault(k, [])
    fn(m)
    tmp = path + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(m, f, indent=1)
    os.replace(tmp, path)
    S.request_reindex()


def _toggle(lst, item, on):
    if on and item not in lst:
        lst.append(item)
    if not on and item in lst:
        lst.remove(item)


# ---------------------------------------------------------------- reporting
def disk_info():
    try:
        u = shutil.disk_usage(S.DOWNLOADS)
        return {"totalGB": round(u.total / 1e9, 1), "freeGB": round(u.free / 1e9, 1), "freePct": round(100 * u.free / u.total, 1)}
    except Exception:
        return {"totalGB": None, "freeGB": None, "freePct": None}


def pinchflat_reachable():
    try:
        urllib.request.urlopen(PINCHFLAT_URL, timeout=4)
        return True
    except urllib.error.HTTPError:
        return True
    except Exception:
        return False


def card(v):
    return {"id": v["id"], "title": v["title"], "channel": v["channel"], "short": v["short"], "duration": v["duration"],
            "added": v["added"], "uploaded": v["uploaded"], "status": v.get("status", "ok"), "music": v["music"]}


def library_counts():
    allv = S.CATALOG["all"].values()
    out = {"videos": 0, "shorts": 0, "hidden": 0, "pending": 0, "blocked": 0, "disabled": 0}
    for v in allv:
        st = v["status"]
        if st == "ok":
            out["shorts" if v["short"] else "videos"] += 1
        else:
            out[st] += 1
    out["channels"] = len(S.CATALOG["channels"])
    return out


def recent_added(hours=24, limit=200):
    cutoff = time.time() - hours * 3600
    vs = [v for v in S.CATALOG["all"].values() if v["added"] >= cutoff]
    vs.sort(key=lambda v: v["added"], reverse=True)
    return vs[:limit]


def alerts(c, status):
    out = []
    d = disk_info()
    if d["freePct"] is not None and d["freePct"] < 10:
        out.append({"level": "warn", "text": "Disk space is low: %s GB free (%s%%)." % (d["freeGB"], d["freePct"])})
    pend = sum(1 for v in S.CATALOG["all"].values() if v["status"] == "pending")
    if pend:
        out.append({"level": "info", "text": "%d new video%s waiting for your review." % (pend, "" if pend == 1 else "s")})
    props = c.execute("select count(*) n from proposals where status='pending'").fetchone()["n"]
    if props:
        out.append({"level": "info", "text": "%d suggestion%s from Hermes to look at." % (props, "" if props == 1 else "s")})
    if status["locked"]:
        out.append({"level": "info", "text": "Screen time is currently locked (%s)." % status["reason"]})
    if not pinchflat_reachable():
        out.append({"level": "warn", "text": "PinchFlat isn't responding, so no new videos are being downloaded."})
    elif not recent_added(72, 1):
        out.append({"level": "warn", "text": "No new videos have been downloaded in the last 3 days."})
    return out


def overview(c):
    st = get_status(c)
    total, shorts = watched_today(c)
    last = max((v["added"] for v in S.CATALOG["all"].values()), default=0)
    return {
        "status": st, "limits": get_cfg(c)["limits"],
        "today": {"seconds": total, "shortsSeconds": shorts},
        "library": library_counts(), "disk": disk_info(),
        "downloads": {"last24h": len(recent_added(24, 100000)), "lastAt": last},
        "alerts": alerts(c, st), "catalogBuilt": S.CATALOG["built"],
        "profile": S.profile_json(),
    }


def activity(c, days=14):
    days = max(1, min(int(days), 90))
    start = (now_local() - timedelta(days=days - 1)).strftime("%Y-%m-%d")
    rows = c.execute("select day, video_id, seconds, short from watch_time where day>=?", (start,)).fetchall()
    per_day, per_chan, per_vid = {}, {}, {}
    for r in rows:
        d = per_day.setdefault(r["day"], {"day": r["day"], "seconds": 0, "shortsSeconds": 0})
        d["seconds"] += r["seconds"]
        if r["short"]:
            d["shortsSeconds"] += r["seconds"]
        v = S.CATALOG["all"].get(r["video_id"])
        if v:
            per_chan[v["channel"]] = per_chan.get(v["channel"], 0) + r["seconds"]
            per_vid[r["video_id"]] = per_vid.get(r["video_id"], 0) + r["seconds"]
    series = []
    for i in range(days):
        day = (now_local() - timedelta(days=days - 1 - i)).strftime("%Y-%m-%d")
        series.append(per_day.get(day, {"day": day, "seconds": 0, "shortsSeconds": 0}))
    top_ch = sorted(per_chan.items(), key=lambda x: -x[1])[:8]
    top_vid = []
    for vid, secs in sorted(per_vid.items(), key=lambda x: -x[1])[:8]:
        top_vid.append({**card(S.CATALOG["all"][vid]), "seconds": secs})
    recent = []
    for r in c.execute("select video_id, at from history order by at desc limit 40"):
        v = S.CATALOG["all"].get(r["video_id"])
        if v:
            recent.append({**card(v), "at": r["at"]})
    return {"days": series, "topChannels": [{"channel": k, "seconds": s} for k, s in top_ch], "topVideos": top_vid, "recent": recent}


def channels_view(c):
    cfg = get_cfg(c)
    music = S.load_music_cfg()
    ctl = {}
    try:
        for ch in capi("GET", "/api/channels"):
            ctl.setdefault(ch["channel"], []).append(ch)
    except Exception as e:
        log("channels: control-api unavailable:", e)
    settings = S.load_settings()
    disabled = set(settings.get("disabledChannels") or [])
    out = []
    for name, info in sorted(S.CATALOG["all_channels"].items(), key=lambda x: x[0].lower()):
        out.append({
            "name": name, "display": info["display"] or name, "key": S.chan_key(name),
            "videos": info["counts"].get("ok_long", 0), "shorts": info["counts"].get("ok_short", 0),
            "hidden": info["counts"].get("hidden", 0), "pending": info["counts"].get("pending", 0),
            "blocked": info["counts"].get("blocked", 0), "sizeGB": round(info["bytes"] / 1e9, 2),
            "lastAdded": info["lastAdded"], "enabled": name not in disabled,
            "review": name in cfg["rules"]["reviewChannels"], "music": name in music["channels"],
            "sources": ctl.get(name, []),
        })
    return out


def video_list(c, q="", status="", channel="", limit=60, offset=0):
    words = [w for w in re.split(r"\s+", q.strip().lower()) if w]
    vs = []
    for v in S.CATALOG["all"].values():
        if status and v["status"] != status:
            continue
        if channel and v["channel"] != channel:
            continue
        if words:
            hay = (v["title"] + " " + v["channel"] + " " + " ".join(v["tags"])).lower()
            if not all(w in hay for w in words):
                continue
        vs.append(v)
    vs.sort(key=lambda v: v["added"], reverse=True)
    return {"total": len(vs), "videos": [card(v) for v in vs[offset:offset + limit]]}


# --------------------------------------------------------------- video ops
def video_action(c, vid, action):
    v = S.CATALOG["all"].get(vid)
    if not v:
        raise KeyError("no such video")
    if action == "hide":
        settings_update(lambda s: _toggle(s.setdefault("hiddenVideos", []), v["rel"], True))
    elif action == "unhide":
        settings_update(lambda s: _toggle(s.setdefault("hiddenVideos", []), v["rel"], False))
    elif action in ("approve", "unapprove"):
        cfg = get_cfg(c)
        _toggle(cfg["rules"]["approved"], vid, action == "approve")
        save_cfg(c, cfg)
        S.request_reindex()
    elif action in ("music", "notmusic"):
        def f(m):
            _toggle(m["include"], vid, action == "music")
            _toggle(m["exclude"], vid, action == "notmusic")
        music_update(f)
    elif action == "delete":
        capi("POST", "/api/videos/delete-file", {"path": v["rel"]})
        S.request_reindex()
    else:
        raise ValueError("unknown action")
    log("admin: %s %s (%s)" % (action, vid, v["title"][:50]))


def channel_action(c, name, body):
    info = S.CATALOG["all_channels"].get(name)
    if not info:
        raise KeyError("no such channel")
    if "enabled" in body:
        on = bool(body["enabled"])
        settings_update(lambda s: _toggle(s.setdefault("disabledChannels", []), name, not on))
    if "review" in body:
        on = bool(body["review"])
        cfg = get_cfg(c)
        _toggle(cfg["rules"]["reviewChannels"], name, on)
        if on:   # baseline: everything already in the library stays visible; only NEW videos need approval
            for v in S.CATALOG["all"].values():
                if v["channel"] == name and v["id"] not in cfg["rules"]["approved"] and v["status"] in ("ok", "pending"):
                    if v["added"] < time.time() - 5:
                        cfg["rules"]["approved"].append(v["id"])
        save_cfg(c, cfg)
        S.request_reindex()
    if "music" in body:
        music_update(lambda m: _toggle(m["channels"], name, bool(body["music"])))
    log("admin: channel %s %s" % (name, json.dumps(body)))


def approve_channel_pending(c, name):
    cfg = get_cfg(c)
    n = 0
    for v in S.CATALOG["all"].values():
        if v["channel"] == name and v["status"] == "pending":
            cfg["rules"]["approved"].append(v["id"])
            n += 1
    save_cfg(c, cfg)
    S.request_reindex()
    return n


# --------------------------------------------------------------- proposals
PROPOSAL_KINDS = ("hide_video", "review_channel", "disable_channel", "tag_music", "untag_music",
                  "prune_candidate", "suggest_channel", "note")


def add_proposal(c, kind, target, payload, reason, source):
    if kind not in PROPOSAL_KINDS:
        raise ValueError("kind must be one of: " + ", ".join(PROPOSAL_KINDS))
    target, reason = str(target or "")[:300], str(reason or "")[:1000]
    dup = c.execute("select id from proposals where kind=? and target=? and status='pending'", (kind, target)).fetchone()
    if dup:
        return dup["id"], False
    cur = c.execute("insert into proposals(kind,target,payload,reason,status,source,created) values(?,?,?,?,?,?,?)",
                    (kind, target, json.dumps(payload or {}), reason, "pending", source, int(time.time())))
    c.commit()
    return cur.lastrowid, True


def proposal_json(r):
    d = dict(r)
    try:
        d["payload"] = json.loads(d["payload"] or "{}")
    except Exception:
        d["payload"] = {}
    v = S.CATALOG["all"].get(d["target"])
    if v:
        d["video"] = card(v)
    return d


def apply_proposal(c, p):
    kind, target = p["kind"], p["target"]
    if kind == "hide_video":
        video_action(c, target, "hide")
    elif kind == "review_channel":
        channel_action(c, target, {"review": True})
    elif kind == "disable_channel":
        channel_action(c, target, {"enabled": False})
    elif kind == "tag_music":
        if target in S.CATALOG["all"]:
            video_action(c, target, "music")
        else:
            channel_action(c, target, {"music": True})
    elif kind == "untag_music":
        if target in S.CATALOG["all"]:
            video_action(c, target, "notmusic")
        else:
            channel_action(c, target, {"music": False})
    elif kind == "prune_candidate":
        video_action(c, target, "delete")
    # suggest_channel / note: nothing to execute; approving just acknowledges it


def decide_proposal(c, pid, decision):
    r = c.execute("select * from proposals where id=?", (pid,)).fetchone()
    if not r or r["status"] != "pending":
        raise KeyError("proposal not found or already decided")
    status, err = "rejected", ""
    if decision == "approve":
        try:
            apply_proposal(c, dict(r))
            status = "applied"
        except Exception as e:
            status, err = "failed", str(e)[:300]
    c.execute("update proposals set status=?, decided=?, error=? where id=?", (status, int(time.time()), err, pid))
    c.commit()
    return status, err


# ---------------------------------------------------------------------- ops
def ops_token(create=True):
    path = os.path.join(S.DATA, "ops_token")
    try:
        with open(path, encoding="utf-8") as f:
            t = f.read().strip()
            if t:
                return t
    except OSError:
        pass
    if not create:
        return None
    return rotate_ops_token()


def rotate_ops_token():
    t = secrets.token_hex(24)
    os.makedirs(S.DATA, exist_ok=True)
    with open(os.path.join(S.DATA, "ops_token"), "w", encoding="utf-8") as f:
        f.write(t + "\n")
    return t


def ops_authed(handler):
    h = handler.headers.get("Authorization") or ""
    if not h.startswith("Bearer "):
        return False
    tok = ops_token(create=False)
    return bool(tok) and hmac.compare_digest(h[7:].strip(), tok)


def health(c):
    d = disk_info()
    checks = []
    checks.append({"name": "pinchflat_reachable", "ok": pinchflat_reachable()})
    try:
        capi("GET", "/api/settings", timeout=8)
        checks.append({"name": "control_api_reachable", "ok": True})
    except Exception as e:
        checks.append({"name": "control_api_reachable", "ok": False, "detail": str(e)[:120]})
    checks.append({"name": "disk_free_over_10pct", "ok": (d["freePct"] or 0) >= 10, "detail": "%s%% free" % d["freePct"]})
    age = time.time() - S.CATALOG["built"]
    checks.append({"name": "catalog_fresh", "ok": age < 3600, "detail": "built %d s ago" % age})
    n24 = len(recent_added(24, 100000))
    checks.append({"name": "downloads_last_24h", "ok": n24 > 0, "detail": "%d new videos" % n24})
    stale = []
    for name, info in S.CATALOG["all_channels"].items():
        if info["lastAdded"] and time.time() - info["lastAdded"] > 30 * 86400:
            stale.append(name)
    return {"ok": all(x["ok"] for x in checks if x["name"] != "downloads_last_24h"), "checks": checks,
            "disk": d, "staleChannels": stale}


def ops_summary(c):
    o = overview(c)
    return {"library": o["library"], "disk": o["disk"], "downloads": o["downloads"],
            "today": o["today"], "limits": o["status"], "pendingReview": o["library"]["pending"],
            "pendingProposals": c.execute("select count(*) n from proposals where status='pending'").fetchone()["n"]}


def review_items(limit=100):
    """Videos a reviewer (parent or Hermes) should look at: waiting for approval, newest first."""
    vs = [v for v in S.CATALOG["all"].values() if v["status"] == "pending"]
    vs.sort(key=lambda v: v["added"], reverse=True)
    out = []
    for v in vs[:limit]:
        out.append({**card(v), "description": (v["description"] or "")[:600], "tags": v["tags"][:15],
                    "categories": v["categories"], "views": v["views"]})
    return out


# ------------------------------------------------------------------- router
def _int(q, key, default):
    try:
        return int((q.get(key) or [default])[0])
    except Exception:
        return default


def handle_admin(h, method, path, q, body):
    """Dispatch /admin/api/* for the parent portal."""
    with conn() as c:
        try:
            return _admin(h, c, method, path, q, body)
        except KeyError as e:
            return h.send_json({"error": str(e).strip("'")}, 404)
        except ValueError as e:
            return h.send_json({"error": str(e)}, 400)
        except RuntimeError as e:
            return h.send_json({"error": str(e)}, 502)


def _admin(h, c, method, path, q, body):
    ip = netpolicy.real_ip(h.client_address[0], h.headers.get("X-Forwarded-For"))
    # ---- public: auth
    if path == "/admin/api/auth/status":
        return h.send_json({"setup": not admin_configured(), "authed": session_ok(h, c)})
    if path == "/admin/api/auth/setup" and method == "POST":
        if admin_configured():
            return h.send_json({"error": "already set up"}, 409)
        code = str(body.get("code", "")).strip()
        try:
            expected = open(SETUP_FILE(), encoding="utf-8").read().strip()
        except OSError:
            expected = None
        if not expected or not hmac.compare_digest(code, expected):
            return h.send_json({"error": "That setup code isn't right."}, 403)
        pin = str(body.get("pin", ""))
        if len(pin) < 4:
            return h.send_json({"error": "Use a PIN of at least 4 characters."}, 400)
        set_pin(pin)
        try:
            os.remove(SETUP_FILE())
        except OSError:
            pass
        tok = new_session(c)
        return h.send_json({"ok": True}, 200, {"Set-Cookie": _cookie(tok, SESSION_DAYS * 86400)})
    if path == "/admin/api/auth/login" and method == "POST":
        if time.time() < _fails["until"]:
            return h.send_json({"error": "Too many tries. Wait %d seconds." % int(_fails["until"] - time.time())}, 429)
        if admin_configured() and check_pin(str(body.get("pin", ""))):
            _fails.update(n=0, until=0.0)
            tok = new_session(c)
            return h.send_json({"ok": True}, 200, {"Set-Cookie": _cookie(tok, SESSION_DAYS * 86400)})
        _fails["n"] += 1
        if _fails["n"] >= 5:
            _fails["until"] = time.time() + min(900, 15 * 2 ** (_fails["n"] - 5))
        log("admin: failed login from", ip)
        return h.send_json({"error": "Wrong PIN."}, 401)
    if not session_ok(h, c):
        return h.send_json({"error": "login required"}, 401)
    if method == "POST" and not h.headers.get("X-SW"):
        return h.send_json({"error": "missing X-SW header"}, 400)

    # ---- authed
    if path == "/admin/api/auth/logout" and method == "POST":
        return h.send_json({"ok": True}, 200, {"Set-Cookie": _cookie("", 0)})
    if path == "/admin/api/auth/change-pin" and method == "POST":
        if not check_pin(str(body.get("pin", ""))):
            return h.send_json({"error": "Current PIN is wrong."}, 403)
        if len(str(body.get("newPin", ""))) < 4:
            return h.send_json({"error": "Use a PIN of at least 4 characters."}, 400)
        set_pin(str(body["newPin"]))
        c.execute("delete from sessions"); c.commit()
        tok = new_session(c)
        return h.send_json({"ok": True}, 200, {"Set-Cookie": _cookie(tok, SESSION_DAYS * 86400)})

    if path == "/admin/api/overview":
        return h.send_json(overview(c))
    if path == "/admin/api/activity":
        return h.send_json(activity(c, _int(q, "days", 14)))
    if path == "/admin/api/config":
        if method == "POST":
            cfg = get_cfg(c)
            lim = body.get("limits")
            if isinstance(lim, dict):
                new = _merge(cfg["limits"], lim)
                for k in ("weekdayMinutes", "weekendMinutes"):
                    new[k] = max(0, min(int(new[k]), 1440))
                if new.get("shortsMinutes") is not None:
                    new["shortsMinutes"] = max(0, min(int(new["shortsMinutes"]), 1440))
                for k in ("start", "end"):
                    new["quiet"][k] = "%02d:%02d" % divmod(parse_hm(new["quiet"].get(k), 0), 60)
                new["enabled"] = bool(new["enabled"]); new["quiet"]["enabled"] = bool(new["quiet"]["enabled"])
                cfg["limits"] = new
            save_cfg(c, cfg)
            invalidate_status()
        cfg = get_cfg(c)
        return h.send_json({"limits": cfg["limits"], "blockedWords": cfg["rules"]["blockedWords"], "status": get_status(c)})
    if path == "/admin/api/lock" and method == "POST":
        kv_set(c, "lock_now", bool(body.get("locked")))
        invalidate_status()
        return h.send_json(get_status(c))
    if path == "/admin/api/extra-time" and method == "POST":
        mins = max(-240, min(int(body.get("minutes", 0)), 240))
        cur = c.execute("select extra from limit_extra where day=?", (today_str(),)).fetchone()
        new = max(0, (cur["extra"] if cur else 0) + mins)
        c.execute("insert or replace into limit_extra(day, extra) values(?,?)", (today_str(), new)); c.commit()
        invalidate_status()
        return h.send_json(get_status(c))
    if path == "/admin/api/blocked-words" and method == "POST":
        words = []
        for w in body.get("words") or []:
            w = re.sub(r"\s+", " ", str(w)).strip()[:60]
            if w and w.lower() not in [x.lower() for x in words]:
                words.append(w)
        cfg = get_cfg(c)
        cfg["rules"]["blockedWords"] = words[:300]
        save_cfg(c, cfg)
        S.request_reindex()
        return h.send_json({"words": cfg["rules"]["blockedWords"]})

    if path == "/admin/api/channels":
        return h.send_json({"channels": channels_view(c)})
    if path == "/admin/api/channel" and method == "POST":
        channel_action(c, str(body.get("name", "")), body)
        return h.send_json({"ok": True})
    if path == "/admin/api/channel-settings" and method == "POST":
        return h.send_json(capi("PUT", "/api/channels/settings", body))
    if path == "/admin/api/approve-channel" and method == "POST":
        return h.send_json({"approved": approve_channel_pending(c, str(body.get("name", "")))})

    if path == "/admin/api/videos":
        return h.send_json(video_list(c, (q.get("q") or [""])[0], (q.get("status") or [""])[0],
                                      (q.get("channel") or [""])[0], _int(q, "limit", 60), _int(q, "offset", 0)))
    if path == "/admin/api/video" and method == "POST":
        video_action(c, str(body.get("id", "")), str(body.get("action", "")))
        return h.send_json({"ok": True})
    if path == "/admin/api/review":
        props = [proposal_json(r) for r in c.execute("select * from proposals where status='pending' order by created desc")]
        return h.send_json({"pending": review_items(200), "proposals": props})
    if path == "/admin/api/proposals":
        st = (q.get("status") or [""])[0]
        rows = c.execute("select * from proposals %s order by created desc limit 200" % ("where status=?" if st else ""),
                         (st,) if st else ()).fetchall()
        return h.send_json({"proposals": [proposal_json(r) for r in rows]})
    if path == "/admin/api/proposal" and method == "POST":
        status, err = decide_proposal(c, int(body.get("id", 0)), str(body.get("decision", "")))
        return h.send_json({"status": status, "error": err})

    if path == "/admin/api/shorts-settings":
        keys = ("allDefaultOrder", "loopFeed", "autoAdvance", "startMuted")
        if method == "POST":
            def f(s):
                for k in keys:
                    if k in body:
                        s[k] = body[k]
            settings_update(f)
        s = capi("GET", "/api/settings")
        return h.send_json({k: s.get(k) for k in keys})
    if path == "/admin/api/profile":
        if method == "POST":
            prof = S.load_profile()
            if "name" in body:
                prof["name"] = re.sub(r"\s+", " ", str(body["name"])).strip()[:40]
            if "kidCanEdit" in body:
                prof["kidCanEdit"] = bool(body["kidCanEdit"])
            if body.get("clearAvatar"):
                prof["avatarType"] = None
                try:
                    os.remove(S.AVATAR_PATH)
                except OSError:
                    pass
            prof["version"] = int(time.time())
            S.save_profile(prof)
        return h.send_json(S.profile_json())
    if path == "/admin/api/downloads":
        out = {"disk": disk_info(), "pinchflatUrl": PINCHFLAT_URL}
        if method == "POST":
            capi("PUT", "/api/pinchflat-settings", {"downloadThroughputLimit": str(body.get("downloadThroughputLimit", ""))})
        try:
            out["throttle"] = capi("GET", "/api/pinchflat-settings").get("downloadThroughputLimit", "")
        except Exception:
            out["throttle"] = None
        return h.send_json(out)
    if path == "/admin/api/network":
        pol = netpolicy.load()
        if method == "POST":
            new = dict(pol)
            for s in netpolicy.SURFACES:
                if isinstance(body.get(s), dict):
                    new[s] = netpolicy._clean(body[s])
            err = netpolicy.validate(new, ip)
            if err:
                return h.send_json({"error": err}, 400)
            pol = netpolicy.save(new)
            log("admin: network policy changed by", ip)
        return h.send_json({"policy": pol, "tailscale": netpolicy.tailscale_status(), "you": netpolicy.peer(ip)})
    if path == "/admin/api/ops":
        if method == "POST" and body.get("rotate"):
            rotate_ops_token()
        tok = ops_token()
        log_rows = [dict(r) for r in c.execute("select at, method, path, status from ops_log order by at desc limit 60")]
        return h.send_json({"token": tok, "log": log_rows})
    return h.send_json({"error": "unknown endpoint"}, 404)


def handle_ops(h, method, path, q, body):
    """Dispatch /ops/v1/* (bearer token)."""
    if not ops_authed(h):
        return h.send_json({"error": "bad or missing bearer token"}, 401)
    with conn() as c:
        status = 200
        try:
            out = _ops(h, c, method, path, q, body)
        except KeyError as e:
            out, status = {"error": str(e).strip("'")}, 404
        except ValueError as e:
            out, status = {"error": str(e)}, 400
        c.execute("insert into ops_log(at, method, path, status) values(?,?,?,?)", (int(time.time()), method, path[:120], status))
        c.execute("delete from ops_log where at < ?", (int(time.time()) - 30 * 86400,))
        c.commit()
    return h.send_json(out, status)


def _ops(h, c, method, path, q, body):
    if path == "/ops/v1/whoami":
        return {"service": "stillwater", "time": int(time.time()), "tz": time.tzname[0], "endpoints": [
            "GET /ops/v1/summary", "GET /ops/v1/health", "GET /ops/v1/channels", "GET /ops/v1/new?hours=24",
            "GET /ops/v1/review", "GET /ops/v1/activity?days=7", "GET /ops/v1/search?q=",
            "GET /ops/v1/proposals?status=", "POST /ops/v1/proposals"]}
    if path == "/ops/v1/summary":
        return ops_summary(c)
    if path == "/ops/v1/health":
        return health(c)
    if path == "/ops/v1/channels":
        return {"channels": [{k: ch[k] for k in ("name", "videos", "shorts", "hidden", "pending", "sizeGB", "lastAdded", "enabled", "review", "music")}
                             for ch in channels_view(c)]}
    if path == "/ops/v1/new":
        hours = max(1, min(_int(q, "hours", 24), 24 * 30))
        return {"videos": [{**card(v), "description": (v["description"] or "")[:400], "tags": v["tags"][:12]}
                           for v in recent_added(hours, max(1, min(_int(q, "limit", 100), 300)))]}
    if path == "/ops/v1/review":
        return {"pending": review_items(_int(q, "limit", 100))}
    if path == "/ops/v1/activity":
        a = activity(c, _int(q, "days", 7))
        return {"days": a["days"], "topChannels": a["topChannels"]}
    if path == "/ops/v1/search":
        return video_list(c, (q.get("q") or [""])[0], (q.get("status") or [""])[0], (q.get("channel") or [""])[0], _int(q, "limit", 30), 0)
    if path == "/ops/v1/proposals" and method == "GET":
        st = (q.get("status") or [""])[0]
        rows = c.execute("select * from proposals %s order by created desc limit 100" % ("where status=?" if st else ""),
                         (st,) if st else ()).fetchall()
        return {"proposals": [proposal_json(r) for r in rows]}
    if path == "/ops/v1/proposals" and method == "POST":
        pid, created = add_proposal(c, body.get("kind"), body.get("target"), body.get("payload"), body.get("reason"), "hermes")
        return {"id": pid, "created": created, "note": "queued for parent approval; nothing was changed"}
    raise KeyError("unknown endpoint")
