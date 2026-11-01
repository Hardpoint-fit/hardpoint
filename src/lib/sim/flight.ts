// Top-down flight. Metres and seconds; x east, y north; heading in radians clockwise from north, so
// turning right (D) adds to it. The ship turns up to its turn rate, speeding up its spin at its turn
// acceleration; its velocity swings toward the nose and gains or loses speed at its acceleration, and
// drift keeps the velocity it has (assumptions.ts).
import { ASSUMPTIONS } from "./assumptions";

export type Body = { x: number; y: number; vx: number; vy: number; heading: number; spin: number };

/** turn: -1 left, 0, 1 right. */
export type FlightInput = { turn: number; thrust: boolean; drift: boolean };

/** Per second; turning in degrees, as the spec rows give it. */
export type FlightLimits = { acceleration: number; maxSpeed: number; turnRate: number; turnAcceleration: number };

export const DEG = Math.PI / 180;

export const speedOf = (body: Pick<Body, "vx" | "vy">) => Math.hypot(body.vx, body.vy);

/** `value` moved toward `target` by at most `step`. */
const approach = (value: number, target: number, step: number) => (value < target ? Math.min(target, value + step) : Math.max(target, value - step));

export function stepFlight(body: Body, input: FlightInput, limits: FlightLimits, dt: number): void {
  const turnRate = limits.turnRate * DEG;
  body.spin = approach(body.spin, Math.max(-1, Math.min(1, input.turn)) * turnRate, limits.turnAcceleration * DEG * dt);
  body.heading = (body.heading + body.spin * dt) % (2 * Math.PI);
  if (!input.drift) {
    // The velocity swings toward the nose (at a multiple of turn rate, so a steady turn keeps its speed)
    // while its size moves toward max speed under thrust, or toward a stop without it.
    const speed = Math.hypot(body.vx, body.vy);
    let direction = speed > 0 ? Math.atan2(body.vx, body.vy) : body.heading;
    const off = Math.atan2(Math.sin(body.heading - direction), Math.cos(body.heading - direction));
    const swing = turnRate * ASSUMPTIONS.velocitySwing * dt;
    direction += Math.max(-swing, Math.min(swing, off));
    const next = approach(speed, input.thrust ? limits.maxSpeed : 0, limits.acceleration * (input.thrust ? 1 : ASSUMPTIONS.coastDeceleration) * dt);
    body.vx = Math.sin(direction) * next;
    body.vy = Math.cos(direction) * next;
  }
  body.x += body.vx * dt;
  body.y += body.vy * dt;
}
