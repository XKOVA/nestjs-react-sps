# Dependency Licenses

`npm run licenses` checks the license metadata of every lockfile entry against MIT, Apache-2.0, ISC, BSD-3-Clause, 0BSD, MPL-2.0 and PSF-2.0. `busboy` and `streamsearch` have no metadata but ship MIT text, which the script checks. Any other license or missing metadata fails the check.

Both XKOVA packages ship Apache-2.0 text identical to this repository's [LICENSE](../LICENSE) and have no NOTICE file. `@xkova/browser` has no dependencies. The frontend build includes React, React DOM, scheduler, Zod, Sonner, TourKit React and core, Floating UI core, dom and utils, and `@xkova/browser`. Their license texts are in the generated `THIRD_PARTY_NOTICES.txt`. See [NOTICE](../NOTICE.md).

MPL-2.0 and PSF-2.0 packages are used only in build and test tools. Review the generated notices and the lockfile before you redistribute a build. Advisories are covered in [dependency advisories](dependency-advisories.md).
