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
  /** A pulse module with no cycle in its facts (HEAT PURGE SYSTEM, a javelin) runs this many seconds. */
  defaultPulseSeconds: 5,
  /** A missile within this distance of the dummy's centre hits it, in metres. */
  dummyRadius: 40,
  /** Drones fly this far from the ship, in metres. */
  droneOrbit: 120,
} as const;

/**
 * Rounds a volley takes from the magazine, by item, for the turrets that fire more than one: their barrels or
 * burst go off together. The facts don't say, but the engine's DPS row counts them.
 */
export const ROUNDS_PER_VOLLEY: Readonly<Record<string, number>> = {
  "1375724185855771237": 2, // FLAK CANNON
  "1382322657930090850": 2, // TWIN CANNON
  "1456860549329710415": 2, // THRESHER
  "1439286426463806190": 4, // REPEATER
};

/** The guesses in words, in the order the page lists them. */
export const ASSUMPTION_NOTES: readonly string[] = [
  "A SHIP'S VELOCITY SWINGS TOWARD ITS NOSE AT UP TO TWICE ITS TURN RATE, SO A STEADY TURN KEEPS ITS SPEED. IT GAINS SPEED AT ITS ACCELERATION UNDER THRUST AND LOSES IT AT THE SAME RATE WITHOUT. DRIFT KEEPS THE CURRENT VELOCITY.",
  "TURNING SPEEDS UP AT TURN ACCELERATION UP TO TURN RATE, AT ANY SPEED.",
  "A TURRET HITS EVERY TIME WHILE THE TARGET'S ANGULAR SPEED, PLUS YOUR OWN TURNING, STAYS UNDER ITS TRACKING. ABOVE IT THE CHANCE IS (TRACKING ÷ ANGULAR SPEED)².",
  "TURRETS DEAL FULL DAMAGE UP TO OPTIMAL RANGE, THEN LESS IN A STRAIGHT LINE TO NOTHING AT MAX RANGE.",
  "A CRIT DEALS 1.5× THE VOLLEY.",
  "A VOLLEY TAKES 2 ROUNDS FROM A FLAK CANNON, TWIN CANNON OR THRESHER AND 4 FROM A REPEATER.",
  "TURRET TRACKING, RANGE AND CRIT CHANCE TAKE THE FIT'S CHANGES THE WAY DAMAGE AND FIRE RATE DO.",
  "THE REACTOR IS UNSTABLE FROM 80% HEAT. A SCRAM AT 100% STOPS EVERY MODULE AND WEAPON UNTIL HEAT FALLS TO 50%.",
  "THE HULL MAKES HEAT ALL THE TIME: THE ENGINE'S HEAT GENERATION LESS WHAT THE MODULES MAKE.",
  "A MODULE WITH NO CYCLE DURATION, LIKE HEAT PURGE SYSTEM OR A JAVELIN, RUNS 5 SECONDS. PROFILE, RESISTS AND TACTICAL EFFECTS ON THE DUMMY ARE SHOWN BUT CHANGE NOTHING.",
  "SOME MODULES GAIN FROM RUNNING IN THE OPTIMAL OR UNSTABLE HEAT ZONE. HERE THEY DON'T, SO A HOT SHIP CAN DEAL MORE IN THE GAME.",
  "THE DUMMY HAS NO HIT POINTS OR RESISTS, SO DAMAGE IS COUNTED AS DEALT. MISSILES HIT WITHIN 40 M OF ITS CENTRE, AND CARPET BOMBS WITHIN THEIR TRIGGER RADIUS.",
  "MODULE ABILITIES (RAPID FIRE, LOCKSTEP), BLAST AND BURN DAMAGE, DASHES AND DAMAGE YOU TAKE ARE NOT SIMULATED YET.",
];
