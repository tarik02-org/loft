import { useProviderHealth, useResetHealth } from "@loft/client/queries/models";
import type { ProviderIssue } from "@loft/domain/ProviderHealth";
import { settingsParts } from "@loft/domain/SettingsPart";
import { Button } from "@loft/ui/button";
import { State, Unread } from "@loft/ui/notes";
import { SettingsRow, SettingsSection } from "@loft/ui/settingsLayout";
import { Spinner } from "@loft/ui/spinner";

export const HEALTH = settingsParts({
  providerHealth: {
    title: "Provider health",
    words: "cooldown rate limit failure outage retry reset sign in",
  },
}).providerHealth;

const when = new Intl.DateTimeFormat(undefined, {
  month: "short",
  day: "numeric",
  hour: "numeric",
  minute: "2-digit",
  second: "2-digit",
});

const reasons: Readonly<Record<ProviderIssue["reason"], string>> = {
  transient: "Temporary failure",
  rate_limit: "Rate limit reached",
  quota: "Quota used up",
  overloaded: "Provider overloaded",
  auth: "Sign-in failed",
};

function Issue({ issue }: { readonly issue: ProviderIssue }) {
  const reset = useResetHealth();
  const { model, provider, reason, state, until } = issue;
  const title = model ?? provider;
  const broken = state === "auth_broken";
  const note = broken
    ? "Check the key or sign in again."
    : state === "cooling" && until !== null
      ? `Paused until ${when.format(until)}.`
      : "The next request tests recovery.";

  return (
    <SettingsRow
      id={null}
      title={title}
      description={note}
      words={reasons[reason]}
      state={<State tone={broken ? "bad" : "warning"}>{reasons[reason]}</State>}
      control={
        <Button
          size="xs"
          variant="outline"
          aria-label={`Reset health of ${title}`}
          isBusy={reset.isPending}
          onClick={() => {
            reset.mutate({ provider, model }, { failed: `Couldn't reset ${title}` });
          }}
        >
          Reset
        </Button>
      }
    />
  );
}

export function ProviderHealth({ isShown }: { readonly isShown: (provider: string) => boolean }) {
  const { data = [], error, isPending } = useProviderHealth();
  const issues = data.filter(({ provider }) => isShown(provider));

  return (
    <SettingsSection {...HEALTH}>
      {error !== null ? (
        <Unread error={error} />
      ) : isPending ? (
        <div className="p-3">
          <Spinner />
        </div>
      ) : issues.length === 0 ? (
        <div className="px-3 py-2 sm:px-4">
          <State tone="good">No reported problems</State>
        </div>
      ) : (
        issues.map((issue) => <Issue key={issue.model ?? issue.provider} issue={issue} />)
      )}
    </SettingsSection>
  );
}
