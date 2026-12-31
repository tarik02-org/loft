import type { Named } from "@loft/plugin-coding/contract/Adapters";
import * as PercentCode from "@loft/utils/PercentCode";
import * as Option from "effect/Option";

import { paragraphOf, textOf, writeMarkdown } from "./markdown.ts";

// Markdown has no mention of its own, and Jira's formats have one by an ID. On the way there it is a link to somebody.

const ACCOUNT = "jira-account:";
const USER = "jira-user:";

/** Cloud knows people by their account, and a Data Center by the name that they sign in with. */
export const mentionOf = ({ id, handle }: Named, label: string): string => {
  const url =
    handle === undefined || handle === null
      ? `${ACCOUNT}${PercentCode.encodeStrict(id)}`
      : `${USER}${PercentCode.encodeStrict(handle)}`;
  return writeMarkdown(paragraphOf([{ type: "link", url, children: [textOf(`@${label}`)] }]));
};

const after = (start: string, address: string): string | undefined =>
  address.startsWith(start) ? Option.getOrUndefined(PercentCode.decode(address.slice(start.length))) : undefined;
export const accountIn = (address: string): string | undefined => after(ACCOUNT, address);
export const userIn = (address: string): string | undefined => after(USER, address);
