/**
 * Background-removal device order tests (Step 12).
 */
import { describe, expect, it } from "vitest";
import { bgDeviceOrder } from "./background";

describe("bgDeviceOrder", () => {
  it("auto tries wasm CPU first, WebGPU as fallback", () => {
    expect(bgDeviceOrder("auto")).toEqual(["wasm", "webgpu"]);
  });

  it("webgpu preference tries WebGPU first, wasm as fallback", () => {
    expect(bgDeviceOrder("webgpu")).toEqual(["webgpu", "wasm"]);
  });

  it("cpu never tries WebGPU", () => {
    expect(bgDeviceOrder("cpu")).toEqual(["wasm"]);
  });
});
