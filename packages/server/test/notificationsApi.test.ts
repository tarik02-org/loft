// @module-tag database
import * as Effect from "effect/Effect";
import { expect, it } from "@effect/vitest";
import { now } from "@loft/database/time";

import { cookieOf, makeMachine, PASSWORD, signIn } from "./support/loft/apiServer.ts";
import { forFile } from "./support/forFile.ts";

const machine = await forFile(makeMachine);
const server = await forFile(machine.start());

await forFile(
  server.request("POST /api/auth/setup", { body: { secret: server.setupSecret() ?? "", password: PASSWORD } }),
);

const POINT = "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4";
const signedIn = Effect.fnUntraced(function* () {
  const headers = { cookie: cookieOf(yield* signIn(server)) };
  const loft = yield* server.loft(headers);
  return {
    headers,
    /** Nothing is sent there: no thread does anything here. */
    add: (name: string, isNew = true) =>
      loft["notifications.add"]({
        address: { endpoint: `https://push.example/${name}`, p256dh: POINT, auth: "BTBZMqHH6r4Tts7J_aSIgg" },
        userAgent: name,
        origin: "https://loft.example",
        isNew,
      }),
    devices: Effect.map(loft["notifications.devices"](), (all) =>
      all.map(({ userAgent, isHere, hasExpired }) => [userAgent, isHere, hasExpired]),
    ),
  };
});

// What becomes of browsers is in `support/contracts/notificationStore.ts`. That a browser is the one of its sign-in, and
// goes when that is over, takes real ones.
it.live("knows each browser by its sign-in, forgets one that signs out, and keeps one whose sign-in ran out", () =>
  Effect.gen(function* () {
    const [laptop, phone] = [yield* signedIn(), yield* signedIn()];
    yield* laptop.add("laptop");
    yield* phone.add("phone");
    const both = yield* laptop.devices;
    yield* server.request("POST /api/auth/sign-out", { headers: laptop.headers });
    yield* machine.sql((sql) =>
      Effect.flatMap(
        now,
        (time) => sql`
            UPDATE sessions SET expires_at = ${time} - interval '1 second'
            WHERE id = (SELECT session_id FROM push_devices WHERE user_agent = 'phone')
          `,
      ),
    );
    // Sessions that ran out are deleted with each new one.
    const later = yield* (yield* signedIn()).devices;
    const again = yield* signedIn();
    const isKnown = yield* again.add("phone", false);
    expect(both).toEqual([
      ["phone", false, false],
      ["laptop", true, false],
    ]);
    expect(later).toEqual([["phone", false, true]]);
    expect([isKnown, yield* again.devices]).toEqual([true, [["phone", true, false]]]);
  }),
);
