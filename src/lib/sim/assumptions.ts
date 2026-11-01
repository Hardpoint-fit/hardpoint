// Every rule the test flight guesses because the game doesn't publish it, in one place. The page lists
// them under HOW THIS IS SIMULATED, so a player can see which numbers are the engine's and which are ours.
// What is not here comes from the engine: the fit's spec rows, the stat changes and each module's rolled
// facts, combined the way the engine's own DPS, volley and time-to-scram rows show it does.

export const ASSUMPTIONS = {
  /** Without thrust a ship slows at this share of its acceleration. */
  coastDeceleration: 1,
  /** A ship's velocity swings toward its nose at up to this many times its turn rate. */
  velocitySwing: 2,
  /** Turret hit chance once the target's angular speed passes tracking: (tracking / angular) ^ this. */
  trackingFalloffPower: 2,
  /** A crit deals this many times the volley. */
  critMultiplier: 1.5,
  /** Heat at this share of max heat makes the reactor unstable. */
  unstableAt: 0.8,
  /** After a scram the reactor stays offline until heat falls to this share of max heat. */
  scramResetAt: 0.5,
  /** A pulse module with no cycle in its facts (HEAT PURGE) runs this many seconds. */
  defaultPulseSeconds: 5,
  /** A missile or mine within this distance of the dummy's centre hits it, in metres. */
  dummyRadius: 40,
  /** Drones fly this far from the ship, in metres. */
  droneOrbit: 120,
} as const;

/** The guesses in words, in the order the page lists them. */
export const ASSUMPTION_NOTES: readonly string[] = [
  "A SHIP'S VELOCITY SWINGS TOWARD ITS NOSE AT UP TO TWICE ITS TURN RATE, SO A STEADY TURN KEEPS ITS SPEED. IT GAINS SPEED AT ITS ACCELERATION UNDER THRUST AND LOSES IT AT THE SAME RATE WITHOUT. DRIFT KEEPS THE CURRENT VELOCITY.",
  "TURNING SPEEDS UP AT TURN ACCELERATION UP TO TURN RATE, AT ANY SPEED.",
  "A TURRET HITS EVERY TIME WHILE THE TARGET'S ANGULAR SPEED, PLUS YOUR OWN TURNING, STAYS UNDER ITS TRACKING. ABOVE IT THE CHANCE IS (TRACKING ÷ ANGULAR SPEED)².",
  "TURRETS DEAL FULL DAMAGE UP TO OPTIMAL RANGE, THEN LESS IN A STRAIGHT LINE TO NOTHING AT MAX RANGE.",
  "A CRIT DEALS 1.5× THE VOLLEY.",
  "TURRET TRACKING, RANGE AND CRIT CHANCE TAKE THE FIT'S CHANGES THE WAY DAMAGE AND FIRE RATE DO.",
  "THE REACTOR IS UNSTABLE FROM 80% HEAT. A SCRAM AT 100% STOPS EVERY MODULE AND WEAPON UNTIL HEAT FALLS TO 50%.",
  "THE HULL MAKES HEAT ALL THE TIME: THE ENGINE'S HEAT GENERATION LESS WHAT THE MODULES MAKE.",
  "HEAT PURGE RUNS 5 SECONDS. SIGNATURE RADIUS, RESISTS AND ECM EFFECTS ON THE DUMMY ARE SHOWN BUT CHANGE NOTHING.",
  "THE DUMMY HAS NO HIT POINTS OR RESISTS, SO DAMAGE IS COUNTED AS DEALT. MISSILES AND MINES HIT WITHIN 40 M OF ITS CENTRE.",
  "MODULE ABILITIES (RAPIDFIRE, SURGE) AND DAMAGE YOU TAKE ARE NOT SIMULATED YET.",
];
