import { expect, it } from "vite-plus/test";

import { ownLinesFirst } from "../src/components/settings/ownLinesFirst.ts";

it("shows our own lines of each error first, and those of libraries as one", () => {
  const fault = `session=5f0c
ServerAway: The server does not answer
    at eachPlank (effect/rpc/RpcClient)
    at saveLayout (packages/web/src/dock/following.ts:88:12)
    at Array.map (<anonymous>)
    at packages/client/src/queries/followed.ts:12:3
    at react-dom/cjs/react-dom-client.production {
  [cause]: SocketError: Closed
      at Socket.close (effect/socket/Socket)
      at node:events:508:28 {
    [cause]: Error: at home
        at watch (plugins/slack/src/web/plugin.tsx:4:1)
  }
}`;
  expect(ownLinesFirst(fault)).toBe(`session=5f0c
ServerAway: The server does not answer
    at saveLayout (packages/web/src/dock/following.ts:88:12)
    at packages/client/src/queries/followed.ts:12:3
    3 lines in libraries {
  [cause]: SocketError: Closed
      2 lines in libraries {
    [cause]: Error: at home
        at watch (plugins/slack/src/web/plugin.tsx:4:1)
  }
}`);
});

it("shows a line that nobody could translate, and those of the server", () => {
  const fault = `Error: Gone
    at o (https://loft.example/assets/app-aaaa1111.js:4:41185)
    at open (file:///srv/loft/packages/server/src/http/Api.ts:3:5)
    at run (file:///srv/loft/node_modules/effect/dist/Effect.js:9:1)
    at b (https://loft.example/assets/app-aa…`;
  expect(ownLinesFirst(fault)).toBe(`Error: Gone
    at o (https://loft.example/assets/app-aaaa1111.js:4:41185)
    at open (file:///srv/loft/packages/server/src/http/Api.ts:3:5)
    at b (https://loft.example/assets/app-aa…
    1 line in libraries`);
});

it("leaves alone what has no trace", () => {
  expect(ownLinesFirst("session=5f0c\nplugin=slack")).toBe("session=5f0c\nplugin=slack");
});
