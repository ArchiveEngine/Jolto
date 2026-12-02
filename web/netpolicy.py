"""Network access policy: who may reach each Stillwater surface.

Three surfaces can be restricted independently:
  kid     the child's app          (container port 8090)
  parent  the parent app           (container port 8091, /parent + /admin/api)
  ops     the Hermes API           (/ops/v1, still needs its bearer key)

Each surface has an access level:
  any        (default) anyone who can reach the port: this machine, the local network, Tailscale.
  tailnet    only devices on the tailnet this machine is signed in to.
  specific   only devices on the tailnets listed, or the Tailscale users listed.

How a caller is identified: the server asks the local tailscaled (LocalAPI "whois") who owns the
connection's source address. That only works when the web container shares a network namespace with a
Tailscale container, which docker-compose.tailscale.yml sets up; then the source address of tailnet
traffic is the caller's real 100.x address, which cannot be forged from outside. Without it the server
cannot see Tailscale at all, so every restricted level fails closed (the parent app refuses to save a
restriction it cannot enforce, and refuses one that would lock out the browser you are using).

Pure standard library, no OS-specific code: works the same on Windows, macOS and Linux hosts because it
runs inside the container.
"""
import http.client
import ipaddress
import json
import os
import socket
import threading
import time

DATA = os.environ.get("DATA_DIR", "/data")
TS_SOCKET = os.environ.get("TS_SOCKET", "/var/run/tailscale/tailscaled.sock")
SURFACES = ("kid", "parent", "ops")
LEVELS = ("any", "tailnet", "specific")
DEFAULT_RULE = {"access": "any", "tailnets": [], "logins": []}

_TS4 = ipaddress.ip_network("100.64.0.0/10")
_TS6 = ipaddress.ip_network("fd7a:115c:a1e0::/48")
_lock = threading.Lock()
_cache = {}          # key -> (expires, value)


# ----------------------------------------------------------------- config
def _path():
    return os.path.join(DATA, "network.json")


def load():
    try:
        with open(_path(), encoding="utf-8") as f:
            raw = json.load(f)
    except (OSError, ValueError):
        raw = {}
    return {s: _clean(raw.get(s)) for s in SURFACES}


def _norm_tailnet(t):
    t = str(t).strip().lower().rstrip(".")
    if not t:
        return ""
    if "." not in t:                  # "tail1234" -> "tail1234.ts.net"
        t += ".ts.net"
    return t


def _clean(r):
    r = r if isinstance(r, dict) else {}
    access = r.get("access") if r.get("access") in LEVELS else "any"
    tailnets = sorted({x for x in (_norm_tailnet(t) for t in (r.get("tailnets") or [])) if x})
    logins = sorted({str(x).strip().lower() for x in (r.get("logins") or []) if str(x).strip()})
    return {"access": access, "tailnets": tailnets[:20], "logins": logins[:50]}


def save(policy):
    clean = {s: _clean(policy.get(s)) for s in SURFACES}
    tmp = _path() + ".tmp"
    with open(tmp, "w", encoding="utf-8", newline="\n") as f:
        json.dump(clean, f, indent=2)
    os.replace(tmp, _path())
    _cache.clear()
    return clean


# ----------------------------------------------------------------- tailscaled LocalAPI
def _localapi(path, timeout=1.5):
    """GET a LocalAPI path over tailscaled's unix socket. None when Tailscale is not reachable."""
    if not hasattr(socket, "AF_UNIX") or not os.path.exists(TS_SOCKET):
        return None

    class _Conn(http.client.HTTPConnection):
        def connect(self):
            self.sock = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
            self.sock.settimeout(timeout)
            self.sock.connect(TS_SOCKET)

    try:
        c = _Conn("local-tailscaled.sock", timeout=timeout)
        c.request("GET", path, headers={"Host": "local-tailscaled.sock", "Sec-Tailscale": "localapi"})
        r = c.getresponse()
        data = r.read()
        c.close()
        return json.loads(data) if r.status == 200 else None
    except (OSError, ValueError, http.client.HTTPException):
        return None


def _cached(key, ttl, fn):
    now = time.time()
    with _lock:
        hit = _cache.get(key)
        if hit and hit[0] > now:
            return hit[1]
    val = fn()
    with _lock:
        _cache[key] = (now + ttl, val)
        if len(_cache) > 500:
            _cache.clear()
    return val


def tailscale_status():
    """{'available': bool, 'tailnet': 'tailXXXX.ts.net', 'device': 'name'} for the Tailscale this server shares."""
    def go():
        s = _localapi("/localapi/v0/status")
        if not s or s.get("BackendState") != "Running":
            return {"available": False, "tailnet": "", "device": ""}
        suffix = ((s.get("CurrentTailnet") or {}).get("MagicDNSSuffix") or s.get("MagicDNSSuffix") or "").strip(".").lower()
        me = ((s.get("Self") or {}).get("DNSName") or "").strip(".")
        return {"available": True, "tailnet": suffix, "device": me}
    return _cached("status", 10, go)


def whois(ip):
    """Who owns this tailnet address: {'node': 'phone.tailXXXX.ts.net', 'login': 'a@b.com', 'name': 'A B'} or None."""
    def go():
        w = _localapi("/localapi/v0/whois?addr=" + ip + ":1")
        if not w or not w.get("Node"):
            return None
        up = w.get("UserProfile") or {}
        return {"node": (w["Node"].get("Name") or "").strip(".").lower(),
                "login": (up.get("LoginName") or "").lower(), "name": up.get("DisplayName") or ""}
    return _cached("who:" + ip, 30, go)


# ----------------------------------------------------------------- decisions
def classify(ip):
    """'loopback' | 'tailnet' | 'lan' (private/other) for a source address string."""
    try:
        a = ipaddress.ip_address(ip.split("%")[0])
    except ValueError:
        return "lan"
    if a.version == 6 and a.ipv4_mapped:
        a = a.ipv4_mapped
    if a.is_loopback:
        return "loopback"
    if a in _TS4 or a in _TS6:
        return "tailnet"
    return "lan"


def real_ip(ip, forwarded=None):
    """The caller's address. Tailscale Serve (HTTPS) proxies from loopback inside this container and puts the
    caller's tailnet address in X-Forwarded-For. Believed only when the direct peer is loopback, so nothing
    reaching us over the network can use it to pretend to be a tailnet device."""
    if forwarded and classify(ip) == "loopback":
        first = forwarded.split(",")[0].strip()
        if classify(first) == "tailnet":
            return first
    return ip


def peer(ip):
    """Describe a caller: class plus, for tailnet callers, who they are."""
    cls = classify(ip)
    out = {"ip": ip, "class": cls, "node": "", "login": "", "name": ""}
    if cls == "tailnet":
        w = whois(ip)
        if w:
            out.update(w)
    return out


def _on_tailnet(node, tailnet):
    return bool(node and tailnet) and (node == tailnet or node.endswith("." + tailnet))


def check(rule, who):
    """(allowed, why) for one surface rule and one peer description."""
    if rule["access"] == "any":
        return True, ""
    if who["class"] == "loopback":
        return True, ""                      # the machine itself (health checks, local tools)
    if who["class"] != "tailnet":
        return False, "This is only available over the family's private Tailscale network."
    if not who["node"]:
        return False, "Tailscale could not confirm who this device is."
    if rule["access"] == "tailnet":
        st = tailscale_status()
        ok = st["available"] and _on_tailnet(who["node"], st["tailnet"])
        return ok, "" if ok else "This device isn't on the tailnet this server belongs to."
    # specific
    if any(_on_tailnet(who["node"], t) for t in rule["tailnets"]):
        return True, ""
    if who["login"] and who["login"] in rule["logins"]:
        return True, ""
    return False, "This device or account isn't on the allowed list."


def allowed(surface, ip, policy=None):
    rule = (policy or load())[surface]
    who = peer(ip) if rule["access"] != "any" else {"ip": ip, "class": classify(ip), "node": "", "login": "", "name": ""}
    ok, why = check(rule, who)
    return ok, why, who


def validate(policy, current_ip):
    """Return an error string if saving `policy` would be unsafe, else ''."""
    st = tailscale_status()
    for s in SURFACES:
        r = policy[s]
        if r["access"] != "any" and not st["available"]:
            return "Tailscale isn't connected to this server, so a Tailscale-only rule couldn't be enforced. See docs/NETWORK.md."
        if r["access"] == "specific" and not (r["tailnets"] or r["logins"]):
            return "Add at least one tailnet or user, or choose a different option."
    ok, _, _ = allowed("parent", current_ip, policy)
    if not ok:
        return "Saving this would lock you out of the parent app from this device. Open it from a device that would still be allowed."
    return ""
