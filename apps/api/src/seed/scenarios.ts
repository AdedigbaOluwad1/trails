import { ID_PREFIXES, MS_PER_HOUR } from '@trails/shared';
import type { ClassifiedType, DisputeReasonCode, PolicyDisposition } from '@trails/shared';
import {
  addTransaction,
  MS_PER_DAY,
  MS_PER_MINUTE,
  nairaToKobo,
  nextId,
  type CustomerProfile,
  type SeedContext,
} from './context';
import { BANKS, FOREIGN_COUNTRIES, HOME_CITIES, NOTES, TRANSFER_FAILURE_REASONS } from './names';

export const SCENARIOS = [
  'failed_transfer',
  'duplicate_charge',
  'unauthorised',
  'non_delivery',
  'legitimate',
] as const;
export type Scenario = (typeof SCENARIOS)[number];

export const CASES_PER_SCENARIO = 8;
export const VALUE_CAP_NAIRA = 50_000;

interface CaseResult {
  transactionId: string;
  reasonCode: DisputeReasonCode;
  notes: string;
  expectedType: ClassifiedType;
  expectedDisposition: PolicyDisposition;
}

type Builder = (ctx: SeedContext, customer: CustomerProfile, index: number) => CaseResult;

function pickNote(ctx: SeedContext, notes: readonly string[], index: number): string {
  return notes[(index + ctx.rng.int(0, notes.length - 1)) % notes.length] as string;
}

const failedTransfer: Builder = (ctx, customer, index) => {
  const { rng } = ctx;
  const aboveCap = index >= 6;
  const naira = aboveCap ? rng.int(60_000, 300_000) : rng.int(5_000, 45_000);
  const at = ctx.now - rng.int(3, 40) * MS_PER_HOUR;
  const counterparty = `${rng.pick(['Tola', 'Kunle', 'Rita', 'Dayo', 'Hauwa'])} ${rng.pick(['Adebayo', 'Okeke', 'Sani', 'Ojo'])}`;
  const settlement = rng.chance(0.5)
    ? ({ status: 'failed', reason: rng.pick(TRANSFER_FAILURE_REASONS) } as const)
    : ({ status: 'pending' } as const);
  const transactionId = addTransaction(ctx, {
    customer,
    at,
    amountMinor: nairaToKobo(naira),
    type: 'transfer',
    channel: 'mobile',
    status: 'failed',
    counterpartyName: counterparty,
    counterpartyBank: rng.pick(BANKS),
    deviceId: customer.trustedDeviceId,
    memo: `TRANSFER TO ${counterparty.toUpperCase()}`,
    settlement,
  });
  return {
    transactionId,
    reasonCode: 'failed_transfer',
    notes: pickNote(ctx, NOTES.failed_transfer, index),
    expectedType: 'failed_transfer_debit',
    expectedDisposition: aboveCap ? 'needs_review' : 'auto_resolve',
  };
};

const duplicateCharge: Builder = (ctx, customer, index) => {
  const { rng } = ctx;
  const ambiguous = index >= 6;
  const merchantId = customer.favoriteMerchantIds[0] ?? null;
  const amountMinor = nairaToKobo(rng.int(2_000, 40_000));
  const firstAt = ctx.now - rng.int(1, 10) * MS_PER_DAY - rng.int(0, 600) * MS_PER_MINUTE;
  const gapMs = ambiguous ? rng.int(120, 480) * MS_PER_MINUTE : rng.int(20, 8 * 60) * 1000;
  const channel = rng.chance(0.5) ? ('pos' as const) : ('web' as const);
  const common = {
    customer,
    amountMinor,
    type: 'card_payment' as const,
    channel,
    status: 'successful' as const,
    merchantId,
    deviceId: channel === 'web' ? customer.trustedDeviceId : null,
    memo: 'CARD PURCHASE',
    settlement: { status: 'settled' } as const,
  };
  addTransaction(ctx, { ...common, at: firstAt });
  const transactionId = addTransaction(ctx, { ...common, at: firstAt + gapMs });
  return {
    transactionId,
    reasonCode: 'duplicate',
    notes: pickNote(ctx, NOTES.duplicate, index),
    expectedType: ambiguous ? 'legitimate_transaction' : 'duplicate_charge',
    expectedDisposition: ambiguous ? 'needs_review' : 'auto_resolve',
  };
};

const unauthorised: Builder = (ctx, customer, index) => {
  const { rng } = ctx;
  const at = ctx.now - rng.int(2, 30) * MS_PER_HOUR;
  const foreignCity = rng.pick(HOME_CITIES.filter((c) => c !== customer.homeCity));
  const unknownMerchants = ctx.merchantIds.filter(
    (m) => !m.flagged && !customer.favoriteMerchantIds.includes(m.id),
  );
  const merchant = rng.pick(unknownMerchants);
  const multiplier = 5.5 + rng.next() * 4.5;
  const deviceId = nextId(ctx, ID_PREFIXES.device, at);
  ctx.data.devices.push({
    id: deviceId,
    customerId: customer.id,
    fingerprint: `fp_${rng.int(100000, 999999)}${rng.int(100000, 999999)}`,
    label: rng.pick(['Unknown Android', 'Unknown Windows PC', 'Unrecognised iPhone']),
    trusted: false,
    firstSeenAt: at - rng.int(10, 20 * 60) * MS_PER_MINUTE,
    lastSeenAt: at,
    lastCity: foreignCity,
  });
  const transactionId = addTransaction(ctx, {
    customer,
    at,
    amountMinor: nairaToKobo((customer.baseAmountMinor / 100) * multiplier),
    type: 'web',
    channel: 'web',
    status: 'successful',
    merchantId: merchant.id,
    deviceId,
    city: foreignCity,
    ipCountry: rng.chance(0.5) ? rng.pick(FOREIGN_COUNTRIES) : 'NG',
    memo: 'ONLINE PURCHASE',
    settlement: { status: 'settled' },
  });
  return {
    transactionId,
    reasonCode: 'unauthorised',
    notes: pickNote(ctx, NOTES.unauthorised, index),
    expectedType: 'unauthorised_payment',
    expectedDisposition: 'needs_review',
  };
};

const nonDelivery: Builder = (ctx, customer, index) => {
  const { rng } = ctx;
  const flagged = ctx.merchantIds.filter((m) => m.flagged);
  const merchant = flagged[index % flagged.length] as { id: string };
  const transactionId = addTransaction(ctx, {
    customer,
    at: ctx.now - rng.int(5, 20) * MS_PER_DAY,
    amountMinor: nairaToKobo(rng.int(15_000, 120_000)),
    type: 'web',
    channel: 'web',
    status: 'successful',
    merchantId: merchant.id,
    deviceId: customer.trustedDeviceId,
    memo: 'ONLINE PURCHASE',
    settlement: { status: 'settled' },
  });
  return {
    transactionId,
    reasonCode: 'not_delivered',
    notes: pickNote(ctx, NOTES.not_delivered, index),
    expectedType: 'merchant_non_delivery',
    expectedDisposition: 'needs_review',
  };
};

const legitimate: Builder = (ctx, customer, index) => {
  const { rng } = ctx;
  const merchantId = customer.favoriteMerchantIds[0] ?? null;
  const typical = customer.baseAmountMinor / 100;
  for (const daysAgo of [rng.int(20, 40), rng.int(45, 70)]) {
    addTransaction(ctx, {
      customer,
      at: ctx.now - daysAgo * MS_PER_DAY,
      amountMinor: nairaToKobo(typical * (0.85 + rng.next() * 0.3)),
      type: 'card_payment',
      channel: 'mobile',
      status: 'successful',
      merchantId,
      deviceId: customer.trustedDeviceId,
      memo: 'CARD PURCHASE',
      settlement: { status: 'settled' },
    });
  }
  const transactionId = addTransaction(ctx, {
    customer,
    at: ctx.now - rng.int(1, 12) * MS_PER_DAY,
    amountMinor: nairaToKobo(typical * (0.8 + rng.next() * 0.4)),
    type: 'card_payment',
    channel: 'mobile',
    status: 'successful',
    merchantId,
    deviceId: customer.trustedDeviceId,
    memo: 'CARD PURCHASE',
    settlement: { status: 'settled' },
  });
  return {
    transactionId,
    reasonCode: 'unauthorised',
    notes: pickNote(ctx, NOTES.legitimate, index),
    expectedType: 'legitimate_transaction',
    expectedDisposition: 'needs_review',
  };
};

const BUILDERS: Record<Scenario, Builder> = {
  failed_transfer: failedTransfer,
  duplicate_charge: duplicateCharge,
  unauthorised,
  non_delivery: nonDelivery,
  legitimate,
};

export function buildScenarioCases(ctx: SeedContext) {
  let customerIndex = 0;
  for (const scenario of SCENARIOS) {
    for (let i = 0; i < CASES_PER_SCENARIO; i++) {
      const customer = ctx.profiles[customerIndex % ctx.profiles.length] as CustomerProfile;
      customerIndex += 1;
      const result = BUILDERS[scenario](ctx, customer, i);
      ctx.data.demoCases.push({
        id: nextId(ctx, ID_PREFIXES.demoCase, ctx.now),
        transactionId: result.transactionId,
        reasonCode: result.reasonCode,
        customerNotes: result.notes,
        expectedClassifiedType: result.expectedType,
        expectedDisposition: result.expectedDisposition,
        consumedDisputeId: null,
      });
    }
  }
}
