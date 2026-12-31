import { expect, it } from "vite-plus/test";

import { shortPlaces } from "../src/telemetry/shortPlaces.ts";

const short = (trace: string) => shortPlaces(trace, "file:///home/a%20b/loft/");

it("says where in Loft a line of a trace is, and of a library only the file", () => {
  expect(
    short(`EnvironmentUnavailable: file:///home/a%20b/loft/x.ts:1:2 is away
    at server start (file:///home/a%20b/loft/packages/server/src/main.ts:113:12)
    at async file:///home/a%20b/loft/server/server.mjs:1204:11
    at Client.connect [as open] (/home/a b/loft/plugins/chat/src/server.ts:7:3)
    at make (file:///home/a%20b/loft/node_modules/.pnpm/effect@4.2.2/node_modules/effect/dist/rpc/RpcServer.js:9:1) {
  [cause]: Error: connect ECONNREFUSED
      at Socket.<anonymous> (/home/a b/loft/node_modules/ssh2/lib/client.js:812:7)
}`),
  ).toBe(`EnvironmentUnavailable: file:///home/a%20b/loft/x.ts:1:2 is away
    at server start (packages/server/src/main.ts:113:12)
    at async server/server.mjs:1204:11
    at Client.connect [as open] (plugins/chat/src/server.ts:7:3)
    at make (effect/rpc/RpcServer) {
  [cause]: Error: connect ECONNREFUSED
      at Socket.<anonymous> (ssh2/lib/client)
}`);
});

it("leaves a line of any other file as it is", () => {
  const trace = `Error: no
    at process.processTicksAndRejections (node:internal/process/task_queues:105:5)
    at run (file:///home/a%20b/loft-other/run.ts:1:2)
    at read (/srv/hooks/read.js:3:4)`;
  expect(short(trace)).toBe(trace);
});
