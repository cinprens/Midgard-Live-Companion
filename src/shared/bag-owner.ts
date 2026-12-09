import type {AnalysisSummary,CharacterIdentity} from './types';
type IdentityFields=Pick<AnalysisSummary,'characterName'|'playerId'>;

/** A user-defined source label may be reused for a different character or account. */
export function bagOwner(summary:IdentityFields|null|undefined,identity:CharacterIdentity):CharacterIdentity {
  if(identity.source!=='manual' || !summary?.characterName || !summary.playerId)return identity;
  return {key:`recorded:${summary.playerId}:${encodeURIComponent(summary.characterName)}`,
    name:summary.characterName,playerId:summary.playerId,source:'recorded'};
}
