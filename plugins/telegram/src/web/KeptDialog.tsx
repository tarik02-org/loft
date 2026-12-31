import { SHOWN_HERE } from "@loft/plugin/client/change";
import { Button } from "@loft/ui/button";
import { DialogDescription, DialogHeader, DialogPanel, DialogTitle } from "@loft/ui/dialog";
import { ConfirmDialog, DialogPresence, Modal } from "@loft/ui/dialogs";
import { Labeled } from "@loft/ui/fields";
import { Failed } from "@loft/ui/notes";
import { Select } from "@loft/ui/select";
import * as Plural from "@loft/utils/Plural";
import { useState } from "react";

import type { BotGroup, TelegramBot } from "../Bot.ts";
import { useForgetGroup, useGroups, useSaveBot } from "./telegram.ts";

const FOR_GOOD = "good";
const DAYS: ReadonlyArray<readonly [days: number, words: string]> = [
  [7, "7 days"],
  [30, "30 days"],
  [90, "90 days"],
  [365, "1 year"],
];
/** Also one that is none of these, as a script may have said it. */
const optionsWith = (days: number | null): ReadonlyArray<readonly [string, string]> => [
  ...DAYS.map(([count, words]) => [`${count}`, words] as const),
  ...(days === null || DAYS.some(([count]) => count === days) ? [] : [[`${days}`, Plural.count(days, "day")] as const]),
  [FOR_GOOD, "For good"],
];

interface KeptDialogProps {
  readonly bot: TelegramBot;
  readonly onClose: () => void;
}

/** What Loft keeps of what a bot hears, for how long, and a way to be rid of it. */
export function KeptDialog({ bot, onClose }: KeptDialogProps) {
  const { id, username, zoneId, token, keptDays } = bot;
  const save = useSaveBot();
  const { data: groups = [], error } = useGroups(id);
  const forget = useForgetGroup(id);
  const [forgetting, setForgetting] = useState<BotGroup>();
  return (
    <Modal onClose={onClose}>
      <DialogHeader>
        <DialogTitle>What @{username} keeps</DialogTitle>
        <DialogDescription>
          Telegram tells a bot nothing twice. So Loft keeps what is said, for agents to know what stood before a
          message.
        </DialogDescription>
      </DialogHeader>
      <DialogPanel className="grid gap-4">
        <Labeled label="Keep messages for">
          <Select
            options={optionsWith(keptDays)}
            value={keptDays === null ? FOR_GOOD : `${keptDays}`}
            disabled={save.isPending}
            onChange={(chosen) => {
              const days = chosen === FOR_GOOD ? null : Number(chosen);
              save.mutate({ id, zoneId, token, keptDays: days }, { failed: SHOWN_HERE });
            }}
          />
        </Labeled>
        {groups.length > 0 && (
          <ul className="grid gap-1">
            {groups.map((group) => (
              <li key={group.chatId} className="flex items-center justify-between gap-3 text-sm">
                <span className="grid min-w-0">
                  <span className="truncate">{group.name}</span>
                  <span className="text-xs text-muted-foreground">{Plural.count(group.kept, "message")}</span>
                </span>
                <Button
                  size="xs"
                  variant="outline"
                  aria-label={`Delete messages of ${group.name}`}
                  disabled={group.kept === 0}
                  onClick={() => {
                    setForgetting(group);
                  }}
                >
                  Forget all…
                </Button>
              </li>
            ))}
          </ul>
        )}
        <Failed error={error ?? save.error} />
      </DialogPanel>
      <DialogPresence>
        {forgetting === undefined ? undefined : (
          <ConfirmDialog
            title={`Delete the messages of “${forgetting.name}”?`}
            description="Messages that agents already received stay in their threads."
            action="Delete"
            onConfirm={() => forget.run(forgetting.chatId)}
            onClose={() => {
              setForgetting(undefined);
            }}
          />
        )}
      </DialogPresence>
    </Modal>
  );
}
