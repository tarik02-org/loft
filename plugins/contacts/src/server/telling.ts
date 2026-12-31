import { inLine } from "@loft/domain/setOff";

import { linkOf, somebodyIn, whereOf } from "../Contact.ts";
import type { ContactLine } from "../Contact.ts";

/** Names and handles are what somebody has called themselves, so they are quoted. */
const handlesOf = ({ handles }: ContactLine): string =>
  handles.length === 0
    ? "No handle is known here."
    : handles
        .map((one) => {
          const { handle, id } = one.who;
          return `${handle === undefined ? "" : `${inLine(handle)}, `}ID ${inLine(id)} in ${whereOf(one)}`;
        })
        .join("; ");

/** What an agent is told of somebody. `name` is asked for where nobody may keep it. */
export const toldOf = (line: ContactLine, name = line.name ?? somebodyIn(line.handles)): string =>
  [
    `${inLine(name)} (${linkOf(line.id)})${line.isMe ? ", the person you work for" : line.isBot ? ", a bot" : ""}: ${handlesOf(line)}`,
    ...(line.note === "" ? [] : [`What the person you work for notes about them, for you alone: ${line.note}`]),
  ].join("\n");
