import type { FormEvent } from 'react';
import type { Actor, PaymentReview } from '@starter/contracts';
import { AmountField, DemoScenarios } from '../../components/Experience.js';
import { amountError } from '../../components/amount.js';

/** Displays an editable fixture payment or the immutable server review; never grants signing authority. */
export function PaymentForm({
  actor,
  review,
  amount,
  scenario,
  busy,
  onSubmit,
  onAmount,
  onScenario,
  onAuthorize,
  onEdit,
}: {
  actor: Actor;
  review?: PaymentReview;
  amount: string;
  scenario: PaymentReview['scenario'];
  busy: boolean;
  onSubmit: (event: FormEvent) => void;
  onAmount: (value: string) => void;
  onScenario: (value: PaymentReview['scenario']) => void;
  onAuthorize: () => void;
  onEdit: () => void;
}) {
  return (
    <section className="card send-card" id="payment-form">
      <p className="eyebrow">DIRECT PAYMENT</p>
      <h2>{review ? 'Review the Exact Intent' : 'Create a Payment Review'}</h2>
      {!review ? (
        <form onSubmit={onSubmit}>
          <label htmlFor="recipient">Recipient</label>
          <input
            id="recipient"
            value={
              actor === 'alice'
                ? 'Bob (synthetic member)'
                : 'Alice (synthetic member)'
            }
            readOnly
          />
          <AmountField
            id="amount"
            label="Amount in DEMO_USDC"
            value={amount}
            onChange={onAmount}
            hint="Use up to six decimal places. You will see the exact fee and total on the next step."
          />
          <DemoScenarios>
            <label htmlFor="scenario">Preview outcome</label>
            <select
              id="scenario"
              value={scenario}
              onChange={(e) =>
                onScenario(e.target.value as PaymentReview['scenario'])
              }
            >
              {['confirmed', 'review', 'blocked', 'failed', 'unknown'].map(
                (value) => (
                  <option key={value}>{value}</option>
                ),
              )}
            </select>
            <p className="muted">
              Fixture controls let you inspect each state without live services.
            </p>
          </DemoScenarios>
          <button
            data-tour-id="review-payment"
            disabled={busy || !!amountError(amount)}
          >
            Review Payment
          </button>
        </form>
      ) : (
        <>
          <dl>
            <dt>To</dt>
            <dd>{review.recipient}</dd>
            <dt>Amount</dt>
            <dd>{review.amount} DEMO_USDC</dd>
            <dt>Synthetic fee</dt>
            <dd>{review.fee} DEMO_USDC</dd>
            <dt>Total</dt>
            <dd>{review.total} DEMO_USDC</dd>
            <dt>Network</dt>
            <dd>{review.network}</dd>
            <dt>Expires</dt>
            <dd>{new Date(review.expiresAt).toLocaleTimeString()}</dd>
          </dl>
          <p className="notice">
            This button simulates the separate authorization step. It creates no
            real proof or wallet signature.
          </p>
          <div className="actions">
            <button
              data-tour-id="authorize-payment"
              disabled={busy}
              onClick={onAuthorize}
            >
              Simulate Authorization
            </button>
            <button className="secondary" disabled={busy} onClick={onEdit}>
              Edit Review
            </button>
          </div>
        </>
      )}
    </section>
  );
}
