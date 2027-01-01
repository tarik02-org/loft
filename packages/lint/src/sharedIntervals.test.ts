import { sharedIntervals } from "./sharedIntervals.ts";
import { holds } from "./testing/holds.ts";

holds("shared-intervals", sharedIntervals, {
  taken: [
    ["packages/ui/src/page/useNow.ts", "window.clearInterval(window.setInterval(go, 1000));"],
    ["packages/web/src/a.ts", "window.setTimeout(go, 10);"],
    ["packages/web/src/a.ts", "clock.clearInterval(id);"],
    ["packages/web/src/a.ts", "const run = (setInterval) => setInterval(go, 10);"],
    ["packages/web/src/a.ts", "const stop = (window) => window.clearInterval(id);"],
  ],
  refused: [
    ["packages/server/src/a.ts", "setInterval(go, 10);"],
    ["packages/client/src/a.ts", "clearInterval(id);"],
    ["packages/ui/src/base/parts.tsx", "window.setInterval(go, 10);"],
    ["packages/desktop/pages/a.tsx", "window.clearInterval(id);"],
    ["plugins/chat/src/client/a.ts", "globalThis.setInterval(go, 10);"],
    ["packages/web/src/page/useNow.ts", "globalThis.clearInterval(id);"],
    ["packages/web/src/a.ts", "const start = window['setInterval'];"],
  ],
});
