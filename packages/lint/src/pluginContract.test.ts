import { pluginContract } from "./pluginContract.ts";
import { holds } from "./testing/holds.ts";

holds("plugin-contract", pluginContract, {
  taken: [
    ["plugins/chat/src/server/a.ts", 'import * as Store from "@loft/database/Store";'],
    ["plugins/slack/src/server/a.ts", 'import { b } from "@loft/plugin-chat/contract/Chats";'],
    ["plugins/chat/src/server/a.ts", 'import { b } from "@loft/plugin/server/Tools";'],
    ["plugins/chat/test/a.test.ts", 'import { b } from "@loft/domain/testing/waiting";'],
    ["plugins/chat/src/server/a.ts", 'import * as FileSystem from "effect/FileSystem";'],
    ["plugins/chat/src/web/a.ts", 'import * as Fiber from "effect/Fiber";'],
    ["plugins/chat/src/web/a.ts", 'import type * as Scope from "effect/unknown/Scope";'],
    ["plugins/chat/test/a.test.ts", 'import * as TestClock from "effect/testing/TestClock";'],
    ["packages/server/src/a.ts", 'import { b } from "@loft/plugin/host/runPlugins";'],
    ["packages/server/src/a.ts", 'import { b } from "@loft/plugin-build/shared";'],
    ["packages/server/test/a.test.ts", 'import { b } from "@loft/plugin-chat/server/plugin";'],
  ],
  refused: [
    ["plugins/chat/src/web/a.ts", 'import * as FileSystem from "effect/FileSystem";'],
    ["plugins/chat/src/client/a.ts", 'import * as Queue from "effect/Queue";'],
    ["plugins/chat/src/server/a.ts", 'import * as Command from "effect/cli/Command";'],
    ["packages/server/src/a.ts", 'import { b } from "@loft/plugin-chat/server/plugin";'],
    ["packages/web/src/a.ts", 'import type { B } from "@loft/plugin-chat/contract/Chat";'],
    ["plugins/chat/src/server/a.ts", 'import { b } from "@loft/domain/testing/waiting";'],
    ["plugins/chat/src/server/a.ts", 'import { b } from "@loft/server/telemetry/logEntry";'],
    ["plugins/slack/src/server/a.ts", 'import type { B } from "@loft/plugin-chat/server/Chats";'],
    ["plugins/chat/src/web/a.ts", 'import { b } from "@loft/plugin/host/contexts";'],
    ["plugins/chat/src/web/a.ts", 'import { showToast } from "@loft/ui/toasts";'],
    ["plugins/chat/test/a.test.ts", 'import { b } from "@loft/plugin/host/contexts";'],
  ],
});
