import { useLasting } from "@loft/client/answering/useLasting";
import { useTitleOf } from "@loft/client/queries/broughtThreads";
import { useProjects } from "@loft/client/queries/lists";
import { useTakeBack } from "@loft/client/queries/requests";
import { usePluginActions } from "@loft/client/plugins/plugins";
import { factsOf } from "@loft/client/requests/approval";
import { longerInWords } from "@loft/client/requests/longer";
import { deciderIn, describeLeave, leaveInWords } from "@loft/client/requests/requests";
import { asksInWords } from "@loft/client/settings/levelWords";
import { goToWords } from "@loft/client/thread/goToWords";
import { useThreadId } from "@loft/client/thread/longParts";
import type { Answered } from "@loft/client/timeline/row";
import { threadIn } from "@loft/client/timeline/toolCalls";
import { calledLabel } from "@loft/client/timeline/toolLabels";
import { startsIn } from "@loft/domain/accessWords";
import { showHidden } from "@loft/domain/hiddenText";
import { isLeave, isYesOrNo, leaveTexts, RequestId } from "@loft/domain/Request";
import type { LeaveAnswer, LeaveAsk } from "@loft/domain/Request";
import { within } from "@loft/ui/kept";
import { Button } from "@loft/ui/button";
import { LogRow, RowChevron, RowDetails } from "@loft/ui/LogRow";
import { Markdown } from "@loft/ui/Markdown";
import { Note } from "@loft/ui/notes";
import { useNow } from "@loft/ui/useNow";
import { CheckIcon, StampIcon, XIcon } from "lucide-react";
import { Fragment, useContext } from "react";
import type { ReactNode } from "react";

import { ActionWords, GoesByFacts, KeyFacts, SignUpFacts } from "#/components/requests/ApprovalFacts.tsx";
import { Words } from "#/components/requests/Words.tsx";
import { PART as INSTRUCTIONS } from "#/components/permissions/ApproverInstructions.tsx";
import { useOpenSettings } from "#/components/frame/SettingsLink.tsx";
import { useOpenSource } from "#/components/settings/useOpenSource.ts";
import { TimelineContext } from "#/components/timeline/context.ts";

/** Leave that somebody gave or refused. */
export interface Leave extends Omit<Answered, "ask" | "answer"> {
  readonly ask: LeaveAsk;
  readonly answer: LeaveAnswer;
}

function useWords({
  ask,
  answer,
  leftAt,
  call,
  threadId,
}: Pick<Leave, "ask" | "answer" | "leftAt" | "call" | "threadId">) {
  const actions = usePluginActions();
  const projects = useProjects();
  const about = call !== undefined && "arguments" in call ? call.arguments["thread"] : undefined;
  const thread = useTitleOf(threadIn(typeof about === "string" ? about : undefined));
  const projectNamed = (id: string) => projects.find((one) => one.id === id)?.name;
  const label = call === undefined ? undefined : calledLabel(call, thread);
  const { isRevoked } = useLasting({ answer, threadId }, useNow());
  const { title, by } = describeLeave(ask, answer, {
    actions,
    label,
    projectNamed,
    isLate: leftAt !== undefined,
  });
  return { title, by: isRevoked ? `${by} · revoked` : by, actions, projectNamed };
}

/** What was allowed or not, and by whom. It opens on all that was asked, and why it was decided so. */
export function LeaveRow({ of }: { readonly of: Leave }) {
  const { open } = useContext(TimelineContext);
  const { id, answer, by: agent } = of;
  const words = useWords(of);
  const [title, by] = [words.title, agent === undefined ? words.by : `${words.by} · ${agent}`].map(showHidden);
  const isOpen = open.has(id);
  const Icon = answer._tag === "Declined" ? XIcon : answer.approver === undefined ? CheckIcon : StampIcon;
  return (
    <LogRow
      name={`${title} ${by}`}
      expanded={isOpen}
      onPress={() => {
        open.toggle(id);
      }}
      icon={<Icon aria-hidden className="size-4 text-icon-muted" />}
      label={
        <span className="flex min-w-0 items-baseline gap-1.5">
          <span className="min-w-0 truncate">{title}</span>
          <span className="max-w-1/3 shrink-0 truncate text-xs sm:max-w-1/2 text-muted-foreground">{by}</span>
        </span>
      }
      trailing={<RowChevron isOpen={isOpen} />}
    >
      <RowDetails isOpen={isOpen}>
        <LeaveDetails of={of} />
      </RowDetails>
    </LogRow>
  );
}

const Facts = ({ all }: { readonly all: ReadonlyArray<readonly [name: string, value: ReactNode] | undefined> }) => (
  <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1">
    {all.map(
      (fact) =>
        fact !== undefined && (
          <Fragment key={fact[0]}>
            <dt className="text-muted-foreground">{fact[0]}</dt>
            <dd className="min-w-0 wrap-anywhere">{fact[1]}</dd>
          </Fragment>
        ),
    )}
  </dl>
);

/** What a search in the thread finds at the call. */
const Found = ({ text }: { readonly text: string }) => <span data-find="">{showHidden(text)}</span>;

const sentence = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

function LeaveDetails({ of }: { readonly of: Leave }) {
  const { ask, answer, threadId, callId } = of;
  const { goToCall, openThread } = useContext(TimelineContext);
  const own = useThreadId();
  const { actions, projectNamed } = useWords(of);
  const { asked } = ask;
  const why = asked === undefined ? undefined : asksInWords(asked.by, asked.lines, asked.steps.length === 0);
  const openSource = useOpenSource("permissions");
  const { reason, by, standing, asked: forOthers } = answer.approver ?? {};
  const openSettings = useOpenSettings();
  const note = answer._tag === "Declined" ? answer.note : undefined;
  return (
    <div className="ms-6 grid max-w-2xl gap-2 pt-1.5 text-sm select-text">
      {ask._tag === "Approval" ? <Approval of={of} ask={ask} /> : <Installed of={of} ask={ask} />}
      <Facts
        all={[
          ["Asked to", sentence(showHidden(leaveInWords(ask, actions)))],
          why === undefined ? undefined : ["Why it asked", showHidden(why)],
          forOthers === undefined ? undefined : ["Asked by", showHidden(forOthers.name)],
          forOthers === undefined ? undefined : ["By your word", <Found key="word" text={forOthers.words} />],
          [answer._tag === "Declined" ? "Declined by" : "Allowed by", sentence(showHidden(deciderIn(answer)))],
          reason === undefined || reason === "" ? undefined : ["Reason", <Found key="reason" text={reason} />],
          note === undefined ? undefined : ["Said instead", <Found key="note" text={note} />],
          answer.longer === undefined
            ? undefined
            : ["For longer", <Lasting key="longer" of={of} words={longerInWords(answer.longer, projectNamed)} />],
        ]}
      />
      <div className="flex flex-wrap gap-2">
        <Button
          size="xs"
          variant="outline"
          onClick={() => {
            if (threadId === own) {
              goToCall(callId);
            } else {
              openThread(threadId);
            }
          }}
        >
          {threadId === own ? "Go to the call" : "Open its thread"}
        </Button>
        {forOthers !== undefined && (
          <>
            <Button
              size="xs"
              variant="outline"
              onClick={() => {
                goToWords(forOthers.message, openThread);
              }}
            >
              Go to the message
            </Button>
            <Button
              size="xs"
              variant="outline"
              onClick={() => {
                openSettings("permissions", forOthers.mayAskId);
              }}
            >
              Go to your word
            </Button>
          </>
        )}
        {(by !== undefined || standing !== undefined) && (
          <Button
            size="xs"
            variant="outline"
            onClick={() => {
              if (by !== undefined) {
                goToWords(by, openThread);
              } else if (standing !== undefined) {
                openSource(standing, INSTRUCTIONS.id);
              }
            }}
          >
            Go to your words
          </Button>
        )}
      </div>
    </div>
  );
}

/** What was said for more than that once, and what takes it back for as long as it holds. */
function Lasting({ of, words }: { readonly of: Leave; readonly words: string }) {
  const { isRevoked, holding } = useLasting(of, useNow());
  const takeBack = useTakeBack();
  return (
    <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
      {sentence(showHidden(words))}
      {isRevoked && <span className="text-muted-foreground">· revoked</span>}
      {holding.length > 0 && (
        <Button
          size="xs"
          variant="outline"
          isBusy={takeBack.isPending}
          onClick={() => {
            for (const { id } of holding) {
              takeBack.mutate(id, { failed: "Couldn't revoke it" });
            }
          }}
        >
          Revoke
        </Button>
      )}
    </span>
  );
}

type OfKind<Tag extends LeaveAsk["_tag"]> = Extract<LeaveAsk, { readonly _tag: Tag }>;

function Approval({ of: { id, answer }, ask }: { readonly of: Leave; readonly ask: OfKind<"Approval"> }) {
  const { open } = useContext(TimelineContext);
  const { action, key, signUp, folders, letter, about, doubt } = ask;
  const given = answer._tag === "Approved" ? answer : undefined;
  const chosen = given?.folders?.map((path) => ({ path }));
  return (
    <>
      {letter === undefined ? (
        <ActionWords of={{ id: RequestId.make(id) }} ask={ask} />
      ) : (
        <figure className="grid gap-1">
          <figcaption className="text-xs text-muted-foreground">
            {given === undefined
              ? "As the agent wrote it"
              : given.letter === undefined
                ? "As it was sent"
                : "In your words"}
          </figcaption>
          <blockquote className="rounded-lg bg-muted/60 px-3 py-2">
            <Markdown showsHidden text={showHidden(given?.letter ?? action.detail)} wraps={within(open, id)} />
          </blockquote>
        </figure>
      )}
      {folders === undefined
        ? about !== undefined && <p className="wrap-anywhere">{showHidden(about)}</p>
        : startsIn({ ...folders, folders: chosen ?? folders.folders }, showHidden)}
      {doubt !== undefined && <Note tone="warning">{showHidden(doubt)}</Note>}
      {key !== undefined && <KeyFacts of={key} />}
      {signUp !== undefined && <SignUpFacts of={signUp} keptAs={given?.keptAs ?? signUp.keptAs} />}
      <GoesByFacts ask={ask} />
    </>
  );
}

const Installed = ({ of: { id }, ask }: { readonly of: Leave; readonly ask: OfKind<"Install"> }) => (
  <>
    <Words of={{ id: RequestId.make(id) }}>{ask.what}</Words>
    <Facts all={factsOf(ask.of).map(([name, value]) => [name, showHidden(value)] as const)} />
  </>
);

/** In an opened call: that somebody allowed it, or not. Whoever looks for a phrase finds it there. */
export function LeaveLine({ of }: { readonly of: Leave }) {
  const { by } = useWords(of);
  const { ask, answer } = of;
  return (
    <p className="py-1 text-xs wrap-anywhere text-muted-foreground">
      {answer._tag === "Declined" ? "Not allowed" : "Allowed"} {showHidden(by)}
      {leaveTexts(ask, answer).map((text, index) => (
        // oxlint-disable-next-line react/no-array-index-key -- They are never in another order.
        <Fragment key={index}>
          {" · "}
          <span data-find="">{showHidden(text)}</span>
        </Fragment>
      ))}
    </p>
  );
}

/** Of what was answered, those that are about leave. */
export const leavesIn = (all: ReadonlyArray<Answered> = []): ReadonlyArray<Leave> =>
  all.flatMap(({ ask, answer, ...one }) => (isLeave(ask) && isYesOrNo(answer) ? [{ ...one, ask, answer }] : []));
