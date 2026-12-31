import { callCost } from "@loft/domain/Model";
import type { Price } from "@loft/domain/Model";

/** How long a summary is, and with how much a conversation goes on behind it, in tokens. */
const SUMMARY = 3000;
const STAYS = 27_000;
/** Of threads that rest, how many are taken up only after their cache has ended, at the least. */
const LATE = 0.2;

const NOTHING = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };

/** How many times a model is asked, at the least, after somebody has come back. */
const STEPS = 10;

/** Some charge what they keep as any other token, and say no price for it. */
const anew = (tokens: number, price: Price) =>
  Math.max(callCost({ ...NOTHING, cacheWrite: tokens }, price), callCost({ ...NOTHING, input: tokens }, price));

/** Whether it costs less to sum a conversation up now than to read it anew when somebody comes back late. */
export const pays = (size: number, price: Price): boolean => {
  const summary = callCost({ ...NOTHING, cacheRead: size, output: SUMMARY }, price);
  return LATE * (anew(size, price) - anew(STAYS, price)) > summary;
};

/**
 * Whether it costs less to sum one up that has to be read anew already than to go on with all of it: that is read again
 * with each step.
 */
export const paysLate = (size: number, price: Price): boolean => {
  const again = callCost({ ...NOTHING, cacheRead: size - STAYS }, price);
  return size > STAYS && STEPS * again > callCost({ ...NOTHING, output: SUMMARY }, price) + anew(STAYS, price);
};
