import { SHOWN_HERE } from "@loft/plugin/client/change";
import type { ItemLook } from "@loft/plugin/web/Item";
import { useGoTo } from "@loft/plugin/client/GoTo";
import { useStart } from "@loft/plugin/client/start";
import { Button } from "@loft/ui/button";
import { Problem } from "@loft/ui/notes";
import { MessagesSquareIcon } from "lucide-react";
import type { ReactNode } from "react";

import { useIsHandedOn, useTakeBack } from "../client/chat.ts";
import { saysOf } from "../Moved.ts";
import type { Moved } from "../Moved.ts";

interface MovedLookProps {
  readonly data: Moved;
  readonly children: (look: ItemLook) => ReactNode;
  /** Around what is drawn below, which the app draws somewhere else. */
  readonly inChat: (body: ReactNode) => ReactNode;
}

/** Where a place goes now, in both of its threads. */
export const MovedLook = ({ data, children, inChat }: MovedLookProps) =>
  children({
    icon: <MessagesSquareIcon aria-hidden className="size-4 text-icon-muted" />,
    title: saysOf(data),
    summary: "",
    details: inChat(<Ways {...data} />),
  });

function Ways({ id, way, threadId }: Moved) {
  const goTo = useGoTo();
  const start = useStart();
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button
        size="xs"
        variant="outline"
        onClick={() => {
          start(goTo.thread(threadId));
        }}
      >
        Open the other thread
      </Button>
      {way === "handedOn" && <TakeBack move={id} />}
    </div>
  );
}

function TakeBack({ move }: { readonly move: string }) {
  const takeBack = useTakeBack();
  const { data: isThere } = useIsHandedOn(move);
  if (isThere !== true) {
    return null;
  }
  return (
    <>
      <Button
        size="xs"
        variant="outline"
        disabled={takeBack.isPending}
        onClick={() => {
          takeBack.mutate(move, { failed: SHOWN_HERE });
        }}
      >
        Move it back here
      </Button>
      <Problem error={takeBack.error} />
    </>
  );
}
