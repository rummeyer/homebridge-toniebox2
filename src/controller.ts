import type { BoxState, TonieClient } from './client.ts';
import { playbackCommand, volumeCommand } from './topics.ts';

/** Clamps and rounds a HomeKit percentage. */
export function clampPercent(value: number): number {
  if (!Number.isFinite(value)) {
    return 0;
  }
  return Math.min(100, Math.max(0, Math.round(value)));
}

/**
 * One box: what HomeKit asks of it, turned into commands, and the state the
 * box reports, kept for HomeKit to read. Free of HAP so it can be tested.
 */
export class BoxController {
  readonly state: BoxState = {};
  /** The last volume above zero, to come back to when switched on again. */
  private lastVolume = 30;

  readonly id: string;
  private readonly client: TonieClient;
  private readonly onChange: (state: BoxState) => void;

  constructor(id: string, client: TonieClient, onChange: (state: BoxState) => void = () => {}) {
    this.id = id;
    this.client = client;
    this.onChange = onChange;
  }

  /** Takes a change the box reported. */
  apply(change: BoxState): void {
    Object.assign(this.state, change);
    if (change.volume !== undefined && change.volume > 0) {
      this.lastVolume = change.volume;
    }
    this.onChange(this.state);
  }

  async setPlaying(playing: boolean): Promise<void> {
    await this.client.send(this.id, playbackCommand(playing ? 'start' : 'pause'));
    this.apply({ playing });
  }

  async setVolume(percent: number): Promise<void> {
    const volume = clampPercent(percent);
    await this.client.send(this.id, volumeCommand(volume));
    this.apply({ volume });
  }

  /** Volume as on/off, for a light's On: off is silence, on is the last volume. */
  async setSound(on: boolean): Promise<void> {
    await this.setVolume(on ? this.lastVolume : 0);
  }

  async next(): Promise<void> {
    await this.client.send(this.id, playbackCommand('next'));
  }

  async previous(): Promise<void> {
    await this.client.send(this.id, playbackCommand('prev'));
  }
}
