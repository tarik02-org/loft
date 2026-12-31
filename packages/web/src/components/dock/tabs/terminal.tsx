import { BotIcon, SquareTerminalIcon } from "lucide-react";
import { lazy } from "react";

import { useShells } from "@loft/client/queries/terminals";
import { mentionOfTerminal } from "@loft/client/message/mentionable";
import { AsleepNotice } from "#/components/environments/EnvironmentState.tsx";
import { useProject } from "#/components/dock/DockContext.tsx";
import type { DockTab, PanelProps, TabProps } from "#/components/dock/DockTab.ts";
import { OwnTab } from "#/components/dock/OwnTab.tsx";
import { PanelBody } from "#/components/dock/PanelBody.tsx";
import { useMentionTab } from "#/components/dock/tabMenu.ts";
import { decodeTerminalTab } from "@loft/client/tabs/tabParams";

// The terminal is large, and most visits open no terminal.
const TerminalView = lazy(() =>
  import("#/components/dock/TerminalView.tsx").then((module) => ({ default: module.TerminalView })),
);

function TerminalPanel(props: PanelProps) {
  const tab = decodeTerminalTab(props.params);
  const shells = useShells(useProject().id);
  const environmentId = shells?.find(({ id }) => id === tab.terminalId)?.environmentId;
  const mention = useMentionTab(props);
  return (
    <PanelBody {...props}>
      <div className="flex size-full flex-col bg-(--terminal-background) px-3 pt-1 pb-2">
        {environmentId !== undefined && <AsleepNotice environmentId={environmentId} className="shrink-0 py-1.5" />}
        <TerminalView terminalId={tab.terminalId} onMention={() => mention()?.()} />
      </div>
    </PanelBody>
  );
}

function TerminalTab(props: TabProps) {
  const { title, shell } = decodeTerminalTab(props.params);
  return (
    <OwnTab
      {...props}
      title={title}
      icon={shell ? <SquareTerminalIcon /> : <BotIcon />}
      {...(shell ? { closing: "End and close" } : {})}
    />
  );
}

export const TERMINAL: DockTab = {
  Panel: TerminalPanel,
  goesOn: false,
  Tab: TerminalTab,
  mention: (params, { shells }) => {
    const { terminalId, title } = decodeTerminalTab(params);
    return mentionOfTerminal({ id: terminalId, title }, shells);
  },
};
