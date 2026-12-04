import type { DemoRole } from '../components/Experience.js';
/** Labels only for the server-isolated preview selector; never a source of live authority. */
export const demoRoles: DemoRole[] = [
  {
    id: 'alice',
    label: 'Alice',
    detail: 'Send a test payment to Bob.',
    recommended: true,
    extra: false,
  },
  {
    id: 'bob',
    label: 'Bob',
    detail: 'Receive the payment and inspect your own activity.',
    recommended: false,
    extra: false,
  },
];
