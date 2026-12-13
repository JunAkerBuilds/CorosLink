// Shared with the renderer so discarded rows never cross the process boundary.
export const MAX_HISTORY = 40;
export const MAX_BROWSER_WORKOUTS = 200;

// Count each row inside a repeat once, regardless of how many rounds the athlete does.
export const MAX_COACH_STEPS = 39;
export const fitsSteps = (rows: number, adding = 1) => rows + adding <= MAX_COACH_STEPS;
export const canAddLift = (workout: { blocks: readonly { steps: readonly unknown[] }[] }) =>
  fitsSteps(workout.blocks.reduce((total, block) => total + block.steps.length, 0));
