import { DurableObject } from 'cloudflare:workers';
import type { AppEnv } from '../env';
import {
  applySubscription,
  parseClientMessage,
  selectNotices,
  type Notice,
  type ServerMessage,
} from './protocol';

interface Attachment {
  channels: string[];
}

function send(socket: WebSocket, message: ServerMessage) {
  try {
    socket.send(JSON.stringify(message));
  } catch {
    socket.close(1011, 'send failed');
  }
}

function channelsOf(socket: WebSocket): string[] {
  return (socket.deserializeAttachment() as Attachment | null)?.channels ?? [];
}

export class LiveHub extends DurableObject<AppEnv> {
  constructor(ctx: DurableObjectState, env: AppEnv) {
    super(ctx, env);
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
  }

  override fetch(request: Request): Response {
    if (request.headers.get('upgrade')?.toLowerCase() !== 'websocket') {
      return new Response('Expected a WebSocket upgrade', { status: 426 });
    }
    const pair = new WebSocketPair();
    this.ctx.acceptWebSocket(pair[1]);
    pair[1].serializeAttachment({ channels: [] } satisfies Attachment);
    return new Response(null, { status: 101, webSocket: pair[0] });
  }

  override webSocketMessage(socket: WebSocket, raw: string | ArrayBuffer) {
    const message = parseClientMessage(raw);
    if (!message) return send(socket, { type: 'error', code: 'bad_message' });
    const channels = applySubscription(channelsOf(socket), message);
    if (!channels) return send(socket, { type: 'error', code: 'too_many_channels' });
    socket.serializeAttachment({ channels } satisfies Attachment);
    send(socket, { type: 'subscribed', channels });
  }

  override webSocketClose(socket: WebSocket, code: number) {
    try {
      socket.close(code === 1005 || code === 1006 ? 1000 : code);
    } catch {
      return;
    }
  }

  publish(notices: Notice[]) {
    for (const socket of this.ctx.getWebSockets()) {
      const matching = selectNotices(channelsOf(socket), notices);
      if (matching.length) send(socket, { type: 'notice', notices: matching });
    }
  }
}
