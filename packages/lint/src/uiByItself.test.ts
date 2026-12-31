import { holds } from "./testing/holds.ts";
import { uiByItself } from "./uiByItself.ts";

holds("ui-by-itself", uiByItself, {
  taken: [
    ["packages/ui/src/text/a.tsx", 'import { b } from "@loft/domain/Mention";'],
    ["packages/ui/src/text/a.tsx", 'import { b } from "@loft/utils/Plural";'],
    ["packages/web/src/components/thread/a.tsx", 'import { b } from "@loft/client/views/b";'],
  ],
  refused: [
    ["packages/ui/src/text/a.tsx", 'import { b } from "@loft/client/views/b";'],
    ["packages/ui/src/text/a.tsx", 'import type { B } from "@loft/plugin/web/Item";'],
    ["packages/ui/src/text/a.tsx", 'import { Link } from "@tanstack/react-router";'],
    ["packages/ui/src/text/a.tsx", 'const b = import("@loft/web/b");'],
  ],
});
