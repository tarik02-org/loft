import { useGoTo } from "@loft/plugin/client/GoTo";
import { useThread } from "@loft/plugin/client/known";
import { useStart } from "@loft/plugin/client/start";
import { Button } from "@loft/ui/button";
import { ConfirmDialog, DialogPresence, FORM_WIDTH, Modal, ModalForm, ModalView } from "@loft/ui/dialogs";
import { Labeled, OneOf, text } from "@loft/ui/fields";
import { State } from "@loft/ui/notes";
import { Timestamp } from "@loft/ui/parts";
import { Textarea } from "@loft/ui/textarea";
import * as Plural from "@loft/utils/Plural";
import { Trash2Icon } from "lucide-react";
import { useState } from "react";

import { LONGEST_ANSWER } from "../Problem.ts";
import type { Problem, ProblemId, ProblemState, Report, ReportId } from "../Problem.ts";
import { useAnswer, useDeleteReport, useProblem } from "../client/problems.ts";
import { Comments } from "./Comments.tsx";
import { ProblemDetails } from "./ProblemDetails.tsx";
import { SEVERITIES, STATES } from "./words.ts";

interface ProblemDialogProps {
  readonly problemId: ProblemId | undefined;
  readonly onBegin: (problem: Problem) => void;
  readonly onClose: () => void;
}

/** One problem, with all that was reported of it and what the person says to that. */
export const ProblemDialog = ({ problemId, onBegin, onClose }: ProblemDialogProps) => (
  <Modal className={FORM_WIDTH} onClose={onClose}>
    {problemId !== undefined && <Shown problemId={problemId} onBegin={onBegin} onClose={onClose} />}
  </Modal>
);

interface ShownProps extends Pick<ProblemDialogProps, "onBegin"> {
  readonly problemId: ProblemId;
  readonly onClose: () => void;
}

function Shown({ problemId, onBegin, onClose }: ShownProps) {
  const { data: problem, error } = useProblem(problemId);
  return problem === undefined ? (
    <ModalView title="Problem" error={error} closing="Close" onClose={onClose} />
  ) : (
    <Answering problem={problem} onBegin={onBegin} onClose={onClose} />
  );
}

const CHOICES: ReadonlyArray<{ readonly id: ProblemState; readonly name: string }> = [
  { id: "open", name: STATES.open },
  { id: "done", name: STATES.done },
  { id: "declined", name: STATES.declined },
];

interface AnsweringProps extends Pick<ProblemDialogProps, "onBegin"> {
  readonly problem: Problem;
  readonly onClose: () => void;
}

function Answering({ problem, onBegin, onClose }: AnsweringProps) {
  const { id: problemId, title, waiting, workThreadId, reports } = problem;
  const answer = useAnswer();
  const remove = useDeleteReport();
  const [deleting, setDeleting] = useState<ReportId>();
  const [state, setState] = useState(problem.state);

  return (
    <ModalForm
      title={title}
      action="Save answer"
      refusal={
        workThreadId === null && (
          <Button
            variant="ghost-muted"
            onClick={() => {
              onBegin(problem);
            }}
          >
            Start a project…
          </Button>
        )
      }
      onSaved={onClose}
      onCancel={onClose}
      onSubmit={(form) => answer.run({ problemId, state, answer: text(form, "answer") })}
    >
      <ProblemDetails problem={problem} />

      <Labeled
        label={problem.isByAgent ? "Answer" : "Your answer"}
        hint={[
          ...(problem.isByAgent ? ["An agent has answered this. What you save takes its place."] : []),
          ...(waiting === 0 ? [] : [`${Plural.count(waiting, "blocked thread")} will continue with it.`]),
          "Agents that report the same later read it, too. It gives them no permissions.",
        ].join(" ")}
      >
        <Textarea
          name="answer"
          rows={3}
          maxLength={LONGEST_ANSWER}
          defaultValue={problem.answer ?? ""}
          placeholder="What you changed, or what agents should do instead"
        />
      </Labeled>
      <OneOf label="Status" options={CHOICES} value={state} onChange={setState} />
      {workThreadId !== null && <WorkedOn threadId={workThreadId} onLeave={onClose} />}

      <Comments problem={problem} onLeave={onClose} />

      <section aria-label="Reports" className="grid min-w-0 gap-2">
        <h3 className="font-medium">{Plural.count(reports.length, "report")}</h3>
        {reports.toReversed().map((report) => (
          <ReportCard
            key={report.id}
            report={report}
            onLeave={onClose}
            onDelete={reports.length > 1 ? setDeleting : undefined}
          />
        ))}
      </section>

      <DialogPresence>
        {deleting === undefined ? undefined : (
          <ConfirmDialog
            title="Delete this report?"
            description="The problem and its other reports will stay. This can't be undone."
            action="Delete"
            onConfirm={() => remove.run({ problemId, reportId: deleting })}
            onClose={() => {
              setDeleting(undefined);
            }}
          />
        )}
      </DialogPresence>
    </ModalForm>
  );
}

const LINK =
  "min-w-0 cursor-pointer truncate rounded-sm text-start text-foreground underline-offset-2 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring";

interface WorkedOnProps {
  readonly threadId: string;
  readonly onLeave: () => void;
}

function WorkedOn({ threadId, onLeave }: WorkedOnProps) {
  const { thread } = useThread(threadId);
  const goTo = useGoTo();
  const start = useStart();
  return (
    thread !== undefined && (
      <p className="flex min-w-0 items-center gap-1.5 text-muted-foreground">
        Worked on in
        <button
          type="button"
          className={LINK}
          onClick={() => {
            onLeave();
            start(goTo.thread(thread.id));
          }}
        >
          {thread.title}
        </button>
      </p>
    )
  );
}

interface ReportCardProps {
  readonly report: Report;
  readonly onDelete: ((reportId: ReportId) => void) | undefined;
  readonly onLeave: () => void;
}

/** What one thread said. All of it is an agent's, so it is plain text. */
function ReportCard({ report, onLeave, onDelete }: ReportCardProps) {
  const { severity, threadId, place, wanted, happened, instead, wouldHelp, at } = report;
  const { thread, isAsked } = useThread(threadId);
  const goTo = useGoTo();
  const start = useStart();
  const { name, tone } = SEVERITIES[severity];
  const parts: ReadonlyArray<readonly [name: string, text: string | null]> = [
    ["Wanted", wanted],
    ["Happened", happened],
    ["Instead", instead],
    ["Would help", wouldHelp],
  ];
  return (
    <article className="grid min-w-0 gap-2 rounded-lg border border-border/60 px-3 py-2.5">
      <header className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
        <State tone={tone}>{name}</State>
        {thread === undefined ? (
          <span className="min-w-0 flex-1 truncate text-muted-foreground">
            {isAsked ? "" : "The thread was deleted"}
          </span>
        ) : (
          <button
            type="button"
            aria-label={`Show it in ${thread.title}`}
            className={`${LINK} flex-1`}
            onClick={() => {
              onLeave();
              start(place === null ? goTo.thread(thread.id) : goTo.reference(place));
            }}
          >
            {thread.title}
          </button>
        )}
        <Timestamp at={at} />
      </header>
      <dl className="grid gap-1.5">
        {parts.map(
          ([label, said]) =>
            said !== null && (
              <div key={label} className="grid gap-x-3 sm:grid-cols-[4.5rem_1fr]">
                <dt className="text-xs leading-5 text-muted-foreground">{label}</dt>
                <dd className="min-w-0 wrap-anywhere whitespace-pre-wrap">{said}</dd>
              </div>
            ),
        )}
      </dl>
      <footer className="flex min-w-0 items-center justify-between gap-2">
        <p className="min-w-0 text-xs wrap-anywhere text-faint-foreground">{factsOf(report)}</p>
        {onDelete !== undefined && (
          <Button
            size="icon-xs"
            variant="ghost-muted"
            aria-label="Delete report"
            title="Delete report"
            onClick={() => {
              onDelete(report.id);
            }}
          >
            <Trash2Icon />
          </Button>
        )}
      </footer>
    </article>
  );
}

const factsOf = ({ tool, plugin, environments, model, harness, loft }: Report): string =>
  [
    ...(tool === null ? [] : [tool]),
    ...(plugin === null ? [] : [`${plugin.name}${plugin.version === undefined ? "" : ` ${plugin.version}`}`]),
    ...environments,
    model,
    ...(harness === null ? [] : [harness]),
    `Loft ${loft}`,
  ].join(" · ");
