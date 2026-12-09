import { describe, expect, it } from "vitest";
import { platform } from "./index";

describe("platform adapter", () => {
  it("returns static web app info (no native bridge)", async () => {
    const info = await platform.getAppInfo();
    expect(info.name).toBe("K3yCut");
    expect(info.version).toBe("0.1.0");
    expect(info.platform).toBe("web");
    expect(info.runtime).toBe("browser");
  });
});
