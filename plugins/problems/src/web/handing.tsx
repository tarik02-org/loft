import type { Mention } from "@loft/domain/Mention";
import { onlyIn } from "@loft/domain/Zones";
import { useGoTo } from "@loft/plugin/client/GoTo";
import { useStart } from "@loft/plugin/client/start";
import { rowAddress } from "@loft/plugin/kit/rowAddress";
import { Button } from "@loft/ui/button";
import type { MenuEntry } from "@loft/ui/ContextMenu";
import { copyText } from "@loft/ui/copying";
import { CopyButton } from "@loft/ui/parts";
import { LinkIcon, MessageSquareShareIcon } from "lucide-react";

import { PROBLEM, PROBLEMS } from "../Problem.ts";
import type { ProblemLine } from "../Problem.ts";

type Handed = Pick<ProblemLine, "id" | "title" | "zoneId">;

const COPY = "Copy link";
const SEND = "Send to…";

export const mentionOf = ({ id, title }: Pick<Handed, "id" | "title">): Mention => ({
  plugin: PROBLEMS,
  kind: PROBLEM,
  id,
  label: title,
});
const addressOf = ({ id }: Pick<Handed, "id">) => rowAddress({ plugin: PROBLEMS, id });

/** Lets the person choose a thread where an agent can read it. */
function useSend() {
  const goTo = useGoTo();
  const start = useStart();
  return (problem: Handed) => {
    start(goTo.sendToThread(mentionOf(problem), onlyIn(problem.zoneId)));
  };
}

/** What is done with a problem to speak of it elsewhere, in a menu. */
export function useHandingEntries() {
  const send = useSend();
  return (problem: Handed): ReadonlyArray<MenuEntry> => [
    {
      label: COPY,
      icon: LinkIcon,
      onSelect: () => {
        copyText(addressOf(problem));
      },
    },
    {
      label: SEND,
      icon: MessageSquareShareIcon,
      onSelect: () => {
        send(problem);
      },
    },
  ];
}

interface HandingButtonsProps {
  readonly problem: Handed;
  /** Whether they have only signs, as in a row. */
  readonly isSmall?: boolean;
}

/** The same as buttons. */
export function HandingButtons({ problem, isSmall = false }: HandingButtonsProps) {
  const send = useSend();
  return (
    <>
      <CopyButton
        text={addressOf(problem)}
        icon={LinkIcon}
        label={COPY}
        {...(isSmall ? { size: "icon-xs" } : { words: COPY })}
      />
      <Button
        size={isSmall ? "icon-xs" : "xs"}
        variant="ghost-muted"
        {...(isSmall ? { "aria-label": SEND, title: SEND } : {})}
        onClick={() => {
          send(problem);
        }}
      >
        <MessageSquareShareIcon {...(isSmall ? { className: "size-3" } : {})} />
        {!isSmall && SEND}
      </Button>
    </>
  );
}
