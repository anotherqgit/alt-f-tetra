/**
 * Typed Modular EventBus decoupling feature controllers (Campaign, Puzzles, Opener, Multiplayer, Tower, Renderer).
 */
export interface AppEventMap {
  "match:start": { mode: string; rulesetName: string };
  "match:end": { mode: string; won: boolean };
  "opener:branch": { openerId: string; branchLabel: string };
  "opener:misplaced": { piece: string };
  "mp:rollback": { pubkey: string; framesRolledBack: number };
  "mp:director_focus": { pubkey: string; callsign: string; reason: string };
  "mp:team_revive": { reviver: string; revived: string; team: string };
}

type Listener<T> = (payload: T) => void;

export class TypedEventBus {
  private listeners = new Map<keyof AppEventMap, Set<Listener<unknown>>>();

  public on<K extends keyof AppEventMap>(event: K, fn: Listener<AppEventMap[K]>): () => void {
    let set = this.listeners.get(event);
    if (!set) {
      set = new Set();
      this.listeners.set(event, set);
    }
    set.add(fn as Listener<unknown>);
    return () => set?.delete(fn as Listener<unknown>);
  }

  public emit<K extends keyof AppEventMap>(event: K, payload: AppEventMap[K]): void {
    const set = this.listeners.get(event);
    if (!set) return;
    for (const fn of set) fn(payload);
  }
}

export const eventBus = new TypedEventBus();
