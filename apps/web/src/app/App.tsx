import { useEffect, useRef, useState, type FormEvent } from 'react';
import { z } from 'zod';
import {
  activitySchema,
  operationSchema,
  paymentReviewSchema,
  sessionSchema,
  walletSchema,
  type Operation,
  type PaymentReview,
  type Session,
  type Wallet,
} from '@starter/contracts';
import { request } from '../api/client.js';
import { PaymentForm } from '../features/payments/PaymentForm.js';
import {
  AmountField,
  CopyAddress,
  JourneyGuide,
  JourneyProgress,
  RoleCards,
  RoleSwitcher,
  StatusHelp,
  TechnicalDetails,
  statusLabel,
  focusSection,
  type Journey,
} from '../components/Experience.js';
import { amountError, displayAmount } from '../components/amount.js';
import { demoRoles } from './demoRoles.js';
import { DemoGuide } from '../components/DemoGuide.js';
import { useDemoTour, TourControls } from '../components/DemoTour.js';
import { walletTour } from './tour.js';
import {
  useNotifications,
  useResultNotifications,
  InformationDialog,
  type Notice,
} from '../components/Notifications.js';

const okSchema = z.object({ ok: z.literal(true) });
const terminal = new Set([
  'confirmed',
  'review',
  'blocked',
  'failed',
  'unknown',
]);

/** Credential-free member journey. Every authorization and settlement shown here is synthetic. */
export function App() {
  const [session, setSession] = useState<Session>({ signedIn: false });
  const [loading, setLoading] = useState(true);
  const [wallet, setWallet] = useState<Wallet>();
  const [activity, setActivity] = useState<Operation[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [tab, setTab] = useState('Overview');
  const {
    notify,
    update,
    error: notifyError,
    clear,
    dismiss,
  } = useNotifications();
  const [busy, setBusy] = useState(false);
  const [amount, setAmount] = useState('10');
  const [fundAmount, setFundAmount] = useState('100');
  const [scenario, setScenario] =
    useState<PaymentReview['scenario']>('confirmed');
  const [review, setReview] = useState<PaymentReview>();
  const [operation, setOperation] = useState<Operation>();
  const [pollExpired, setPollExpired] = useState(false);
  const [detail, setDetail] = useState<Operation>();
  const mutationKey = useRef<string | null>(null);
  const fundAttempt = useRef<{ amount: string; key: string } | null>(null);
  const mounted = useRef(true);
  const working = useRef(false);
  const csrf = session.signedIn ? session.csrf : undefined;

  async function refresh() {
    const nextSession = await request('/auth/session', sessionSchema);
    setSession(nextSession);
    if (!nextSession.signedIn) {
      setWallet(undefined);
      setActivity([]);
      return;
    }
    const [nextWallet, page] = await Promise.all([
      request('/wallets', walletSchema),
      request('/activity', activitySchema),
    ]);
    setWallet(nextWallet);
    setActivity(page.items);
    setCursor(page.nextCursor);
  }
  useEffect(() => {
    mounted.current = true;
    void refresh()
      .catch((e) => notifyError(e, 'sps-load'))
      .finally(() => setLoading(false));
    return () => {
      mounted.current = false;
    };
  }, []);

  useEffect(() => {
    if (!operation || terminal.has(operation.status)) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    const deadline = Date.now() + 15_000;
    let delay = 300;
    async function poll() {
      if (Date.now() > deadline) {
        setPollExpired(true);
        notifyError(
          'Polling stopped. The outcome remains unresolved; refresh the existing operation.',
          'sps-poll',
        );
        return;
      }
      try {
        const next = await request(
          `/operations/${operation!.id}`,
          operationSchema,
          { signal: controller.signal },
        );
        if (controller.signal.aborted) return;
        setOperation(next);
        if (terminal.has(next.status)) {
          await refresh();
          return;
        }
      } catch {
        if (!controller.signal.aborted) {
          setPollExpired(true);
          notifyError(
            'Status is unavailable. Refresh the existing operation; no failure is implied.',
            'sps-poll',
          );
        }
        return;
      }
      delay = Math.min(delay * 2, 2000);
      timer = setTimeout(() => void poll(), delay);
    }
    timer = setTimeout(() => void poll(), delay);
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [operation?.id, operation?.status]);

  async function run(
    action: () => Promise<void>,
    feedback: Pick<Notice, 'title' | 'message'> | null = null,
  ) {
    if (working.current) return false;
    working.current = true;
    dismiss('sps-action-error');
    setBusy(true);
    const notice = notify({
      kind: 'pending',
      title: 'Working on Your Step',
      message: 'Please wait while the preview checks this request.',
      key: 'sps-action',
    });
    try {
      await action();
      if (feedback) update(notice, { kind: 'info', ...feedback });
      else dismiss(notice);
      return true;
    } catch (e) {
      dismiss(notice);
      if (mounted.current) notifyError(e, 'sps-action-error');
      return false;
    } finally {
      working.current = false;
      if (mounted.current) setBusy(false);
    }
  }
  function startPayment(event: FormEvent) {
    event.preventDefault();
    if (!session.signedIn) return;
    void run(
      async () => {
        const result = await request('/payments/review', paymentReviewSchema, {
          body: {
            recipient: session.actor === 'alice' ? 'bob' : 'alice',
            amount,
            scenario,
          },
          csrf,
        });
        setReview(result);
        mutationKey.current = crypto.randomUUID();
        setOperation(undefined);
      },
      {
        title: 'Payment Review Ready',
        message:
          'Check the recipient, amount and fee, then choose whether to authorize.',
      },
    );
  }
  function fund(event: FormEvent) {
    event.preventDefault();
    void run(
      async () => {
        if (!fundAttempt.current || fundAttempt.current.amount !== fundAmount)
          fundAttempt.current = {
            amount: fundAmount,
            key: crypto.randomUUID(),
          };
        const op = await request('/funding', operationSchema, {
          body: { amount: fundAmount },
          csrf,
          key: fundAttempt.current.key,
        });
        setOperation(op);
        setPollExpired(false);
        fundAttempt.current = null;
      },
      {
        title: 'Funding Request Saved',
        message: 'Your test funding request is saved. Watch its status here.',
      },
    );
  }
  function authorize() {
    if (!review) return;
    void run(
      async () => {
        const op = await request('/preview/authorize', operationSchema, {
          body: { reviewId: review.id, digest: review.digest },
          csrf,
          key: mutationKey.current!,
        });
        setOperation(op);
        setReview(undefined);
        setPollExpired(false);
      },
      {
        title: 'Authorization Submitted',
        message:
          'Your demo payment was submitted. Wait for its confirmation here.',
      },
    );
  }

  function chooseActor(actor: string) {
    clear();
    return run(async () => {
      await request('/preview/login', okSchema, { body: { actor } });
      setReview(undefined);
      setOperation(undefined);
      setDetail(undefined);
      setPollExpired(false);
      mutationKey.current = null;
      fundAttempt.current = null;
      setActivity([]);
      setWallet(undefined);
      setTab('Overview');
      await refresh();
      if (!document.querySelector('dialog[open]'))
        focusSection('workspace-start');
    }, null);
  }
  const lastPayment =
    operation?.kind === 'payment'
      ? operation
      : activity.find((item) => item.kind === 'payment');
  const received =
    session.signedIn &&
    activity.some(
      (item) =>
        item.kind === 'payment' &&
        item.recipient === session.actor &&
        item.status === 'confirmed',
    );
  useResultNotifications(
    operation
      ? [
          {
            key: `operation:${operation.id}`,
            status: operation.status,
            noun: operation.kind === 'funding' ? 'Funding' : 'Payment',
            detail: `${operation.amount} DEMO_USDC · ${operation.sender} → ${operation.recipient} · ${operation.note}`,
          },
        ]
      : [],
    session.signedIn ? session.actor : undefined,
  );
  const journey: Journey = {
    steps: [
      { label: 'Open Wallet', complete: !!wallet },
      { label: 'Review a Payment', complete: !!review || !!lastPayment },
      { label: 'Authorize Preview', complete: !!lastPayment },
      { label: 'Check Outcome', complete: lastPayment?.status === 'confirmed' },
      { label: 'Recipient Activity', complete: received },
    ],
    ...(received &&
    !review &&
    !(operation?.kind === 'payment' && operation.sender === session.actor)
      ? {
          title: 'You Can See the Recipient’s Side',
          description:
            'This member sees only their own incoming activity. You have completed the synthetic wallet-to-payment walkthrough.',
          action: 'View Activity',
          target: 'activity',
        }
      : !review && lastPayment?.status === 'confirmed' && session.signedIn
        ? {
            title: 'Now Check the Recipient’s Activity',
            description:
              'The saved synthetic payment is confirmed. Continue as its recipient to inspect the incoming record.',
            action: `Continue as ${lastPayment.recipient === 'alice' ? 'Alice' : 'Bob'}`,
            actor: lastPayment.recipient,
          }
        : !review && lastPayment && lastPayment.status !== 'confirmed'
          ? {
              title:
                lastPayment.status === 'unknown'
                  ? 'The Outcome Is Unresolved'
                  : lastPayment.status === 'pending'
                    ? 'Following Your Saved Payment'
                    : 'Review the Saved Outcome',
              description:
                'Submission does not mean completion. Refresh the existing payment before starting another reviewed action.',
              action: 'Refresh Payment Status',
              target: 'refresh',
            }
          : review
            ? {
                title: 'Check the Exact Payment Before Authorizing',
                description:
                  'The recipient, network, amount and fee are frozen below. Editing requires a new review; login alone never signs a payment.',
                action: 'Go to Payment Review',
                target: 'payment',
              }
            : {
                title: 'Send Your First Test Payment',
                description:
                  'Your preview wallet already has a starting balance. Review a payment to the other member, or add test funds first to explore funding.',
                action: 'Review a Payment',
                target: 'payment',
              }),
  };
  function nextStep() {
    if (journey.actor) {
      void chooseActor(journey.actor);
      return;
    }
    if (journey.target === 'activity') {
      setTab('Activity');
      focusSection('activity-section');
      return;
    }
    if (journey.target === 'refresh' && lastPayment) {
      void run(async () => {
        setOperation(
          await request(`/operations/${lastPayment.id}`, operationSchema),
        );
        await refresh();
      });
      return;
    }
    setTab('Send');
    focusSection('payment-form');
  }
  useDemoTour(
    walletTour(session, tab, activity, operation, review, detail, journey),
    busy || loading,
  );
  return (
    <>
      <a className="skip" href="#main">
        Skip to content
      </a>
      <div className="preview-banner" role="region" aria-label="Preview mode">
        <strong>PREVIEW</strong> Synthetic identities and test balances. No real
        SSO, signing or money movement.
      </div>
      <div className="shell">
        <aside>
          <a className="brand" href="/">
            XKOVA<span>DEVELOPER STARTER</span>
          </a>
          <div className="rail-label">MEMBER WORKSPACE</div>
          <nav aria-label="Main navigation">
            {['Overview', 'Send', 'Receive', 'Activity'].map((item) => (
              <button
                key={item}
                data-tour-id={`nav-${item.toLowerCase()}`}
                aria-current={tab === item ? 'page' : undefined}
                onClick={() => {
                  setTab(item);
                  setDetail(undefined);
                }}
              >
                {item}
              </button>
            ))}
          </nav>
          <DemoGuide actor={session.signedIn ? session.actor : undefined} />
          <div className="rail-footer">
            <span className="status-dot" /> Preview network
            <p>Local fixtures · resets on restart</p>
            <a href="/api/openapi.json">Application API ↗</a>
          </div>
        </aside>
        <div className="workspace">
          <header>
            <span className="breadcrumb">SPS / {tab}</span>
            <span className="sandbox-pill">SYNTHETIC SANDBOX</span>
            {session.signedIn && session.mode === 'preview' && (
              <RoleSwitcher
                roles={demoRoles}
                current={session.actor}
                busy={busy}
                onChoose={chooseActor}
              />
            )}
            {session.signedIn && (
              <button
                disabled={busy}
                className="quiet"
                onClick={() => {
                  clear();
                  void run(
                    async () => {
                      await request('/auth/logout', okSchema, {
                        body: {},
                        csrf,
                      });
                      setSession({ signedIn: false });
                      setWallet(undefined);
                      setActivity([]);
                      setReview(undefined);
                      setOperation(undefined);
                      setDetail(undefined);
                      mutationKey.current = null;
                      fundAttempt.current = null;
                    },
                    {
                      title: 'Signed Out',
                      message: 'The application session has been closed.',
                    },
                  );
                }}
              >
                Sign Out {session.displayName}
              </button>
            )}
          </header>
          <main id="main">
            {loading ? (
              <p role="status">Loading your workspace…</p>
            ) : !session.signedIn ? (
              <section className="welcome card">
                <p className="eyebrow">BUILD ON XKOVA</p>
                <h1>
                  A Wallet Journey,
                  <br />
                  Ready to Explore.
                </h1>
                <p>
                  Try funding, review a payment and follow its status with two
                  synthetic members.
                </p>
                <TourControls />
                <RoleCards
                  roles={demoRoles}
                  busy={busy}
                  onChoose={(actor) => {
                    void chooseActor(actor);
                  }}
                />
                <details className="learn-more">
                  <summary>What Will I Learn?</summary>
                  <p className="muted">
                    Open a member wallet, review a payment and its fee,
                    authorize a local simulation, then inspect the recipient’s
                    activity. No account, keys or real funds are needed.
                  </p>
                </details>
                <p className="muted">
                  This preview uses synthetic identities. Auth0 and Cognito
                  compatibility is not yet verified.
                </p>
              </section>
            ) : (
              <>
                <div className="page-title" id="workspace-start">
                  <div>
                    <p className="eyebrow">
                      {session.displayName.toUpperCase()}’S WORKSPACE
                    </p>
                    <h1>
                      {tab === 'Overview'
                        ? 'Your Wallet, at a Glance.'
                        : tab === 'Send'
                          ? 'Send a Test Payment.'
                          : tab === 'Receive'
                            ? 'Receive Test Funds.'
                            : 'Your Activity.'}
                    </h1>
                    <p className="muted">
                      Explore the SPS flow with DEMO_USDC on the local preview
                      network.
                    </p>
                  </div>
                  <span
                    className="avatar"
                    aria-label={`Signed in as ${session.displayName}`}
                  >
                    {session.displayName[0]}
                  </span>
                </div>
                <JourneyProgress journey={journey} />
                {wallet && (
                  <div className="stats">
                    <section
                      className="balance card"
                      data-tour-id="wallet-summary"
                    >
                      <span className="eyebrow">AVAILABLE BALANCE</span>
                      <div className="balance-value">
                        {displayAmount(wallet.available)}
                        <small>DEMO_USDC</small>
                      </div>
                      <p className="muted">
                        Total balance {displayAmount(wallet.balance)} · 6
                        decimal places
                      </p>
                    </section>
                    <section className="card wallet-state">
                      <span className="eyebrow">WALLET STATUS</span>
                      <h2>
                        <span className="status-dot" /> Preview Ready
                      </h2>
                      <p className="muted">
                        Synthetic wallet. Canonical XKOVA provisioning is
                        pending live integration.
                      </p>
                    </section>
                  </div>
                )}
                {(tab === 'Overview' || tab === 'Receive') && (
                  <div className="two-col">
                    <section className="card">
                      <p className="eyebrow">TEST YOUR INTEGRATION</p>
                      <h2>Add Test Funds</h2>
                      <p className="muted">
                        Up to 1,000 per request · 10,000 per member per run.
                      </p>
                      <form onSubmit={fund} data-tour-id="funding-form">
                        <AmountField
                          id="fund-amount"
                          label="Amount in DEMO_USDC"
                          value={fundAmount}
                          onChange={setFundAmount}
                          hint="Add up to 1,000 test credits per request. Wait for the saved funding request to confirm."
                        />
                        <button
                          data-tour-id="add-funds"
                          disabled={busy || !!amountError(fundAmount)}
                        >
                          Add Synthetic Funds
                        </button>
                      </form>
                    </section>
                    <section className="card">
                      <p className="eyebrow">RECEIVE</p>
                      <h2>Your Preview Destination</h2>
                      {wallet && <CopyAddress address={wallet.address} />}
                      <p className="muted">
                        Preview network · DEMO_USDC only. This is a fixture
                        identifier, not an on-chain address.
                      </p>
                      <button
                        className="secondary"
                        onClick={() => setTab('Send')}
                      >
                        Send to Another Member →
                      </button>
                    </section>
                  </div>
                )}
                {tab === 'Send' && (
                  <PaymentForm
                    actor={session.actor}
                    review={review}
                    amount={amount}
                    scenario={scenario}
                    busy={busy}
                    onSubmit={startPayment}
                    onAmount={setAmount}
                    onScenario={setScenario}
                    onAuthorize={authorize}
                    onEdit={() => setReview(undefined)}
                  />
                )}
                {operation && (
                  <section
                    className="card operation"
                    role="status"
                    aria-live="polite"
                  >
                    <span className={`state ${operation.status}`}>
                      {statusLabel(operation.status)}
                    </span>
                    <h2>
                      {operation.kind === 'funding'
                        ? 'Test Funding'
                        : 'Test Payment'}{' '}
                      {statusLabel(operation.status)}
                    </h2>
                    <StatusHelp
                      status={operation.status}
                      noun={
                        operation.kind === 'funding' ? 'Funding' : 'Payment'
                      }
                    />
                    <TechnicalDetails>
                      <p>{operation.note}</p>
                      <code>{operation.id}</code>
                    </TechnicalDetails>
                    {pollExpired && (
                      <p className="notice">
                        Status is still unknown. A polling timeout does not mean
                        failure. Check the existing operation before retrying.
                      </p>
                    )}
                    <button
                      className="secondary"
                      data-tour-id="refresh-operation"
                      onClick={() =>
                        void run(async () => {
                          setOperation(
                            await request(
                              `/operations/${operation.id}`,
                              operationSchema,
                            ),
                          );
                          await refresh();
                        })
                      }
                    >
                      Refresh Existing Operation
                    </button>
                  </section>
                )}
                {(tab === 'Activity' || tab === 'Overview') && (
                  <section className="card" id="activity-section">
                    <div className="section-heading">
                      <h2>Recent Activity</h2>
                      <button
                        className="quiet"
                        disabled={busy}
                        onClick={() => void run(refresh)}
                      >
                        Refresh Activity
                      </button>
                    </div>
                    {activity.length === 0 ? (
                      <p className="empty">
                        No activity yet. Add test funds to start the journey.
                      </p>
                    ) : (
                      <ul className="activity">
                        {activity.map((op) => (
                          <li key={op.id}>
                            <button
                              className="activity-row"
                              onClick={() =>
                                void run(async () =>
                                  setDetail(
                                    await request(
                                      `/operations/${op.id}`,
                                      operationSchema,
                                    ),
                                  ),
                                )
                              }
                            >
                              <span>
                                <strong>
                                  {op.kind === 'funding'
                                    ? 'Test Funding'
                                    : `${op.sender} → ${op.recipient}`}
                                </strong>
                                <small>
                                  {new Date(op.createdAt).toLocaleString()}
                                </small>
                              </span>
                              <span>
                                {op.amount}
                                <small className={`state ${op.status}`}>
                                  {op.status}
                                </small>
                              </span>
                            </button>
                          </li>
                        ))}
                      </ul>
                    )}
                    {cursor && (
                      <button
                        className="secondary"
                        disabled={busy}
                        onClick={() =>
                          void run(async () => {
                            const page = await request(
                              `/activity?cursor=${encodeURIComponent(cursor)}`,
                              activitySchema,
                            );
                            setActivity((old) => [...old, ...page.items]);
                            setCursor(page.nextCursor);
                          })
                        }
                      >
                        Load More Activity
                      </button>
                    )}
                    {detail && (
                      <InformationDialog
                        open={true}
                        title="Operation Detail"
                        className="operation-detail-dialog"
                        onClose={() => setDetail(undefined)}
                      >
                        <div className="notice">
                          <p>
                            {detail.kind} · {detail.status} · {detail.amount}{' '}
                            DEMO_USDC
                          </p>
                          <p>{detail.note}</p>
                          <TechnicalDetails>
                            <code>{detail.id}</code>
                          </TechnicalDetails>
                        </div>
                      </InformationDialog>
                    )}
                  </section>
                )}
                <JourneyGuide journey={journey} busy={busy} onNext={nextStep} />
                <TourControls />
              </>
            )}
            <footer>
              Built with NestJS + React / Vite{' '}
              <span>Reference application · preview 0.1</span>
            </footer>
          </main>
        </div>
      </div>
    </>
  );
}
