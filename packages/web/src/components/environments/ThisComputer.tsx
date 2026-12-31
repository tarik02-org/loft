import { useInvite } from "@loft/client/queries/computers";
import { LINK_PROTOCOL } from "@loft/domain/Computer";
import { SHOWN_HERE } from "@loft/plugin/client/change";
import { Button } from "@loft/ui/button";
import { Problem } from "@loft/ui/notes";
import { SettingsRow } from "@loft/ui/settingsLayout";
import { LaptopIcon } from "lucide-react";

import { useThisComputer } from "#/components/environments/useThisComputer.ts";
import { host } from "#/host/here.ts";

/**
 * In the desktop app: offers the computer that it runs on, if that belongs to no Loft yet. What agents get of it is
 * chosen in a window of the app, not here.
 */
export function ThisComputer() {
  const now = useThisComputer();
  const invite = useInvite();
  if (now === null || now.belongs === "here") {
    return null;
  }
  const isUnderstood = now.protocol === LINK_PROTOCOL;
  const isFree = now.belongs === "nowhere";
  return (
    <SettingsRow
      id={null}
      icon={LaptopIcon}
      title="This computer"
      description={
        !isUnderstood
          ? `${now.protocol < LINK_PROTOCOL ? "This app is" : "This Loft is"} too old for agents to work on this computer. Update it first.`
          : isFree
            ? "Let agents work in folders you choose"
            : "Connected to another Loft"
      }
      control={
        isUnderstood && (
          <Button
            size="xs"
            variant={isFree ? "default" : "outline"}
            disabled={invite.isPending}
            onClick={() => {
              if (!isFree) {
                host.computer?.choose(null);
                return;
              }
              invite.mutate(true, {
                failed: SHOWN_HERE,
                onSuccess: ({ word }) => {
                  host.computer?.choose(word);
                },
              });
            }}
          >
            {isFree ? "Add…" : "Show…"}
          </Button>
        )
      }
    >
      <Problem error={invite.error} />
    </SettingsRow>
  );
}
