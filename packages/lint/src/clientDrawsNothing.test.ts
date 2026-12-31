import { clientDrawsNothing } from "./clientDrawsNothing.ts";
import { holds } from "./testing/holds.ts";

holds("client-draws-nothing", clientDrawsNothing, {
  taken: [
    ["packages/client/src/views/a.ts", 'import { b } from "@loft/plugin/client/view";'],
    ["packages/client/src/views/a.ts", 'import { b } from "@loft/plugin/host/viewValues";'],
    ["packages/client/src/views/a.ts", 'import { ask } from "@loft/plugin/host/ask";'],
    ["plugins/chat/src/client/a.ts", 'import { b } from "../ChatRpcs.ts";'],
    ["plugins/chat/src/web/a.tsx", 'import { Tip } from "@loft/ui/Tip";'],
  ],
  refused: [
    ["packages/client/src/views/a.ts", 'import { b } from "@loft/plugin/host/contexts";'],
    ["packages/client/src/views/a.ts", 'import type { B } from "@loft/plugin/web/Item";'],
    ["packages/plugin/src/client/a.ts", 'import { b } from "../kit/b.ts";'],
    ["plugins/chat/src/client/a.ts", 'import { Tip } from "@loft/ui/Tip";'],
    ["plugins/chat/src/client/a.ts", 'import { b } from "../web/b.ts";'],
    ["plugins/chat/src/client/a.ts", 'import { Hash } from "lucide-react";'],
  ],
});
