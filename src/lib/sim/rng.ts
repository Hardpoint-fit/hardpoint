// A seeded random source (mulberry32), so one seed and one set of inputs replay the same flight.

export type Rng = { state: number };

export const createRng = (seed: number): Rng => ({ state: seed >>> 0 });

/** The next number in [0, 1). */
export function nextRandom(rng: Rng): number {
  rng.state = (rng.state + 0x6d2b79f5) >>> 0;
  let t = rng.state;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
