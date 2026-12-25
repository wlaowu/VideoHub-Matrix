import { z } from 'zod';
const integer = z.number().int().min(0).max(1e12);
const identifier = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/);
const owner = z
  .object({ origin: z.string().url(), product_id: z.literal('publisher'), account_id: identifier })
  .strict();
const locator = z.object({ source: z.literal('business'), id: identifier }).strict();
const summary = z
  .object({
    billingVersion: z.literal(1),
    productId: z.literal('publisher'),
    availableCredits: integer,
    heldCredits: integer,
    spentCredits: integer,
    version: integer,
    billingMode: z.enum(['unpriced', 'trial']),
    operatorExempt: z.boolean(),
    canRecharge: z.literal(false),
  })
  .passthrough();
const ledger = z
  .object({
    createdAt: z.string().max(50),
    kind: z.string().regex(/^[a-z][a-z_]{0,39}$/),
    availableDelta: z.number().int().min(-1e12).max(1e12),
    heldDelta: z.number().int().min(-1e12).max(1e12),
    spentDelta: z.number().int().min(-1e12).max(1e12),
    availableAfter: integer,
    heldAfter: integer,
    spentAfter: integer,
    version: integer.min(1),
  })
  .passthrough();
const history = z
  .object({
    createdAt: z.string().max(50),
    requestId: z.string().min(1).max(128),
    operation: z.enum(['title', 'cover', 'avatar', 'banner']),
    state: z.enum(['prepared', 'queued', 'running', 'succeeded', 'failed', 'unknown']),
    mode: z.enum(['unpriced', 'trial', 'exempt', 'live']),
    chargedCredits: integer,
    quotedCredits: integer.nullish(),
    usage: z
      .object({
        inputTokens: integer.nullish(),
        outputTokens: integer.nullish(),
        totalTokens: integer.nullish(),
      })
      .passthrough(),
  })
  .passthrough();
// Rust checks the source-compatible ISO variants. Browser Date parsing is narrower.
const date = z.string().max(50);
const order = z
  .object({
    id: identifier,
    source: z.literal('business'),
    productId: z.literal('publisher'),
    priceVersionId: identifier,
    catalogVersionId: identifier,
    optionId: identifier,
    credits: integer.min(1).max(1e8),
    amountMinor: integer.min(1).max(1e10),
    currency: z.literal('CNY'),
    paymentState: z.enum(['unpaid', 'unknown', 'paid', 'closed', 'refunded']),
    creditState: z.enum(['pending', 'applied', 'review', 'refunded']),
    createdAt: date,
    expiresAt: date,
    paidAt: date.nullable(),
    ledgerId: identifier.nullable(),
    diagnosticCode: z.string().max(128).nullable(),
    canPay: z.literal(false),
  })
  .strict()
  .refine(
    (r) =>
      r.priceVersionId === r.catalogVersionId &&
      (!['paid', 'refunded'].includes(r.paymentState) || r.paidAt !== null) &&
      (r.creditState === 'refunded') === (r.paymentState === 'refunded') &&
      (!['applied', 'refunded'].includes(r.creditState) || r.ledgerId !== null) &&
      (!['pending', 'review'].includes(r.creditState) || r.ledgerId === null) &&
      (r.creditState !== 'applied' || r.paymentState === 'paid'),
  );
const refund = z
  .object({
    id: identifier,
    orderId: identifier,
    productId: z.literal('publisher'),
    state: z.enum(['pending', 'unknown', 'confirmed', 'succeeded', 'failed', 'review']),
    credits: integer.min(1).max(1e8),
    amountMinor: integer.min(1).max(1e10),
    createdAt: date,
    finishedAt: date.nullable(),
    diagnosticCode: z.string().max(128).nullable(),
  })
  .strict()
  .refine((r) => (r.finishedAt !== null) === ['succeeded', 'failed'].includes(r.state));
const common = { productId: z.literal('publisher'), accountId: identifier };
const orders = z
  .object({ ...common, orders: z.array(order).max(20), nextBefore: locator.nullable() })
  .strict()
  .refine(
    (d) =>
      new Set(d.orders.map((r) => r.id)).size === d.orders.length &&
      (d.nextBefore === null || d.orders.at(-1)?.id === d.nextBefore.id),
  );
const detail = z
  .object({
    ...common,
    order,
    refunds: z.array(refund).max(1),
    legacyRefundRecordsAvailable: z.literal(false),
  })
  .strict()
  .refine(
    (d) =>
      d.refunds.every(
        (r) =>
          r.orderId === d.order.id &&
          r.credits === d.order.credits &&
          r.amountMinor === d.order.amountMinor,
      ) && (d.order.creditState === 'refunded') === (d.refunds[0]?.state === 'succeeded'),
  );
export const billingQuerySchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('summary'), cursor: z.null().default(null) }),
  z.object({ kind: z.literal('ledger'), cursor: integer.min(1).nullable().default(null) }),
  z.object({ kind: z.literal('history'), cursor: identifier.nullable().default(null) }),
]);
export const commerceQuerySchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('orders'), cursor: locator.nullable().default(null) }),
  z.object({ kind: z.enum(['order', 'refunds']), cursor: locator }),
  z.object({ kind: z.literal('catalog'), cursor: z.null().default(null) }),
]);
export const accountRecordsSchema = z.discriminatedUnion('kind', [
  z.object({ owner, kind: z.literal('summary'), data: summary }).strict(),
  z
    .object({
      owner,
      kind: z.literal('ledger'),
      data: z
        .object({
          billingVersion: z.literal(1),
          productId: z.literal('publisher'),
          entries: z.array(ledger).max(20),
          nextBeforeVersion: integer.min(1).nullish(),
        })
        .passthrough(),
    })
    .strict(),
  z
    .object({
      owner,
      kind: z.literal('history'),
      data: z
        .object({
          billingVersion: z.literal(1),
          productId: z.literal('publisher'),
          requests: z.array(history).max(20),
          nextBeforeRequestId: identifier.nullish(),
        })
        .passthrough(),
    })
    .strict(),
  z.object({ owner, kind: z.literal('orders'), data: orders }).strict(),
  z.object({ owner, kind: z.literal('order'), data: detail }).strict(),
  z
    .object({
      owner,
      kind: z.literal('refunds'),
      data: z
        .object({
          ...common,
          source: z.literal('business'),
          orderId: identifier,
          refunds: z.array(refund).max(1),
          legacyRefundRecordsAvailable: z.literal(false),
        })
        .strict()
        .refine((d) => d.refunds.every((r) => r.orderId === d.orderId)),
    })
    .strict(),
  z
    .object({
      owner,
      kind: z.literal('catalog'),
      data: z
        .object({
          ...common,
          available: z.literal(false),
          versionId: identifier.nullable(),
          currency: z.literal('CNY'),
          options: z
            .array(
              z
                .object({
                  id: identifier,
                  credits: integer.min(1).max(1e8),
                  amountMinor: integer.min(1).max(1e10),
                })
                .strict(),
            )
            .max(20),
        })
        .strict()
        .refine(
          (d) =>
            new Set(d.options.map((r) => r.id)).size === d.options.length &&
            (d.versionId === null) === (d.options.length === 0),
        ),
    })
    .strict(),
]);
export type AccountRecords = z.infer<typeof accountRecordsSchema>;
export type BillingQuery = z.input<typeof billingQuerySchema>;
export type CommerceQuery = z.input<typeof commerceQuerySchema>;
export type OrderDetail = Extract<AccountRecords, { kind: 'order' }>;
