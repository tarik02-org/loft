import { showHidden } from "@loft/domain/hiddenText";
import { useGoTo } from "@loft/plugin/client/GoTo";
import { useStart } from "@loft/plugin/client/start";
import type { ItemLook } from "@loft/plugin/web/Item";
import { MessagesSquareIcon } from "lucide-react";
import type { ReactNode } from "react";

import { saysOf } from "../Others.ts";
import type { Others } from "../Others.ts";

interface OthersLookProps {
  readonly data: Others;
  readonly children: (look: ItemLook) => ReactNode;
}

/** What other threads have sent to the person in a chat, for the thread of that chat. */
export const OthersLook = ({ data, children }: OthersLookProps) =>
  children({
    icon: <MessagesSquareIcon aria-hidden className="size-4 text-icon-muted" />,
    title: showHidden(saysOf(data)),
    summary: "",
    details: <Threads {...data} />,
  });

function Threads({ all }: Others) {
  const goTo = useGoTo();
  const start = useStart();
  return (
    <ul className="grid gap-1.5 text-xs">
      {all.map(({ threadId, title, words }) => (
        <li key={threadId} className="flex min-w-0 items-baseline gap-2">
          <button
            type="button"
            className="max-w-1/2 shrink-0 truncate rounded-sm font-medium outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring"
            onClick={() => {
              start(goTo.thread(threadId));
            }}
          >
            {showHidden(title)}
          </button>
          <span data-find="" className="min-w-0 truncate text-muted-foreground select-text">
            {showHidden(words)}
          </span>
        </li>
      ))}
    </ul>
  );
}
