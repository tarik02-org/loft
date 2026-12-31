import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";

import { runIn } from "#/connection/place.ts";
import { comeBackTo, goToSignIn, onSignInBack } from "#/connection/signingIn.ts";
import { placeOf } from "#/testing/place.ts";

const PAGE = "https://id.example/authorize";
const went = Array<string>();
const place = {
  ...placeOf(),
  signsInBeside: false,
  signInAt: (address: string) =>
    Effect.sync(() => {
      went.push(address);
    }),
};
runIn(place);
const wanted = () => true;
const started = (leadsBack: boolean) => () => Effect.succeed({ page: PAGE, leadsBack });

it.effect("leaves the app only for a page that leads back, and else asks for the address where one ends up", () =>
  Effect.gen(function* () {
    expect([yield* goToSignIn("service", started(true), wanted), went]).toEqual([undefined, [PAGE]]);
    const beside = yield* goToSignIn("service", started(false), wanted);
    expect([beside, went]).toEqual([{ kind: "service", page: PAGE, leadsBack: false }, [PAGE]]);
  }),
);

it.effect("stays in the desktop app while the page is open in a browser, and says to the server that it is one", () =>
  Effect.gen(function* () {
    went.length = 0;
    place.signsInBeside = true;
    const told = Array<unknown>();
    const beside = yield* goToSignIn(
      "mcp",
      (from) => {
        told.push(from);
        return started(true)();
      },
      wanted,
    );
    expect(told).toEqual([{ fromShell: true }]);
    expect([went, beside]).toEqual([[PAGE], { kind: "mcp", page: PAGE, leadsBack: true }]);
  }),
);

it.effect("goes nowhere once nobody wants to sign in any more", () =>
  Effect.gen(function* () {
    went.length = 0;
    expect(yield* goToSignIn("service", started(true), () => false)).toBeUndefined();
    expect(went).toEqual([]);
  }),
);

it("tells who waits for a way back, and says where nobody does", () => {
  const heard = Array<string>();
  const stop = onSignInBack((address) => heard.push(address));
  expect(comeBackTo("one")).toBe(true);
  stop();
  expect(comeBackTo("another")).toBe(false);
  expect(heard).toEqual(["one"]);
});
