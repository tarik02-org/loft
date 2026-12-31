import { globals } from "./globals.ts";
import { holds } from "./testing/holds.ts";

holds("globals", globals, {
  taken: [
    ["packages/web/src/views/a.ts", "window.setTimeout(go, 10);"],
    ["packages/web/src/views/a.ts", "document.title = location.href;"],
    ["packages/utils/src/PercentCode.ts", "const code = encodeURIComponent(text);"],
    ["packages/client/src/views/a.ts", "const open = (location) => location.href;"],
    ["packages/web/test/a.page.test.ts", "const code = encodeURIComponent(text);"],
  ],
  refused: [
    ["packages/server/src/a.ts", "setTimeout(go, 10);"],
    ["packages/web/src/views/a.ts", "queueMicrotask(go);"],
    ["packages/web/src/views/a.ts", "const code = encodeURIComponent(text);"],
    ["packages/client/src/views/a.ts", "const from = location.href;"],
    ["plugins/chat/src/client/a.ts", "localStorage.clear();"],
  ],
});
