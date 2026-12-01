# End-to-end test of the parent/ops API against the RUNNING stack (ports 8090 and 8082).
# Run it on a fresh install: it performs the first-time PIN setup (PIN 4321), exercises limits, lock enforcement,
# hide/unhide, blocked words, review mode and proposals, then leaves test state behind.
# To return to a clean state afterwards: delete data/admin.json, clear the sessions/kv/limit_extra/watch_time/
# proposals/ops_log tables in data/state.db, and restart stillwater-web.
import json, os, shutil, sys, time, urllib.request, urllib.error

KID, PAR = "http://localhost:8090", "http://localhost:8082"
ROOT = os.environ.get("STILLWATER_DIR", os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", ".."))
DATA = os.path.join(ROOT, "data")
SETTINGS = os.path.join(ROOT, "downloads", "settings.json")
shutil.copy(SETTINGS, os.path.join(os.environ["TEMP"], "settings.json.bak"))
cookie = {"v": ""}
results = []


def call(base, method, path, body=None, headers=None, raw=None):
    h = dict(headers or {})
    if cookie["v"]:
        h["Cookie"] = cookie["v"]
    data = raw
    if body is not None:
        data = json.dumps(body).encode()
        h["Content-Type"] = "application/json"
    if method == "POST" and base == PAR and path.startswith("/admin") and "X-SW" not in h:
        h["X-SW"] = "1"
    r = urllib.request.Request(base + path, data=data, method=method, headers=h)
    try:
        with urllib.request.urlopen(r, timeout=60) as x:
            sc = x.headers.get("Set-Cookie")
            if sc:
                cookie["v"] = sc.split(";")[0]
            raw = x.read()
            return x.status, (json.loads(raw) if raw and x.headers.get("Content-Type", "").startswith("application/json") else raw)
    except urllib.error.HTTPError as e:
        raw = e.read()
        try:
            return e.code, json.loads(raw)
        except Exception:
            return e.code, raw[:100]


def check(name, ok, detail=""):
    results.append(ok)
    print(("PASS " if ok else "FAIL ") + name + (("  -> " + str(detail)[:150]) if (detail and not ok) else ""))


# --- port separation
check("kid port hides /admin", call(KID, "GET", "/admin/api/overview")[0] == 404)
check("kid port hides /ops", call(KID, "GET", "/ops/v1/summary")[0] == 404)
check("kid port hides /parent", call(KID, "GET", "/parent/")[0] == 404)
check("parent port hides kid api", call(PAR, "GET", "/api/home")[0] == 404)
check("admin needs login", call(PAR, "GET", "/admin/api/overview")[0] == 401)
check("ops needs token", call(PAR, "GET", "/ops/v1/summary")[0] == 401)
check("ops rejects wrong token", call(PAR, "GET", "/ops/v1/summary", headers={"Authorization": "Bearer nope"})[0] == 401)

# --- setup + login
sc, st = call(PAR, "GET", "/admin/api/auth/status")
check("auth status says setup needed", sc == 200 and st["setup"] is True, st)
code = open(os.path.join(DATA, "admin_setup_code.txt")).read().strip()
check("wrong setup code refused", call(PAR, "POST", "/admin/api/auth/setup", {"code": "00000000", "pin": "4321"})[0] == 403)
check("short pin refused", call(PAR, "POST", "/admin/api/auth/setup", {"code": code, "pin": "12"})[0] == 400)
sc, _ = call(PAR, "POST", "/admin/api/auth/setup", {"code": code, "pin": "4321"})
check("setup with code works + sets cookie", sc == 200 and cookie["v"].startswith("sw_admin="))
check("setup code file removed", not os.path.exists(os.path.join(DATA, "admin_setup_code.txt")))
check("setup can't be repeated", call(PAR, "POST", "/admin/api/auth/setup", {"code": code, "pin": "9999"})[0] == 409)
check("POST without X-SW header refused", call(PAR, "POST", "/admin/api/lock", {"locked": False}, headers={"X-SW": ""})[0] in (400,))
check("overview works when logged in", call(PAR, "GET", "/admin/api/overview")[0] == 200)
good_cookie = cookie["v"]
cookie["v"] = ""
check("logged out -> 401", call(PAR, "GET", "/admin/api/overview")[0] == 401)
check("wrong pin -> 401", call(PAR, "POST", "/admin/api/auth/login", {"pin": "0000"})[0] == 401)
sc, _ = call(PAR, "POST", "/admin/api/auth/login", {"pin": "4321"})
check("right pin logs in", sc == 200 and cookie["v"].startswith("sw_admin="))

# --- overview / library
sc, ov = call(PAR, "GET", "/admin/api/overview")
check("overview has library + disk + status", sc == 200 and ov["library"]["videos"] > 0 and ov["disk"]["freeGB"] is not None and "status" in ov, ov if sc != 200 else "")
print("   library:", ov["library"], "| disk free GB:", ov["disk"]["freeGB"], "| alerts:", [a["text"] for a in ov["alerts"]])

# --- limits: enforcement end to end
sc, cfg = call(PAR, "POST", "/admin/api/config", {"limits": {"enabled": True, "weekdayMinutes": 1, "weekendMinutes": 1}})
check("limits saved", sc == 200 and cfg["limits"]["enabled"] is True)
vid = call(KID, "GET", "/api/home")[1]["videos"][0]["id"]
check("kid status open at start", call(KID, "GET", "/api/status")[1]["locked"] is False)
sc, stt = call(KID, "POST", "/api/watch-time", {"id": vid, "seconds": 50})
check("watch-time recorded (50s of 60s)", sc == 200 and stt["usedMinutes"] == 0 and stt["locked"] is False, stt)
sc, stt = call(KID, "POST", "/api/watch-time", {"id": vid, "seconds": 30})
check("limit reached -> locked", stt["locked"] is True and stt["reason"] == "limit", stt)
sc, _ = call(KID, "GET", "/media/" + vid, headers={"Range": "bytes=0-9"})
check("media refused while locked", sc == 403)
sc, _ = call(PAR, "GET", "/media/" + vid, headers={"Range": "bytes=0-9"})
check("parent can still preview media", sc in (200, 206))
sc, stt = call(PAR, "POST", "/admin/api/extra-time", {"minutes": 15})
check("extra time unlocks", stt["locked"] is False and stt["extraMinutes"] == 15, stt)
sc, _ = call(KID, "GET", "/media/" + vid, headers={"Range": "bytes=0-9"})
check("media works again", sc in (200, 206))
sc, stt = call(PAR, "POST", "/admin/api/lock", {"locked": True})
check("lock now", stt["locked"] and stt["reason"] == "parent")
check("media refused when parent-locked", call(KID, "GET", "/media/" + vid, headers={"Range": "bytes=0-9"})[0] == 403)
call(PAR, "POST", "/admin/api/lock", {"locked": False})

# --- quiet hours (wraps midnight): set a window around "now"
from datetime import datetime, timedelta
now = datetime.now()
a, b = (now - timedelta(minutes=5)).strftime("%H:%M"), (now + timedelta(minutes=5)).strftime("%H:%M")
call(PAR, "POST", "/admin/api/config", {"limits": {"quiet": {"enabled": True, "start": a, "end": b}}})
stt = call(KID, "GET", "/api/status")[1]
check("quiet hours lock", stt["locked"] and stt["reason"] == "quiet" and stt["quietUntil"] == b, stt)

# restore limits to off
call(PAR, "POST", "/admin/api/config", {"limits": {"enabled": False, "weekdayMinutes": 90, "weekendMinutes": 120, "quiet": {"enabled": False, "start": "20:00", "end": "07:00"}}})
check("limits off -> unlocked", call(KID, "GET", "/api/status")[1]["locked"] is False)

# --- activity
sc, act = call(PAR, "GET", "/admin/api/activity?days=7")
today = act["days"][-1]
check("activity shows today's seconds", sc == 200 and today["seconds"] >= 80, today)

# --- channels / videos / hide
sc, chs = call(PAR, "GET", "/admin/api/channels")
check("channels list", sc == 200 and len(chs["channels"]) > 5 and "sources" in chs["channels"][0])
sc, vl = call(PAR, "GET", "/admin/api/videos?q=song&limit=5")
check("video search", sc == 200 and vl["total"] > 0)
test_id = vl["videos"][0]["id"]
sc, _ = call(PAR, "POST", "/admin/api/video", {"id": test_id, "action": "hide"})
check("hide video (via control-api)", sc == 200, _)
check("hidden video disappears from kid app", call(KID, "GET", "/api/video?id=" + test_id)[0] == 404)
st_hidden = call(PAR, "GET", "/admin/api/videos?status=hidden")[1]
check("hidden video listed for parent", any(v["id"] == test_id for v in st_hidden["videos"]))
call(PAR, "POST", "/admin/api/video", {"id": test_id, "action": "unhide"})
check("unhide restores it", call(KID, "GET", "/api/video?id=" + test_id)[0] == 200)

# --- blocked words
title_word = vl["videos"][0]["title"].split()[0]
sc, bw = call(PAR, "POST", "/admin/api/blocked-words", {"words": [title_word]})
blocked = call(PAR, "GET", "/admin/api/videos?status=blocked&limit=3")[1]
check("blocked word hides matching videos", blocked["total"] > 0 and call(KID, "GET", "/api/video?id=" + vl["videos"][0]["id"])[0] == 404, blocked["total"])
call(PAR, "POST", "/admin/api/blocked-words", {"words": []})
check("blocked words cleared", call(KID, "GET", "/api/video?id=" + vl["videos"][0]["id"])[0] == 200)

# --- review mode
chan = next(c for c in chs["channels"] if c["videos"] > 3)
call(PAR, "POST", "/admin/api/channel", {"name": chan["name"], "review": True})
after = call(PAR, "GET", "/admin/api/channels")[1]["channels"]
c2 = next(c for c in after if c["name"] == chan["name"])
check("review on keeps existing videos visible (baseline)", c2["review"] and c2["videos"] + c2["shorts"] >= chan["videos"] + chan["shorts"] - 1 and c2["pending"] <= 1, c2)
call(PAR, "POST", "/admin/api/channel", {"name": chan["name"], "review": False})

# --- ops API + proposals
token = call(PAR, "GET", "/admin/api/ops")[1]["token"]
H = {"Authorization": "Bearer " + token}
for path in ("whoami", "summary", "health", "channels", "new?hours=48", "review", "activity?days=3", "search?q=song"):
    sc, o = call(PAR, "GET", "/ops/v1/" + path, headers=H)
    check("ops GET " + path, sc == 200, o)
sc, pr = call(PAR, "POST", "/ops/v1/proposals", {"kind": "hide_video", "target": test_id, "reason": "test: looks too scary"}, headers=H)
check("ops can create proposal (nothing executed)", sc == 200 and pr["created"] and call(KID, "GET", "/api/video?id=" + test_id)[0] == 200, pr)
check("duplicate proposal not re-created", call(PAR, "POST", "/ops/v1/proposals", {"kind": "hide_video", "target": test_id}, headers=H)[1]["created"] is False)
check("bad proposal kind refused", call(PAR, "POST", "/ops/v1/proposals", {"kind": "delete_everything", "target": "x"}, headers=H)[0] == 400)
check("ops cannot approve", call(PAR, "POST", "/ops/v1/proposal", {"id": pr["id"], "decision": "approve"}, headers=H)[0] == 404)
sc, rv = call(PAR, "GET", "/admin/api/review")
check("parent sees proposal", any(p["id"] == pr["id"] for p in rv["proposals"]))
sc, dec = call(PAR, "POST", "/admin/api/proposal", {"id": pr["id"], "decision": "approve"})
check("approving applies it (video hidden)", dec["status"] == "applied" and call(KID, "GET", "/api/video?id=" + test_id)[0] == 404, dec)
call(PAR, "POST", "/admin/api/video", {"id": test_id, "action": "unhide"})
check("restored after test", call(KID, "GET", "/api/video?id=" + test_id)[0] == 200)
sc, pr2 = call(PAR, "POST", "/ops/v1/proposals", {"kind": "suggest_channel", "target": "Super Simple Songs", "payload": {"url": "https://www.youtube.com/@SuperSimpleSongs"}, "reason": "popular songs channel"}, headers=H)
call(PAR, "POST", "/admin/api/proposal", {"id": pr2["id"], "decision": "reject"})
check("reject works", call(PAR, "GET", "/admin/api/proposals?status=rejected")[1]["proposals"][0]["id"] == pr2["id"])
check("ops log records calls", len(call(PAR, "GET", "/admin/api/ops")[1]["log"]) > 5)

# --- shorts settings round trip through control-api, then restore
sc, ss = call(PAR, "GET", "/admin/api/shorts-settings")
check("shorts settings read", sc == 200 and "allDefaultOrder" in ss, ss)
sc, ss2 = call(PAR, "POST", "/admin/api/shorts-settings", {"autoAdvance": ss["autoAdvance"]})
check("shorts settings write (unchanged value)", sc == 200 and ss2 == ss, ss2)
sc, dl = call(PAR, "GET", "/admin/api/downloads")
check("downloads info", sc == 200 and "disk" in dl, dl)
check("profile lock readable", call(PAR, "GET", "/admin/api/profile")[1]["kidCanEdit"] in (True, False))

# --- brute force back-off (do last, it locks login for a bit)
cookie["v"] = ""
codes = [call(PAR, "POST", "/admin/api/auth/login", {"pin": "bad%d" % i})[0] for i in range(7)]
check("repeated wrong PINs get rate limited (429)", 429 in codes, codes)

print("\n%d/%d passed" % (sum(results), len(results)))
sys.exit(0 if all(results) else 1)
