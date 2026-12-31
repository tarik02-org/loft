import { NOTHING_KNOWN } from "@loft/domain/ConnectionStatus";
import type { ConnectionStatus } from "@loft/domain/ConnectionStatus";
import type { ShownRoom } from "@loft/domain/Room";
import { expect, it } from "vite-plus/test";

import { roomMade, withRoom } from "./roomWords.ts";

const GB = 1024 ** 3;
const HOUR = 3_600_000;
const room = (more: Partial<ShownRoom>): ShownRoom => ({
  since: 0,
  until: null,
  archived: 3,
  bytes: 6 * GB,
  stuck: null,
  ...more,
});

it("says that the person is needed once Loft cannot make more room, but that a server is away before that", () => {
  const stuck = room({ stuck: { why: "failed", detail: "The bucket can't be used" } });
  expect(withRoom(NOTHING_KNOWN, stuck).state).toMatchObject({
    needsPerson: true,
    why: expect.stringContaining("The bucket can't be used. It tries again"),
  });
  const away: ConnectionStatus = {
    state: { _tag: "Broken", says: "Not responding", why: null, needsPerson: false },
    facts: [],
  };
  expect(withRoom(away, stuck).state).toEqual(away.state);
  expect(withRoom(NOTHING_KNOWN, room({})).state).toEqual({ _tag: "Busy", says: "Making room" });
  expect(withRoom(NOTHING_KNOWN, room({ until: HOUR })).state).toEqual({ _tag: "Well" });
});

it("says in the row of a server that room was made, for a day", () => {
  expect(roomMade(room({}), 90 * HOUR)).toBe("3 sandboxes archived to make room");
  expect(roomMade(room({ until: HOUR }), 20 * HOUR)).toBeDefined();
  expect(roomMade(room({ until: HOUR }), 26 * HOUR)).toBeUndefined();
  expect(roomMade(room({ archived: 0 }), 0)).toBeUndefined();
});
