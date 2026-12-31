import { SHOWN_HERE } from "@loft/plugin/client/change";
import { Button } from "@loft/ui/button";
import { Note, Problem, Unread } from "@loft/ui/notes";
import { SettingsRow, SettingsSection } from "@loft/ui/settingsLayout";
import { Spinner } from "@loft/ui/spinner";
import { Switch } from "@loft/ui/switch";

import type { Freshness } from "../ModelsDevRpcs.ts";
import { useFreshness, useRefresh, useTurn } from "../client/freshness.ts";
import { FRESHNESS } from "./parts.ts";

const day = (at: string) => new Date(at).toLocaleDateString("en", { dateStyle: "medium" });
const moment = (at: string) => new Date(at).toLocaleString("en", { dateStyle: "medium", timeStyle: "short" });

const asked = ({ host, services }: Freshness): string => {
  if (host === null) {
    return "This server is set not to check, so the data is as recent as this version of Loft.";
  }
  if (services === null) {
    return `Loft starts checking ${host} once you add a provider.`;
  }
  const lists = services.length === 0 ? "" : `, and for prices of ${services.join(", ")}`;
  return `Loft asks ${host} for data on all models${lists}. It sends nothing about you, your providers or their keys.`;
};

/** How fresh the data is, and whether it is asked for. */
export function FreshnessPage() {
  const { data, error } = useFreshness();
  const turn = useTurn();
  const refresh = useRefresh();
  return (
    <SettingsSection
      {...FRESHNESS.modelsDev}
      more={
        <>
          <p>
            It is{" "}
            <a href="https://models.dev" target="_blank" rel="noreferrer" className="underline underline-offset-2">
              models.dev
            </a>
            . Your own settings for a model take priority.
          </p>
          {data !== undefined && <p>{asked(data)}</p>}
        </>
      }
    >
      {data !== undefined && (
        <>
          <SettingsRow
            {...FRESHNESS.fresh}
            {...(data.host === null ? { description: asked(data) } : {})}
            control={
              <Switch
                aria-label={FRESHNESS.fresh.title}
                checked={data.isOn && data.host !== null}
                disabled={data.host === null || turn.isPending}
                onCheckedChange={(isOn) => {
                  turn.mutate(isOn, { failed: SHOWN_HERE });
                }}
              />
            }
          />
          <SettingsRow
            id={null}
            title={data.refreshedAt === null ? `As of ${day(data.taken)}` : `Checked on ${moment(data.refreshedAt)}`}
            description={
              data.refreshedAt === null
                ? "Included with this version of Loft."
                : `The rest is as of ${day(data.taken)}, included with this version of Loft.`
            }
            control={
              data.host !== null && (
                <Button
                  size="xs"
                  variant="outline"
                  disabled={refresh.isPending || data.services === null}
                  onClick={() => {
                    refresh.mutate(undefined, { failed: SHOWN_HERE });
                  }}
                >
                  {refresh.isPending && <Spinner size="sm" />}
                  Check now
                </Button>
              )
            }
          >
            {data.problem !== null && (
              <div className="pt-1.5">
                <Note tone="warning">
                  The last check was incomplete, so Loft keeps the earlier data. {data.problem}.
                </Note>
              </div>
            )}
          </SettingsRow>
        </>
      )}
      {data === undefined && <Unread error={error} />}
      <Problem error={turn.error} />
      <Problem error={refresh.error} />
      <Problem error={data === undefined ? null : error} />
    </SettingsSection>
  );
}
