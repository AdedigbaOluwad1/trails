import { checkEgress, EgressError } from '../security/egress';
import { signBody } from '../services/intakeEndpoints';

export interface DeliveryRequest {
  url: string;
  secret: string;
  eventId: string;
  eventType: string;
  body: unknown;
  fetch: typeof fetch;
  timeoutMs?: number;
}

export interface DeliveryResult {
  ok: boolean;
  status: number | null;
  error: string | null;
}

export async function deliverSigned(request: DeliveryRequest): Promise<DeliveryResult> {
  try {
    checkEgress(request.url, [new URL(request.url).hostname]);
  } catch (error) {
    if (error instanceof EgressError) return { ok: false, status: null, error: error.reason };
    return { ok: false, status: null, error: 'invalid_url' };
  }
  const raw = JSON.stringify({
    id: request.eventId,
    type: request.eventType,
    data: request.body,
  });
  const signature = await signBody(request.secret, raw);
  try {
    const send = request.fetch;
    const response = await send(request.url, {
      method: 'POST',
      redirect: 'manual',
      headers: {
        'content-type': 'application/json',
        'x-trails-event': request.eventType,
        'x-trails-event-id': request.eventId,
        'idempotency-key': request.eventId,
        'x-trails-signature': signature,
      },
      body: raw,
      signal: AbortSignal.timeout(request.timeoutMs ?? 8000),
    });
    return {
      ok: response.status >= 200 && response.status < 300,
      status: response.status,
      error: response.ok ? null : `The receiver answered ${response.status}.`,
    };
  } catch (error) {
    return {
      ok: false,
      status: null,
      error: error instanceof Error && error.name === 'TimeoutError' ? 'timeout' : 'network_error',
    };
  }
}
