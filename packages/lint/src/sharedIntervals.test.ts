import { sharedIntervals } from "./sharedIntervals.ts";
import { holds } from "./testing/holds.ts";

holds("shared-intervals", sharedIntervals, {
  taken: [
    ["packages/web/src/a.ts", "new Promise((resolve) => window.setTimeout(resolve, 50));"],
    ["packages/ui/src/page/useNow.ts", "const tick = () => window.setTimeout(tick, 1000);"],
    ["packages/web/src/a.ts", "function tick(setTimeout) { setTimeout(tick, 5); }"],
    ["packages/web/src/a.ts", "function tick(window) { window.setTimeout(tick, 5); }"],
    ["packages/web/src/a.ts", "const tick = (globalThis) => globalThis.setTimeout(tick, 5);"],
    ["packages/web/src/a.ts", "function tick(tick) { setTimeout(tick, 5); }"],
    ["packages/web/src/a.ts", "const tick = () => clock.setTimeout(tick, 5);"],
    [
      "packages/web/src/a.ts",
      "const tick = () => save(); function input(){ clearTimeout(t); t = setTimeout(tick, 5); }",
    ],
    ["packages/web/src/a.ts", "function tick() { button.onclick = () => setTimeout(tick, 50); }"],
    ["packages/web/src/a.ts", "setTimeout(() => setTimeout(done, 10), 10);"],
    ["packages/ui/src/page/useNow.ts", "window.clearInterval(window.setInterval(go, 1000));"],
    ["packages/web/src/a.ts", "window.setTimeout(go, 10);"],
    ["packages/web/src/a.ts", "clock.clearInterval(id);"],
    ["packages/web/src/a.ts", "const run = (setInterval) => setInterval(go, 10);"],
    ["packages/web/src/a.ts", "const stop = (window) => window.clearInterval(id);"],
  ],
  refused: [
    [
      "packages/web/src/components/timeline/LiveRows.tsx",
      `useLayoutEffect(() => {
      let timer: number | undefined;
      const tick = () => {
        const left = until - Date.now();
        const remaining = Math.ceil(left / 1000);
        setSeconds(remaining);
        if (remaining > 0) timer = window.setTimeout(tick, left - (remaining - 1) * 1000);
      };
      tick();
      return () => window.clearTimeout(timer);
    }, [until]);`,
    ],
    ["packages/web/src/a.ts", "function tick(){ setTimeout(tick, 5); }"],
    ["packages/web/src/a.ts", "const tick = function(){ globalThis.setTimeout(tick, 5); };"],
    ["packages/web/src/a.ts", "setTimeout(function tick(){window['setTimeout'](tick, 5)}, 1);"],
    ["packages/web/src/a.ts", "const tick = () => setTimeout(() => tick(), 5);"],
    ["packages/web/src/page/useNow.ts", "function run(){ globalThis.setTimeout(() => { run(); }, n); }"],
    ["packages/server/src/a.ts", "setInterval(go, 10);"],
    ["packages/client/src/a.ts", "clearInterval(id);"],
    ["packages/ui/src/base/parts.tsx", "window.setInterval(go, 10);"],
    ["packages/desktop/pages/a.tsx", "window.clearInterval(id);"],
    ["plugins/chat/src/client/a.ts", "globalThis.setInterval(go, 10);"],
    ["packages/web/src/page/useNow.ts", "globalThis.clearInterval(id);"],
    ["packages/web/src/a.ts", "const start = window['setInterval'];"],
  ],
});
