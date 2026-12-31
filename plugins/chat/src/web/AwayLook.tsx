import { showHidden } from "@loft/domain/hiddenText";
import type { ItemLook } from "@loft/plugin/web/Item";
import { UserRoundXIcon } from "lucide-react";
import type { ReactNode } from "react";

import { saysOf } from "../Away.ts";
import type { Away } from "../Away.ts";

interface AwayLookProps {
  readonly data: Away;
  readonly children: (look: ItemLook) => ReactNode;
}

/** Who wrote to the bot and got no answer, for the thread of the chat that the person has with it. */
export const AwayLook = ({ data, children }: AwayLookProps) =>
  children({
    icon: <UserRoundXIcon aria-hidden className="size-4 text-icon-muted" />,
    title: showHidden(saysOf(data)),
    summary: "",
    details: (
      <ul className="grid gap-1.5 text-xs">
        {data.all.map(({ id, name, called, words }) => (
          <li key={id} data-find="" className="min-w-0 break-words select-text">
            <span className="font-medium">{showHidden(name)}</span>{" "}
            <span className="text-muted-foreground">
              {showHidden(called)} · {showHidden(words)}
            </span>
          </li>
        ))}
      </ul>
    ),
  });
