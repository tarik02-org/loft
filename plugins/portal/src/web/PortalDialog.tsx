import type { EnvironmentId } from "@loft/domain/Environment";
import type { ProjectId } from "@loft/domain/Project";
import type { CraftId } from "@loft/plugin-crafts/contract/CraftId";
import { notDone } from "@loft/plugin/client/NotDone";
import { useProjects } from "@loft/plugin/client/known";
import { ProjectField } from "@loft/plugin/kit/WorkFields";
import { useGoTo } from "@loft/plugin/client/GoTo";
import { Button } from "@loft/ui/button";
import { copyText } from "@loft/ui/copying";
import { FormDialog, ViewDialog } from "@loft/ui/dialogs";
import { Field, FieldGroup, OneOf, text } from "@loft/ui/fields";
import { Input } from "@loft/ui/input";
import { Select } from "@loft/ui/select";
import { useStart } from "@loft/plugin/client/start";
import { tell } from "@loft/plugin/client/tell";
import * as Effect from "effect/Effect";
import { useState } from "react";

import { isPortNumber } from "../Portal.ts";
import type { Audience, Lasting } from "../Portal.ts";
import { useDomain, useListening, useOpenPortal } from "../client/portals.ts";
import { PLUGIN } from "../topics.ts";
import { LASTINGS } from "../words.ts";

const AUDIENCES: ReadonlyArray<{ readonly id: Audience; readonly name: string }> = [
  { id: "me", name: "Only me" },
  { id: "link", name: "Anyone with the link" },
  { id: "everybody", name: "Everybody" },
];
const LASTING: ReadonlyArray<Lasting> = ["hour", "day", "week", "closed"];

interface PortalDialogProps {
  /** Where it leads to, if that was chosen already. */
  readonly projectId?: ProjectId;
  readonly environmentId?: EnvironmentId;
  readonly port?: number;
  /** One that is there already, in place of a port. */
  readonly craft?: { readonly id: CraftId; readonly title: string };
  readonly onClose: () => void;
}

/** Opens a portal, once there is a domain for it. */
export function PortalDialog(props: PortalDialogProps) {
  const { data: domain } = useDomain();
  const goTo = useGoTo();
  const start = useStart();
  if (domain === undefined) {
    return null;
  }
  return domain === null ? (
    <ViewDialog
      title="Open a portal"
      closing="Cancel"
      actions={
        <Button
          onClick={() => {
            props.onClose();
            start(goTo.settings(PLUGIN));
          }}
        >
          Set a domain
        </Button>
      }
      onClose={props.onClose}
    >
      Portals need a domain that points to this Loft.
    </ViewDialog>
  ) : (
    <PortalForm {...props} />
  );
}

function PortalForm({ projectId: given, environmentId, port, craft, onClose }: PortalDialogProps) {
  const projects = useProjects();
  const open = useOpenPortal();
  const start = useStart();
  const [projectId, setProjectId] = useState<ProjectId | null>(given ?? null);
  const [chosen, setChosen] = useState<EnvironmentId | undefined>(environmentId);
  const [written, setWritten] = useState(port === undefined ? "" : String(port));
  const [audience, setAudience] = useState<Audience>(craft === undefined ? "me" : "link");
  const [lasts, setLasts] = useState<Lasting>("day");
  const isFixed = port !== undefined || craft !== undefined;
  const there = useListening(isFixed ? null : projectId);
  const environment =
    there.find((one) => one.environmentId === chosen) ?? there.find(({ isMain }) => isMain) ?? there[0];
  const ports = environment?.ports ?? [];
  const project = projects.find(({ id }) => id === projectId);
  return (
    <FormDialog
      title={
        craft !== undefined
          ? `Share ${craft.title}`
          : port === undefined
            ? "Open a portal"
            : `Open a portal to port ${port}`
      }
      action={craft === undefined ? "Open" : "Share"}
      onClose={onClose}
      onSubmit={(form) => {
        const said = { name: text(form, "name"), audience, lasts };
        if (craft !== undefined && projectId !== null) {
          const shared = open.run({ projectId, target: { _tag: "Craft", craftId: craft.id }, ...said });
          return Effect.map(shared, ({ name, url }) => {
            const copy = Effect.sync(() => {
              copyText(url);
            });
            start(Effect.void.pipe(tell({ says: `${name} is shared`, action: { name: "Copy link", run: copy } })));
          });
        }
        const target = chosen ?? environment?.environmentId;
        const number = Number(written);
        if (projectId === null || target === undefined) {
          return notDone("Choose a project with an environment");
        }
        if (!isPortNumber(number)) {
          return notDone("Enter a port number up to 65535");
        }
        return open.run({
          projectId,
          target: { _tag: "Port", environmentId: target, port: number },
          ...said,
        });
      }}
    >
      {given === undefined && (
        <FieldGroup label="Project">
          <ProjectField
            none="Which project?"
            value={projectId}
            onChange={(id) => {
              setProjectId(id);
              setChosen(undefined);
            }}
          />
        </FieldGroup>
      )}
      {!isFixed && (
        <>
          <FieldGroup label="Environment">
            <Select
              aria-label="Environment"
              value={environment?.environmentId ?? null}
              disabled={there.length === 0}
              options={there.map((one) => [one.environmentId, one.name] as const)}
              onChange={setChosen}
            />
          </FieldGroup>
          <FieldGroup label="Port">
            <div className="flex gap-2">
              <Input
                className="w-28"
                aria-label="Port"
                inputMode="numeric"
                required
                placeholder="5173"
                value={written}
                onChange={({ currentTarget }) => {
                  setWritten(currentTarget.value);
                }}
              />
              <Select
                aria-label="What listens now"
                className="flex-1"
                value={ports.some((one) => String(one.port) === written) ? written : ""}
                disabled={ports.length === 0}
                options={[
                  ["", "What listens now"],
                  ...ports.map((one) => [String(one.port), [one.port, one.program].join(" ")] as const),
                ]}
                onChange={setWritten}
              />
            </div>
          </FieldGroup>
        </>
      )}
      <Field
        key={project?.id}
        label="Name"
        name="name"
        required
        maxLength={60}
        defaultValue={(craft?.title ?? project?.name)?.slice(0, 60)}
      />
      <OneOf label="Who can see it" options={AUDIENCES} value={audience} onChange={setAudience} />
      <OneOf
        label="How long"
        options={LASTING.map((id) => ({ id, name: LASTINGS[id] }))}
        value={lasts}
        onChange={setLasts}
      />
    </FormDialog>
  );
}
