import { SHOWN_HERE } from "@loft/plugin/client/change";
import { useEnvironments, useProjects } from "@loft/plugin/client/known";
import { Button } from "@loft/ui/button";
import { ConfirmDialog } from "@loft/ui/dialogs";
import { KeptInput } from "@loft/ui/KeptInput";
import { Note, State, Unread } from "@loft/ui/notes";
import { SettingsRow, SettingsSection } from "@loft/ui/settingsLayout";
import { SettingsOutline } from "@loft/ui/SettingsOutline";
import { Things } from "@loft/ui/Things";
import { useNow } from "@loft/ui/useNow";

import { isOver } from "../Portal.ts";
import type { Portal } from "../Portal.ts";
import { useCheckDomain, useClosePortal, useDomain, usePortalList, useSetDomain } from "../client/portals.ts";
import { leftOf } from "../client/words.ts";
import { AUDIENCES } from "../words.ts";
import { copyEntry, iconOf, openPortal } from "./opening.ts";
import { PortalDialog } from "./PortalDialog.tsx";
import { PARTS } from "./PortalsFound.tsx";

/** The domain of portals, and those that are open. */
export function PortalsPage() {
  const { data: domain, error } = useDomain();
  return domain === undefined ? (
    error === null ? (
      <SettingsOutline sections={[PARTS.address]} />
    ) : (
      <Unread error={error} />
    )
  ) : (
    <>
      <DomainSection domain={domain} />
      {domain !== null && <OpenPortals />}
    </>
  );
}

function DomainSection({ domain }: { readonly domain: string | null }) {
  const set = useSetDomain();
  const check = useCheckDomain();
  const problem = set.error?.message ?? check.error?.message ?? check.data ?? undefined;
  return (
    <SettingsSection {...PARTS.address}>
      <SettingsRow
        {...PARTS.domain}
        description={domain === null && "All its subdomains must point to this Loft."}
        state={problem === undefined && check.data === null && <State tone="good">Points here</State>}
        control={
          <>
            <KeptInput
              name={PARTS.domain.title}
              className="w-56"
              aria-label={PARTS.domain.title}
              placeholder="pages.example.com"
              value={domain ?? ""}
              onTell={(typed) => {
                const written = typed.trim();
                if (written === (domain ?? "")) {
                  return undefined;
                }
                check.reset();
                return set.run(written === "" ? null : written);
              }}
            />
            <Button
              variant="outline"
              disabled={domain === null}
              isBusy={check.isPending}
              onClick={() => {
                set.reset();
                check.mutate(undefined, { failed: SHOWN_HERE });
              }}
            >
              Check
            </Button>
          </>
        }
      >
        {problem !== undefined && (
          <Note tone="bad" role="alert">
            {problem}
          </Note>
        )}
      </SettingsRow>
    </SettingsSection>
  );
}

function OpenPortals() {
  const { data, error } = usePortalList();
  const now = useNow();
  const close = useClosePortal();
  const projects = useProjects();
  const environments = useEnvironments();
  const placeOf = ({ projectId, target }: Portal) => [
    projects.find(({ id }) => id === projectId)?.name,
    target._tag === "Craft"
      ? "Craft"
      : `${environments.find(({ id }) => id === target.environmentId)?.name ?? ""}:${target.port}`,
  ];
  return (
    <Things
      {...PARTS.portals}
      things={(data ?? []).filter((portal) => !isOver(portal, now))}
      empty={data === undefined ? null : "No open portals."}
      error={error}
      keyOf={({ id }) => id}
      nameOf={({ name }) => name}
      iconOf={iconOf}
      detail={(portal) =>
        [new URL(portal.url).host, ...placeOf(portal), AUDIENCES[portal.audience], leftOf(portal, now)]
          .filter((part) => part !== undefined)
          .join(" · ")
      }
      onOpen={openPortal}
      entries={(portal) => [copyEntry(portal)]}
      dialog={(_, onClose) => <PortalDialog onClose={onClose} />}
      removeLabel="Close…"
      removal={({ id, name }, onClose) => (
        <ConfirmDialog
          title={`Close ${name}?`}
          description="Its address stops working."
          action="Close"
          onConfirm={() => close.run(id)}
          onClose={onClose}
        />
      )}
    />
  );
}
