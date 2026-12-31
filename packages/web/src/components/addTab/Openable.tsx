import { MenuFilterInput } from "@loft/ui/menu";
import { ChevronLeftIcon } from "lucide-react";
import { useRef } from "react";

import { hasPage, rowsOf } from "#/components/addTab/choices.ts";
import { Kinds } from "#/components/addTab/Asked.tsx";
import { BesideRow, ChoiceRow, Rows } from "#/components/addTab/rows.tsx";
import { useRunning } from "#/components/addTab/useRunning.ts";
import { useSources } from "#/components/addTab/useSources.tsx";
import type { Opening } from "#/components/addTab/useSources.tsx";
import { TrustOffer } from "#/components/environments/TrustOffer.tsx";

interface OpenableProps extends Opening {
  /** The kind whose choices take the place of all others. */
  readonly page: string | undefined;
  readonly query: string;
  /** Whether what is in a kind is shown beside it, and not as a page. */
  readonly isRoomy: boolean;
  readonly onPage: (id: string | undefined) => void;
  readonly onDone: () => void;
}

/** What is in the menu: a search, and what it finds. */
export function Openable({ page, query, isRoomy, onPage, onDone, ...opening }: OpenableProps) {
  const { project } = opening;
  const { sources, isStarting, hasEnvironments } = useSources(opening);
  const field = useRef<HTMLInputElement>(null);
  const { problem, run } = useRunning({
    isStarting,
    onDone,
    onProblem: () => {
      field.current?.focus();
    },
  });
  const openPage = (id: string | undefined) => {
    onPage(id);
    field.current?.focus();
  };
  return (
    <Kinds sources={sources} asked={{ project, query, page }}>
      {(kinds) => {
        const opened = kinds.find(({ id }) => id === page);
        const rows = rowsOf(kinds, page, query);
        return (
          <>
            {opened !== undefined && (
              <button
                type="button"
                tabIndex={-1}
                className="flex h-7 w-full shrink-0 cursor-pointer items-center gap-1.5 rounded-sm px-1.5 text-start text-xs font-medium text-muted-foreground hover:bg-accent hover:text-accent-foreground"
                aria-label={`Back from ${opened.title}`}
                onClick={() => {
                  openPage(undefined);
                }}
              >
                <ChevronLeftIcon className="size-3.5" />
                {opened.title}
              </button>
            )}
            <MenuFilterInput
              ref={field}
              busy={isStarting}
              aria-label={opened === undefined ? "Search what to open" : `Search: ${opened.title}`}
              placeholder={opened === undefined ? "Open…" : "Search"}
              onKeyDown={({ key, nativeEvent, currentTarget }) => {
                if (nativeEvent.isComposing || query !== "") {
                  return;
                }
                if (page !== undefined && ["ArrowLeft", "Backspace"].includes(key)) {
                  openPage(undefined);
                } else if (key === "ArrowRight") {
                  // The field keeps the focus, and names the entry that the keys are on.
                  const on = document.getElementById(currentTarget.getAttribute("aria-activedescendant") ?? "");
                  const kind = on?.dataset["page"];
                  if (kind !== undefined) {
                    openPage(kind);
                  }
                }
              }}
            />
            <Rows
              label="What to open"
              isComing={opened?.isComing}
              rows={rows}
              draw={(row) => {
                const { kind, choice } = row;
                const source = sources.find(({ id }) => id === kind.id);
                if (choice !== undefined || source === undefined || !hasPage(kind)) {
                  return (
                    <ChoiceRow
                      row={row}
                      onChoose={() => {
                        run((choice ?? kind).run);
                      }}
                    />
                  );
                }
                return isRoomy ? (
                  <BesideRow kind={kind} source={source} project={project} onRun={run} />
                ) : (
                  <ChoiceRow
                    row={row}
                    leadsOn
                    onChoose={() => {
                      openPage(kind.id);
                    }}
                  />
                );
              }}
            />
            {!hasEnvironments && page === undefined && query === "" && (
              <p className="px-2 pb-1.5 text-xs text-muted-foreground">Add an environment to open a terminal in it.</p>
            )}
            {problem !== undefined && (
              <div role="alert" className="flex flex-wrap items-center gap-2 px-2 pb-1.5 text-xs text-error-foreground">
                <span className="wrap-anywhere">{problem.message}</span>
                <TrustOffer error={problem} />
              </div>
            )}
          </>
        );
      }}
    </Kinds>
  );
}
