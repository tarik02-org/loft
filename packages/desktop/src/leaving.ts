import { destinationOf, isApp } from "./navigation.ts";

/** What the person is asked before a page goes. */
export interface Question {
  readonly message: string;
  readonly detail: string;
  readonly leave: string;
  readonly stay: string;
}

/** A page says only that it is not ready to go: something is typed in it and not saved, or still being sent. */
const NOT_READY: Question = {
  message: "Leave now?",
  detail: "Something isn't saved yet or is still being sent to the server, and will be lost if you leave.",
  leave: "Leave",
  stay: "Stay",
};

/** What is asked for a page that wants to stay. Nobody but the app of the server may hold a window. */
export const questionBefore = (address: string, origin: string): Question | undefined =>
  destinationOf(address, origin) === "app" && isApp(address) ? NOT_READY : undefined;
