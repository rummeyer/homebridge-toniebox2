import { EventEmitter } from 'node:events';

import type { ClientEvents, TonieClient } from '../src/client.ts';
import type { Command } from '../src/topics.ts';

/** Records what is sent; fails on demand. */
export class FakeClient extends EventEmitter<ClientEvents> implements TonieClient {
  sent: { boxId: string; command: Command }[] = [];
  fail = false;

  async connect(): Promise<void> {}
  async close(): Promise<void> {}

  async send(boxId: string, command: Command): Promise<void> {
    if (this.fail) {
      throw new Error('offline');
    }
    this.sent.push({ boxId, command });
  }
}
