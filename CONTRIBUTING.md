# Contributing

Use the runtime versions and commands in the [README](README.md). Keep changes focused, with tests for behavior, JSDoc where it helps and matching documentation. Run `npm run check`, `npm test`, `npm run test:db` and `npm run test:e2e`. Run `npm run test:standalone` when packaging, scripts or dependencies change.

These checks need no accounts or credentials. Do not replace a failed live call with preview data, weaken sign-in requirements or describe a capability as working because a test double passes. Treat SDK upgrades as compatibility changes: review the published declarations and rerun the affected tests. See [AGENTS](AGENTS.md) for the file map and rules.

Keep secrets, identity state and live recordings out of the repository. Report vulnerabilities privately as described in [SECURITY](SECURITY.md). XKOVA Developer Experience maintains this starter.
