import { z } from 'zod';
const id = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/),
  amount = z.number().int().min(0).max(1e12),
  signed = z.number().int().min(-1e12).max(1e12),
  date = z.string().datetime();
const owner = z
  .object({ origin: z.string().url(), product_id: z.literal('publisher'), account_id: id })
  .strict();
export const publisherCreditNames = {
  recharge: '充值到账',
  recharge_bonus: '充值赠送',
  manual_gift: '人工赠送',
  compensation: '服务补偿',
  correction_credit: '纠错补加',
  correction_debit: '纠错扣减',
  historical_adjustment: '历史调整',
  ai_hold: '生成预占',
  ai_charge: '生成扣费',
  ai_release: '失败释放',
  service_refund: '服务故障退回',
  topup_refund_hold: '退款预占',
  topup_refund_clawback: '充值退款扣回',
  topup_refund_release: '退款撤销退回',
} as const;
const category = z.enum([
  'recharge',
  'recharge_bonus',
  'manual_gift',
  'compensation',
  'correction_credit',
  'correction_debit',
  'historical_adjustment',
  'ai_hold',
  'ai_charge',
  'ai_release',
  'service_refund',
  'topup_refund_hold',
  'topup_refund_clawback',
  'topup_refund_release',
]);
const prices = z
  .object({
    title: amount.nullable(),
    cover: amount.nullable(),
    avatar: amount.nullable(),
    banner: amount.nullable(),
  })
  .strict();
const tariff = z
  .object({
    version: id,
    mode: z.enum(['trial', 'live']),
    prices,
    quoteTtlSeconds: z.literal(120),
    managedAiBase: z.string().url(),
    billingBase: z.literal('/api/v5/products/publisher/billing'),
    requiresDedicatedKey: z.boolean(),
    giftFirst: z.literal(true),
  })
  .strict();
const wallet = z
  .object({
    availableCredits: amount,
    heldCredits: amount,
    spentCredits: amount,
    version: amount,
    giftCredits: amount,
    paidCredits: amount,
    legacyCredits: amount,
    fetchedAt: date,
  })
  .strict();
const entry = z
  .object({
    id,
    category,
    kind: z.string(),
    delta: signed,
    balanceBefore: amount,
    balanceAfter: amount,
    availableDelta: signed,
    availableAfter: amount,
    heldDelta: signed,
    heldAfter: amount,
    spentDelta: signed,
    spentAfter: amount,
    walletVersion: amount,
    description: z.string(),
    createdAt: date,
    taskId: id.nullable(),
    operation: z.enum(['title', 'cover', 'avatar', 'banner']).nullable(),
    orderId: id.nullable(),
    reversalOf: id.nullable(),
  })
  .strict();
const ledger = z.object({ items: z.array(entry).max(100), nextCursor: id.nullable() }).strict();
const pack = z
  .object({
    id,
    name: z.string().min(1).max(80),
    amountMinor: amount,
    baseCredits: amount,
    bonusCredits: amount,
    totalCredits: amount,
    enabled: z.literal(true),
    currency: z.literal('CNY'),
  })
  .strict();
const packages = z
  .object({
    available: z.boolean(),
    reason: z.string(),
    priceVersion: id,
    items: z.array(pack).max(20),
  })
  .strict();
const order = z
  .object({
    id,
    optionId: id,
    priceVersion: id,
    currency: z.literal('CNY'),
    amountMinor: amount,
    baseCredits: amount,
    bonusCredits: amount,
    totalCredits: amount,
    paymentState: z.enum(['unpaid', 'unknown', 'paid', 'closed', 'refunded']),
    creditState: z.enum(['pending', 'applied', 'review', 'refunded']),
    createdAt: date,
    expiresAt: date,
    paidAt: date.nullable(),
    ledgerId: id.nullable(),
    diagnosticCode: z.string().nullable(),
    canPay: z.boolean(),
  })
  .strict();
const orders = z.object({ items: z.array(order).max(100), nextCursor: id.nullable() }).strict();
const request = z
  .object({
    requestId: id,
    taskId: id,
    operation: z.enum(['title', 'cover', 'avatar', 'banner']),
    phase: z.enum(['asset', 'prompt']),
    priceVersion: id,
    state: z.enum(['prepared', 'queued', 'running', 'succeeded', 'failed', 'unknown']),
    mode: z.enum(['trial', 'live', 'exempt', 'unpriced']),
    quotedCredits: amount,
    chargedCredits: amount,
    resultAvailable: z.boolean(),
    errorCode: z.string().nullable(),
    usage: z
      .object({
        inputTokens: amount.nullable(),
        outputTokens: amount.nullable(),
        totalTokens: amount.nullable(),
      })
      .strict(),
    createdAt: date,
  })
  .strict();
export const publisherGenerationReceiptSchema = request.omit({ createdAt: true });
const history = z.object({ items: z.array(request).max(100), nextCursor: id.nullable() }).strict();
export const publisherBillingCommand = z.discriminatedUnion('action', [
  z.object({ action: z.literal('view') }).strict(),
  z.object({ action: z.literal('tariff') }).strict(),
  ...(['config', 'wallet', 'packages', 'consent'] as const).map((action) =>
    z.object({ action: z.literal(action) }).strict(),
  ),
  z.object({ action: z.literal('confirm'), version: id }).strict(),
  z
    .object({
      action: z.literal('ledger'),
      category: category.nullable(),
      cursor: id.nullable(),
      limit: z.number().int().min(1).max(100).optional(),
      from: date.optional(),
      to: date.optional(),
    })
    .strict(),
  z.object({ action: z.literal('orders'), cursor: id.nullable() }).strict(),
  z.object({ action: z.literal('history'), cursor: id.nullable() }).strict(),
  z
    .object({ action: z.literal('create'), option_id: id, price_version: id, request_id: id })
    .strict(),
  z.object({ action: z.literal('by_key'), request_id: id }).strict(),
  ...(['get', 'pay', 'refresh'] as const).map((action) =>
    z.object({ action: z.literal(action), id }).strict(),
  ),
]);
export const publisherBillingReply = z.discriminatedUnion('kind', [
  z.object({ owner, kind: z.literal('config'), data: tariff }).strict(),
  z.object({ owner, kind: z.literal('wallet'), data: wallet }).strict(),
  z.object({ owner, kind: z.literal('packages'), data: packages }).strict(),
  z
    .object({
      owner,
      kind: z.literal('consent'),
      data: z.object({ available: z.boolean(), confirmedVersion: id.nullable() }).strict(),
    })
    .strict(),
  z
    .object({
      owner,
      kind: z.literal('tariff'),
      data: z.object({ tariff, confirmedVersion: id.nullable() }).strict(),
    })
    .strict(),
  z
    .object({
      owner,
      kind: z.literal('view'),
      data: z
        .object({
          tariff,
          wallet,
          packages,
          ledger,
          orders,
          history,
          confirmedVersion: id.nullable(),
        })
        .strict(),
    })
    .strict(),
  z
    .object({ owner, kind: z.literal('confirmed'), data: z.object({ version: id }).strict() })
    .strict(),
  z.object({ owner, kind: z.literal('history'), data: history }).strict(),
  z.object({ owner, kind: z.literal('ledger'), data: ledger }).strict(),
  z.object({ owner, kind: z.literal('orders'), data: orders }).strict(),
  z.object({ owner, kind: z.literal('order'), data: order }).strict(),
  z
    .object({
      owner,
      kind: z.literal('payment'),
      data: z.object({ order, url: z.string().url() }).strict(),
    })
    .strict(),
]);
export type PublisherBillingCommand = z.infer<typeof publisherBillingCommand>;
export type PublisherBillingReply = z.infer<typeof publisherBillingReply>;
export type PublisherBillingView = Extract<PublisherBillingReply, { kind: 'view' }>['data'];
export type PublisherOrder = z.infer<typeof order>;

export type PublisherTariff = z.infer<typeof tariff>;
export type PublisherWallet = z.infer<typeof wallet>;
export type PublisherPackages = z.infer<typeof packages>;
export type PublisherLedger = z.infer<typeof ledger>;
export type PublisherHistory = z.infer<typeof history>;
export type PublisherOrders = z.infer<typeof orders>;
export type PublisherCreditCategory = z.infer<typeof category>;
