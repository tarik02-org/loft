import { Rejected } from "@loft/domain/error";
import { evidentSecret } from "@loft/domain/evidentSecret";
import { withoutHidden } from "@loft/domain/hiddenText";
import * as Excerpt from "@loft/utils/Excerpt";
import * as UrlPath from "@loft/utils/UrlPath";
import * as Effect from "effect/Effect";

import type { ProblemUpdate } from "../Problem.ts";

export const invalid = (detail: string) => new Rejected({ reason: "Invalid", detail });

export const checkedText = Effect.fnUntraced(function* (value: string) {
  const text = withoutHidden(value).trim();
  if (!text) {
    return yield* invalid("Write something first.");
  }
  const secret = evidentSecret(text);
  if (secret !== undefined) {
    return yield* invalid(`This contains ${secret}. Write its name instead.`);
  }
  return text;
});

const checkedLink = Effect.fnUntraced(function* (value: string) {
  const text = yield* checkedText(value);
  const [, owner, repo, number] = /^([\w-]+)\/([\w.-]+)#([1-9]\d*)$/.exec(text) ?? [];
  if (owner && repo && number && UrlPath.canHold(repo)) {
    return UrlPath.make`https://github.com/${owner}/${repo}/issues/${number}`;
  }
  const url = URL.parse(text);
  if (url === null || (url.protocol !== "https:" && url.protocol !== "http:") || url.username || url.password) {
    return yield* invalid("Use a web address or owner/repo#123.");
  }
  return url.href;
});

export const checkedUpdate = Effect.fnUntraced(function* ({ title, severity, addLink, removeLink }: ProblemUpdate) {
  if (title === undefined && severity === undefined && addLink === undefined && removeLink === undefined) {
    return yield* invalid("Choose a title, severity or link to change.");
  }
  return {
    ...(title === undefined ? {} : { title: yield* checkedText(Excerpt.line(title)) }),
    ...(severity === undefined ? {} : { severity }),
    ...(addLink === undefined ? {} : { addLink: yield* checkedLink(addLink) }),
    ...(removeLink === undefined ? {} : { removeLink: yield* checkedLink(removeLink) }),
  };
});
