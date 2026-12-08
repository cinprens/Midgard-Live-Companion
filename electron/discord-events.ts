import type {ParsedReplay, ReplayEvent} from '../src/parser/types';
import type {DiscordKind} from '../src/shared/discord';
import type {ObservedPickup} from './compact-farm-store';

interface Observation {
  streamId: string;
  recordingId: string;
  initial?: boolean;
  recordingReset?: boolean;
}
type Send = (kind: DiscordKind, message: string) => void;
type Recording = {frontier: number; streams: Set<string>; receipts: Set<string>};

function label(value: string) {
  return value.replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, ' ').trim().slice(0, 100)
    .replace(/([\\*_`~|<>\[\]])/g, '\\$1');
}
function notifyEvent(event: ReplayEvent, player: number | null, name: string, send: Send) {
  if (event.confidence !== 'certain') return;
  switch (event.eventType) {
    case 'player-death':
      if (player && player === event.targetId) send('death', `${name} öldü.`);
      break;
    case 'disconnect':
      send('disconnect', `${name} için oyun sunucusu bağlantının kesildiğini bildirdi.`);
      break;
    case 'level-up':
      if (player && event.actorId === player && event.attribution === 'personal' && event.amount) {
        if (event.expKind === 'base') send('base-level', `${name} Base Lv. ${event.amount} oldu.`);
        if (event.expKind === 'job') send('job-level', `${name} Job Lv. ${event.amount} oldu.`);
      }
      break;
    case 'map':
      if (event.mapId) send('map', `${name} yeni haritaya geçti (${label(event.mapId)}).`);
      break;
  }
}

/** Track only packet positions while disabled. Full and incremental reads share this cursor. */
export class DiscordEvents {
  private streams = new Map<string, string>();
  private recordings = new Map<string, Recording>();

  remove(stream: string) {
    const key = this.streams.get(stream);
    if (key === undefined) return;
    this.streams.delete(stream);
    const recording = this.recordings.get(key)!;
    recording.streams.delete(stream);
    if (!recording.streams.size) this.recordings.delete(key);
  }
  observe(parsed: ParsedReplay, meta: Observation, pickups: ObservedPickup[], character: string, send?: Send) {
    if (parsed.status === 'invalid' || parsed.status === 'unsupported') return;
    const key = parsed.summary.startedAt && parsed.summary.playerId ? meta.recordingId : meta.streamId;
    const newStream = this.streams.get(meta.streamId) !== key;
    if (newStream || meta.recordingReset) this.remove(meta.streamId);
    let recording = this.recordings.get(key);
    if (!recording) {
      recording = {frontier: 0, streams: new Set(), receipts: new Set()};
      this.recordings.set(key, recording);
    }
    this.streams.set(meta.streamId, key);
    recording.streams.add(meta.streamId);
    const previous = recording.frontier;
    recording.frontier = Math.max(previous, parsed.packetCount);
    if (!send || meta.initial || meta.recordingReset || newStream) return;
    const name = label(character) || 'Karakter';
    if (parsed.packetCount > previous) for (const event of parsed.events) {
      if (event.timedPacketOrder !== undefined && event.timedPacketOrder > previous)
        notifyEvent(event, parsed.summary.playerId, name, send);
    }
    // The farm store issues each receipt once, after its inventory checks and transaction commit.
    for (const pickup of pickups) {
      if (recording.receipts.has(pickup.id)) continue;
      recording.receipts.add(pickup.id);
      if (recording.receipts.size > 256) recording.receipts.delete(recording.receipts.values().next().value!);
      const item = label(pickup.itemName) || `#${pickup.itemId}`;
      send(pickup.category, `${name} çantasına ${pickup.quantity} × ${item} aldı.`);
    }
  }
}
