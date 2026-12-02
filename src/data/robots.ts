import framesData from './robots.json';

export interface RobotFrame {
  name: string;
  index: number;
  w: number;
  h: number;
  anchor: { x: number; y: number };
}

export const ROBOT_FRAMES = framesData as RobotFrame[];

export const ROBOT_FRAME_BY_NAME = new Map(ROBOT_FRAMES.map((frame) => [frame.name, frame]));

const ORDERED_FRAMES = ROBOT_FRAMES.toSorted((a, b) => a.index - b.index).map(
  (frame) => frame.name,
);

/** Frames 1-4: the idle set. */
export const ROBOT_IDLE_FRAMES = ORDERED_FRAMES.slice(0, 4);

/** Frames 1-8: the full ordered set used while working. */
export const ROBOT_WORKING_FRAMES = ORDERED_FRAMES;

export const ROBOT_IDLE_HOLD_MS = 5_000;
export const ROBOT_WORKING_HOLD_MIN_MS = 4_000;
export const ROBOT_WORKING_HOLD_MAX_MS = 8_000;

export function randomWorkingHold(): number {
  return (
    ROBOT_WORKING_HOLD_MIN_MS +
    Math.random() * (ROBOT_WORKING_HOLD_MAX_MS - ROBOT_WORKING_HOLD_MIN_MS)
  );
}
