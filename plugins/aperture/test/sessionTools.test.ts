import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";

import { makeBrowsersHere } from "./browsersHere.ts";

it.live("offers only extra tools of an open browser, without replacing Loft's own", () =>
  Effect.gen(function* () {
    const { working, ask, host, aperture, browsers, asked } = yield* makeBrowsersHere;
    const { thread, projectId } = yield* working();
    const has = (name: string) => host.hasTool(thread, `aperture__${name}`);
    expect(yield* has("recording")).toBe(false);
    const first = yield* browsers.create(projectId);
    expect(yield* has("recording")).toBe(false);
    aperture.workshop.tools.push(
      {
        name: "recording",
        inputSchema: { type: "object", properties: { action: { type: "string" } }, required: ["action"] },
      },
      { name: "screenshot" },
      { name: "navigate", inputSchema: { type: "object", properties: { browser: { type: "string" } } } },
    );
    const last = yield* browsers.create(projectId);
    yield* browsers.use(last);
    expect(yield* has("recording")).toBe(true);
    aperture.now.isAway = true;
    expect(yield* has("recording")).toBe(true);
    aperture.now.isAway = false;
    expect(yield* has("tabs")).toBe(false);
    expect((yield* ask(thread, "screenshot")).text).toContain("tab");
    expect((yield* ask(thread, "recording", { action: "start" })).text).toBe("called recording");
    expect((yield* ask(thread, "recording", { browser: last.id, action: "stop" })).text).toBe("called recording");
    yield* ask(thread, "navigate", { browser: last.id, sessionBrowser: "desktop" });
    expect(asked("navigate")).toEqual([{ browser: "desktop" }]);
    expect(asked("recording")).toEqual([{ action: "start" }, { action: "stop" }]);
    expect((yield* ask(thread, "recording", { browser: first.id, action: "list" })).isError).toBe(true);
  }).pipe(Effect.scoped),
);

it.live("writes the edit or the original to the requested file, not an error page", () =>
  Effect.gen(function* () {
    const { working, ask, files } = yield* makeBrowsersHere;
    const { thread } = yield* working();
    yield* ask(thread, "open_browser");
    const to = { at: "workspace", path: "demo.mp4" };
    yield* ask(thread, "download_recording", { recording: "take", to });
    yield* ask(thread, "download_recording", {
      recording: "take",
      kind: "raw",
      to: { at: "studio", path: "demo.mkv" },
    });
    expect((yield* ask(thread, "download_recording", { recording: "missing", to })).isError).toBe(true);
    expect(files.get("workspace:demo.mp4")).toEqual(new Uint8Array([0, 255, 17]));
    expect(files.get("studio:demo.mkv")).toEqual(new Uint8Array([0, 255, 19]));
  }).pipe(Effect.scoped),
);
