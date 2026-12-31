import { useSessionSnapshot } from "@aperture-browser/session-react";
import { SHOWN_HERE } from "@loft/plugin/client/change";
import { Button } from "@loft/ui/button";
import { Popover, PopoverPopup, PopoverTrigger } from "@loft/ui/popover";
import { Sheet } from "@loft/ui/Sheet";
import { KeyRoundIcon } from "lucide-react";
import { createContext, useContext, useState } from "react";
import type { ReactNode } from "react";

import { useFillIn, useLogins } from "./aperture.ts";
import { LoginList } from "./LoginList.tsx";
import { useTab } from "./TabContext.ts";

/** The logins for the page of this tab. */
function useLoginsHere() {
  const tab = useTab();
  const { targets } = useSessionSnapshot();
  return { tab, logins: useLogins(tab, targets.find((one) => one.tab === tab.tab)?.url ?? "") };
}

/** The list, until one of it is filled in. */
function Logins({ onFilled }: { readonly onFilled: () => void }) {
  const { tab, logins } = useLoginsHere();
  const { mutate, isPending, variables, error } = useFillIn();
  return (
    <LoginList
      logins={logins}
      filling={isPending ? variables.login : undefined}
      problem={error?.message}
      onFill={(login) => {
        mutate({ ...tab, login }, { failed: SHOWN_HERE, onSuccess: onFilled });
      }}
    />
  );
}

/** Beside the address: the logins for the page, one of which Loft signs in with. */
export function LoginsButton() {
  const { logins } = useLoginsHere();
  const [isOpen, setOpen] = useState(false);
  return (
    logins.length > 0 && (
      <Popover open={isOpen} onOpenChange={setOpen}>
        <PopoverTrigger render={<Button size="icon-xs" variant="ghost-muted" aria-label="Fill in a login" />}>
          <KeyRoundIcon />
        </PopoverTrigger>
        <PopoverPopup
          align="end"
          width="md"
          padding="none"
          // Below the button always: the list is as high as there is room.
          collisionAvoidance={{ side: "none", fallbackAxisSide: "none" }}
        >
          <Logins
            onFilled={() => {
              setOpen(false);
            }}
          />
        </PopoverPopup>
      </Popover>
    )
  );
}

const OpenSheet = createContext<(() => void) | undefined>(undefined);

/** Has the list for the menu of a phone, which is gone by the time that the list is there. */
export function WithLoginsSheet({ children }: { readonly children: ReactNode }) {
  const [isOpen, setOpen] = useState(false);
  return (
    <OpenSheet
      value={() => {
        setOpen(true);
      }}
    >
      {children}
      <Sheet open={isOpen} onOpenChange={setOpen} label="Logins for this page">
        <Logins
          onFilled={() => {
            setOpen(false);
          }}
        />
      </Sheet>
    </OpenSheet>
  );
}

/** Opens that list; nothing if there is no login for the page. */
export function useLoginsSheet(): (() => void) | undefined {
  const { logins } = useLoginsHere();
  const open = useContext(OpenSheet);
  return logins.length > 0 ? open : undefined;
}
