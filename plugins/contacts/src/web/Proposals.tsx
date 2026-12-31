import { SHOWN_HERE } from "@loft/plugin/client/change";
import { useThread } from "@loft/plugin/client/known";
import { useGoTo } from "@loft/plugin/client/GoTo";
import { useStart } from "@loft/plugin/client/start";
import { Button } from "@loft/ui/button";
import { Failed, Problem } from "@loft/ui/notes";
import { BotMark } from "@loft/ui/parts";
import { SettingsSection } from "@loft/ui/settingsLayout";
import { useState } from "react";

import { whereOf } from "../Contact.ts";
import type { ContactLine, Proposal, ProposalId } from "../Contact.ts";
import { useCalled, useContacts, useDecide, useProposals } from "../client/contacts.ts";
import { PersonMark } from "./marks.tsx";

const NOBODY: ReadonlyArray<ContactLine> = [];
export const NOTHING: ReadonlyArray<Proposal> = [];

/** What is still to be decided, above everybody. Nothing while there is nothing. */
export function ToDecide() {
  const { data: proposals = NOTHING, error } = useProposals();
  return error !== null ? (
    <Problem error={error} />
  ) : (
    proposals.length > 0 && (
      <SettingsSection
        id="to-decide"
        title="To decide"
        description="Suggestions from agents. Nothing changes until you agree, and declined suggestions don't come back."
      >
        <ProposalRows proposals={proposals} />
      </SettingsSection>
    )
  );
}

interface ProposalRowsProps {
  readonly proposals: ReadonlyArray<Proposal>;
}

/** Several are agreed to at once. One that somebody outside may have brought about has to be chosen by hand. */
export function ProposalRows({ proposals: all }: ProposalRowsProps) {
  const decide = useDecide();
  const { data: lines = NOBODY, error } = useContacts();
  // Nobody agrees to what they do not see.
  const proposals = all.flatMap((proposal) => {
    const { contactId, about } = proposal;
    const one = lines.find(({ id }) => id === contactId);
    const other = about._tag === "Same" ? lines.find(({ id }) => id === about.otherId) : undefined;
    return one === undefined || (about._tag === "Same" && other === undefined) ? [] : [{ proposal, one, other }];
  });
  const [turned, setTurned] = useState<ReadonlySet<ProposalId>>(new Set());
  const isChosen = ({ id, isFromOutside }: Proposal) => turned.has(id) === isFromOutside;
  const chosen = proposals.filter(({ proposal }) => isChosen(proposal));
  const failed = new Map(decide.data?.map(({ id, detail }) => [id, detail]));
  return (
    <>
      <Problem error={error} />
      {proposals.map(({ proposal, one, other }) => (
        <Row
          key={proposal.id}
          proposal={proposal}
          one={one}
          other={other}
          isChosen={isChosen(proposal)}
          problem={failed.get(proposal.id)}
          isBusy={decide.isPending}
          onTurn={() => {
            const next = new Set(turned);
            if (!next.delete(proposal.id)) {
              next.add(proposal.id);
            }
            setTurned(next);
          }}
          onRefuse={() => {
            decide.mutate({ agreed: [], refused: [proposal.id] }, { failed: SHOWN_HERE });
          }}
        />
      ))}
      <div className="flex items-center justify-end gap-3 px-3 py-2">
        {decide.error !== null && <Failed error={decide.error} />}
        <Button
          size="sm"
          disabled={chosen.length === 0 || decide.isPending}
          onClick={() => {
            decide.mutate({ agreed: chosen.map(({ proposal }) => proposal.id), refused: [] }, { failed: SHOWN_HERE });
          }}
        >
          {proposals.length === 1 ? "Agree" : `Agree to ${chosen.length}`}
        </Button>
      </div>
    </>
  );
}

interface RowProps {
  readonly proposal: Proposal;
  readonly one: ContactLine;
  /** Who they are too, by this. */
  readonly other: ContactLine | undefined;
  readonly isChosen: boolean;
  /** Why it could not be done. */
  readonly problem: string | undefined;
  readonly isBusy: boolean;
  readonly onTurn: () => void;
  readonly onRefuse: () => void;
}

function Row({ proposal, one, other, isChosen, problem, isBusy, onTurn, onRefuse }: RowProps) {
  const { about, reason, threadId, isFromOutside } = proposal;
  const { thread } = useThread(threadId);
  const goTo = useGoTo();
  const start = useStart();
  const called = useCalled(other === undefined ? [one] : [one, other]);
  const name = called(one);
  return (
    <div className="flex min-w-0 items-start gap-3 px-3 py-2.5 text-sm">
      <input
        type="checkbox"
        aria-label={`Agree about ${name}`}
        className="mt-1 size-3.5 shrink-0 cursor-pointer accent-primary"
        checked={isChosen}
        onChange={onTurn}
      />
      <div className="grid min-w-0 flex-1 gap-1">
        {about._tag === "Same" && other !== undefined ? (
          <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
            <Who line={one} name={name} />
            <span className="text-muted-foreground">is also</span>
            <Who line={other} name={called(other)} />
          </div>
        ) : (
          <>
            <Who line={one} name={name} />
            {about._tag === "Note" && <p className="wrap-anywhere">New note: {about.note}</p>}
            <p className="text-xs wrap-anywhere text-muted-foreground">Now: {one.note === "" ? "none" : one.note}</p>
          </>
        )}
        <p className="text-xs wrap-anywhere text-muted-foreground">
          {reason}
          {thread !== undefined && (
            <>
              {" From “"}
              <button
                type="button"
                className="cursor-pointer rounded-sm underline underline-offset-2 outline-none focus-visible:ring-2 focus-visible:ring-ring"
                onClick={() => {
                  start(goTo.thread(thread.id));
                }}
              >
                {thread.title}
              </button>
              ”.
            </>
          )}
        </p>
        {isFromOutside && (
          <p className="text-xs text-warning-foreground">Someone else had a part in the thread this comes from.</p>
        )}
        {problem !== undefined && <p className="text-xs text-error-foreground">{problem}.</p>}
      </div>
      <Button size="xs" variant="ghost-muted" disabled={isBusy} onClick={onRefuse}>
        {about._tag === "Same" ? "Not the same" : "Leave it"}
      </Button>
    </div>
  );
}

const Who = ({ line, name }: { readonly line: ContactLine; readonly name: string }) => (
  <span className="flex min-w-0 items-center gap-1.5">
    <PersonMark name={name} isBot={line.isBot} />
    <span className="truncate font-medium">{name}</span>
    {line.isBot && <BotMark />}
    <span className="truncate text-xs text-muted-foreground">
      {line.handles
        .map((handle) =>
          handle.who.handle === undefined ? whereOf(handle) : `${handle.who.handle}, ${handle.serviceName}`,
        )
        .join(" · ")}
    </span>
  </span>
);
