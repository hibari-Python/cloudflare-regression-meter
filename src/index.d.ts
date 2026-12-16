export type BindingType = 'd1' | 'kv' | 'r2' | 'queue' | 'service' | 'cache';
export interface Measurement { metrics: Record<string, number>; incomplete: Record<string, number> }
export interface Meter {
  record(key: string, value?: number): void;
  track(...keys: string[]): void;
  missing(key: string, count?: number): void;
  binding<T extends object>(target: T, type: BindingType): T;
  env<T extends object>(env: T, bindings: Partial<Record<keyof T, BindingType>>): T;
  wrapFetch<T extends (...args: any[]) => any>(fetcher?: T): T;
  invoke<A extends unknown[], R>(handler: (...args: A) => R, ...args: A): Promise<Awaited<R>>;
  snapshot(): Measurement;
}
export function createMeter(): Meter;
