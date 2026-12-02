"""Unit tests for netpolicy.py against a fake tailscaled (LocalAPI) on a unix socket.
Needs a POSIX host or container, e.g.:
  docker run --rm -v "$PWD/web:/w" -w /w python:3.12-alpine python tests/test_netpolicy.py
"""
import json
import os
import socketserver
import sys
import tempfile
import threading

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
tmp = tempfile.mkdtemp()
os.environ["DATA_DIR"] = tmp
SOCK = os.path.join(tmp, "ts.sock")
os.environ["TS_SOCKET"] = SOCK
import netpolicy  # noqa: E402

PEERS = {
    "100.64.0.5": {"Node": {"Name": "phone.tailaaaa.ts.net."}, "UserProfile": {"LoginName": "mom@example.com", "DisplayName": "Mom"}},
    "100.64.0.9": {"Node": {"Name": "laptop.tailbbbb.ts.net."}, "UserProfile": {"LoginName": "friend@other.org", "DisplayName": "Friend"}},
}
STATE = {"up": True}


class H(socketserver.StreamRequestHandler):
    def handle(self):
        line = self.rfile.readline().decode()
        while self.rfile.readline() not in (b"\r\n", b"\n", b""):
            pass
        path = line.split()[1]
        if not STATE["up"]:
            body, code = b"{}", 503
        elif path.startswith("/localapi/v0/status"):
            body, code = json.dumps({"BackendState": "Running", "CurrentTailnet": {"MagicDNSSuffix": "tailaaaa.ts.net"},
                                     "Self": {"DNSName": "stillwater.tailaaaa.ts.net."}}).encode(), 200
        elif path.startswith("/localapi/v0/whois"):
            ip = path.split("addr=")[1].rsplit(":", 1)[0]
            if ip in PEERS:
                body, code = json.dumps(PEERS[ip]).encode(), 200
            else:
                body, code = b"{}", 404
        else:
            body, code = b"{}", 404
        self.wfile.write(b"HTTP/1.1 %d X\r\nContent-Type: application/json\r\nContent-Length: %d\r\nConnection: close\r\n\r\n" % (code, len(body)) + body)


srv = socketserver.ThreadingUnixStreamServer(SOCK, H)
threading.Thread(target=srv.serve_forever, daemon=True).start()

fails = 0


def ok(name, cond):
    global fails
    print(("PASS " if cond else "FAIL ") + name)
    fails += 0 if cond else 1


R = lambda **k: netpolicy._clean(k)
ANY, TN = R(access="any"), R(access="tailnet")
SPEC = R(access="specific", tailnets=["tailbbbb"], logins=["Mom@Example.com"])

ok("classify loopback", netpolicy.classify("127.0.0.1") == "loopback" and netpolicy.classify("::1") == "loopback")
ok("classify tailnet v4/v6", netpolicy.classify("100.64.0.5") == "tailnet" and netpolicy.classify("100.127.255.1") == "tailnet"
   and netpolicy.classify("fd7a:115c:a1e0::1") == "tailnet")
ok("classify lan", netpolicy.classify("192.168.1.9") == "lan" and netpolicy.classify("172.17.0.1") == "lan" and netpolicy.classify("100.128.0.1") == "lan")
ok("tailnet suffix normalised", SPEC["tailnets"] == ["tailbbbb.ts.net"] and SPEC["logins"] == ["mom@example.com"])

st = netpolicy.tailscale_status()
ok("status reads tailnet", st["available"] and st["tailnet"] == "tailaaaa.ts.net")
mom, friend, lan = netpolicy.peer("100.64.0.5"), netpolicy.peer("100.64.0.9"), netpolicy.peer("192.168.1.9")
ok("whois resolves login", mom["login"] == "mom@example.com" and mom["node"] == "phone.tailaaaa.ts.net")

ok("any: everyone", all(netpolicy.check(ANY, w)[0] for w in (mom, friend, lan)))
ok("tailnet: own tailnet in", netpolicy.check(TN, mom)[0])
ok("tailnet: other tailnet out", not netpolicy.check(TN, friend)[0])
ok("tailnet: lan out", not netpolicy.check(TN, lan)[0])
ok("tailnet: loopback in", netpolicy.check(TN, netpolicy.peer("127.0.0.1"))[0])
ok("specific: listed tailnet in", netpolicy.check(SPEC, friend)[0])
ok("specific: listed login in", netpolicy.check(SPEC, mom)[0])
ok("specific: lan out", not netpolicy.check(SPEC, lan)[0])
ok("specific: unknown tailnet ip out (fail closed)", not netpolicy.check(SPEC, netpolicy.peer("100.64.0.77"))[0])
ok("tailnet name must match on a dot boundary", not netpolicy._on_tailnet("evil-tailaaaa.ts.net", "tailaaaa.ts.net"))

ok("real_ip: loopback + tailnet X-Forwarded-For is trusted", netpolicy.real_ip("127.0.0.1", "100.64.0.5") == "100.64.0.5")
ok("real_ip: forwarded header ignored from a non-loopback peer", netpolicy.real_ip("192.168.1.9", "100.64.0.5") == "192.168.1.9")
ok("real_ip: non-tailnet forwarded value ignored", netpolicy.real_ip("127.0.0.1", "8.8.8.8") == "127.0.0.1")
ok("proxied tailnet caller is checked, not waved through as loopback", not netpolicy.check(TN, netpolicy.peer(netpolicy.real_ip("127.0.0.1", "100.64.0.9")))[0])

# save / load / validate
pol = netpolicy.load()
ok("default policy is open", all(pol[s]["access"] == "any" for s in netpolicy.SURFACES))
new = dict(pol, kid=TN)
ok("validate: kid tailnet, parent still open is fine", netpolicy.validate(new, "192.168.1.9") == "")
new = dict(pol, parent=TN)
ok("validate: refuses lock-out of current LAN browser", "lock you out" in netpolicy.validate(new, "192.168.1.9"))
ok("validate: allows when current browser is on tailnet", netpolicy.validate(new, "100.64.0.5") == "")
ok("validate: empty specific list refused", "at least one" in netpolicy.validate(dict(pol, ops=R(access="specific")), "100.64.0.5"))
netpolicy.save(dict(pol, kid=SPEC))
ok("persisted", netpolicy.load()["kid"]["tailnets"] == ["tailbbbb.ts.net"])
ok("allowed(): kid blocks lan, allows listed", not netpolicy.allowed("kid", "192.168.1.9")[0] and netpolicy.allowed("kid", "100.64.0.9")[0])

# tailscale down => fail closed and unavailable
STATE["up"] = False
netpolicy._cache.clear()
ok("down: status unavailable", not netpolicy.tailscale_status()["available"])
ok("down: restricted surface refuses tailnet ip", not netpolicy.allowed("kid", "100.64.0.9")[0])
ok("down: validate refuses to save a restriction", "isn't connected" in netpolicy.validate(dict(pol, kid=TN), "127.0.0.1"))
ok("down: open surface still works", netpolicy.allowed("parent", "192.168.1.9")[0])
os.environ["TS_SOCKET"] = "/nonexistent"
netpolicy.TS_SOCKET = "/nonexistent"
netpolicy._cache.clear()
ok("no socket: unavailable", not netpolicy.tailscale_status()["available"])

print("\n%d failure(s)" % fails)
sys.exit(1 if fails else 0)
