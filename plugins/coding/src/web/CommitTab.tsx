import type { TabAddress } from "@loft/plugin/client/Tab";
import { useStart } from "@loft/plugin/client/start";
import { useTabs } from "@loft/plugin/client/Tabs";
import { DiffStat } from "@loft/ui/DiffStat";
import { Button } from "@loft/ui/button";
import { OPENS } from "@loft/ui/opens";
import { CopyButton } from "@loft/ui/parts";
import * as Plural from "@loft/utils/Plural";
import { ExternalLinkIcon, FileDiffIcon } from "lucide-react";

import { useCommit, useForgeOf, useOtherAccount } from "../client/coding.ts";
import { shortCommit, shortNameOf } from "../contract/Forge.ts";
import type { Commit, CommitRef, ItemRef } from "../contract/Forge.ts";
import { ChangedFiles } from "./ChangedFiles.tsx";
import { Waiting } from "./Waiting.tsx";
import { Ago, COMMIT_LOOK, PageLink, PersonLabel, StateIcon } from "./presentation.tsx";
import { useChangesOfCommit } from "../client/changesOf.ts";
import { useItemLabel } from "./useItemLabel.tsx";

interface CommitTabProps {
  readonly of: CommitRef;
  readonly shown: boolean;
  /** For the pull request that it is in. */
  readonly open: (ref: ItemRef) => TabAddress;
  /** Goes on with another account, as this one does not see it. */
  readonly onAccount: (accountId: CommitRef["accountId"]) => void;
}

export function CommitTab({ of, shown, open, onAccount }: CommitTabProps) {
  const { data: commit, error } = useCommit(of, shown);
  useOtherAccount(of, error, onAccount);
  return commit === undefined ? (
    <Waiting error={error} what="This commit" />
  ) : (
    <Read commit={{ ...commit, ref: of }} open={open} />
  );
}

function Read({ commit, open }: { readonly commit: Commit } & Pick<CommitTabProps, "open">) {
  const { ref, id, url, title, body, author, at, added, removed, files, isCut } = commit;
  const { forge } = useForgeOf(ref);
  return (
    <div className="flex h-full min-w-0 flex-col bg-background">
      <div className="flex min-h-10 shrink-0 items-center gap-2 px-4 pt-2 text-xs">
        <StateIcon look={COMMIT_LOOK} className="size-3.5" />
        <span className="min-w-0 truncate font-medium text-muted-foreground">{ref.repository}</span>
        <PageLink
          url={url}
          title={`Open on ${forge?.name ?? "its host"}`}
          className="inline-flex shrink-0 items-center gap-0.5 font-mono font-medium underline-offset-2 hover:underline"
        >
          {shortCommit(id)}
          <ExternalLinkIcon aria-hidden className="size-2.5" />
        </PageLink>
        <CopyButton text={id} label="Copy commit ID" size="icon-xs" />
        {ref.pull !== undefined && (
          <PullOf
            pull={{ accountId: ref.accountId, repository: ref.repository, kind: "pull", number: ref.pull }}
            open={open}
          />
        )}
      </div>
      <div className="min-w-0 shrink-0 border-b border-border/60 px-4 pt-1 pb-4">
        <h2 className="text-base font-semibold wrap-anywhere text-foreground">{title}</h2>
        <div className="mt-2 flex min-h-5 min-w-0 items-center gap-1.5 text-xs whitespace-nowrap text-muted-foreground">
          <PersonLabel person={author} />
          <span aria-hidden className="shrink-0 text-faint-foreground">
            ·
          </span>
          <span>
            committed <Ago at={at} />
          </span>
          <span className="ml-auto inline-flex shrink-0 items-center gap-1.5 tabular-nums">
            <FileDiffIcon aria-hidden className="size-3.5" />
            {isCut ? `${files.length}+ files` : Plural.count(files.length, "file")}
          </span>
          {added !== null && removed !== null && <DiffStat added={added} removed={removed} inline />}
        </div>
        {body !== "" && (
          <p className="mt-3 max-h-40 overflow-y-auto text-sm wrap-anywhere whitespace-pre-wrap text-foreground">
            {body}
          </p>
        )}
      </div>
      <ChangedFiles
        read={files}
        error={null}
        of={useChangesOfCommit(commit)}
        at={{ ...ref, commit: id }}
        isCut={isCut}
      />
    </div>
  );
}

function PullOf({ pull, open }: { readonly pull: ItemRef } & Pick<CommitTabProps, "open">) {
  const tabs = useTabs();
  const start = useStart();
  const { forge } = useForgeOf(pull);
  const { title, icon } = useItemLabel(pull);
  return (
    <Button
      {...OPENS}
      size="xs"
      variant="ghost-muted"
      className="ml-auto shrink-0"
      title={title}
      onClick={() => {
        start(tabs.open(open(pull)));
      }}
    >
      {icon}
      {shortNameOf(pull, forge)}
    </Button>
  );
}
