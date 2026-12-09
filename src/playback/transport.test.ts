import { describe, expect, it } from "vitest";
import {
  advancePlayhead,
  nextShuttleRate,
  normalizeRange,
  rangeEnd,
  rangeStart,
} from "./transport";
import type { TransportBounds } from "./transport";

const bounds: TransportBounds = { inUs: null, outUs: null, loop: false, durationUs: 30_000_000 };

describe("normalizeRange", () => {
  it("passes a valid range through", () => {
    expect(normalizeRange(5_000_000, 10_000_000, 30_000_000)).toEqual({
      inUs: 5_000_000,
      outUs: 10_000_000,
    });
  });

  it("clamps to the project duration", () => {
    expect(normalizeRange(-1_000, 99_000_000, 30_000_000)).toEqual({
      inUs: 0,
      outUs: 30_000_000,
    });
  });

  it("drops an empty or inverted range", () => {
    expect(normalizeRange(10_000_000, 5_000_000, 30_000_000)).toEqual({
      inUs: null,
      outUs: null,
    });
    expect(normalizeRange(5_000_000, 5_000_000, 30_000_000)).toEqual({
      inUs: null,
      outUs: null,
    });
  });
});

describe("rangeStart / rangeEnd", () => {
  it("defaults to the project bounds", () => {
    expect(rangeStart(bounds)).toBe(0);
    expect(rangeEnd(bounds)).toBe(30_000_000);
  });

  it("uses the in/out points when set", () => {
    const ranged = { ...bounds, inUs: 5_000_000, outUs: 12_000_000 };
    expect(rangeStart(ranged)).toBe(5_000_000);
    expect(rangeEnd(ranged)).toBe(12_000_000);
  });
});

describe("advancePlayhead", () => {
  it("advances at 1x", () => {
    expect(advancePlayhead(1_000_000, 500_000, 1, bounds)).toEqual({
      playheadUs: 1_500_000,
      stopped: false,
      wrapped: false,
    });
  });

  it("advances at 2x shuttle", () => {
    expect(advancePlayhead(1_000_000, 500_000, 2, bounds).playheadUs).toBe(2_000_000);
  });

  it("stops at the project end without loop", () => {
    const result = advancePlayhead(29_900_000, 500_000, 1, bounds);
    expect(result).toEqual({ playheadUs: 30_000_000, stopped: true, wrapped: false });
  });

  it("wraps to the start with loop, carrying the overshoot", () => {
    const result = advancePlayhead(29_900_000, 500_000, 1, { ...bounds, loop: true });
    expect(result).toEqual({ playheadUs: 400_000, stopped: false, wrapped: true });
  });

  it("stops at the out point without loop", () => {
    const ranged = { ...bounds, inUs: 5_000_000, outUs: 12_000_000 };
    const result = advancePlayhead(11_900_000, 500_000, 1, ranged);
    expect(result).toEqual({ playheadUs: 12_000_000, stopped: true, wrapped: false });
  });

  it("loops inside the in/out range", () => {
    const ranged = { ...bounds, inUs: 5_000_000, outUs: 12_000_000, loop: true };
    const result = advancePlayhead(11_900_000, 500_000, 1, ranged);
    expect(result).toEqual({ playheadUs: 5_400_000, stopped: false, wrapped: true });
  });

  it("reverses at -1x and stops at the range start", () => {
    const result = advancePlayhead(100_000, 500_000, -1, bounds);
    expect(result).toEqual({ playheadUs: 0, stopped: true, wrapped: false });
  });

  it("wraps to the range end when reversing with loop", () => {
    const ranged = { ...bounds, inUs: 5_000_000, outUs: 12_000_000, loop: true };
    const result = advancePlayhead(5_100_000, 500_000, -1, ranged);
    expect(result).toEqual({ playheadUs: 11_600_000, stopped: false, wrapped: true });
  });

  it("rate 0 never moves", () => {
    expect(advancePlayhead(1_000_000, 500_000, 0, bounds).playheadUs).toBe(1_000_000);
  });
});

describe("nextShuttleRate", () => {
  it("J steps 0 → -1 → -2 → -4 → -1", () => {
    expect(nextShuttleRate(0, "j")).toBe(-1);
    expect(nextShuttleRate(-1, "j")).toBe(-2);
    expect(nextShuttleRate(-2, "j")).toBe(-4);
    expect(nextShuttleRate(-4, "j")).toBe(-1);
    expect(nextShuttleRate(2, "j")).toBe(-1); // from forward, J reverses
  });

  it("L steps 0 → 1 → 2 → 4 → 1", () => {
    expect(nextShuttleRate(0, "l")).toBe(1);
    expect(nextShuttleRate(1, "l")).toBe(2);
    expect(nextShuttleRate(2, "l")).toBe(4);
    expect(nextShuttleRate(4, "l")).toBe(1);
    expect(nextShuttleRate(-2, "l")).toBe(1); // from reverse, L goes forward
  });

  it("K always stops", () => {
    expect(nextShuttleRate(4, "k")).toBe(0);
    expect(nextShuttleRate(-2, "k")).toBe(0);
  });
});
