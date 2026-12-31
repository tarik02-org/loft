import type { SourceFieldsProps } from "@loft/plugin-automation/contract/SourceForms";
import { useGoTo } from "@loft/plugin/client/GoTo";
import { useStart } from "@loft/plugin/client/start";
import { Button } from "@loft/ui/button";
import { Field, Labeled } from "@loft/ui/fields";
import { Select } from "@loft/ui/select";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { useState } from "react";

import { Search } from "../Search.ts";
import { SETTINGS, useOverview, useSearchable } from "../client/coding.ts";
import { accountName } from "../contract/Forge.ts";
import type { AccountId } from "../contract/Forge.ts";

const decodeSearch = Schema.decodeUnknownOption(Search);

/** Which search an automation begins with: the account that it is done with, and its words. */
export function SearchFields({ projectId, wanted, onChange }: SourceFieldsProps) {
  const goTo = useGoTo();
  const start = useStart();
  const { accounts, forgeOf } = useOverview();
  const { data: ids, error } = useSearchable(projectId);
  const before = Option.getOrUndefined(decodeSearch(wanted));
  const [chosen, setChosen] = useState<AccountId | undefined>(before?.accountId);
  const [query, setQuery] = useState(before?.query ?? "");
  const usable = accounts.filter(({ id }) => ids?.includes(id) === true);
  const account = usable.find(({ id }) => id === chosen) ?? usable[0];
  const searchedBy = forgeOf(account?.kind)?.searchedBy;
  const change = (accountId: AccountId | undefined, words: string) => {
    onChange(accountId === undefined || words.trim() === "" ? undefined : { accountId, query: words.trim() });
  };
  if (error !== null) {
    return <p className="text-sm text-error-foreground">{error.message}</p>;
  }
  if (ids !== undefined && account === undefined) {
    return (
      <div className="flex items-center justify-between gap-3 text-sm text-muted-foreground">
        No searchable account is available in this project.
        <Button
          size="xs"
          variant="outline"
          onClick={() => {
            start(goTo.settings(SETTINGS));
          }}
        >
          Accounts
        </Button>
      </div>
    );
  }
  return (
    <div className="grid gap-4">
      <Labeled label="Account">
        <Select
          value={account?.id ?? null}
          options={usable.map((one) => [one.id, accountName(one)] as const)}
          onChange={(next) => {
            const id = usable.find((one) => one.id === next)?.id;
            setChosen(id);
            change(id, query);
          }}
        />
      </Labeled>
      <Field
        label={searchedBy?.name ?? "Search"}
        className="font-mono"
        required
        spellCheck={false}
        placeholder={searchedBy?.example}
        value={query}
        onChange={({ target }) => {
          setQuery(target.value);
          change(account?.id, target.value);
        }}
      />
    </div>
  );
}
