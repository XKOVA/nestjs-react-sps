# Contributing

Use the runtime versions and commands in the [README](README.md). Make focused changes with meaningful behavior tests, useful JSDoc and matching documentation. Run `npm run check`, `npm test`, `npm run test:db` and `npm run test:e2e`. Run `npm run test:standalone` when packaging, scripts or dependencies change.

No accounts or live credentials are needed for these checks. Do not replace failed live calls with fixture success, weaken assurance or claim compatibility from test doubles. Treat SDK upgrades as compatibility changes: review the published declarations and rerun affected tests. See [AGENTS](AGENTS.md) for the file map and invariants.

Keep secrets, identity state and live recordings out of the repository. Report vulnerabilities privately as described in [SECURITY](SECURITY.md). XKOVA Developer Experience maintains this starter.
