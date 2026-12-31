import { useViewSet } from "@loft/plugin/client/view";
import { useMessage } from "@loft/plugin/client/Message";
import { useStart } from "@loft/plugin/client/start";
import { Fold } from "@loft/ui/Fold";
import { Tip } from "@loft/ui/Tip";
import { Button } from "@loft/ui/button";
import * as Elapsed from "@loft/utils/Elapsed";
import { ExternalLinkIcon, RotateCcwIcon } from "lucide-react";

import { useCheckLog, useRerun } from "../client/coding.ts";
import { hasFailed } from "../contract/Forge.ts";
import type { Check, ItemRef } from "../contract/Forge.ts";
import { fixCheck } from "../client/fixes.ts";
import { CheckIcon, OF_FINGERS, PageLink } from "./presentation.tsx";
import { CheckLog } from "./CheckLog.tsx";
import { CHECK_WORDS } from "../client/words.ts";

interface CheckRowProps {
  /** The last commit, for who may have its checks run again. */
  readonly commit?: string | undefined;
  readonly of: ItemRef;
  /** What agents call the pull request. */
  readonly name: string;
  readonly check: Check;
}

export function CheckRow({ of, name, check, commit }: CheckRowProps) {
  const rerun = useRerun();
  const { quote } = useMessage();
  const start = useStart();
  const logs = useViewSet("logs");
  const isLogShown = logs.has(check.id);
  const log = useCheckLog({ ...of, check: check.id }, isLogShown);
  return (
    <li data-anchor={`check ${check.id}`}>
      <div className="flex min-h-9 items-center gap-2 px-3 py-1.5">
        <CheckIcon state={check.state} />
        <span className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-1.5">
          <Tip says={check.description ?? undefined}>
            <span className="min-w-0 font-medium wrap-anywhere">{check.name}</span>
          </Tip>
          <span className="text-muted-foreground tabular-nums">
            {CHECK_WORDS[check.state].toLowerCase()}
            {check.took !== null &&
              check.state !== "skipped" &&
              ` after ${Elapsed.bySecond(Math.round(check.took / 1000) * 1000)}`}
          </span>
        </span>
        {check.url !== null && (
          <PageLink
            url={check.url}
            title="Open its page"
            className="inline-flex size-6 shrink-0 max-md:size-10 items-center justify-center text-muted-foreground hover:text-foreground"
          >
            <ExternalLinkIcon className="size-3.5" />
          </PageLink>
        )}
        {check.hasLog && (
          <Button
            size="xs"
            variant="outline"
            className={OF_FINGERS}
            aria-label={`Output of ${check.name}`}
            aria-expanded={isLogShown}
            onClick={() => {
              logs.toggle(check.id);
            }}
          >
            Log
          </Button>
        )}
        {hasFailed(check) && check.canRunAgain === true && commit !== undefined && (
          <Button
            size="icon-xs"
            variant="ghost-muted"
            className="max-md:size-10"
            aria-label={`Run ${check.name} again`}
            title="Run again"
            isBusy={rerun.isPending}
            onClick={() => {
              rerun.mutate({ ref: of, check: check.id, commit }, { failed: `Couldn't run ${check.name} again` });
            }}
          >
            <RotateCcwIcon />
          </Button>
        )}
        {hasFailed(check) && (
          <Button
            size="xs"
            variant="outline"
            className={OF_FINGERS}
            aria-label={`Fix ${check.name}`}
            onClick={() => {
              start(quote(fixCheck(name, check)));
            }}
          >
            Fix
          </Button>
        )}
      </div>
      <Fold open={isLogShown}>
        <div className="mx-3 mb-2">
          {log.error === null && log.data !== undefined ? (
            <CheckLog raw={log.data} failed={hasFailed(check)} name={check.name} />
          ) : (
            <pre className="overflow-auto rounded-lg border bg-code px-3 py-2 font-mono text-xs select-text">
              {log.error?.message ?? "Loading…"}
            </pre>
          )}
        </div>
      </Fold>
    </li>
  );
}
