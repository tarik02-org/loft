import { readsLikeBash, shellAt, shellTitle } from "@loft/domain/CommandShell";
import { showHidden } from "@loft/domain/hiddenText";
import { FolderIcon, KeyRoundIcon, SquareTerminalIcon } from "lucide-react";
import { useContext } from "react";
import type { ComponentProps } from "react";

import { useCommandColors } from "#/appearance/commandColors.ts";
import { Button } from "@loft/ui/button";
import { TimelineContext } from "#/components/timeline/context.ts";
import { answerOf, givenTo, isGarbled } from "@loft/client/timeline/callTexts";
import type { Call } from "@loft/client/timeline/callTexts";
import { CollapsibleCommand } from "#/components/timeline/details/CollapsibleCommand.tsx";
import { Output } from "@loft/ui/Output";
import { isInWorkspace, textIn } from "@loft/client/timeline/toolCalls";

const LANGUAGES: Readonly<Record<string, string>> = {
  cmd: "bat",
  fish: "fish",
  powershell: "powershell",
  pwsh: "powershell",
};
const languageOf = (shell: string | undefined) =>
  readsLikeBash(shell) ? "shellscript" : (LANGUAGES[shellAt(shell ?? "")] ?? "text");

export function CommandDetails({ content }: { readonly content: Call }) {
  const { hasEnvironments, openFiles, openTerminal } = useContext(TimelineContext);
  const inProject = isInWorkspace(textIn(content.call, "at"), hasEnvironments);
  const shell = textIn(content.call, "shell");
  const code = showHidden((textIn(content.call, "command") ?? "").trim());
  const output = answerOf(content);
  const sgr = content.result === undefined ? content.sgr : content.result.sgr;
  const exitCode = content.result?.exitCode ?? 0;
  const given = givenTo(content);
  const isCleaned = content.result?.isCleaned === true;
  return (
    <div className="mt-1 overflow-hidden rounded-lg border border-border bg-code text-(length:--font-size-code,var(--text-xs)) select-text">
      <div className="flex items-baseline gap-2 bg-foreground/5 px-3 py-1.5">
        <span aria-hidden className="font-mono text-muted-foreground select-none">
          {shell === undefined ? "$" : `${shellTitle(shell)}>`}
        </span>
        <CollapsibleCommand of={content} code={code} language={languageOf(shell)} />
        {exitCode !== 0 && <span className="shrink-0 font-mono text-destructive">exit {exitCode}</span>}
        {(inProject || !isCleaned) && (
          <Button
            size="icon-micro"
            variant="ghost-muted"
            className="self-start"
            aria-label={inProject ? "Open the files" : "Open its terminal"}
            title={inProject ? "Open the files" : "Open its terminal"}
            onClick={() => {
              if (inProject) {
                openFiles();
              } else {
                openTerminal(content.call.callId);
              }
            }}
          >
            {inProject ? <FolderIcon /> : <SquareTerminalIcon />}
          </Button>
        )}
      </div>
      {given.length > 0 && (
        <p className="flex items-baseline gap-2 border-t border-border bg-foreground/5 px-3 py-1.5 text-muted-foreground">
          <KeyRoundIcon aria-hidden className="size-3 shrink-0 self-center" />
          <span className="min-w-0 wrap-anywhere">
            Given {given.map(([variable, credential]) => `${credential} as ${variable}`).join(", ")}
          </span>
        </p>
      )}
      <section
        aria-label="Output"
        className="border-t border-border px-3 py-1.5 font-mono wrap-anywhere whitespace-pre-wrap empty:hidden"
      >
        {output.trim() === "" ? (
          content.result !== undefined && !isCleaned && <div className="text-muted-foreground italic">No output.</div>
        ) : isGarbled(content) ? (
          <div className="text-muted-foreground italic">Not text.</div>
        ) : sgr === undefined ? (
          <Output text={output} of={content.call} />
        ) : (
          <CommandOutput of={content.call} text={output} sgr={sgr} />
        )}
      </section>
    </div>
  );
}

function CommandOutput({ sgr, ...props }: ComponentProps<typeof Output>) {
  const [colored] = useCommandColors();
  return <Output {...props} sgr={colored ? sgr : undefined} />;
}
