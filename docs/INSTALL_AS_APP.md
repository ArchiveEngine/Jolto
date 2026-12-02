# Installing the kid app on a phone

Stillwater is a Progressive Web App: it can be installed from the browser and then opens full screen with its own icon.
Browsers only allow that over **HTTPS** (or on `localhost`). A plain `http://192.168.x.x:8090` address is not a secure
context, so the browser offers at most a shortcut that opens in a normal browser tab. The app already ships a web
manifest and a service worker; the missing piece is HTTPS. Pick one of these.

## Option 1: Tailscale (recommended; free, real certificates, private)

Works from anywhere, only for devices on your tailnet.

1. In the [Tailscale admin console](https://login.tailscale.com/admin/dns) turn on **MagicDNS** and **HTTPS Certificates**.
2. **Using the Tailscale add-on** (`docs/NETWORK.md`): nothing more to do. `tailscale/serve.json` already publishes
   - the kid app at `https://<device>.<tailnet>.ts.net/`
   - the parent app at `https://<device>.<tailnet>.ts.net:8443/parent/`
   - PinchFlat at `https://<device>.<tailnet>.ts.net:8945/`

   **Or, with the Tailscale app already on the computer that runs Stillwater**, run once:

   ```
   tailscale serve --bg --https=443 http://localhost:8090
   tailscale serve --bg --https=8443 http://localhost:8082
   ```

   (`tailscale serve status` shows the addresses, `tailscale serve reset` removes them. This is tailnet-only, never public.)
3. On the phone (Tailscale app connected), open the kid address in Chrome, then menu > **Install app**
   (Safari on iPhone: Share > **Add to Home Screen**).

## Option 2: your own HTTPS reverse proxy

Put Caddy, Traefik or nginx in front of port 8090 with a real certificate for a name you own, for example a
Caddyfile of `stillwater.example.com { reverse_proxy localhost:8090 }`. Keep the parent port (8082) off the public internet.

## Option 3: localhost only

`http://localhost:8090` counts as secure, so the app can be installed on the computer itself.

## Checking it worked

Open the kid app, then in Chrome DevTools > Application: **Manifest** should show no errors and **Service Workers**
should show `/sw.js` as activated. The service worker caches only the app shell. The catalog, screen-time status,
pictures and videos are always loaded live, so limits and parent changes apply immediately.
