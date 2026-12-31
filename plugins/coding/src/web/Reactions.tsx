import { useStart } from "@loft/plugin/client/start";
import { orTell } from "@loft/plugin/client/tell";
import { Tip } from "@loft/ui/Tip";
import { Button } from "@loft/ui/button";
import * as Listed from "@loft/utils/Listed";
import { useState } from "react";

import { useForgeOf, useReact, useReactors } from "../client/coding.ts";
import { FEELINGS } from "../client/words.ts";
import type { Comment, Feeling, ItemRef } from "../contract/Forge.ts";
import { OF_FINGERS } from "./presentation.tsx";

const FEW = 10;
const namesOf = (people: ReadonlyArray<string>) =>
  people.length > FEW ? `${people.slice(0, FEW).join(", ")} and ${people.length - FEW} more` : Listed.and(people);

interface ReactionsProps {
  readonly of: ItemRef;
  readonly comment: Comment;
}

/** Adds one of the person to a comment, or takes it away. */
export function useReacting(of: ItemRef, comment: string) {
  const react = useReact(of, comment);
  const start = useStart();
  return {
    isBusy: react.isPending,
    react: (feeling: Feeling) => {
      start(react.run(feeling).pipe(orTell("Couldn't change your reaction")));
    },
  };
}

/** What others thought of a comment. Who they are is asked for once somebody points at it. */
export function Reactions({ of, comment: { id, reactions } }: ReactionsProps) {
  const { forge } = useForgeOf(of);
  const [areAsked, setAreAsked] = useState(false);
  const { data } = useReactors(of, id, areAsked);
  const { isBusy, react } = useReacting(of, id);
  if (reactions === undefined || reactions.length === 0) {
    return null;
  }
  const canReact = forge?.has?.includes("reactions") === true;
  const ask = () => {
    setAreAsked(true);
  };
  return (
    <div role="group" aria-label="Reactions" className="flex flex-wrap gap-1 pt-1.5">
      {reactions.map(({ feeling, count }) => {
        const { sign, name } = FEELINGS[feeling];
        const known = data?.find((one) => one.feeling === feeling);
        return (
          <Tip key={feeling} says={known === undefined ? name : `${namesOf(known.people)}: ${name}`}>
            <Button
              size="xs"
              variant="outline"
              className={OF_FINGERS}
              aria-label={`${name}: ${count}`}
              aria-pressed={known?.isMine === true}
              disabled={!canReact || isBusy}
              onPointerEnter={ask}
              onFocus={ask}
              onClick={() => {
                react(feeling);
              }}
            >
              <span aria-hidden>{sign}</span>
              <span className="tabular-nums">{count}</span>
            </Button>
          </Tip>
        );
      })}
    </div>
  );
}
