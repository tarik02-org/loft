// @module-tag database
import { NtfyRpcs } from "@loft/plugin-ntfy/NtfyRpcs";
import { ntfyPlugin } from "@loft/plugin-ntfy/server/plugin";
import { ChannelId } from "@loft/domain/Notification";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";

import { forFile } from "./support/forFile.ts";
import { cookieOf, makeMachine, PASSWORD } from "./support/loft/apiServer.ts";
import { askPlugin } from "./support/loft/openPage.ts";

// Setting up ntfy, from the page's request to what Settings, Notifications show. Nothing is sent.

const machine = await forFile(makeMachine);
const server = await forFile(machine.start({}, { plugins: [ntfyPlugin] }));
const headers = await forFile(
  Effect.map(
    server.request("POST /api/auth/setup", { body: { secret: server.setupSecret() ?? "", password: PASSWORD } }),
    (answered) => ({ cookie: cookieOf(answered) }),
  ),
);
const loft = await forFile(server.loft(headers));

const NTFY = ChannelId.make("ntfy");
const tells = Effect.map(loft["notifications.channels"](), (all) =>
  all.map(({ id, isReady, tells: what }) => [id, isReady, what]),
);

it.live("tells the person as soon as they have set it up, and leaves it off once they have turned it off", () =>
  Effect.gen(function* () {
    const ntfy = yield* askPlugin(server.host, headers, "ntfy", NtfyRpcs);
    const save = (name: string) => ntfy.save({ address: `https://ntfy.example.com/${name}`, credential: null });
    expect(yield* tells).toEqual([[NTFY, false, null]]);
    yield* save("pier");
    expect(yield* tells).toEqual([[NTFY, true, "all"]]);
    yield* loft["notifications.setChannel"]({ id: NTFY, tells: null });
    yield* save("cellar");
    expect(yield* tells).toEqual([[NTFY, true, null]]);
  }).pipe(Effect.scoped),
);
