export const discordKinds = ['death', 'disconnect', 'card', 'costume', 'selected-item', 'team-loot', 'base-level', 'job-level', 'map'] as const;
export type DiscordKind = typeof discordKinds[number];

export type DiscordLootKind = 'card' | 'costume' | 'selected-item' | 'team-loot';
export const discordDigestIntervals = [3, 5, 10, 15] as const;
export type DiscordDigestMinutes = typeof discordDigestIntervals[number];

export interface DiscordSettings {
  digestMinutes: DiscordDigestMinutes;
  enabled: boolean;
  hasWebhook: boolean;
  itemRules: Record<number,boolean>;
  kinds: Record<DiscordKind, boolean>;
}

export interface DiscordSettingsPatch {
  digestMinutes?: DiscordDigestMinutes;
  enabled?: boolean;
  kinds?: Partial<Record<DiscordKind, boolean>>;
  /** Omit to keep the existing secret, null to forget it. */
  webhook?: string | null;
  itemRule?: {itemId:number;enabled:boolean|null};
}

export function defaultDiscordSettings(): DiscordSettings {
  return {digestMinutes:3, enabled: false, hasWebhook: false, itemRules:{}, kinds: {
    death: false, disconnect: false, card: false, costume: false, 'selected-item': false, 'team-loot': false,
    'base-level': false, 'job-level': false, map: false,
  }};
}
