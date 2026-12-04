# Dependency License Findings

`npm run licenses` checks license metadata for every lockfile entry against a reviewed set of standard identifiers (MIT, Apache-2.0, ISC, BSD-3-Clause, 0BSD, MPL-2.0, PSF-2.0). `busboy` and `streamsearch` omit metadata but ship MIT text, which the script verifies. Any other identifier or missing metadata fails the check.

Both XKOVA packages ship Apache-2.0 text byte-identical to this repository's [LICENSE](../LICENSE) and have no NOTICE file. `@xkova/browser` declares no dependencies, so it adds no vendor tree. The frontend build emits React, React DOM, scheduler, Zod, Sonner, TourKit React/core, Floating UI core/dom/utils and `@xkova/browser`; their license texts are retained in the generated `THIRD_PARTY_NOTICES.txt`. See [NOTICE](../NOTICE.md).

MPL-2.0 and PSF-2.0 packages are present only in build and test tooling. Review the generated notices and lockfile before redistributing a build. Dependency advisories are tracked [separately](dependency-advisories.md).
