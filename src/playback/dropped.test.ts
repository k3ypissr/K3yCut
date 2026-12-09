import { describe, expect, it } from "vitest";
import { DropCounter, droppedBetween, frameIndexAt } from "./dropped";

describe("frameIndexAt", () => {
  it("floors to the frame at 30 fps", () => {
    expect(frameIndexAt(0, 30)).toBe(0);
    expect(frameIndexAt(33_333, 30)).toBe(0);
    expect(frameIndexAt(33_334, 30)).toBe(1);
    expect(frameIndexAt(1_000_000, 30)).toBe(30);
  });
});

describe("droppedBetween", () => {
  it("counts skipped indices", () => {
    expect(droppedBetween(10, 11)).toBe(0);
    expect(droppedBetween(10, 13)).toBe(2);
    expect(droppedBetween(10, 10)).toBe(0);
    expect(droppedBetween(13, 10)).toBe(0); // backwards: a seek, not drops
  });
});

describe("DropCounter", () => {
  it("accumulates gaps across a run", () => {
    const counter = new DropCounter();
    expect(counter.observe(0)).toBe(0);
    expect(counter.observe(1)).toBe(0);
    expect(counter.observe(4)).toBe(2); // frames 2 and 3 dropped
    expect(counter.observe(5)).toBe(0);
    expect(counter.getTotal()).toBe(2);
  });

  it("counts one stale present per seeking frame, separately from gaps", () => {
    const counter = new DropCounter();
    counter.observe(0);
    expect(counter.observeStale()).toBe(1);
    expect(counter.getStaleTotal()).toBe(1);
    expect(counter.getTotal()).toBe(0);
  });

  it("resets cleanly", () => {
    const counter = new DropCounter();
    counter.observe(0);
    counter.observe(5);
    counter.observeStale();
    counter.reset();
    expect(counter.getTotal()).toBe(0);
    expect(counter.getStaleTotal()).toBe(0);
    expect(counter.observe(0)).toBe(0);
  });
});
