import type { ConnectionStatus } from "@loft/domain/ConnectionStatus";
import { OFF, WELL } from "@loft/domain/ConnectionStatus";
import type { ShownProvider } from "@loft/domain/Machine";
import { ConnectionDialog, ConnectionMark } from "@loft/ui/ConnectionStatus";
import { Button } from "@loft/ui/button";
import { DialogPresence } from "@loft/ui/dialogs";
import { SettingsRow } from "@loft/ui/settingsLayout";
import { useNow } from "@loft/ui/useNow";
import * as Plural from "@loft/utils/Plural";
import { useContext, useState } from "react";
import type { ReactNode } from "react";

import { useGoTo } from "../client/GoTo.ts";
import { useStart } from "../client/start.ts";
import type { Icon } from "../web/Tab.tsx";
import { roomMade, withRoom } from "./roomWords.ts";
import { VitalsContext, VitalsDetails, VitalsLine } from "./Vitals.tsx";

const sleepOf = ({ can }: ShownProvider): string =>
  can.suspend
    ? "Sleep keeps files and programs"
    : can.keepsDisk
      ? "Sleep keeps files, but stops programs"
      : "No sleep, goes straight to the archive";

/** Whether it answers, and since when. */
export const providerStatus = ({ isOff, problem, since }: ShownProvider): ConnectionStatus =>
  isOff === true
    ? OFF
    : problem === null
      ? {
          state: WELL,
          facts: [
            { name: "Server", value: { _tag: "Text", text: since === null ? "Not checked yet" : "Responding", since } },
          ],
        }
      : {
          state: { _tag: "Broken", says: "Not responding", why: problem, needsPerson: false },
          facts: since === null ? [] : [{ name: "Server", value: { _tag: "Text", text: "Not responding", since } }],
        };

function ToSandboxes({ onGo }: { readonly onGo: () => void }) {
  const goTo = useGoTo();
  const start = useStart();
  return (
    <Button
      onClick={() => {
        onGo();
        start(goTo.settings("sandboxes"));
      }}
    >
      Show sandboxes
    </Button>
  );
}

interface ProviderRowProps {
  readonly provider: ShownProvider;
  readonly icon?: Icon | undefined;
  /** What only the plugin knows of it. */
  readonly detail?: string;
  /** What the plugin itself knows of how it does. Without it, whether it answers. */
  readonly status?: ConnectionStatus | undefined;
  /** What can be done with it. */
  readonly control?: ReactNode;
}

/** Something that makes environments: what it can, how many it has, and how it does. */
export function ProviderRow({
  provider,
  icon,
  detail,
  status: known = providerStatus(provider),
  control,
}: ProviderRowProps) {
  const [isOpen, setIsOpen] = useState(false);
  const now = useNow();
  const status = withRoom(known, provider.room);
  const made = roomMade(provider.room, now);
  const isMeasured = useContext(VitalsContext).has(provider.id) && provider.isOff !== true;
  const about = [
    Plural.count(provider.made, "environment"),
    sleepOf(provider),
    ...[detail, made].filter((part) => part !== undefined),
  ].join(" · ");
  const close = () => {
    setIsOpen(false);
  };
  return (
    <>
      <SettingsRow
        id={provider.id}
        title={provider.name}
        icon={icon}
        description={about}
        state={
          <>
            <ConnectionMark state={status.state} />
            <VitalsLine of={provider.isOff === true ? undefined : provider.id} />
          </>
        }
        control={control}
        onOpen={() => {
          setIsOpen(true);
        }}
      />
      <DialogPresence>
        {isOpen ? (
          <ConnectionDialog
            title={provider.name}
            detail={about}
            status={status}
            actions={(provider.room?.stuck ?? null) !== null && <ToSandboxes onGo={close} />}
            onClose={close}
          >
            {isMeasured && <VitalsDetails of={provider.id} />}
          </ConnectionDialog>
        ) : undefined}
      </DialogPresence>
    </>
  );
}
