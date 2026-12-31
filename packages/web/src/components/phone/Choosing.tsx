import type { Branch } from "@loft/client/projects/threadList";
import { cn } from "@loft/ui/utils";
import * as Elapsed from "@loft/utils/Elapsed";
import { CircleCheckIcon, CircleIcon } from "lucide-react";

import { threadsToChoose } from "@loft/client/finding/choosing";
import { usePhoneList } from "#/components/phone/listContext.ts";

interface ChoiceProps {
  readonly name: string;
  readonly detail: string;
  readonly isChosen: boolean;
  /** Whether others are under it. */
  readonly isAbove?: boolean;
  readonly onPress: () => void;
}

const Choice = ({ name, detail, isChosen, isAbove = false, onPress }: ChoiceProps) => (
  <button
    type="button"
    role="checkbox"
    aria-checked={isChosen}
    className="flex min-h-14 w-full cursor-pointer items-center gap-2.5 rounded-(--control-radius) px-2 text-start text-base outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset active:bg-accent aria-checked:bg-chosen"
    onClick={onPress}
  >
    {isChosen ? (
      <CircleCheckIcon aria-hidden className="size-5 shrink-0 text-link" />
    ) : (
      <CircleIcon aria-hidden className="size-5 shrink-0 text-faint-foreground" />
    )}
    <span className={cn("min-w-0 flex-1 truncate", isAbove && "font-medium")}>{name}</span>
    <span className="shrink-0 text-sm text-faint-foreground tabular-nums">{detail}</span>
  </button>
);

/** The rows of projects, and of all that is inside of them, while somebody chooses several. */
export function Choosing({ branches, now }: { readonly branches: ReadonlyArray<Branch>; readonly now: number }) {
  const { chosen, choose, chooseThread } = usePhoneList();
  return branches.map((branch) => {
    const { project, children, updatedAt } = branch;
    const own = threadsToChoose(branch);
    const isAbove = own.length + children.length > 0;
    return (
      <div key={project.id}>
        <Choice
          name={project.name}
          detail={own.length > 0 ? `${own.length} threads` : Elapsed.since(updatedAt, now)}
          isChosen={chosen?.has(project.id) === true}
          isAbove={isAbove}
          onPress={() => {
            choose(project.id);
          }}
        />
        {isAbove && (
          <div className="ms-4 border-s border-edge ps-1">
            {own.map((thread) => (
              <Choice
                key={thread.id}
                name={thread.title}
                detail={Elapsed.since(thread.updatedAt, now)}
                isChosen={chosen?.has(thread.id) === true}
                onPress={() => {
                  chooseThread(thread);
                }}
              />
            ))}
            <Choosing branches={children} now={now} />
          </div>
        )}
      </div>
    );
  });
}
