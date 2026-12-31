import { ModelId } from "@loft/domain/Model";
import * as Deferred from "effect/Deferred";
import { expect, it } from "vite-plus/test";

import { isToCompact, makeSessionState, nextOf } from "./sessionState.ts";

type Looked = Parameters<typeof nextOf>[0];

const mail = (hasGiven: boolean, hasWaiting: boolean) => ({ hasGiven: () => hasGiven, hasWaiting: () => hasWaiting });
const [NOTHING, WAITS, GIVEN, BOTH] = [mail(false, false), mail(false, true), mail(true, false), mail(true, true)];
const settings: Looked["settings"] = {
  model: { id: ModelId.make("standin/claude"), window: null, longestInput: null, longestAnswer: null, price: null },
  effort: null,
  compactAt: null,
  maxSteps: null,
  options: {},
  instructions: "",
};
const session = (said: Partial<Looked> = {}): Looked => ({ ...makeSessionState(false, undefined), settings, ...said });
const [STARTING, RUNNING] = [{ _tag: "Starting" }, { _tag: "Running" }] as const;

const asks = (isAsked: boolean): Parameters<typeof isToCompact>[0] => ({
  turn: "none",
  compaction: { done: Deferred.makeUnsafe(), isAsked },
});

it("starts a program only for something to do, once it knows how to work, and never two", () => {
  expect(nextOf(session(), NOTHING)).toBe("nothing");
  expect(nextOf(session(), WAITS)).toBe("start");
  expect(nextOf(session({ settings: undefined }), WAITS)).toBe("nothing");
  expect(nextOf(session({ program: STARTING }), WAITS)).toBe("nothing");
  // What an earlier process left goes on without a message.
  expect(nextOf(session({ turn: "goesOn" }), NOTHING)).toBe("start");
});

it("starts another program for what was changed, but not in the middle of a turn, or of a message", () => {
  const outdated = { program: RUNNING, isOutdated: true };
  expect(nextOf(session(outdated), WAITS)).toBe("startAnother");
  expect(nextOf(session({ ...outdated, turn: "open" }), WAITS)).toBe("give");
  expect(nextOf(session(outdated), BOTH)).toBe("give");
  expect(nextOf(session({ program: RUNNING }), WAITS)).toBe("give");
});

it("asks for a summary once, between turns, and after what was written before", () => {
  expect(isToCompact(asks(false), NOTHING)).toBe(true);
  expect(isToCompact(asks(true), NOTHING)).toBe(false);
  expect(isToCompact(asks(false), GIVEN)).toBe(false);
  expect(isToCompact({ ...asks(false), turn: "open" }, NOTHING)).toBe(false);
  expect(nextOf(session(asks(false)), NOTHING)).toBe("start");
});
