import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

/**
 * Numbers that only go up, also over a start of the server: they say what came after what. Take one after something is
 * stored and before others are told of it, or after hearing of news began and before all is read. Then whatever has the
 * higher number knew of the other.
 */
export const makeNumbers = () => {
  let last = 0;
  return {
    next: Effect.map(Clock.currentTimeMillis, (now) => {
      last = Math.max(last + 1, now);
      return last;
    }),
  };
};
export interface Numbers extends ReturnType<typeof makeNumbers> {}
