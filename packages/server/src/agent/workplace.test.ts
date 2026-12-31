import { CallId } from "@loft/domain/CallId";
import { EnvironmentId } from "@loft/domain/Environment";
import type * as Thread from "@loft/domain/Thread";
import { expect, it } from "vite-plus/test";

import { mostUsed, tracesIn } from "./workplace.ts";

const item = (content: Thread.ItemContent): Thread.Item => ({ position: 1, createdAt: 0, content });
const called = (name: string, input: string): Thread.ScriptCall => ({
  callId: CallId.make(`b/${name}`),
  name,
  input,
  state: "done",
  error: null,
});
const environmentId = EnvironmentId.make("oracle");
const checkout = (path: string) => ({ environmentId, path, remote: null });
const at = (path: string) => ({ environmentId, path });

it("knows where the last calls were, also those of a script, the last one first", () => {
  const items = [
    item({
      _tag: "Assistant",
      text: "",
      thinking: "",
      error: null,
      toolCalls: [{ callId: CallId.make("a"), name: "bash", arguments: { command: "cd /srv/app && ls" } }],
    }),
    item({
      _tag: "ToolResult",
      callId: CallId.make("b"),
      name: "codemode",
      text: "",
      isError: false,
      calls: [
        called("read", '{"at":"oracle","path":"/srv/web/a.ts"}'),
        // Nobody can read one that was cut.
        called("bash", '{"command":"cd /srv/cut'),
      ],
    }),
  ];
  expect(tracesIn(items)).toEqual([
    { at: "oracle", paths: ["/srv/web/a.ts"] },
    { at: undefined, paths: ["/srv/app"] },
  ]);
});

it("takes the checkout that most of it was in, and a worktree for one of its own", () => {
  const [app, inside, beside] = [checkout("/srv/app"), checkout("/srv/app/trees/fix"), checkout("/srv/app.next")];
  const all = [app, inside, beside];
  expect(mostUsed(["/srv/app/a.ts", "/srv/app/trees/fix/a.ts", "/srv/app/trees/fix"].map(at), all)).toBe(inside);
  expect(mostUsed(["/srv/app.next/b.ts", "/srv/app/a.ts", "/tmp/log"].map(at), all)).toBe(beside);
  expect(mostUsed([at("/tmp/log")], all)).toBeUndefined();
  expect(mostUsed([{ environmentId: EnvironmentId.make("other"), path: "/srv/app" }], all)).toBeUndefined();
});
