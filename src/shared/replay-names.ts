export interface ReplayNames {
  items: ReadonlyMap<number, string>;
  monsters: ReadonlyMap<number, string>;
}

export function monsterDisplayName(id: number, names?: ReadonlyMap<number, string>): string {
  return names?.get(id) ?? `Canavar #${id}`;
}

export function itemDisplayName(id: number, names?: ReadonlyMap<number, string>, imported?: unknown): string {
  return names?.get(id) ?? (typeof imported === 'string' && imported && !imported.includes('�') ? imported : `Eşya #${id}`);
}
