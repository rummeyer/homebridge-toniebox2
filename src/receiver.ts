import type { API, PlatformAccessory } from 'homebridge';

import { BoundAccessory } from './accessory.ts';
import type { BoxController } from './controller.ts';

/**
 * A Toniebox 2 as an audio receiver, HomeKit's kind of television without a picture, for the
 * remote in the iPhone's Control Center: play and pause, left and right for the chapters, up,
 * down and the iPhone's volume buttons for the volume. On is playing, off is paused.
 */
export class ReceiverAccessory extends BoundAccessory {
  /** Told the name given in the Home app, to keep it across restarts. */
  keepName: (name: string) => void = () => {};

  constructor(api: API, accessory: PlatformAccessory, box: BoxController, name: string, warn?: (message: string) => void) {
    super(api, accessory, box, warn);
    const { Service, Characteristic } = api.hap;
    const { Active, CurrentMediaState, RemoteKey, SleepDiscoveryMode, TargetMediaState, VolumeControlType, VolumeSelector } = Characteristic;

    const receiver = accessory.addService(Service.Television, name, 'receiver');
    receiver.setPrimaryService(true);
    receiver
      .setCharacteristic(Characteristic.ConfiguredName, name)
      .setCharacteristic(SleepDiscoveryMode, SleepDiscoveryMode.ALWAYS_DISCOVERABLE);
    receiver.getCharacteristic(Characteristic.ConfiguredName).onSet((given) => this.keepName(String(given)));
    this.bind(
      receiver,
      Active,
      (s) => (s.playing === undefined ? undefined : s.playing ? Active.ACTIVE : Active.INACTIVE),
      Active.INACTIVE,
      (v) => box.setPlaying(v === Active.ACTIVE),
    );
    this.bind(
      receiver,
      CurrentMediaState,
      (s) => (s.playing === undefined ? undefined : s.playing ? CurrentMediaState.PLAY : CurrentMediaState.PAUSE),
      CurrentMediaState.PAUSE,
    );
    // Without a value of the box's own: what was asked stays, Stop as well as Pause.
    this.bind(receiver, TargetMediaState, () => undefined, undefined, (v) => box.setPlaying(v === TargetMediaState.PLAY));

    const keys = new Map<number, () => Promise<void>>([
      [RemoteKey.PLAY_PAUSE, () => box.setPlaying(!box.state.playing)],
      [RemoteKey.SELECT, () => box.setPlaying(!box.state.playing)],
      [RemoteKey.ARROW_RIGHT, () => box.next()],
      [RemoteKey.NEXT_TRACK, () => box.next()],
      [RemoteKey.ARROW_LEFT, () => box.previous()],
      [RemoteKey.PREVIOUS_TRACK, () => box.previous()],
      [RemoteKey.ARROW_UP, () => box.stepVolume(1)],
      [RemoteKey.ARROW_DOWN, () => box.stepVolume(-1)],
    ]);
    receiver
      .getCharacteristic(RemoteKey)
      .onSet((key) => this.run(receiver, async () => keys.get(Number(key))?.(), key));

    const speaker = accessory.addService(Service.TelevisionSpeaker, `${name} Volume`, 'speaker');
    speaker.setCharacteristic(Active, Active.ACTIVE).setCharacteristic(VolumeControlType, VolumeControlType.ABSOLUTE);
    this.bind(speaker, Characteristic.Mute, (s) => (s.volume === undefined ? undefined : s.volume === 0), false, (v) => box.setSound(!v));
    this.bind(speaker, Characteristic.Volume, (s) => s.volume, 0, (v) => box.setVolume(Number(v)));
    speaker
      .getCharacteristic(VolumeSelector)
      .onSet((way) => this.run(speaker, () => box.stepVolume(way === VolumeSelector.INCREMENT ? 1 : -1), way));
    receiver.addLinkedService(speaker);
  }
}
