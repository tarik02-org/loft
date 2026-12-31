import { NEW_TOKEN } from "@loft/plugin/client/credentialEntered";
import { notDone } from "@loft/plugin/client/NotDone";
import { useZones } from "@loft/plugin/client/known";
import { wayBackHere } from "@loft/plugin/kit/AppFields";
import { useFirstZone } from "@loft/plugin/kit/ZonesField";
import { useCredentialField } from "@loft/plugin/kit/CredentialField";
import { Button } from "@loft/ui/button";
import { FormDialog } from "@loft/ui/dialogs";
import { Field, FieldGroup, Labeled, OneOf, text } from "@loft/ui/fields";
import { Failed, Note } from "@loft/ui/notes";
import { CopyButton } from "@loft/ui/parts";
import { Select } from "@loft/ui/select";
import * as JsonText from "@loft/utils/JsonText";
import * as Redacted from "effect/Redacted";
import { ExternalLinkIcon } from "lucide-react";
import { useState } from "react";

import type { SaveWorkspace, Way, Workspace } from "../Workspace.ts";
import { manifestFor, newAppAt } from "../manifest.ts";
import { useDraft, useSaveWorkspace } from "./slack.ts";

const WAYS: ReadonlyArray<{ readonly id: Way; readonly name: string }> = [
  { id: "socket", name: "Loft connects to Slack" },
  { id: "webhook", name: "Slack sends to Loft" },
];

export const ZONE_HINT = "Threads started from this workspace are in this zone.";

interface WorkspaceDialogProps {
  /** The one that is changed; a new one without it. */
  readonly workspace?: Workspace | undefined;
  readonly onClose: () => void;
}

/** Adds a workspace, or gives one other tokens, another zone or another way to be heard. */
export function WorkspaceDialog({ workspace, onClose }: WorkspaceDialogProps) {
  const save = useSaveWorkspace();
  const zones = useZones();
  const { data: draft, error: undrafted } = useDraft();
  const [way, setWay] = useState<Way>(workspace?.way ?? "socket");
  const firstZone = useFirstZone();
  const [zoneId, setZoneId] = useState(workspace?.zoneId ?? firstZone);
  const address = workspace?.address ?? draft?.address ?? null;
  const token = { kinds: ["secret"], ways: [NEW_TOKEN] } as const;
  const bot = useCredentialField({
    ...token,
    label: "Bot token",
    hint: "In the Slack app under OAuth & Permissions, after you install it. Starts with xoxb-.",
    before: workspace?.botToken,
    name: "slack-bot-token",
    purpose: "Bot of Loft in Slack",
    among: "bot",
  });
  const app = useCredentialField({
    ...token,
    label: "App-level token",
    hint: "In the Slack app under Basic Information. Create one with the scope connections:write. Starts with xapp-.",
    before: workspace?.appToken ?? undefined,
    name: "slack-app-token",
    purpose: "Connection of Loft to Slack",
    among: "app",
  });
  const hears = way === "socket" ? { way } : address === null ? undefined : { way, address };
  const canKeepSecret = workspace?.way === "webhook";

  return (
    <FormDialog
      title={workspace === undefined ? "New Slack workspace" : workspace.name}
      description="Loft joins the workspace as your own private Slack app."
      action={workspace === undefined ? "Add" : "Save"}
      onClose={onClose}
      onSubmit={(form) => {
        if (zoneId === undefined) {
          return notDone("Create a zone first");
        }
        const saving = (botToken: SaveWorkspace["botToken"], heard: SaveWorkspace["hears"]) =>
          save.run({ id: workspace?.id ?? null, zoneId, botToken, hears: heard });
        return bot.save(form, (botToken) => {
          if (way === "socket") {
            return app.save(form, (appToken) => saving(botToken, { _tag: "Socket", appToken }));
          }
          const secret = text(form, "signingSecret");
          return saving(botToken, {
            _tag: "Webhook",
            hookKey: draft?.hookKey ?? null,
            signingSecret: secret === "" ? null : Redacted.make(secret),
          });
        });
      }}
    >
      <OneOf
        label="Connection"
        options={WAYS}
        value={way}
        onChange={setWay}
        hint={
          way === "socket"
            ? "Works even if Loft can't be reached from the internet."
            : "Loft must be reachable from the internet."
        }
      />
      {hears === undefined && draft === undefined ? (
        <Failed error={undrafted} />
      ) : hears === undefined ? (
        <Note tone="warning">This Loft has no address that can be reached from the internet.</Note>
      ) : (
        <FieldGroup
          label="Slack app"
          hint={
            workspace === undefined
              ? "Slack asks for the workspace. Everything else is filled in. Then install the app."
              : "If you change the connection, replace the manifest in Slack with this one, and install the app again if Slack asks."
          }
        >
          <div className="flex flex-wrap items-center gap-2">
            {workspace === undefined && (
              <Button
                variant="outline"
                render={
                  <a
                    href={newAppAt(manifestFor(hears, wayBackHere()))}
                    target="_blank"
                    rel="noopener noreferrer"
                    aria-label="Create the app in Slack"
                  />
                }
              >
                <ExternalLinkIcon />
                Create app
              </Button>
            )}
            <CopyButton
              text={JsonText.of(manifestFor(hears, wayBackHere()))}
              label="Copy manifest"
              words="Copy manifest"
              size="default"
              variant="outline"
            />
          </div>
        </FieldGroup>
      )}
      {bot.field}
      {way === "socket" ? (
        app.field
      ) : (
        <Field
          label="Signing secret"
          name="signingSecret"
          type="password"
          autoComplete="off"
          required={!canKeepSecret}
          placeholder={canKeepSecret ? "Unchanged" : undefined}
          hint="In the Slack app under Basic Information. Loft uses it to check that requests come from Slack."
        />
      )}
      {zones.length > 1 && (
        <Labeled label="Zone" hint={ZONE_HINT}>
          <Select options={zones.map(({ id, name }) => [id, name])} value={zoneId ?? null} onChange={setZoneId} />
        </Labeled>
      )}
    </FormDialog>
  );
}
