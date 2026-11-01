// What the test flight's panels show, read off the world a few times a second. Pure.
import { speedOf } from "#/lib/sim/flight";
import { distanceToDummy, recentDps, type ReactorState, type World } from "#/lib/sim/world";

export type GroupReadout = { key: string | null; name: string; count: number; kind: "weapon" | "active" | "support"; on: boolean; status: string; tone: "ready" | "busy" | "off" };

export type HudState = {
  t: number;
  speed: number;
  maxSpeed: number;
  heading: number;
  heat: number;
  maxHeat: number;
  reactor: ReactorState;
  locked: boolean;
  distance: number;
  /** Where the dummy sits against the first turret's ranges, or null without turrets. */
  band: "OPTIMAL" | "FALLOFF" | "OUT OF RANGE" | null;
  groups: GroupReadout[];
  damage: number;
  dps: number;
  average: number;
  volleys: number;
  hits: number;
  crits: number;
  missiles: number;
  mines: number;
  notice: string | null;
};

const seconds = (value: number) => `${value.toFixed(value < 10 ? 1 : 0)} S`;

function groupStatus(world: World, index: number): Pick<GroupReadout, "on" | "status" | "tone"> {
  const group = world.ship.groups[index]!;
  const modules = group.modules.map((i) => ({ spec: world.ship.modules[i]!, state: world.modules[i]! }));
  const on = world.groupsOn[index] === true;
  const first = modules[0]!;
  if (world.reactor === "scram") return { on, status: "SCRAMMED", tone: "off" };
  if (first.spec.turret) {
    if (!on) return { on, status: "OFF", tone: "off" };
    const reloading = modules.filter((m) => m.state.reloadLeft > 0);
    if (reloading.length > 0) return { on, status: `RELOADING ${seconds(Math.max(...reloading.map((m) => m.state.reloadLeft)))}`, tone: "busy" };
    const magazine = first.spec.turret.magazine;
    return { on, status: magazine === null ? "READY" : `MAG ${Math.min(...modules.map((m) => m.state.mag))}/${magazine}`, tone: "ready" };
  }
  if (first.spec.guided) {
    if (!on) return { on, status: "OFF", tone: "off" };
    const loaded = modules.reduce((sum, m) => sum + m.state.loaded, 0);
    const count = modules.reduce((sum, m) => sum + m.spec.guided!.count, 0);
    const recharge = modules.filter((m) => m.state.rechargeLeft > 0).map((m) => m.state.rechargeLeft);
    return { on, status: `${loaded}/${count} LOADED${recharge.length ? ` · +1 IN ${seconds(Math.min(...recharge))}` : ""}`, tone: loaded > 0 ? "ready" : "busy" };
  }
  if (first.spec.active) {
    const active = first.spec.active;
    const running = modules.filter((m) => m.state.running);
    if (active.inert && running.length > 0) return { on: true, status: "ON · NO ALLY", tone: "busy" };
    if (active.mode === "toggle") return running.length > 0 ? { on: true, status: "ON", tone: "busy" } : cooling(modules) ?? { on: false, status: "OFF", tone: "ready" };
    if (running.length > 0) return { on: true, status: `RUNNING ${seconds(Math.max(...running.map((m) => m.state.runLeft)))}`, tone: "busy" };
    const charges = active.mode === "charge" ? ` · ${modules.reduce((sum, m) => sum + m.state.charges, 0)} CHARGES` : "";
    return { ...(cooling(modules) ?? { on: false, status: "READY", tone: "ready" as const }), status: `${cooling(modules)?.status ?? "READY"}${charges}` };
  }
  if (first.spec.drones) return on ? { on, status: `${world.drones.count} OUT`, tone: "busy" } : { on, status: "DOCKED", tone: "off" };
  return { on, status: "", tone: "off" };
}

function cooling(modules: { state: { cooldownLeft: number } }[]): Pick<GroupReadout, "on" | "status" | "tone"> | null {
  const left = Math.min(...modules.map((m) => m.state.cooldownLeft));
  return left > 0 ? { on: false, status: `COOLDOWN ${seconds(left)}`, tone: "off" } : null;
}

export function readHud(world: World): HudState {
  const distance = distanceToDummy(world);
  const turret = world.ship.modules.find((module) => module.turret)?.turret ?? null;
  return {
    t: world.t,
    speed: speedOf(world.body),
    maxSpeed: world.ship.agility.maxSpeed,
    heading: (((world.body.heading * 180) / Math.PI) % 360 + 360) % 360,
    heat: world.heat,
    maxHeat: world.ship.reactor.maxHeat,
    reactor: world.reactor,
    locked: world.locked,
    distance,
    band: turret ? (distance <= turret.optimal ? "OPTIMAL" : distance <= turret.maxRange ? "FALLOFF" : "OUT OF RANGE") : null,
    groups: world.ship.groups.map((group, i) => ({ key: group.key, name: group.name, count: group.modules.length, kind: group.kind, ...groupStatus(world, i) })),
    damage: world.totals.damage,
    dps: recentDps(world),
    average: world.t > 0 ? world.totals.damage / world.t : 0,
    volleys: world.totals.volleys,
    hits: world.totals.hits,
    crits: world.totals.crits,
    missiles: world.totals.missiles,
    mines: world.totals.mines,
    notice: world.notice?.text ?? null,
  };
}
