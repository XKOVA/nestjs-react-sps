import type { Operation, PaymentReview, Session } from '@starter/contracts';
import {
  handoffTour,
  welcomeTour,
  type DemoTourStage,
} from '../components/DemoTour.js';
import type { Journey } from '../components/Experience.js';

/** Describes wallet/funding/review/recipient chapters from validated projections; no requests or side effects. */
export function walletTour(
  session: Session,
  tab: string,
  activity: Operation[],
  operation: Operation | undefined,
  review: PaymentReview | undefined,
  detail: Operation | undefined,
  journey: Journey,
): DemoTourStage {
  if (!session.signedIn)
    return welcomeTour(
      'Wallet and SPS Payments',
      'alice',
      'Open Alice’s wallet, add test funds, inspect her receive destination, review and separately authorize a payment, then inspect Bob’s incoming activity. All balances and signatures are synthetic.',
    );
  const incoming = activity.some(
    (o) =>
      o.kind === 'payment' &&
      o.recipient === session.actor &&
      o.status === 'confirmed',
  );
  const payment =
    operation?.kind === 'payment'
      ? operation
      : activity.find((o) => o.kind === 'payment');
  const prefix = `${session.actor}:`;
  if (detail)
    return {
      id: `${prefix}detail:${detail.id}`,
      title: 'Inspect the Saved Activity',
      instruction:
        'Read the saved outcome, then close the detail dialog. Sign out when you finish exploring.',
      actionTarget: '.operation-detail-dialog .dialog-heading button',
      complete:
        incoming && detail.kind === 'payment' && detail.status === 'confirmed',
      points: [
        {
          target: '.operation-detail-dialog .information-content',
          title: 'Your Authorized Activity Detail',
          body: 'The server scopes this record to the signed-in member. The saved status determines the outcome; opening a dialog does not confirm a payment.',
        },
        {
          target: '.operation-detail-dialog .dialog-heading button',
          title: 'Finish and Keep Sessions Separate',
          body: 'This completes the synthetic recipient view. Close this dialog and use Sign Out when done. Real SSO, fresh authorization and wallet signing are separate live capabilities.',
        },
      ],
    };
  if (review)
    return {
      id: `${prefix}review:${review.id}`,
      title: 'Review Before Authorizing',
      instruction:
        'Check the exact recipient, amount, fee, total and network, then choose Simulate Authorization yourself.',
      actionTarget: 'authorize-payment',
      points: [
        {
          target: '#payment-form dl',
          title: 'Inspect the Frozen Intent',
          body: 'The server created this exact review. The fee and total are visible; editing requires a new review.',
        },
        {
          target: 'authorize-payment',
          title: 'Authorize as a Separate Step',
          body: 'Login is not a payment signature. This preview control simulates fresh authorization; it does not create a real proof or wallet signature.',
        },
      ],
    };
  if (operation?.kind === 'funding' && operation.status !== 'confirmed')
    return {
      id: `${prefix}funding:${operation.id}:${operation.status}`,
      title: 'Follow the Funding Request',
      instruction:
        'Wait for the saved funding record or refresh its existing status.',
      actionTarget: 'refresh-operation',
      waiting: true,
      points: [
        {
          target: '#operation-state',
          title: 'Funding Is Not Confirmed Yet',
          body: 'The saved status is authoritative. A request acknowledgment or timeout does not prove that funding succeeded or failed.',
        },
      ],
    };
  if (
    incoming &&
    !(operation?.kind === 'payment' && operation.sender === session.actor)
  )
    return ['Overview', 'Activity'].includes(tab)
      ? {
          id: `${prefix}incoming`,
          title: 'Check the Recipient’s Side',
          instruction:
            'Select the incoming payment row to inspect its saved detail.',
          actionTarget: '.activity-row',
          points: [
            {
              target: '#activity-section',
              title: 'Bob Sees His Own Incoming Record',
              body: 'The fixture session is now the recipient’s. Its activity and balance are separate from the sender’s workspace.',
            },
            {
              target: '.activity-row',
              title: 'Open the Saved Payment',
              body: 'Select the incoming payment to inspect its status and amount. It opens a read-only dialog.',
            },
          ],
        }
      : {
          id: `${prefix}open-activity`,
          title: 'Open Recipient Activity',
          instruction: 'Open Activity to inspect your incoming payment.',
          actionTarget: 'nav-activity',
          points: [
            {
              target: 'nav-activity',
              title: 'Use Your Member Activity',
              body: 'This member can inspect only their own authorized records. Open Activity to continue.',
            },
          ],
        };
  if (payment?.status === 'confirmed' && journey.actor)
    return handoffTour(
      `${prefix}recipient:${payment.id}`,
      journey.title,
      journey.description,
    );
  if (payment && payment.status !== 'confirmed')
    return {
      id: `${prefix}payment:${payment.id}:${payment.status}`,
      title: journey.title,
      instruction:
        'Follow this saved payment. Refresh its status before considering another attempt.',
      actionTarget: 'journey-next',
      waiting: true,
      points: [
        {
          target: '#journey',
          title: 'Submission Is Separate from Confirmation',
          body: 'Pending, held, blocked, failed and unknown are distinct states. Only a saved confirmed outcome establishes synthetic completion; the tour never retries a payment.',
        },
      ],
    };
  if (tab === 'Send')
    return {
      id: `${prefix}payment-form`,
      title: 'Prepare the Payment Review',
      instruction:
        'Choose an exact decimal amount, then select Review Payment. No funds move at this step.',
      actionTarget: '#amount',
      points: [
        {
          target: '#recipient',
          title: 'Check the Other Member',
          body: 'This fixture sends to the other member. Backend ownership checks still determine which wallet can be used.',
        },
        {
          target: '#amount',
          title: 'Enter an Exact Amount',
          body: 'Use up to six decimal places. Amounts stay decimal strings and integer base units; they are never rounded through floating point.',
        },
        {
          target: 'review-payment',
          title: 'Prepare, Then Inspect',
          body: 'Review Payment creates a frozen review. You will authorize that exact intent separately on the next chapter.',
        },
      ],
    };
  if (
    !activity.some((o) => o.kind === 'funding' && o.status === 'confirmed') &&
    tab === 'Overview'
  )
    return {
      id: `${prefix}fund-wallet`,
      title: 'Open and Fund Your Preview Wallet',
      instruction:
        'Keep or edit the example funding amount and choose Add Synthetic Funds. These are capped test credits.',
      actionTarget: '#fund-amount',
      points: [
        {
          target: 'wallet-summary',
          title: 'Your Member Wallet',
          body: 'The starting balance and receive destination are synthetic. No private key or live API credential is held in this browser.',
        },
        {
          target: '#fund-amount',
          title: 'Add Test Funds',
          body: 'Funding is capped at 1,000 per request and 10,000 per member per run. The starting wallet can already make a payment; funding teaches the extra path.',
        },
        {
          target: 'add-funds',
          title: 'Make the Funding Request Yourself',
          body: 'After you request funding, the guide waits for the saved outcome. It never repeats the request for you.',
        },
      ],
    };
  if (!['Overview', 'Receive'].includes(tab))
    return {
      id: `${prefix}open-wallet`,
      title: 'Return to Your Wallet',
      instruction:
        'Open Overview to continue with funding and your receive destination.',
      actionTarget: 'nav-overview',
      points: [
        {
          target: 'nav-overview',
          title: 'Open the Wallet Overview',
          body: 'The tour resumes from your current records without resetting the fixture state.',
        },
      ],
    };
  return {
    id: `${prefix}open-send:${tab}`,
    title: 'Inspect Receive, Then Send',
    instruction:
      'You can copy your preview destination. Open Send when you are ready to prepare a payment.',
    actionTarget: 'nav-send',
    points: [
      {
        target: '.copy-address',
        title: 'Your Preview Receive Destination',
        body: 'Copy gives visible feedback. This fixture identifier is not an on-chain address and cannot receive real assets.',
      },
      {
        target: 'nav-send',
        title: 'Continue to the Payment Form',
        body: 'Open Send to review a payment to the other member. Navigation changes no balance and sends no payment.',
      },
    ],
  };
}
