import { ID_PREFIXES } from '@trails/shared';
import {
  addTransaction,
  MS_PER_DAY,
  nairaToKobo,
  nextId,
  resetReferenceCounter,
  type CustomerProfile,
  type SeedContext,
  type SeedData,
} from './context';
import { BANKS, FIRST_NAMES, HOME_CITIES, LAST_NAMES, MERCHANTS } from './names';
import { createRng } from './prng';
import { buildScenarioCases } from './scenarios';
import { buildTeam } from './team';

export const CUSTOMER_COUNT = 40;
export const BACKGROUND_PER_CUSTOMER = 8;

export interface SeedOptions {
  seed?: number;
  now?: number;
}

export function generateSeed(options: SeedOptions = {}): SeedData {
  const seed = options.seed ?? 1;
  const now = options.now ?? Date.now();
  const rng = createRng(seed);
  resetReferenceCounter();

  const ctx: SeedContext = {
    rng,
    now,
    profiles: [],
    merchantIds: [],
    data: {
      customers: [],
      merchants: [],
      devices: [],
      transactions: [],
      ledgerEntries: [],
      settlements: [],
      demoCases: [],
      staff: [],
      accessEvents: [],
    },
  };

  for (const m of MERCHANTS) {
    const id = nextId(ctx, ID_PREFIXES.merchant, now);
    ctx.merchantIds.push({ id, flagged: m.flagged });
    ctx.data.merchants.push({
      id,
      name: m.name,
      category: m.category,
      country: m.country,
      disputeRateBps: m.disputeRateBps,
      flagged: m.flagged,
      createdAt: now - 400 * MS_PER_DAY,
    });
  }

  const trustworthy = ctx.merchantIds.filter((m) => !m.flagged).map((m) => m.id);

  for (let i = 0; i < CUSTOMER_COUNT; i++) {
    const accountAgeDays = rng.int(90, 1800);
    const createdAt = now - accountAgeDays * MS_PER_DAY;
    const id = nextId(ctx, ID_PREFIXES.customer, createdAt);
    const segment = rng.chance(0.25) ? 'sme' : 'retail';
    const homeCity = rng.pick(HOME_CITIES);
    const baseNaira = segment === 'sme' ? rng.int(20_000, 80_000) : rng.int(5_000, 30_000);

    ctx.data.customers.push({
      id,
      fullName: `${FIRST_NAMES[i % FIRST_NAMES.length]} ${LAST_NAMES[(i * 7 + 3) % LAST_NAMES.length]}`,
      phoneMasked: `****${rng.int(1000, 9999)}`,
      segment,
      accountAgeDays,
      riskProfile: rng.pick(['low', 'low', 'medium', 'high'] as const),
      homeCity,
      createdAt,
    });

    const deviceCount = rng.int(1, 3);
    let trustedDeviceId = '';
    for (let d = 0; d < deviceCount; d++) {
      const deviceId = nextId(ctx, ID_PREFIXES.device, createdAt + d);
      const trusted = d < Math.max(1, deviceCount - 1);
      if (d === 0) trustedDeviceId = deviceId;
      ctx.data.devices.push({
        id: deviceId,
        customerId: id,
        fingerprint: `fp_${rng.int(100000, 999999)}${rng.int(100000, 999999)}`,
        label: rng.pick(['Android phone', 'iPhone', 'Windows laptop', 'MacBook']),
        trusted,
        firstSeenAt: createdAt + rng.int(0, 30) * MS_PER_DAY,
        lastSeenAt: now - rng.int(0, 3) * MS_PER_DAY,
        lastCity: homeCity,
      });
    }

    const profile: CustomerProfile = {
      id,
      homeCity,
      baseAmountMinor: nairaToKobo(baseNaira),
      accountLast4: String(rng.int(1000, 9999)),
      trustedDeviceId,
      favoriteMerchantIds: rng.shuffle(trustworthy).slice(0, 3),
    };
    ctx.profiles.push(profile);

    for (let t = 0; t < BACKGROUND_PER_CUSTOMER; t++) {
      const favorite = rng.chance(0.85);
      const merchantId = favorite ? rng.pick(profile.favoriteMerchantIds) : rng.pick(trustworthy);
      const type = rng.pick(['card_payment', 'pos', 'web', 'transfer'] as const);
      const channel = type === 'pos' ? 'pos' : type === 'web' ? 'web' : 'mobile';
      addTransaction(ctx, {
        customer: profile,
        at: now - rng.int(2, 85) * MS_PER_DAY - rng.int(0, 86_400) * 1000,
        amountMinor: nairaToKobo(baseNaira * (0.75 + rng.next() * 0.5)),
        type,
        channel,
        status: 'successful',
        merchantId: type === 'transfer' ? null : merchantId,
        counterpartyName:
          type === 'transfer' ? `${rng.pick(FIRST_NAMES)} ${rng.pick(LAST_NAMES)}` : null,
        counterpartyBank: type === 'transfer' ? rng.pick(BANKS) : null,
        deviceId: type === 'pos' ? null : trustedDeviceId,
        memo: type === 'transfer' ? 'TRANSFER' : 'CARD PURCHASE',
        settlement: { status: 'settled' },
      });
    }
  }

  buildScenarioCases(ctx);
  buildTeam(ctx);
  return ctx.data;
}
