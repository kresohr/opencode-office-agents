import { describe, expect, it } from 'vitest';
import {
  CHARACTER_ANIMATIONS,
  ROSTER,
  facingForFrameAtDesk,
  flipForDesk,
  seatFacingFor,
} from '../../src/data/animation';
import { DEFAULT_DESKS } from '../../src/data/desks';

describe('seat orientation', () => {
  it('derives the monitor side from the chair/monitor geometry', () => {
    // The C-island desks (3,4) and the two left-of-monitor F-island stations
    // (7,8) have their monitor to the right of the seat; the rest face left.
    expect(seatFacingFor(1)).toBe('left');
    expect(seatFacingFor(2)).toBe('left');
    expect(seatFacingFor(3)).toBe('right');
    expect(seatFacingFor(4)).toBe('right');
    expect(seatFacingFor(5)).toBe('left');
    expect(seatFacingFor(6)).toBe('left');
    expect(seatFacingFor(7)).toBe('right');
    expect(seatFacingFor(8)).toBe('right');
    expect(seatFacingFor(9)).toBe('left');
    expect(seatFacingFor(10)).toBe('left');
  });

  it('mirrors the right-facing mummy so it faces its left monitor (desk 1)', () => {
    // char-r3-00 is drawn facing right; at a left-monitor desk it must flip so
    // the body turns toward the monitor (the "reverse side" fix).
    expect(flipForDesk('char-r3-00', 1)).toBe(true);
    expect(flipForDesk('char-r3-00', 3)).toBe(false); // desk 3 monitor is to the right
  });

  it('leaves the natively left-facing fiery frame unmirrored at left desks', () => {
    expect(flipForDesk('char-r2-09', 1)).toBe(false);
    expect(flipForDesk('char-r2-09', 3)).toBe(true);
  });

  it('flips natively right-facing frames at left desks only', () => {
    // char-r1-05 / char-r1-06 (Jason) and char-r2-00 (mummy) face right.
    expect(flipForDesk('char-r1-05', 6)).toBe(true);
    expect(flipForDesk('char-r1-06', 6)).toBe(true);
    expect(flipForDesk('char-r1-06#flip', 6)).toBe(true);
    expect(flipForDesk('char-r2-00', 4)).toBe(false);
    expect(flipForDesk('char-r2-00', 2)).toBe(true);
    expect(flipForDesk('char-r2-00#flip', 2)).toBe(true);
  });

  it('leaves natively left-facing cyborg/ninja frames unmirrored at left desks', () => {
    // char-r2-02 / char-r2-08 are drawn facing left.
    expect(flipForDesk('char-r2-02', 1)).toBe(false);
    expect(flipForDesk('char-r2-08', 6)).toBe(false);
    expect(flipForDesk('char-r2-02', 3)).toBe(true);
  });

  it('makes every seated frame face its desk monitor', () => {
    for (const desk of DEFAULT_DESKS) {
      const roster = ROSTER[(desk.id - 1) % ROSTER.length];
      const anim = CHARACTER_ANIMATIONS[roster];
      expect(anim).toBeTruthy();
      for (const frame of anim.seated) {
        expect(facingForFrameAtDesk(frame, desk.id)).toBe(seatFacingFor(desk.id));
      }
    }
  });
});
