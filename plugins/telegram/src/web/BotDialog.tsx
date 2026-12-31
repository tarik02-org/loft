import { NEW_TOKEN } from "@loft/plugin/client/credentialEntered";
import { notDone } from "@loft/plugin/client/NotDone";
import { useZones } from "@loft/plugin/client/known";
import { useCredentialField } from "@loft/plugin/kit/CredentialField";
import { useFirstZone } from "@loft/plugin/kit/ZonesField";
import { Button } from "@loft/ui/button";
import { FormDialog } from "@loft/ui/dialogs";
import { FieldGroup, Labeled } from "@loft/ui/fields";
import { Select } from "@loft/ui/select";
import { ExternalLinkIcon } from "lucide-react";
import { useState } from "react";

import { KEPT_AT_FIRST } from "../Bot.ts";
import type { TelegramBot } from "../Bot.ts";
import { useSaveBot } from "./telegram.ts";

export const ZONE_HINT = "Threads started from this bot are in this zone.";

interface BotDialogProps {
  /** The one that is changed; a new one without it. */
  readonly bot?: TelegramBot | undefined;
  readonly onClose: () => void;
}

/** Adds a bot by its token, or gives one another token or another zone. */
export function BotDialog({ bot, onClose }: BotDialogProps) {
  const save = useSaveBot();
  const zones = useZones();
  const firstZone = useFirstZone();
  const [zoneId, setZoneId] = useState(bot?.zoneId ?? firstZone);
  const token = useCredentialField({
    kinds: ["secret"],
    ways: [NEW_TOKEN],
    label: "Token",
    hint: "@BotFather sends it once the bot is made. /token shows it again.",
    before: bot?.token,
    name: "telegram-bot-token",
    purpose: "Bot of Loft in Telegram",
    among: "bot",
  });
  return (
    <FormDialog
      title={bot === undefined ? "New Telegram bot" : `@${bot.username}`}
      description="Loft uses your own private bot."
      action={bot === undefined ? "Add" : "Save"}
      onClose={onClose}
      onSubmit={(form) => {
        if (zoneId === undefined) {
          return notDone("Create a zone first");
        }
        return token.save(form, (ref) =>
          save.run({
            id: bot?.id ?? null,
            zoneId,
            token: ref,
            keptDays: bot === undefined ? KEPT_AT_FIRST : bot.keptDays,
          }),
        );
      }}
    >
      {bot === undefined && (
        <FieldGroup
          label="Telegram bot"
          hint="Send /newbot and choose a name. To let agents see mentions in groups, also send /setprivacy and choose Disable."
        >
          <Button
            variant="outline"
            className="justify-self-start"
            render={
              <a
                href="https://t.me/BotFather"
                target="_blank"
                rel="noopener noreferrer"
                aria-label="Open @BotFather in Telegram"
              />
            }
          >
            <ExternalLinkIcon />
            Open @BotFather
          </Button>
        </FieldGroup>
      )}
      {token.field}
      {zones.length > 1 && (
        <Labeled label="Zone" hint={ZONE_HINT}>
          <Select options={zones.map(({ id, name }) => [id, name])} value={zoneId ?? null} onChange={setZoneId} />
        </Labeled>
      )}
    </FormDialog>
  );
}
