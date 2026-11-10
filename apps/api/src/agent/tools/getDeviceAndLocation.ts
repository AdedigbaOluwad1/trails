import { MS_PER_HOUR } from '@trails/shared';
import { getCustomerById, getDeviceById } from '../../db/repos/transactions';
import { transactionIdParams } from './schemas';
import { loadScopedTransaction } from './scope';
import { defineTool } from './types';

export const getDeviceAndLocation = defineTool({
  name: 'get_device_and_location',
  description:
    'Get the device used for the transaction (trusted or not, when it was first seen) and whether the transaction city matches the customer home city, plus the IP country.',
  params: transactionIdParams,
  async run(ctx, params) {
    const txn = await loadScopedTransaction(ctx, params.transaction_id);
    const [device, customer] = await Promise.all([
      txn.deviceId ? getDeviceById(ctx.db, txn.deviceId) : Promise.resolve(undefined),
      getCustomerById(ctx.db, txn.customerId),
    ]);
    return {
      transaction_id: txn.id,
      device: device
        ? {
            device_id: device.id,
            trusted: device.trusted,
            first_seen_at: device.firstSeenAt,
          }
        : null,
      device_first_seen_within_24h: device
        ? device.firstSeenAt >= txn.createdAt - 24 * MS_PER_HOUR
        : null,
      transaction_city: txn.city,
      home_city: customer?.homeCity ?? null,
      city_matches_home: customer ? customer.homeCity === txn.city : null,
      ip_country: txn.ipCountry,
    };
  },
});
