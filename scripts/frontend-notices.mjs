import { rm } from 'node:fs/promises';
// The Vite browser-notices plugin emits notices from actual output modules. Remove the old curated asset.
await rm('apps/web/public/THIRD_PARTY_NOTICES.txt', { force: true });
