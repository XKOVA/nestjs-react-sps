import { useEffect, useRef, useState } from 'react';
import { z } from 'zod';
import {
  liveProfileSchema,
  liveSessionSchema,
  liveWalletsSchema,
  memberProviderIdSchema,
  type LiveSession,
  type MemberProviderId,
  type Runtime,
} from '@starter/contracts';
import { request } from '../api/client.js';
import { isInterruptedMutation, isSessionEnded } from './mutation-recovery.js';
import {
  InformationDialog,
  useNotifications,
} from '../components/Notifications.js';
import './sandbox.css';
import { SandboxProduct } from './SandboxProduct.js';

type SandboxRuntime = Extract<Runtime, { mode: 'sandbox' }>;
type View = {
  session: LiveSession | null;
  profile: z.infer<typeof liveProfileSchema> | null;
  wallets: z.infer<typeof liveWalletsSchema>['wallets'] | null;
};
const blank: View = { session: null, profile: null, wallets: null };
const ok = z.object({ ok: z.literal(true) }).strict();
const launch = z
  .object({
    authorizationUrl: z
      .url()
      .refine((value) => new URL(value).protocol === 'https:'),
  })
  .strict();
const completion = z.object({ complete: z.boolean() }).strict();
/** Button and status label for a provider slot. Rename `oidc` to your provider's name if you use that slot. */
const providerName = (provider: MemberProviderId) =>
  provider === 'auth0'
    ? 'Auth0'
    : provider === 'cognito'
      ? 'Amazon Cognito'
      : 'Single Sign-On';

/** Real confidential member-session interface. This component never imports preview actors or grants financial authority from login. */
export function SandboxApp({ runtime }: { runtime: SandboxRuntime }) {
  const [view, setView] = useState<View>(blank);
  const [busy, setBusy] = useState(true);
  const [details, setDetails] = useState(false);
  const [recovery, setRecovery] = useState<MemberProviderId | null>(null);
  const [guideOpen, setGuideOpen] = useState(
    () => !window.matchMedia('(max-width: 700px)').matches,
  );
  const generation = useRef(0),
    working = useRef(false),
    alive = useRef(true);
  const { notify, error, clear } = useNotifications();

  /** The BFF ended the session after an upstream authentication failure: return to sign-in. */
  function endSession() {
    if (!alive.current) return;
    generation.current++;
    setDetails(false);
    setView({ ...blank, session: { signedIn: false } });
    clear();
    notify({
      kind: 'error',
      title: 'Sign In Again',
      message: 'Your session ended. Sign in again.',
      key: 'session-ended',
    });
  }

  async function read(signal?: AbortSignal) {
    const version = ++generation.current;
    const session = await request('/live/session', liveSessionSchema, {
      signal,
    });
    if (signal?.aborted || version !== generation.current) return;
    if (!session.signedIn) {
      setView({ ...blank, session });
      return;
    }
    const [profile, wallets] = await Promise.allSettled([
      request('/live/profile', liveProfileSchema, { signal }),
      request('/live/wallets', liveWalletsSchema, { signal }),
    ]);
    if (signal?.aborted || version !== generation.current) return;
    if (
      [profile, wallets].some(
        (result) =>
          result.status === 'rejected' && isSessionEnded(result.reason),
      )
    ) {
      endSession();
      return;
    }
    const ownProfile =
      profile.status === 'fulfilled' &&
      profile.value.accountHolderId === session.accountHolderId
        ? profile.value
        : null;
    setView({
      session,
      profile: ownProfile,
      wallets: wallets.status === 'fulfilled' ? wallets.value.wallets : null,
    });
    if (!ownProfile)
      error(
        profile.status === 'rejected'
          ? profile.reason
          : new Error('The member profile could not be bound to this session'),
        'member-profile',
      );
    if (wallets.status === 'rejected') error(wallets.reason, 'member-wallets');
  }

  useEffect(() => {
    alive.current = true;
    const controller = new AbortController();
    const marker = new URLSearchParams(window.location.search);
    const provider = memberProviderIdSchema.safeParse(
      marker.get('provider'),
    ).data;
    if (marker.has('auth')) {
      if (marker.get('auth') === 'recoverable' && provider) {
        setRecovery(provider);
        notify({
          kind: 'error',
          title: 'Sign-In Needs Recovery',
          message:
            'The provider proof was saved. You can deliberately retry completion without another provider-code exchange.',
          key: 'sign-in-recovery',
        });
      } else
        error(
          new Error(
            'Sign-in could not be completed. Start a fresh sign-in when ready.',
          ),
          'sign-in',
        );
      window.history.replaceState({}, '', window.location.pathname);
    }
    void read(controller.signal)
      .catch((reason: unknown) => {
        if (controller.signal.aborted) return;
        // The session itself ended (a customer-OIDC session lasts only as long as the provider ID token).
        if (isSessionEnded(reason)) endSession();
        else error(reason, 'session');
      })
      .finally(() => {
        if (!controller.signal.aborted) setBusy(false);
      });
    return () => {
      alive.current = false;
      generation.current++;
      controller.abort();
    };
  }, []);

  async function execute(work: () => Promise<void>) {
    if (working.current || busy) return;
    working.current = true;
    setBusy(true);
    try {
      await work();
    } catch (reason) {
      if (!alive.current) {
        /* Unmounted; nothing to report. */
      } else if (isSessionEnded(reason)) endSession();
      else {
        error(reason);
        // A lost response leaves the outcome unknown: re-read the session instead of sending it again.
        if (isInterruptedMutation(reason)) await read().catch(() => {});
      }
    } finally {
      working.current = false;
      if (alive.current) setBusy(false);
    }
  }
  async function signIn(provider: MemberProviderId) {
    await execute(async () => {
      notify({
        kind: 'pending',
        title: 'Opening Secure Sign-In',
        message: `Continue at ${providerName(provider)}. Credentials stay with your identity provider.`,
        key: 'sign-in',
      });
      const result = await request(`/auth/${provider}/start`, launch, {
        body: {},
      });
      window.location.assign(result.authorizationUrl);
    });
  }
  async function recover() {
    if (!recovery) return;
    await execute(async () => {
      const result = await request(`/auth/${recovery}/retry`, completion, {
        body: {},
      });
      if (!result.complete)
        throw new Error(
          'Completion is still unresolved. Keep this flow and retry deliberately later.',
        );
      setRecovery(null);
      clear();
      await read();
      notify({
        kind: 'success',
        title: 'Member Session Recovered',
        message: 'The saved provider proof completed this member session.',
      });
    });
  }
  async function refresh() {
    await execute(async () => {
      if (view.session?.signedIn)
        await request('/live/session/refresh', liveSessionSchema, {
          body: {},
          csrf: view.session.csrf,
        });
      await read();
    });
  }
  async function logout() {
    if (!view.session?.signedIn) return;
    const csrf = view.session.csrf;
    await execute(async () => {
      await request('/live/logout', ok, { body: {}, csrf });
      generation.current++;
      setDetails(false);
      setRecovery(null);
      setView({ ...blank, session: { signedIn: false } });
      clear();
      await read();
      notify({
        kind: 'success',
        title: 'Signed Out',
        message:
          'This application session was revoked. Your identity provider may retain its own sign-in session.',
      });
    });
  }

  const session = view.session;
  return (
    <>
      <div
        className="preview-banner"
        role="region"
        aria-label="Sandbox Environment"
      >
        <strong>SANDBOX</strong> Real provider sign-in and sandbox
        wallet/payment operations. Live signing and settlement acceptance remain
        unverified.
      </div>
      <div className="shell sandbox-shell">
        <aside>
          <a className="brand" href="/">
            XKOVA<span>DEVELOPER STARTER</span>
          </a>
          <p className="rail-label">MEMBER WALLET AND PAYMENTS</p>
          <nav>
            <a href="#member-session">Member Session</a>
            <a href="#existing-wallets">My Wallets</a>
            <a href="#sandbox-product">Fund And Send</a>
          </nav>
          <details
            className="sandbox-guide"
            open={guideOpen}
            onToggle={(event) => setGuideOpen(event.currentTarget.open)}
          >
            <summary>About This Integration</summary>
            <p>
              Learn how your existing identity provider connects to a
              confidential XKOVA member session and a canonical sandbox wallet.
            </p>
            <h3>The Flow</h3>
            <ol>
              <li>Sign in at your provider.</li>
              <li>
                The backend verifies and enrolls the exact provider identity.
              </li>
              <li>Accept required policies and provision your wallet.</li>
              <li>Fund it, then save an exact payment review.</li>
              <li>
                Complete fresh provider authorization and controlled wallet
                signing.
              </li>
              <li>Read the authoritative payment and incoming activity.</li>
              <li>Revoke this application session.</li>
            </ol>
            <h3>Who Does What</h3>
            <p>
              Your provider authenticates you. The backend holds proofs and
              XKOVA credentials. This browser receives safe member data and an
              opaque application cookie.
            </p>
            <h3>Separate Acceptance</h3>
            <p>
              Wallet provisioning, fresh action authorization, signing and
              confirmed settlement each need their own evidence. Application
              members do not gain institution staff authority.
            </p>
          </details>
        </aside>
        <div className="workspace">
          <header>
            <span>Member Session / Sandbox</span>
            <span className="badge">Real OIDC</span>
          </header>
          <main className="sandbox-main" aria-busy={busy}>
            <div className="page-title">
              <div>
                <p className="eyebrow">NESTJS + REACT / VITE</p>
                <h1>Your Member Wallet</h1>
                <p>
                  Use Auth0 or Amazon Cognito to establish and inspect your own
                  XKOVA member session.
                </p>
              </div>
            </div>
            <section className="card" id="member-session">
              <h2>Member Session</h2>
              {session === null ? (
                <>
                  <p role="status">
                    {busy
                      ? 'Checking the server session.'
                      : 'Session status is unavailable. Refresh the status before continuing.'}
                  </p>
                  <button disabled={busy} onClick={() => void refresh()}>
                    Refresh Status
                  </button>
                </>
              ) : !session.signedIn ? (
                <div data-testid="live-signed-out">
                  <p>
                    Choose a configured provider. Sign-in happens on its hosted
                    page.
                  </p>
                  {recovery && (
                    <div className="sandbox-recovery">
                      <h3>Saved Sign-In</h3>
                      <p>
                        A provider proof is available for explicit recovery.
                      </p>
                      <button disabled={busy} onClick={() => void recover()}>
                        Retry Saved Completion
                      </button>
                    </div>
                  )}
                  <div className="sandbox-actions">
                    {runtime.providers.map((provider) => (
                      <button
                        key={provider}
                        data-testid={`live-login-${provider}`}
                        disabled={busy}
                        onClick={() => void signIn(provider)}
                      >
                        Sign In With {providerName(provider)}
                      </button>
                    ))}
                  </div>
                </div>
              ) : (
                <div data-testid="live-signed-in">
                  <p>
                    <strong>Member session active</strong> through{' '}
                    {providerName(session.provider)}.
                  </p>
                  <dl>
                    <dt>Authority</dt>
                    <dd>Application member</dd>
                    <dt>Session Expiry</dt>
                    <dd>{new Date(session.expiresAt).toLocaleString()}</dd>
                    <dt>Profile State</dt>
                    <dd>{view.profile?.state ?? 'Read unavailable'}</dd>
                  </dl>
                  <button
                    className="secondary"
                    onClick={() => setDetails(true)}
                  >
                    View Session Details
                  </button>
                </div>
              )}
            </section>
            {session?.signedIn && (
              <section className="card" id="existing-wallets">
                <h2>Existing Wallets</h2>
                {view.wallets === null ? (
                  <p>
                    Wallet reads are unavailable. Use Refresh Session to check
                    the existing state.
                  </p>
                ) : view.wallets.length === 0 ? (
                  <>
                    <h3>No Wallets Yet</h3>
                    <p>
                      Provision your canonical wallet below, then refresh
                      readiness before funding or sending.
                    </p>
                  </>
                ) : (
                  <ul className="sandbox-wallets">
                    {view.wallets.map((wallet) => (
                      <li key={wallet.id}>
                        <h3>
                          {wallet.state === 'active'
                            ? 'Active Wallet'
                            : 'Decommissioned Wallet'}
                        </h3>
                        <p className="sandbox-address">{wallet.address}</p>
                        <p>
                          Chain {wallet.chainId} · Monitoring:{' '}
                          {wallet.monitoringStatus}
                        </p>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            )}
            {session?.signedIn && (
              <SandboxProduct
                key={session.accountHolderId}
                session={session}
                wallets={view.wallets ?? []}
                onRefresh={read}
                onSessionEnded={endSession}
              />
            )}
            <section className="card sandbox-boundary">
              <h2>What This Step Proves</h2>
              <p>
                Provider authentication, external-member enrollment and a
                confidential session are distinct from wallet authority. A
                successful login or readiness result does not prove a signature
                or a settled payment.
              </p>
              <p>
                Institution staff and treasury contracts, provider assurance,
                signing and settlement remain separate acceptance work.
              </p>
            </section>
            {session?.signedIn && (
              <section
                className="card sandbox-actions"
                aria-label="Session Controls"
              >
                <button disabled={busy} onClick={() => void refresh()}>
                  Refresh Session
                </button>
                <button
                  className="secondary"
                  data-testid="live-logout"
                  disabled={busy}
                  onClick={() => void logout()}
                >
                  Sign Out
                </button>
              </section>
            )}
          </main>
        </div>
      </div>
      <InformationDialog
        open={details && !!session?.signedIn}
        title="Member Session Details"
        onClose={() => setDetails(false)}
      >
        {session?.signedIn && (
          <>
            <p>
              These identifiers describe your current member binding. They grant
              no additional authority.
            </p>
            <dl>
              <dt>Provider</dt>
              <dd>{providerName(session.provider)}</dd>
              <dt>Account Holder</dt>
              <dd className="sandbox-address" data-sensitive>
                {session.accountHolderId}
              </dd>
              <dt>Authority</dt>
              <dd>Application member</dd>
            </dl>
          </>
        )}
      </InformationDialog>
    </>
  );
}
