export interface Customer {
  code: string;
  name: string;
  email: string;
  phone: string;
  segment: 'retail' | 'premium' | 'business';
  risk_profile: 'low' | 'medium' | 'high';
  home_city: string;
  created_at: number;
}

export interface Transaction {
  reference: string;
  customer: string;
  merchant: string;
  amount_minor: number;
  channel: 'card' | 'bank_transfer' | 'ussd';
  status: 'success' | 'failed' | 'abandoned';
  gateway_response: string;
  city: string;
  ip_country: string;
  device_id: string;
  card_last4: string | null;
  created_at: number;
}

export interface LedgerEntry {
  reference: string;
  entry_type: 'debit' | 'credit' | 'reversal' | 'refund';
  account_ref: string;
  amount_minor: number;
  posted_at: number;
}

export interface Settlement {
  reference: string;
  status: 'settled' | 'failed' | 'pending' | 'not_applicable';
  failure_reason: string | null;
  settled_at: number | null;
}

export interface Refund {
  reference: string;
  transaction: string;
  amount_minor: number;
  status: 'pending' | 'processed' | 'failed';
  created_at: number;
}

export interface Dispute {
  id: string;
  transaction: string;
  customer: string;
  amount_minor: number;
  reason: 'failed_charge' | 'duplicate' | 'unauthorised' | 'refund_not_received' | 'other';
  notes: string;
  scenario: string;
  raised_at: number;
}

export interface Merchant {
  id: string;
  name: string;
  category: string;
  flagged: boolean;
  dispute_rate_bps: number;
}

export interface World {
  customers: Customer[];
  merchants: Merchant[];
  transactions: Transaction[];
  ledger: LedgerEntry[];
  settlements: Settlement[];
  refunds: Refund[];
  disputes: Dispute[];
  trusted_devices: Record<string, string[]>;
}

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

const MERCHANTS: Merchant[] = [
  {
    id: 'MRC_jumia',
    name: 'Jumia Nigeria',
    category: 'ecommerce',
    flagged: false,
    dispute_rate_bps: 28,
  },
  {
    id: 'MRC_dstv',
    name: 'DStv Subscriptions',
    category: 'media',
    flagged: false,
    dispute_rate_bps: 12,
  },
  {
    id: 'MRC_bolt',
    name: 'Bolt Rides',
    category: 'transport',
    flagged: false,
    dispute_rate_bps: 9,
  },
  { id: 'MRC_kuda', name: 'Chowdeck Food', category: 'food', flagged: false, dispute_rate_bps: 15 },
  {
    id: 'MRC_gadget',
    name: 'GadgetHub Lagos',
    category: 'electronics',
    flagged: true,
    dispute_rate_bps: 410,
  },
];

const PEOPLE: [string, string, Customer['segment'], string][] = [
  ['Adaeze Okonkwo', 'adaeze.okonkwo@mail.test', 'retail', 'Lagos'],
  ['Tobenna Eze', 'tobenna.eze@mail.test', 'premium', 'Abuja'],
  ['Funmi Adeyemi', 'funmi.adeyemi@mail.test', 'retail', 'Ibadan'],
  ['Chidi Nwosu', 'chidi.nwosu@mail.test', 'business', 'Port Harcourt'],
  ['Halima Bello', 'halima.bello@mail.test', 'retail', 'Kano'],
  ['Segun Balogun', 'segun.balogun@mail.test', 'premium', 'Lagos'],
  ['Ngozi Obi', 'ngozi.obi@mail.test', 'retail', 'Enugu'],
  ['Ibrahim Musa', 'ibrahim.musa@mail.test', 'retail', 'Abuja'],
  ['Kemi Ajayi', 'kemi.ajayi@mail.test', 'premium', 'Lagos'],
  ['Emeka Uche', 'emeka.uche@mail.test', 'retail', 'Aba'],
  ['Bisi Ogun', 'bisi.ogun@mail.test', 'retail', 'Abeokuta'],
  ['Yusuf Danjuma', 'yusuf.danjuma@mail.test', 'business', 'Kaduna'],
];

export function buildWorld(now: number): World {
  const customers: Customer[] = PEOPLE.map(([name, email, segment, home_city], i) => ({
    code: `CUS_${String(i + 1).padStart(4, '0')}`,
    name,
    email,
    phone: `+23480${String(31000000 + i * 137).padStart(8, '0')}`,
    segment,
    risk_profile: 'low',
    home_city,
    created_at: now - (200 + i * 40) * DAY,
  }));

  const world: World = {
    customers,
    merchants: MERCHANTS,
    transactions: [],
    ledger: [],
    settlements: [],
    refunds: [],
    disputes: [],
    trusted_devices: {},
  };

  let n = 0;
  const ref = () => `PSK_${String(++n).padStart(6, '0')}`;
  const acct = (c: Customer) =>
    `0${(Number(c.code.slice(4)) * 7919 + 1000000000).toString().slice(0, 9)}`;

  function txn(
    c: Customer,
    over: Partial<Transaction> & Pick<Transaction, 'amount_minor' | 'status' | 'created_at'>,
  ): Transaction {
    const t: Transaction = {
      reference: ref(),
      customer: c.code,
      merchant: 'MRC_jumia',
      channel: 'card',
      gateway_response: over.status === 'success' ? 'Approved' : 'Declined',
      city: c.home_city,
      ip_country: 'NG',
      device_id: `dev_${c.code}_main`,
      card_last4: String(4000 + Number(c.code.slice(4)) * 13).slice(0, 4),
      ...over,
    };
    world.transactions.push(t);
    return t;
  }

  function entry(t: Transaction, c: Customer, type: LedgerEntry['entry_type'], at: number) {
    world.ledger.push({
      reference: t.reference,
      entry_type: type,
      account_ref: acct(c),
      amount_minor: t.amount_minor,
      posted_at: at,
    });
  }

  function settle(t: Transaction, status: Settlement['status'], reason: string | null = null) {
    world.settlements.push({
      reference: t.reference,
      status,
      failure_reason: reason,
      settled_at: status === 'settled' ? t.created_at + 30 * MIN : null,
    });
  }

  function history(c: Customer, count: number, amount: number) {
    for (let i = 0; i < count; i++) {
      const merchant = MERCHANTS[i % 4]!.id;
      const t = txn(c, {
        amount_minor: amount + i * 5000,
        status: 'success',
        merchant,
        created_at: now - (3 + i * 5) * DAY,
      });
      entry(t, c, 'debit', t.created_at);
      settle(t, 'settled');
    }
    world.trusted_devices[c.code] = [`dev_${c.code}_main`];
  }

  const dispute = (
    t: Transaction,
    reason: Dispute['reason'],
    scenario: string,
    notes: string,
    raisedAgo: number,
  ) => {
    world.disputes.push({
      id: `dsp_${t.reference.slice(4)}`,
      transaction: t.reference,
      customer: t.customer,
      amount_minor: t.amount_minor,
      reason,
      notes,
      scenario,
      raised_at: now - raisedAgo,
    });
  };

  customers.forEach((c) => history(c, 6, 1_200_000));

  const failedCharge = [
    [0, 4_500_000, 'My account was debited but the order shows payment failed.'],
    [1, 12_000_000, 'Money left my account, Jumia says they did not receive it.'],
    [2, 2_350_000, 'I was debited twice the fee and the payment still failed.'],
    [3, 8_700_000, 'The transfer failed on the checkout page but I got a debit alert.'],
  ] as const;
  failedCharge.forEach(([i, amount, notes], k) => {
    const c = customers[i]!;
    const t = txn(c, {
      amount_minor: amount,
      status: 'failed',
      gateway_response: 'Issuer timeout',
      merchant: MERCHANTS[k % 4]!.id,
      created_at: now - (2 + k) * HOUR,
    });
    entry(t, c, 'debit', t.created_at);
    settle(t, 'failed', 'issuer_timeout');
    dispute(t, 'failed_charge', 'debited_but_failed', notes, (1 + k) * HOUR);
  });

  const duplicate = [
    [4, 1_850_000],
    [5, 3_200_000],
  ] as const;
  duplicate.forEach(([i, amount], k) => {
    const c = customers[i]!;
    const first = txn(c, {
      amount_minor: amount,
      status: 'success',
      merchant: 'MRC_dstv',
      created_at: now - (5 + k) * HOUR,
    });
    entry(first, c, 'debit', first.created_at);
    settle(first, 'settled');
    const second = txn(c, {
      amount_minor: amount,
      status: 'success',
      merchant: 'MRC_dstv',
      created_at: first.created_at + 2 * MIN,
    });
    entry(second, c, 'debit', second.created_at);
    settle(second, 'settled');
    dispute(
      second,
      'duplicate',
      'duplicate_charge',
      'I was charged twice for one subscription.',
      (4 + k) * HOUR,
    );
  });

  const lateRefund = [
    [6, 1_500_000, 'pending'],
    [7, 2_900_000, 'failed'],
  ] as const;
  lateRefund.forEach(([i, amount, status], k) => {
    const c = customers[i]!;
    const t = txn(c, {
      amount_minor: amount,
      status: 'success',
      merchant: 'MRC_kuda',
      created_at: now - (4 + k) * DAY,
    });
    entry(t, c, 'debit', t.created_at);
    settle(t, 'settled');
    world.refunds.push({
      reference: `RFD_${t.reference.slice(4)}`,
      transaction: t.reference,
      amount_minor: amount,
      status,
      created_at: t.created_at + DAY,
    });
    dispute(
      t,
      'refund_not_received',
      'refund_not_received',
      'The merchant refunded me days ago but nothing arrived.',
      3 * DAY,
    );
  });

  const fraud = [
    [8, 9_500_000, 'Kano', 'GB'],
    [9, 14_000_000, 'Lagos', 'RO'],
  ] as const;
  fraud.forEach(([i, amount, city, country], k) => {
    const c = customers[i]!;
    const t = txn(c, {
      amount_minor: amount,
      status: 'success',
      merchant: 'MRC_gadget',
      city,
      ip_country: country,
      device_id: `dev_unknown_${k}`,
      created_at: now - (6 + k) * HOUR,
    });
    entry(t, c, 'debit', t.created_at);
    settle(t, 'settled');
    dispute(
      t,
      'unauthorised',
      'unauthorised',
      'I did not make this purchase, I have never seen this site.',
      (5 + k) * HOUR,
    );
  });

  const legit = [
    [10, 1_450_000],
    [11, 1_300_000],
  ] as const;
  legit.forEach(([i, amount], k) => {
    const c = customers[i]!;
    const t = txn(c, {
      amount_minor: amount,
      status: 'success',
      merchant: 'MRC_bolt',
      created_at: now - (8 + k) * HOUR,
    });
    entry(t, c, 'debit', t.created_at);
    settle(t, 'settled');
    dispute(
      t,
      'unauthorised',
      'legitimate',
      'I do not recognise this ride charge.',
      (7 + k) * HOUR,
    );
  });

  return world;
}
