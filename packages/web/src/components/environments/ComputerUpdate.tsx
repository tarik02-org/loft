import { useInvite, useUninvite } from "@loft/client/queries/computers";
import { useStartUpdate } from "@loft/client/queries/updates";
import type { Computer } from "@loft/domain/Computer";
import { LINKS, updatableId } from "@loft/domain/Updatable";
import { scriptCommand, scriptCommandForWindows } from "@loft/domain/ownTls";
import { SHOWN_HERE, UNSAID } from "@loft/plugin/client/change";
import { Button } from "@loft/ui/button";
import { Command } from "@loft/ui/parts";
import { SettingsRow, SettingsSection } from "@loft/ui/settingsLayout";
import { Spinner } from "@loft/ui/spinner";
import { useEffect, useEffectEvent, useState } from "react";

import { describeUpdate } from "@loft/client/equipment/computers";

/** Has Loft send the newer program, and is busy until that runs or has failed. Nothing where a person has to do it there. */
export function UpdateButton({ computer: { environmentId, state, update } }: { readonly computer: Computer }) {
  const { mutate, isPending } = useStartUpdate();
  const isBusy = isPending || update?.isAsked === true;
  // A computer that is away gets it later, and nothing goes on until then.
  if (update?.by !== "Loft" || (isBusy && state !== "Connected")) {
    return null;
  }
  return (
    <Button
      size="xs"
      variant="outline"
      disabled={isBusy}
      onClick={() => {
        mutate({ id: updatableId(LINKS, environmentId) }, { failed: "Couldn't update the computer" });
      }}
    >
      {isBusy && <Spinner size="xs" tone="muted" />}
      {isBusy ? "Updating" : "Update"}
    </Button>
  );
}

/** For a program that is too old to update itself: the command that adds a computer brings the newest. */
function ConnectingCommand({ system }: Pick<Computer, "system">) {
  const { mutate: invite, data } = useInvite();
  const { mutate: uninvite } = useUninvite();
  const begin = useEffectEvent(() => {
    invite(false, { failed: SHOWN_HERE });
  });
  const end = useEffectEvent(() => {
    // The word runs out by itself soon, and nobody is there to be told.
    uninvite(false, { failed: UNSAID });
  });
  useEffect(() => {
    begin();
    return () => {
      end();
    };
  }, []);
  const { origin } = window.location;
  return data === undefined ? null : (
    <Command
      text={
        system === "windows"
          ? scriptCommandForWindows(origin, { path: `/link/windows/${data.word}`, pin: data.pin })
          : scriptCommand(origin, { path: `/link/${data.word}`, pin: data.pin })
      }
      label="Copy the command"
    />
  );
}

/** Which Loft Link a computer has, and how it gets a newer one. */
export function ComputerUpdate({ computer }: { readonly computer: Computer }) {
  const { system, state, version, update } = computer;
  const [isShown, setIsShown] = useState(false);
  if (version === null || state === "Left") {
    return null;
  }
  return (
    <SettingsSection id="version" title="Loft Link">
      <SettingsRow
        id={null}
        title={`Version ${version}`}
        description={describeUpdate(computer)}
        control={
          update?.by === "Connecting" ? (
            !isShown && (
              <Button
                size="xs"
                variant="outline"
                onClick={() => {
                  setIsShown(true);
                }}
              >
                Show command
              </Button>
            )
          ) : (
            <UpdateButton computer={computer} />
          )
        }
      >
        {update?.by === "Command" && (
          <Command
            text={system === "windows" ? `& "$HOME\\.loft\\bin\\loft.exe" update` : "~/.loft/bin/loft update"}
            label="Copy the command"
          />
        )}
        {update?.by === "Connecting" && isShown && <ConnectingCommand system={system} />}
      </SettingsRow>
    </SettingsSection>
  );
}
