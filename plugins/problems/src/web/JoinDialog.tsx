import { notDone } from "@loft/plugin/client/NotDone";
import { FormDialog } from "@loft/ui/dialogs";
import { Input } from "@loft/ui/input";
import { RadioRow, Radios } from "@loft/ui/radios";
import { useNow } from "@loft/ui/useNow";
import { cn } from "@loft/ui/utils";
import * as SearchWords from "@loft/utils/SearchWords";
import { useState } from "react";

import type { ProblemId, ProblemLine } from "../Problem.ts";
import { useJoin } from "../client/problems.ts";
import { factsOf } from "./words.ts";

/** From so many on there is a field to search them. */
const MANY = 6;

interface JoinDialogProps {
  readonly problem: ProblemLine;
  readonly all: ReadonlyArray<ProblemLine>;
  readonly onClose: () => void;
}

/** Has all reports of a problem be of another one. */
export function JoinDialog({ problem, all, onClose }: JoinDialogProps) {
  const join = useJoin();
  const now = useNow();
  const [words, setWords] = useState("");
  const [into, setInto] = useState<ProblemId>();
  const others = all.filter(({ id, zoneId }) => id !== problem.id && zoneId === problem.zoneId);
  const wanted = SearchWords.of(words);
  const found = others.filter(({ id, title }) => id === into || SearchWords.areIn(title, wanted));
  return (
    <FormDialog
      title="Merge into another problem"
      description={problem.title}
      action="Merge"
      onClose={onClose}
      onSubmit={() =>
        into === undefined ? notDone("Choose the problem that stays") : join.run({ problemId: problem.id, into })
      }
    >
      <p className="text-muted-foreground">
        The reports move there, and this problem is gone. You can’t undo this. If the other one has an answer, threads
        that are blocked by this one get it.
      </p>
      {others.length > MANY && (
        <Input
          type="search"
          aria-label="Search problems"
          placeholder="Search problems"
          value={words}
          onChange={({ currentTarget }) => {
            setWords(currentTarget.value);
          }}
        />
      )}
      <Radios
        label="The problem that stays"
        value={into}
        onChange={(id) => {
          setInto(others.find((one) => one.id === id)?.id);
        }}
        className="grid max-h-72 gap-1 overflow-y-auto"
      >
        {found.map((one) => (
          <RadioRow
            key={one.id}
            id={one.id}
            className={cn(
              "grid cursor-pointer gap-0.5 rounded-lg border px-3 py-2 text-start outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
              one.id === into ? "border-primary/50 bg-primary/10" : "border-border/60 hover:bg-accent",
            )}
          >
            <span className="wrap-anywhere">{one.title}</span>
            <span className="text-xs text-muted-foreground">{factsOf(one, now)}</span>
          </RadioRow>
        ))}
      </Radios>
      {found.length === 0 && <p className="text-center text-muted-foreground">No results</p>}
    </FormDialog>
  );
}
