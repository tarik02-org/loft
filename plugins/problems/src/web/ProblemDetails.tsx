import { notDone } from "@loft/plugin/client/NotDone";
import { Button } from "@loft/ui/button";
import { DialogPresence, FormDialog } from "@loft/ui/dialogs";
import { Field, OneOf, text } from "@loft/ui/fields";
import { State } from "@loft/ui/notes";
import { Tip } from "@loft/ui/Tip";
import * as Effect from "effect/Effect";
import { ArrowUpRightIcon, PencilIcon, PlusIcon, XIcon } from "lucide-react";
import { useState } from "react";

import { LONGEST_TEXT, LONGEST_TITLE, Severity } from "../Problem.ts";
import type { Problem } from "../Problem.ts";
import { useUpdate } from "../client/problems.ts";
import { HandingButtons } from "./handing.tsx";
import { SEVERITIES } from "./words.ts";

export const labelOf = (url: string): string => {
  const { host, pathname } = new URL(url);
  const github = host === "github.com" && /^\/([^/]+\/[^/]+)\/(?:pull|issues)\/(\d+)\/?$/.exec(pathname);
  if (github) {
    return `${github[1]}#${github[2]}`;
  }
  const gitlab = /^\/(.+)\/-\/(merge_requests|issues)\/(\d+)\/?$/.exec(pathname);
  if (gitlab) {
    const project = host === "gitlab.com" ? gitlab[1] : `${host}/${gitlab[1]}`;
    return `${project}${gitlab[2] === "merge_requests" ? "!" : "#"}${gitlab[3]}`;
  }
  const last = pathname.split("/").findLast(Boolean);
  return last === undefined ? host : `${host}/${last}`;
};

interface LinksProps {
  readonly links: ReadonlyArray<string>;
  readonly onRemove?: (url: string) => void;
  readonly removing?: string | undefined;
}

export const Links = ({ links, onRemove, removing }: LinksProps) => (
  <div className="flex min-w-0 flex-wrap gap-2 pt-1.5">
    {links.map((url) => {
      const label = labelOf(url);
      return (
        <span
          key={url}
          className="inline-flex min-w-0 max-w-full items-center rounded-md bg-muted text-xs text-foreground"
        >
          <Tip says={url}>
            <a
              href={url}
              target="_blank"
              rel="noreferrer"
              className="flex min-w-0 items-center gap-1 rounded-md px-2 py-1 underline-offset-2 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring"
            >
              <span className="truncate">{label}</span>
              <ArrowUpRightIcon className="size-3.5 shrink-0 text-muted-foreground" />
            </a>
          </Tip>
          {onRemove !== undefined && (
            <Button
              variant="ghost-muted"
              size="icon-xs"
              aria-label={`Remove link to ${label}`}
              title="Remove link"
              disabled={removing !== undefined}
              isBusy={removing === url}
              onClick={() => {
                onRemove(url);
              }}
            >
              <XIcon />
            </Button>
          )}
        </span>
      );
    })}
  </div>
);

interface DetailsProps {
  readonly problem: Problem;
}

export function ProblemDetails({ problem }: DetailsProps) {
  const { id: problemId, links, severity } = problem;
  const { name, tone } = SEVERITIES[severity];
  const update = useUpdate();
  const [doing, setDoing] = useState<"edit" | "link">();
  const close = () => {
    setDoing(undefined);
  };

  return (
    <div className="min-w-0">
      <div className="flex flex-wrap items-center gap-2">
        <State tone={tone}>{name}</State>
        <div className="ms-auto flex flex-wrap justify-end gap-2">
          <HandingButtons problem={problem} />
          <Button
            size="xs"
            variant="ghost-muted"
            aria-label="Edit problem"
            onClick={() => {
              setDoing("edit");
            }}
          >
            <PencilIcon /> Edit
          </Button>
          <Button
            size="xs"
            variant="ghost-muted"
            onClick={() => {
              setDoing("link");
            }}
          >
            <PlusIcon /> Add link
          </Button>
        </div>
      </div>
      {links.length > 0 && (
        <Links
          links={links}
          removing={update.isPending ? update.variables.removeLink : undefined}
          onRemove={(removeLink) => {
            update.mutate({ problemId, removeLink }, { failed: "Couldn't remove the link" });
          }}
        />
      )}
      <DialogPresence>
        {doing === undefined ? undefined : doing === "edit" ? (
          <EditProblem problem={problem} onClose={close} />
        ) : (
          <FormDialog
            title="Add link"
            action="Add"
            onClose={close}
            onSubmit={(form) => {
              const addLink = text(form, "link");
              return addLink === "" ? notDone("Enter a link") : update.run({ problemId, addLink });
            }}
          >
            <Field
              label="Link"
              name="link"
              maxLength={LONGEST_TEXT}
              placeholder="URL or owner/repo#123"
              autoCapitalize="none"
              spellCheck={false}
            />
          </FormDialog>
        )}
      </DialogPresence>
    </div>
  );
}

const OPTIONS = Severity.literals.map((id) => ({ id, name: SEVERITIES[id].name }));

function EditProblem({ problem, onClose }: DetailsProps & { readonly onClose: () => void }) {
  const update = useUpdate();
  const [original] = useState(problem);
  const [severity, setSeverity] = useState(original.severity);

  return (
    <FormDialog
      title="Edit problem"
      onClose={onClose}
      onSubmit={(form) => {
        const title = text(form, "title");
        if (title === "") {
          return notDone("Enter a title");
        }
        if (title === original.title && severity === original.severity) {
          return Effect.void;
        }
        return update.run({
          problemId: original.id,
          ...(title !== original.title && { title }),
          ...(severity !== original.severity && { severity }),
        });
      }}
    >
      <Field label="Title" name="title" maxLength={LONGEST_TITLE} defaultValue={original.title} />
      <OneOf label="Severity" options={OPTIONS} value={severity} onChange={setSeverity} />
    </FormDialog>
  );
}
