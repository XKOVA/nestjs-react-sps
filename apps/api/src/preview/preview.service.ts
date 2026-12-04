import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { createHash, randomUUID } from 'node:crypto';
import type {
  Actor,
  Operation,
  PaymentReview,
  Wallet,
} from '@starter/contracts';
import { formatUnits, parseUnits } from '../payments/amount.js';

type InternalOperation = Operation & {
  scenario: PaymentReview['scenario'];
  readyAt: number;
};
type StoredReview = PaymentReview & { owner: Actor; usedOperation?: string };
const fee = 250_000n;

/** Isolated synthetic ledger. Never imported by a live integration or connected to upstreams. */
export class PreviewService {
  private balances = new Map<Actor, bigint>([
    ['alice', 100_000_000n],
    ['bob', 25_000_000n],
  ]);
  private operations = new Map<string, InternalOperation>();
  private reviews = new Map<string, StoredReview>();
  private attempts = new Map<
    string,
    { fingerprint: string; operation: string }
  >();
  constructor(private readonly now: () => number = Date.now) {}

  /** Computes spendable fixture balance including outstanding synthetic payment holds. */
  private available(actor: Actor): bigint {
    let held = 0n;
    for (const op of this.operations.values())
      if (
        op.kind === 'payment' &&
        op.sender === actor &&
        ['pending', 'review', 'unknown'].includes(op.status)
      )
        held += parseUnits(op.amount) + fee;
    return this.balances.get(actor)! - held;
  }

  /** A bounded local clock transition simulates settlement, never an upstream confirmation. */
  reconcile(): void {
    for (const op of this.operations.values()) {
      if (op.status !== 'pending' || op.readyAt > this.now()) continue;
      op.status = op.scenario;
      op.updatedAt = new Date(this.now()).toISOString();
      op.note = `Synthetic ${op.status}; no money moved on XKOVA.`;
      if (op.status !== 'confirmed') continue;
      const amount = parseUnits(op.amount);
      if (op.kind === 'payment')
        this.balances.set(
          op.sender,
          this.balances.get(op.sender)! - amount - fee,
        );
      this.balances.set(
        op.recipient,
        this.balances.get(op.recipient)! + amount,
      );
    }
  }

  /** Returns only the active fixture member's wallet. */
  wallet(actor: Actor): Wallet {
    this.reconcile();
    return {
      owner: actor,
      address: `preview:${actor}:wallet`,
      network: 'Preview network',
      asset: 'DEMO_USDC',
      decimals: 6,
      balance: formatUnits(this.balances.get(actor)!),
      available: formatUnits(this.available(actor)),
      readiness: 'synthetic_ready',
    };
  }

  /** Persists fixture attempt identity before simulated submission; retries return the same operation. */
  fund(actor: Actor, amountText: string, key: string): Operation {
    const amount = this.units(amountText);
    if (amount > 1_000_000_000n)
      throw new BadRequestException(
        'Preview funding is capped at 1000 DEMO_USDC per request',
      );
    return this.idempotent(actor, key, `fund:${amount}`, () => {
      const funded = [...this.operations.values()]
        .filter((op) => op.kind === 'funding' && op.recipient === actor)
        .reduce((sum, op) => sum + parseUnits(op.amount), 0n);
      if (funded + amount > 10_000_000_000n)
        throw new BadRequestException(
          'Preview funding allowance exhausted; restart the preview to reset fixtures',
        );
      return this.create('funding', actor, actor, amountText, 'confirmed');
    });
  }

  /** Freezes the exact amount, recipient, fee, asset and scenario for five minutes. */
  review(
    actor: Actor,
    input: {
      recipient: Actor;
      amount: string;
      scenario: PaymentReview['scenario'];
    },
  ): PaymentReview {
    this.reconcile();
    const amount = this.units(input.amount);
    if (actor === input.recipient)
      throw new BadRequestException('Choose the other synthetic member');
    if (amount + fee > this.available(actor))
      throw new BadRequestException('Insufficient available preview funds');
    const id = randomUUID();
    const immutable = {
      id,
      amount: formatUnits(amount),
      fee: formatUnits(fee),
      total: formatUnits(amount + fee),
      recipient: input.recipient,
      expiresAt: new Date(this.now() + 300_000).toISOString(),
      scenario: input.scenario,
      asset: 'DEMO_USDC' as const,
      network: 'Preview network' as const,
    };
    const digest = createHash('sha256')
      .update(JSON.stringify({ owner: actor, ...immutable }))
      .digest('hex');
    this.reviews.set(id, { ...immutable, digest, owner: actor });
    return { ...immutable, digest };
  }

  /** Simulates authorization of an unchanged review. It does not issue a real proof or signature. */
  authorize(
    actor: Actor,
    input: { reviewId: string; digest: string },
    key: string,
  ): Operation {
    const review = this.reviews.get(input.reviewId);
    if (!review || review.owner !== actor)
      throw new NotFoundException('Review not found');
    if (review.digest !== input.digest)
      throw new ConflictException('Reviewed intent changed');
    return this.idempotent(
      actor,
      key,
      `review:${review.id}:${review.digest}`,
      () => {
        if (review.usedOperation)
          return this.operations.get(review.usedOperation)!;
        if (Date.parse(review.expiresAt) <= this.now())
          throw new ConflictException(
            'Review expired; review the payment again',
          );
        this.reconcile();
        if (this.units(review.amount) + fee > this.available(actor))
          throw new ConflictException(
            'Available funds changed; review the payment again',
          );
        const op = this.create(
          'payment',
          actor,
          review.recipient,
          review.amount,
          review.scenario,
        );
        review.usedOperation = op.id;
        return op;
      },
    );
  }

  /** Authorizes detail reads for the sender or recipient, without disclosing unrelated resources. */
  detail(actor: Actor, id: string): Operation {
    this.reconcile();
    const op = this.operations.get(id);
    if (!op || (op.sender !== actor && op.recipient !== actor))
      throw new NotFoundException('Operation not found');
    return this.project(op);
  }

  /** Cursor pagination is applied only after member filtering. The cursor grants no authority. */
  activity(actor: Actor, cursor?: string) {
    this.reconcile();
    const items = [...this.operations.values()]
      .filter((op) => op.sender === actor || op.recipient === actor)
      .reverse();
    const start = cursor ? items.findIndex((op) => op.id === cursor) + 1 : 0;
    if (cursor && start === 0)
      throw new BadRequestException('Invalid activity cursor');
    const page = items.slice(start, start + 5);
    return {
      items: page.map((op) => this.project(op)),
      nextCursor: start + 5 < items.length ? page.at(-1)!.id : null,
    };
  }

  private units(value: string): bigint {
    try {
      return parseUnits(value);
    } catch {
      throw new BadRequestException(
        'Enter a positive decimal amount with at most six decimal places',
      );
    }
  }
  private idempotent(
    actor: Actor,
    key: string,
    fingerprint: string,
    create: () => Operation,
  ): Operation {
    if (!/^[a-zA-Z0-9_-]{16,100}$/.test(key))
      throw new BadRequestException('A valid Idempotency-Key is required');
    const scope = `${actor}:${key}`;
    const prior = this.attempts.get(scope);
    if (prior) {
      if (prior.fingerprint !== fingerprint)
        throw new ConflictException(
          'Idempotency key already used for different input',
        );
      return this.detail(actor, prior.operation);
    }
    const op = create();
    this.attempts.set(scope, { fingerprint, operation: op.id });
    return { ...op };
  }
  private create(
    kind: Operation['kind'],
    sender: Actor,
    recipient: Actor,
    amount: string,
    scenario: PaymentReview['scenario'],
  ): Operation {
    const timestamp = new Date(this.now()).toISOString();
    const op: InternalOperation = {
      id: randomUUID(),
      kind,
      amount: formatUnits(this.units(amount)),
      fee: kind === 'funding' ? '0.000000' : formatUnits(fee),
      sender,
      recipient,
      status: 'pending',
      createdAt: timestamp,
      updatedAt: timestamp,
      note: 'Synthetic submission pending; no real signing or settlement.',
      scenario,
      readyAt: this.now() + 500,
    };
    this.operations.set(op.id, op);
    return this.project(op);
  }
  private project({
    scenario: _scenario,
    readyAt: _readyAt,
    ...safe
  }: InternalOperation): Operation {
    return { ...safe };
  }
}
