import { pluginsByEffect } from "./pluginsByEffect.ts";
import { holds } from "./testing/holds.ts";

const WEB = "plugins/chat/src/web/a.tsx";

holds("plugins-by-effect", pluginsByEffect, {
  taken: [
    [WEB, "save.run(input);"],
    [WEB, "Effect.runFork(watch);"],
    [WEB, "<Row onClick={() => { start(open(tab)); }} />;"],
    [WEB, "<Form onSubmit={() => save.run(input)} />;"],
    [WEB, 'later(() => import("./A.tsx").then((file) => file.A));'],
    ["plugins/chat/src/web/a.test.ts", "const a = async () => b;"],
    ["plugins/chat/src/server/a.ts", "Effect.runPromise(a);"],
    ["packages/web/src/a.ts", "const a = async () => b;"],
  ],
  refused: [
    [WEB, "const a = async () => b;"],
    ["plugins/chat/src/client/a.ts", "async function a() {}"],
    [WEB, "const a = { async b() {} };"],
    [WEB, "new Promise((resolve) => resolve(1));"],
    [WEB, "Promise.resolve(1);"],
    [WEB, "Effect.runPromise(a);"],
    [WEB, "a.pipe(Effect.runPromiseExit);"],
    [WEB, "save.mutateAsync(input);"],
    [WEB, "try { a(); } catch { b(); }"],
    [WEB, "<Row onClick={() => open(tab)} />;"],
    [WEB, "const entry = { onSelect: () => open(tab) };"],
  ],
});
