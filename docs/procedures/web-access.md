# Reach the web app from another machine

The web server listens on loopback. The tailnet-app-kit host binding publishes it at
`/beads/` through tailnet HTTPS and adds the member to the portal registry. Tailnet policy
controls who can reach the app. The server checks the request Host and validates browser writes.
See [Run it as a service](web-run.md#run-it-as-a-service).

Add the tailnet origin to the host's `[auth]` configuration. Keep `127.0.0.1` in `hosts`
so local health probes can reach the app. The server records the identity attached by Tailscale
Serve to browser writes and checks it against `dispatch_identities` before a dispatch.

Open the Beads UI member from the portal switcher or browse directly to the tailnet origin's
`/beads/` path. The kit supplies the manifest and icons at that path. The portal owns the
service worker.

## Check the route

Request `/beads/healthz` on the tailnet origin. A healthy response returns HTTP 200 and JSON
with `app`, `revision` and `status`. HTTP 503 identifies the degraded dependency. HTTP 403
means the request Host is outside `[auth] hosts`.

On the serving host, run the repo check with `--dir apps/web` and
`--test-command "npm test -- --reporter=default --reporter=@tailnet-app-kit/core/vitest-reporter"`,
then run the host check for the `beads` binding. Run the kit's URL check from a second device
to verify the live revision and write the conformance record.
