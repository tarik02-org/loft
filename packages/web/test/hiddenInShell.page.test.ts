import { agent, openApp, user } from "./app.ts";

import type { ShellBridge } from "@loft/domain/Shell";
import { expect, it } from "vite-plus/test";

// Electron 45 and 46 end the page where something is asked of a project that `content-visibility` hides, as `focus()`
// does. No page without a browser can show that, only by what a project is hidden.

const shell: ShellBridge = { tell: () => undefined };
Object.assign(window, { loftShell: shell });
Object.defineProperty(navigator, "userAgent", {
  value: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Loft/0.1.0 Chrome/156.0.0.0 Electron/45.8.2 Safari/537.36",
});

it("hides a project that goes on, and not by content-visibility", async () => {
  const app = await openApp(["tides", "harbour"]);
  for (const name of ["tides", "harbour"]) {
    app.say(name, "idle", [user("What do we know?"), agent(`All about ${name}`)]);
    window.history.pushState(null, "", `/threads/${name}`);
    await app.comesTo(name);
  }
  const hidden = document.querySelector<HTMLElement>("[data-dock].invisible");
  expect(hidden?.textContent).toContain("All about tides");
  expect(hidden?.style.contentVisibility ?? "").toBe("");
}, 60_000);
