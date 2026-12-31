import { levelsOf } from "@loft/client/equipment/equipment";
import { useEnvironments, useMcpServers } from "@loft/client/queries/lists";
import { mcpStatusKey, useMcpStatus, useMcpStatuses, useRemoveMcpServer } from "@loft/client/queries/mcpServers";
import { placeOfServer, whereServer } from "@loft/client/settings/whereServer";
import { useEquipmentLists } from "@loft/client/queries/together";
import { OFF, WELL } from "@loft/domain/ConnectionStatus";
import type { ConnectionStatus } from "@loft/domain/ConnectionStatus";
import { MCP, refOf } from "@loft/domain/Equipment";
import type { McpAbout, McpProblem, McpServer, McpStatus } from "@loft/domain/McpServer";
import { showHidden } from "@loft/domain/hiddenText";
import { zonesInRow } from "@loft/domain/Zones";
import { useConnections } from "@loft/plugin/client/known";
import { ConnectedThings } from "@loft/plugin/kit/ConnectedThings";
import { useTurnedOff } from "@loft/plugin/kit/TurnedOff";
import type { ConnectionsKnownProps } from "@loft/plugin/web/Connections";
import { ConnectionDialog, ConnectionMark } from "@loft/ui/ConnectionStatus";
import { Button } from "@loft/ui/button";
import { DialogPresence } from "@loft/ui/dialogs";
import * as Plural from "@loft/utils/Plural";
import { useQueryClient } from "@tanstack/react-query";
import { LogInIcon, PencilIcon, RefreshCwIcon } from "lucide-react";
import { useState } from "react";

import { EquipmentLevel } from "#/components/equipment/EquipmentLevel.tsx";
import { Foldable } from "#/components/kit/Foldable.tsx";
import { ToolsOfSet } from "#/components/permissions/ToolsOfSet.tsx";
import { MCP_MARK } from "@loft/ui/mcpMark";
import type { Service } from "#/components/settings/connections/service.ts";
import { McpServerDialog } from "#/components/settings/connections/McpServerDialog.tsx";
import { McpSignInDialog } from "#/components/settings/connections/McpSignInDialog.tsx";

/** What links call this page. */
const PAGE = "mcp";

/** The MCP servers a person added, and how each does now. */
function McpServers() {
  const lists = { ...useEquipmentLists(), mcpServers: useMcpServers() };
  const { mcpServers, zones, equipment } = lists;
  const environments = useEnvironments();
  const remove = useRemoveMcpServer();
  const cache = useQueryClient();
  const [signingIn, setSigningIn] = useState<McpServer>();
  const [changing, setChanging] = useState<McpServer>();
  const isOnPage = useIsOnPage();
  const { isOff, entry } = useTurnedOff(PAGE);
  return (
    <>
      <ConnectedThings
        title="MCP servers"
        one="server"
        things={mcpServers}
        keyOf={({ name }) => name}
        nameOf={({ title }) => title}
        detail={({ name, title, at, zones: own }) =>
          [
            // Rules and agents go by it.
            ...(title === name ? [] : [name]),
            whereServer(at, environments),
            ...zonesInRow(own, zones),
            ...equipment
              .filter(({ ref }) => ref === refOf(MCP, name))
              .flatMap((instance) => levelsOf(lists, instance).elsewhere),
          ].join(" · ")
        }
        wordsOf={({ name }) => refOf(MCP, name)}
        state={({ name }) =>
          isOff(name) ? (
            <ConnectionMark state={OFF.state} />
          ) : (
            <>
              <Standing name={name} />
              <EquipmentLevel page={PAGE} row={name} />
            </>
          )
        }
        entries={(server) => [
          {
            label: "Change…",
            icon: PencilIcon,
            onSelect: () => {
              setChanging(server);
            },
          },
          isOnPage(server) && {
            label: "Sign in…",
            icon: LogInIcon,
            detail: "Or with another account",
            onSelect: () => {
              setSigningIn(server);
            },
          },
          !isOff(server.name) && {
            label: "Check again",
            icon: RefreshCwIcon,
            onSelect: () => {
              void cache.invalidateQueries({ queryKey: mcpStatusKey(server.name) });
            },
          },
          entry(server.name),
        ]}
        warning={({ signIn: { _tag } }) =>
          `Threads lose its tools${_tag === "OAuth" ? ", and Loft is signed out" : ""}. Its settings are deleted.`
        }
        opens={() => "look"}
        dialog={(server, onClose) =>
          server === undefined ? (
            <></>
          ) : (
            <OpenServer
              server={server}
              onSignIn={() => {
                onClose();
                setSigningIn(server);
              }}
              onClose={onClose}
            />
          )
        }
        onRemove={({ name }) => remove.mutateAsync(name)}
      />
      <DialogPresence>
        {changing === undefined ? undefined : (
          <McpServerDialog
            server={changing}
            onClose={() => {
              setChanging(undefined);
            }}
          />
        )}
      </DialogPresence>
      <DialogPresence>
        {signingIn === undefined ? undefined : (
          <McpSignInDialog
            server={signingIn}
            onClose={() => {
              setSigningIn(undefined);
            }}
          />
        )}
      </DialogPresence>
    </>
  );
}

const PROBLEMS: Readonly<Record<McpProblem["kind"], string>> = {
  SignIn: "Sign-in needed",
  Scope: "Needs more access",
  Forbidden: "Access denied",
  Private: "In a private network",
  Unreachable: "Not responding",
  Broken: "Not working",
  Name: "Name taken",
};

/** It is up to the person what they sign in to and let Loft do; that nobody answers is not. */
const FOR_NOBODY: ReadonlySet<McpProblem["kind"]> = new Set(["Unreachable", "Broken"]);

interface Asked {
  readonly data?: McpStatus | undefined;
  readonly dataUpdatedAt?: number;
  readonly error?: Error | null;
}

/** What it said when it was asked last, which it is whenever somebody looks. */
function statusOf({ data, dataUpdatedAt = 0, error = null }: Asked): ConnectionStatus {
  const { problem = null, about = null } = data ?? {};
  const name = about === null ? "" : showHidden(`${about.title} ${about.version}`.trim());
  return {
    state:
      error !== null
        ? { _tag: "Broken", says: "Unknown", why: error.message, needsPerson: false }
        : problem !== null
          ? {
              _tag: "Broken",
              says: PROBLEMS[problem.kind],
              why: showHidden(problem.text),
              needsPerson: !FOR_NOBODY.has(problem.kind),
            }
          : WELL,
    facts: [
      ...(name === "" ? [] : [{ name: "Server", value: { _tag: "Text", text: name, since: null } } as const]),
      ...(data === undefined || problem?.kind === "Unreachable"
        ? []
        : [{ name: "Last answer", value: { _tag: "Time", at: dataUpdatedAt, what: null, until: null } } as const]),
    ],
  };
}

const Standing = ({ name }: Pick<McpServer, "name">) => (
  <ConnectionMark state={statusOf(useMcpStatus(name, true)).state} />
);

/** Whether a person signed in to it on a page, or in to the service whose account it takes. */
function useIsOnPage() {
  const { connections } = useConnections();
  return ({ signIn }: McpServer): boolean =>
    signIn._tag === "OAuth" || (signIn._tag === "Credential" && connections.some(({ ref }) => ref === signIn.ref));
}

interface OpenServerProps {
  readonly server: McpServer;
  readonly onSignIn: () => void;
  readonly onClose: () => void;
}

/** How a server does, and what it has. */
function OpenServer({ server, onSignIn, onClose }: OpenServerProps) {
  const { isOff, statusOf: orOff } = useTurnedOff(PAGE);
  const asked = useMcpStatus(server.name, !isOff(server.name));
  const isOnPage = useIsOnPage();
  const environments = useEnvironments();
  const { problem = null, about = null } = asked.data ?? {};
  const canSignIn =
    !isOff(server.name) &&
    server.at._tag !== "Command" &&
    (server.signIn._tag === "None" || isOnPage(server)) &&
    (problem?.kind === "SignIn" || problem?.kind === "Scope");
  return (
    <ConnectionDialog
      title={server.title}
      detail={[...(server.title === server.name ? [] : [server.name]), whereServer(server.at, environments)].join(
        " · ",
      )}
      status={orOff(server.name, statusOf(asked))}
      actions={
        canSignIn && (
          <Button onClick={onSignIn}>
            {problem.kind === "Scope" || (server.signIn._tag === "OAuth" && server.signIn.ref !== null)
              ? "Sign in again"
              : "Sign in"}
          </Button>
        )
      }
      onClose={onClose}
    >
      {about !== null && <About server={server.name} about={about} />}
    </ConnectionDialog>
  );
}

interface AboutProps {
  readonly server: McpServer["name"];
  readonly about: McpAbout;
}

function About({ server, about: { tools, leftOut, instructions } }: AboutProps) {
  return (
    <div className="grid gap-3 text-xs">
      <ToolsOfSet set={server} by="server" tools={tools} />
      {leftOut.length > 0 && (
        <p className="wrap-anywhere text-muted-foreground">
          Agents don't get {leftOut.map((name) => `“${showHidden(name)}”`).join(", ")}: the name has hidden characters
          or is there twice, or the tool is too large.
        </p>
      )}
      {instructions !== "" && (
        <figure className="grid gap-1">
          <figcaption className="text-muted-foreground">What it tells agents</figcaption>
          <blockquote className="rounded-lg bg-muted/60 px-3 py-2">
            <Foldable className="wrap-anywhere whitespace-pre-wrap" folded="4lh">
              {showHidden(instructions)}
            </Foldable>
          </blockquote>
        </figure>
      )}
    </div>
  );
}

const toolsOf = (about: McpAbout | null | undefined): ReadonlyArray<string> =>
  about === null || about === undefined ? [] : [Plural.count(about.tools.length, "tool")];

function McpServersKnown({ isLookedAt, children }: ConnectionsKnownProps) {
  const servers = useMcpServers();
  const environments = useEnvironments();
  const { isOff } = useTurnedOff(PAGE);
  const statuses = useMcpStatuses(
    servers.map(({ name }) => name),
    (name) => isLookedAt && !isOff(name),
  );
  return children({
    connected: servers.map(({ name, title, at, zones: inZones }, index) => {
      const asked: Asked = statuses[index] ?? {};
      return {
        key: name,
        title,
        inZones,
        detail: [placeOfServer(at, environments), ...toolsOf(asked.data?.about)].join(" · "),
        state: statusOf(asked).state,
        words: `${refOf(MCP, name)} ${whereServer(at, environments)}`,
      };
    }),
    offered: OFFERED,
  });
}
const OFFERED = [{ key: "server", title: "MCP server", icon: MCP_MARK }];

export const mcpService: Service = {
  name: PAGE,
  title: "MCP servers",
  icon: MCP_MARK,
  words: "tools model context protocol integrations connectors",
  for: "mcp",
  Known: McpServersKnown,
  Add: ({ onClose }) => <McpServerDialog onClose={onClose} />,
  body: McpServers,
};
