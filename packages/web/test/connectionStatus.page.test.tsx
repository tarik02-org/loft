import { draw } from "./draw.ts";

import type { ConnectionFact, ConnectionState } from "@loft/domain/ConnectionStatus";
import { ConnectionMark, ConnectionStatus } from "@loft/ui/ConnectionStatus";
import { Tips } from "@loft/ui/Tip";
import type { ReactNode } from "react";
import { expect, it } from "vite-plus/test";

const MINUTE = 60_000;
const textOf = (children: ReactNode) => draw(<Tips>{children}</Tips>).place.textContent;
const markOf = (state: ConnectionState) => textOf(<ConnectionMark state={state} />);
const factOf = (value: ConnectionFact["value"]) =>
  textOf(<ConnectionStatus status={{ state: { _tag: "Well" }, facts: [{ name: "API", value }] }} />);

it("marks only what is not well, and a pause only until it is over", () => {
  const now = Date.now();
  expect(markOf({ _tag: "Well" })).toBe("");
  expect(markOf({ _tag: "Busy", says: "Reconnecting" })).toBe("Reconnecting");
  expect(markOf({ _tag: "Broken", says: "Sign in again", why: "The token is over", needsPerson: true })).toBe(
    "Sign in again",
  );
  expect(markOf({ _tag: "Waits", says: "Rate limit", until: now + 20 * MINUTE })).toMatch(
    /^Rate limit until .*\d:\d\d/,
  );
  expect(markOf({ _tag: "Waits", says: "Rate limit", until: now - 2 * MINUTE })).toBe("");
});

it("says how much is left, and that all is there again once its time has come", () => {
  const now = Date.now();
  const amount = { _tag: "Amount", left: 12, most: 500 } as const;
  const place = draw(
    <Tips>
      <ConnectionStatus
        status={{
          state: { _tag: "Well" },
          facts: [{ name: "API", value: { ...amount, resetsAt: now + 20 * MINUTE } }],
        }}
      />
    </Tips>,
  ).place;
  expect(place.textContent).toMatch(/^StatusAPI12 of 500 left · resets .*\d:\d\d/);
  const meter = place.querySelector("[role=meter]");
  expect(["aria-valuenow", "aria-valuemax"].map((name) => meter?.getAttribute(name))).toEqual(["12", "500"]);
  expect(factOf({ ...amount, resetsAt: now - 2 * MINUTE })).toBe("StatusAPI500 of 500 left");
});

it("tells times as people do", () => {
  const now = Date.now();
  expect(factOf({ _tag: "Text", text: "Connected", since: now - 120 * MINUTE })).toBe("StatusAPIConnected for 2h");
  expect(factOf({ _tag: "Time", at: now - 3 * MINUTE, what: null, until: null })).toBe("StatusAPI3m ago");
  expect(factOf({ _tag: "Time", at: now - MINUTE, what: "Connection lost", until: now - MINUTE + 4000 })).toMatch(
    /^StatusAPIConnection lost, .*, back after 4s$/,
  );
  // Others say it in a sentence.
  expect(factOf({ _tag: "Time", at: now, what: "Not found.", until: null })).toMatch(/^StatusAPINot found, .*\d:\d\d/);
});
