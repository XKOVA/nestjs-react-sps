# Dependency Advisories

`npm audit` on the current lockfile reports 0 vulnerabilities. Public CI runs `npm audit --audit-level=high`.

The root `package.json` overrides `ws` to `8.23.0`, the first release that fixes [GHSA-37g9-w4hg-h9qr](https://github.com/advisories/GHSA-37g9-w4hg-h9qr) (memory exhaustion through unbounded automatic pong responses in 8.0.0 to 8.22.2). `ws` is used on the server through `@xkova/sdk` > `viem` > `ws` (and `isows`) and is not in the browser bundle. Remove the override when an SDK release depends on a fixed `ws`.

When you audit your own install, record the package path, exact version, severity and the parent update that fixes it. Do not force incompatible upgrades, hide findings or rely on a generic `fixAvailable` flag.
