# Network access: who can open Stillwater

By default the kid app (port 8090), the parent app (port 8082) and the Hermes API are reachable by anything
that can reach this computer: the machine itself, your local network, and Tailscale if you use it.
That is fine at home. On a shared or office network you may want to limit them to your own
[Tailscale](https://tailscale.com) network (a "tailnet"). Everything below is plain Docker Compose and works the
same on Windows, macOS and Linux.

## Rules you can set (Parent app > Settings > Who can open the apps)

Each of the three surfaces has its own rule:

| Surface | What it is |
|---|---|
| Kid app | The child's app |
| Parent app | The page you are reading this from |
| Hermes | The automation API (it still needs its key as well) |

| Option | Meaning |
|---|---|
| **Anyone who can reach this computer** (default) | No restriction, same as before. |
| **Only devices on my tailnet** | Only devices signed in to the tailnet this server belongs to. |
| **Only the tailnets / people listed** | Only the tailnets (`tail1234.ts.net`) or people (`name@example.com`) you list. Use this to allow a specific tailnet, or to let one family member in. |

The options other than "Anyone" are greyed out until Tailscale is connected to the server (next section).
Safety nets: the page refuses to save a rule that would lock out the browser you are using, and a restricted
surface that cannot identify a caller refuses them (it never fails open). The machine itself is always allowed.

## Turning it on (once)

1. Install nothing on the host: the Tailscale client runs in a container. (A Tailscale app on the host is fine too; it is a separate device.)
2. In `.env`, add:

   ```
   COMPOSE_PATH_SEPARATOR=:
   COMPOSE_FILE=docker-compose.yml:docker-compose.tailscale.yml
   # Optional: a one-time key from https://login.tailscale.com/admin/settings/keys
   # TS_AUTHKEY=
   # Optional: set to 127.0.0.1 so nothing else on the local network can connect at all
   # BIND_ADDR=127.0.0.1
   ```

   (Without `.env` changes you can instead run `docker compose -f docker-compose.yml -f docker-compose.tailscale.yml up -d`.)
3. `docker compose up -d`. If you did not set `TS_AUTHKEY`, run `docker compose logs tailscale` and open the sign-in link it prints.
4. Open the parent app: Settings now shows "Tailscale is connected" and the restricted options become available.
5. From a phone on the tailnet, open `http://stillwater:8090` (the kid app) or `http://stillwater:8082/parent/`
   (`stillwater` is the device name; change it with `TS_HOSTNAME` in `.env`).

`BIND_ADDR=127.0.0.1` plus a "tailnet" rule on each surface gives you a setup that nothing on the local network can reach.
PinchFlat's own page (port 8945) has no login and is not covered by the in-app rules. It listens on this computer only by default
(`PINCHFLAT_BIND=127.0.0.1`), and with the Tailscale add-on it is also reachable from your tailnet at
`http://stillwater:8945` (the Channels page's "Open PinchFlat" button uses whatever address you opened the parent app on).
Set `PINCHFLAT_BIND=0.0.0.0` if you want it on the local network instead.

To install the kid app on a phone you need HTTPS; the add-on provides it (`https://stillwater.<tailnet>.ts.net/`).
See `docs/INSTALL_AS_APP.md`.

## How it works

The web service shares the Tailscale container's network, so a request over the tailnet arrives from the caller's real
Tailscale address (100.64.0.0/10), which cannot be forged from outside. The server asks the local Tailscale daemon
who owns that address (its `whois` API, over a shared socket) and compares the device's tailnet and the user's login
with your rules. Local-network traffic is NATed by Docker and never looks like a Tailscale address, so it cannot pass
as a tailnet device.

## If you lock yourself out

Stop the stack, delete `data/network.json` (all rules return to "Anyone"), start it again.
