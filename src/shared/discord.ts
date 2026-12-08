export const discordKinds = ['death', 'disconnect', 'card', 'costume', 'selected-item', 'base-level', 'job-level', 'map'] as const;
export type DiscordKind = typeof discordKinds[number];

export interface DiscordSettings {
  enabled: boolean;
  hasWebhook: boolean;
  kinds: Record<DiscordKind, boolean>;
}

export interface DiscordSettingsPatch {
  enabled?: boolean;
  kinds?: Partial<Record<DiscordKind, boolean>>;
  /** Omit to keep the existing secret, null to forget it. */
  webhook?: string | null;
}

export function defaultDiscordSettings(): DiscordSettings {
  return {enabled: false, hasWebhook: false, kinds: {
    death: false, disconnect: false, card: false, costume: false, 'selected-item': false,
    'base-level': false, 'job-level': false, map: false,
  }};
}
