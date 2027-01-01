import { useStart } from "@loft/plugin/client/start";
import type { TabAddress } from "@loft/plugin/client/Tab";
import type { ChoicesProps } from "@loft/plugin/web/Choice";
import { Connections } from "@loft/plugin/web/Connections";
import { Tabs, useTabs } from "@loft/plugin/client/Tabs";
import { Looks } from "@loft/plugin/web/Looks";
import { makeTab, TabKinds } from "@loft/plugin/web/Tab";
import type { Icon, TabLabel } from "@loft/plugin/web/Tab";
import * as WebPlugin from "@loft/plugin/web/WebPlugin";
import { dialogLater } from "@loft/ui/dialogs";
import { later } from "@loft/ui/later";
import * as PosixPath from "@loft/utils/PosixPath";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { FileIcon, FolderIcon, ServerIcon, SquareTerminalIcon } from "lucide-react";
import type { ReactNode } from "react";

import { HostId } from "../Host.ts";
import { Client, useHost, useHosts, within } from "../client/hosts.ts";
import { sshClient } from "../client/plugin.ts";
import { FILE_TAB, FILES_TAB, TERMINAL_TAB } from "../client/tabs.ts";
import { HostsKnown } from "./HostsKnown.tsx";

const Hosts = later(() => import("./Hosts.tsx").then((file) => file.Hosts));
const AddHost = dialogLater(() => import("./Hosts.tsx").then((file) => file.AddHost));
const TrustHostDialog = dialogLater(() => import("./TrustHost.tsx").then((file) => file.TrustHostDialog));
const HostTerminal = later(() => import("./HostTerminal.tsx").then((file) => file.HostTerminal));
const HostFile = later(() => import("./HostFile.tsx").then((file) => file.HostFile));
const HostFiles = later(() => import("./HostFiles.tsx").then((file) => file.HostFiles));

interface HostLabelProps {
  readonly hostId: HostId;
  readonly icon: Icon;
  readonly children: (label: TabLabel) => ReactNode;
}

function HostLabel({ hostId, icon: Sign, children }: HostLabelProps) {
  const host = useHost(hostId);
  return children({ title: host?.name ?? "Host", icon: <Sign className="size-3.5 shrink-0" /> });
}

/** Opens other tabs from one, in a project or on a page of its own. */
function Opening({ children }: { readonly children: (open: (address: TabAddress) => void) => ReactNode }) {
  const { open } = useTabs();
  const start = useStart();
  return children((address) => {
    start(open(address));
  });
}

const anotherShell = (hostId: HostId) => TERMINAL_TAB.at({ hostId, shell: crypto.randomUUID() });

function HostChoices({ children }: ChoicesProps) {
  const hosts = useHosts();
  return children(
    hosts.map((host) => ({
      id: host.id,
      title: host.name,
      detail: host.address,
      words: `${host.about} ${host.group ?? ""}`,
      group: host.group ?? "Hosts",
      run: Effect.flatMap(Tabs, (tabs) => Effect.suspend(() => tabs.open(anotherShell(host.id)))),
    })),
  );
}

/** Hosts in the app: the inventory in the settings, and their terminals and files in tabs. */
export const sshWebPlugin = WebPlugin.drawn(sshClient, {
  layer: Layer.unwrap(
    Effect.map(Client, (client) => {
      const inSsh = within(client);
      const terminal = ({
        hostId,
        shell = null,
        folder,
      }: {
        readonly hostId: HostId;
        readonly shell?: string | null;
        readonly folder?: string;
      }) =>
        inSsh(
          <Opening>
            {(open) => <HostTerminal key={shell ?? hostId} hostId={hostId} tab={shell} folder={folder} onOpen={open} />}
          </Opening>,
        );
      const files = ({ hostId }: { readonly hostId: HostId }, shown: boolean) =>
        inSsh(<Opening>{(open) => <HostFiles hostId={hostId} shown={shown} onOpen={open} />}</Opening>);
      const file = ({ hostId, path }: { readonly hostId: HostId; readonly path: string }, shown: boolean) =>
        inSsh(<HostFile key={path} hostId={hostId} path={path} shown={shown} />);
      return Layer.mergeAll(
        Looks.add({
          of: "equipment",
          // One for the host, wherever it is spoken of, and none for each press.
          tab: (row) => TERMINAL_TAB.at({ hostId: HostId.make(row) }),
          Trust: ({ row, onClose }) => inSsh(<TrustHostDialog hostId={HostId.make(row)} onClose={onClose} />),
        }),
        Connections.add({
          title: "SSH",
          icon: ServerIcon,
          words: "hosts servers terminal jump bastion",
          for: "hosts",
          Known: (props) => inSsh(<HostsKnown {...props} />),
          Add: (props) => inSsh(<AddHost {...props} />),
          body: () => inSsh(<Hosts />),
        }),
        TabKinds.add(
          makeTab(TERMINAL_TAB, {
            kindLabel: { title: "Terminals of hosts", icon: SquareTerminalIcon },
            render: ({ params }) => terminal(params),
            page: ({ params }) => terminal(params),
            entry: {
              title: "SSH",
              icon: ServerIcon,
              Choices: (props) => inSsh(<HostChoices {...props} />),
            },
            onClose: ({ shell }) => {
              if (shell !== undefined) {
                Effect.runFork(Effect.catchTag(client.closeShell({ tab: shell }), "ServerAway", () => Effect.void));
              }
            },
            Label: ({ params, children }) =>
              inSsh(
                <HostLabel hostId={params.hostId} icon={SquareTerminalIcon}>
                  {children}
                </HostLabel>,
              ),
          }),
          makeTab(FILES_TAB, {
            kindLabel: { title: "Files of hosts", icon: FolderIcon },
            render: ({ params, shown }) => files(params, shown),
            page: ({ params }) => files(params, true),
            Label: ({ params, children }) =>
              inSsh(
                <HostLabel hostId={params.hostId} icon={FolderIcon}>
                  {children}
                </HostLabel>,
              ),
          }),
          makeTab(FILE_TAB, {
            render: ({ params, shown }) => file(params, shown),
            page: ({ params }) => file(params, true),
            Label: ({ params, children }) =>
              children({ title: PosixPath.name(params.path), icon: <FileIcon className="size-3.5 shrink-0" /> }),
          }),
        ),
      );
    }),
  ),
});

export default sshWebPlugin;
