import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Random from "effect/Random";

const FIRST = Duration.seconds(1);
const LONGEST = Duration.minutes(2);
/** Where only a person can do something. They may do it in the service alone, so it is tried all the same. */
const FOR_PERSON = Duration.minutes(5);

/** Waits before a service is asked again that has failed so often in a row: longer each time. */
export const pauseBeforeReconnect = Effect.fnUntraced(function* (failures: number, needsPerson: boolean) {
  const pause = needsPerson
    ? FOR_PERSON
    : Duration.min(Duration.times(FIRST, 2 ** Math.min(failures - 1, 10)), LONGEST);
  // Several servers, or several connections, are not to come all at once after an outage.
  yield* Effect.sleep(Duration.times(pause, 0.75 + (yield* Random.next) / 2));
});
