// How a turret's volley lands, from the shooter's and the target's motion. The patch notes say tracking
// compares the turret's rotation rate with the target's angular velocity and the shooter's own turning;
// the hit-chance curve and the falloff past optimal are guesses (assumptions.ts).
import { ASSUMPTIONS } from "./assumptions";
import { DEG, type Body } from "./flight";
import type { TurretSpec } from "./ship-model";

/** Degrees per second the target sweeps across the shooter's view, plus the shooter's own turning. */
export function angularSpeed(shooter: Body, target: Pick<Body, "x" | "y" | "vx" | "vy">): number {
  const rx = target.x - shooter.x;
  const ry = target.y - shooter.y;
  const distanceSq = rx * rx + ry * ry;
  if (distanceSq === 0) return Infinity;
  const vx = target.vx - shooter.vx;
  const vy = target.vy - shooter.vy;
  const transversal = Math.abs(rx * vy - ry * vx) / distanceSq;
  return (transversal + Math.abs(shooter.spin)) / DEG;
}

/** 1 while tracking keeps up, then (tracking / angular speed) ^ power. */
export function hitChance(tracking: number, angular: number): number {
  if (angular <= tracking) return 1;
  return tracking <= 0 ? 0 : (tracking / angular) ** ASSUMPTIONS.trackingFalloffPower;
}

/** Full damage to optimal, then a straight drop to nothing at max range. */
export function rangeFactor(turret: Pick<TurretSpec, "optimal" | "maxRange">, distance: number): number {
  if (distance <= turret.optimal) return 1;
  if (distance >= turret.maxRange) return 0;
  return 1 - (distance - turret.optimal) / (turret.maxRange - turret.optimal);
}

/** Whether the target lies inside the turret's forward arc (all around when it has none). */
export function inArc(turret: Pick<TurretSpec, "arc">, shooter: Body, target: Pick<Body, "x" | "y">): boolean {
  if (turret.arc === null || turret.arc >= 360) return true;
  const bearing = Math.atan2(target.x - shooter.x, target.y - shooter.y);
  let off = Math.abs(bearing - shooter.heading) % (2 * Math.PI);
  if (off > Math.PI) off = 2 * Math.PI - off;
  return off <= (turret.arc / 2) * DEG;
}
