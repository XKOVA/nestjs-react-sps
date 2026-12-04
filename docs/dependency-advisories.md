# Dependency Advisory Review

`npm audit` on the current lockfile reports 0 vulnerabilities. Public CI runs `npm audit --audit-level=high`.

The root `package.json` overrides `ws` to `8.23.0`, the first release fixing [GHSA-37g9-w4hg-h9qr](https://github.com/advisories/GHSA-37g9-w4hg-h9qr) (memory exhaustion via unbounded automatic pong responses, affecting 8.0.0 to 8.22.2). It is reached server-side through `@xkova/sdk` > `viem` > `ws` (and `isows`) and does not reach the browser bundle. Remove the override once an SDK release resolves a fixed `ws`.

When auditing your own install, record package paths, exact versions, severity and the supported parent update. Do not force incompatible upgrades, suppress findings or infer a supported fix from a generic `fixAvailable` flag.
