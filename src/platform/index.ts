/**
 * Platform adapter — web-only.
 *
 * K3yCut runs entirely in the browser (2026-12-06 pivot: the native
 * desktop shell was dropped after repeated Windows toolchain failures).
 * There is no native backend, so this adapter returns static, honest app
 * info. UI code must import `platform` from this file and must never
 * pretend a native bridge exists.
 */

export interface AppInfo {
  name: string;
  version: string;
  platform: "web";
  runtime: string;
}

export interface Platform {
  getAppInfo(): Promise<AppInfo>;
}

class WebPlatform implements Platform {
  async getAppInfo(): Promise<AppInfo> {
    return {
      name: "K3yCut",
      version: "0.1.0",
      platform: "web",
      runtime: "browser",
    };
  }
}

export const platform: Platform = new WebPlatform();
