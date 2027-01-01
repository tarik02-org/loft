import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

export class InvalidTitle extends Schema.TaggedError<InvalidTitle>()("InvalidTitle", {
  title: Schema.String,
  reason: Schema.String,
}) {
  override get message(): string {
    return `Rejected title: ${this.title}\n${this.reason} Use the English imperative, for example: make changed files subtle and clickable`;
  }
}

export const check = (title: string) => {
  const reject = (reason: string) => Effect.fail(new InvalidTitle({ title, reason }));

  if (!/^[a-z]/.test(title)) {
    return reject("Start with a lowercase letter (a-z).");
  }
  if (/^[^\s:]+:|^wip(?:\s|$)/.test(title)) {
    return reject("Remove the prefix. Use a draft pull request for work in progress.");
  }
  if (/\.\s*$/.test(title)) {
    return reject("Remove the final period.");
  }
  if (Array.from(title).length > 100) {
    return reject("Shorten the title to at most 100 characters.");
  }

  return Effect.void;
};
