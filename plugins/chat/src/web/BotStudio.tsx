import { useBringThreads, useLevels, useProjects, useThreads } from "@loft/plugin/client/known";
import { useTurnedOff } from "@loft/plugin/kit/TurnedOff";
import { Button } from "@loft/ui/button";
import { ConnectionMark, ConnectionStatus } from "@loft/ui/ConnectionStatus";
import { MenuButton } from "@loft/ui/ContextMenu";
import { DialogPresence } from "@loft/ui/dialogs";
import { Empty, Failed, Note } from "@loft/ui/notes";
import { ListFilter } from "@loft/ui/settingsLayout";
import { SettingsOutline } from "@loft/ui/SettingsOutline";
import { cn } from "@loft/ui/utils";
import * as SearchWords from "@loft/utils/SearchWords";
import { EllipsisIcon, LinkIcon, UserRoundXIcon } from "lucide-react";
import { useId, useState } from "react";
import type { ReactNode } from "react";

import { useRules, useUnlinkAccount } from "../client/chat.ts";
import type { Names } from "../client/ruleWords.ts";
import { aboutName } from "../client/ruleWords.ts";
import type { ShownConnection } from "../contract/Chat.ts";
import type { ChatAction } from "../contract/ChatServices.ts";
import type { About } from "../rules.ts";
import { LINK, useConnectionsOf, useDetailOf } from "./ChatsKnown.tsx";
import type { OfServiceProps } from "./ChatsKnown.tsx";
import { LinkAccount } from "./LinkAccount.tsx";
import { NewGroups } from "./NewGroups.tsx";
import { ALWAYS_THERE, EVERY, keyOf, Outcome, RuleCard } from "./ruleEditor.tsx";

export function BotStudio({ service, look, itemKey }: OfServiceProps & { readonly itemKey: string }) {
  const { connections, error } = useConnectionsOf(service);
  const connection = connections?.find(({ id }) => id === itemKey);
  if (connection === undefined) {
    return error !== null ? (
      <Failed error={error} />
    ) : connections === undefined ? (
      <SettingsOutline />
    ) : (
      <Empty>This bot is no longer connected.</Empty>
    );
  }
  return <Bot key={connection.id} service={service} look={look} connection={connection} />;
}

function Bot({ service, look, connection }: OfServiceProps & { readonly connection: ShownConnection }) {
  const { id, name, owner, newGroups } = connection;
  const { Trouble, Zone, icon: Icon } = look;
  const detailOf = useDetailOf();
  const { isOff, statusOf, entry } = useTurnedOff(service);
  const off = isOff(id);
  const status = statusOf(id, connection.status);
  const [isLinking, setIsLinking] = useState(false);
  const [Action, setAction] = useState<ChatAction["Dialog"]>();
  const unlink = useUnlinkAccount();
  const actions = look.actions.map(({ label, icon, destructive = false, Dialog }) => ({
    label,
    icon,
    destructive,
    onSelect: () => {
      setAction(() => Dialog);
    },
  }));
  const setup = (
    <div className="grid gap-4 text-sm">
      <ConnectionStatus status={status} />
      {!off && Trouble !== undefined && <Trouble connectionId={id} />}
      {Zone !== undefined && <Zone connectionId={id} />}
    </div>
  );
  return (
    <div className="@container flex min-w-0 flex-col gap-4">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <Icon className="size-4 shrink-0" />
        <span className="min-w-0 flex-1 truncate">{[look.name, ...detailOf(connection)].join(" · ")}</span>
        <ConnectionMark state={status.state} />
        <MenuButton
          entries={[
            ...actions.filter(({ destructive }) => !destructive),
            owner !== null &&
              !off && {
                label: "Link another account…",
                icon: LinkIcon,
                onSelect: () => {
                  setIsLinking(true);
                },
              },
            owner !== null && {
              label: "Unlink your account",
              icon: UserRoundXIcon,
              destructive: true,
              onSelect: () => {
                unlink.mutate(id, { failed: "Couldn't unlink your account" });
              },
            },
            entry(id),
            ...actions.filter(({ destructive }) => destructive),
          ]}
          render={<Button size="icon-xs" variant="outline" aria-label={`More for ${name}`} />}
        >
          <EllipsisIcon />
        </MenuButton>
      </div>
      {owner === null ? (
        <>
          {!off && (
            <Note tone="warning" isFramed>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span>Link your account before the bot can answer.</span>
                <Button
                  size="xs"
                  onClick={() => {
                    setIsLinking(true);
                  }}
                >
                  {LINK}
                </Button>
              </div>
            </Note>
          )}
          {setup}
        </>
      ) : (
        <>
          {newGroups.length > 0 && <NewGroups connection={connection} />}
          <RulesForBot connection={connection} setup={setup} />
        </>
      )}
      <DialogPresence>
        {isLinking ? (
          <LinkAccount
            connection={connection}
            onClose={() => {
              setIsLinking(false);
            }}
          />
        ) : undefined}
      </DialogPresence>
      <DialogPresence>
        {Action === undefined ? undefined : (
          <Action
            connectionId={id}
            onClose={() => {
              setAction(undefined);
            }}
          />
        )}
      </DialogPresence>
    </div>
  );
}

const TABS = ["Chats & channels", "People & access", "Defaults & setup"] as const;

function RulesForBot({
  connection: { id, name, hasGroups, zoneId, newGroups, owner },
  setup,
}: {
  readonly connection: ShownConnection;
  readonly setup: ReactNode;
}) {
  const { data, error } = useRules(id);
  const [tab, setTab] = useState(0);
  const panel = useId();
  const [query, setQuery] = useState("");
  const projects = useProjects();
  const threads = useThreads();
  const names: Names = {
    levels: useLevels(),
    project: (project) => projects.find((one) => one.id === project)?.name ?? "Deleted project",
    thread: (thread) => threads.find((one) => one.id === thread)?.title ?? "gone",
  };
  useBringThreads((data?.threads ?? []).map(({ threadId }) => threadId));
  const isAsked = useBringThreads(
    (data?.rules ?? []).flatMap(({ says: { goesTo, writesFirst } }) =>
      [goesTo, writesFirst].map((one) =>
        typeof one === "object" && one?._tag === "Thread" ? one.threadId : undefined,
      ),
    ),
  );
  const { rules = [], known = [] } = data ?? {};
  const named = new Map(known.map(({ about, name: title }) => [keyOf(about), title]));
  const nameOf = (about: About) => named.get(keyOf(about));
  const titleOf = (about: About) => aboutName(about, nameOf);
  // The server sends the most recently changed rule first. Keep each card where it was while editing.
  const ruled = rules.map(({ about }) => about);
  const [first, setFirst] = useState<ReadonlySet<string>>();
  if (first === undefined && data !== undefined) {
    setFirst(new Set(ruled.map(keyOf)));
  }
  const ordered = [
    ...ALWAYS_THERE,
    ...ruled.filter((about) => first?.has(keyOf(about))).toSorted((a, b) => keyOf(a).localeCompare(keyOf(b))),
    ...known.map(({ about }) => about),
    ...ruled,
  ];
  // Pending groups have a single way to answer, and no messages to preview yet.
  const pending = new Set(newGroups.map(({ place }) => place));
  const abouts = [...new Map(ordered.map((about) => [keyOf(about), about])).values()].filter(
    (about) => about._tag !== "Place" || !pending.has(about.place),
  );
  const places = abouts.filter(({ _tag }) => _tag === "Direct" || _tag === "Place");
  const people = abouts.filter(({ _tag }) => _tag === "Kind" || _tag === "Person");
  const all = tab === 0 ? places : tab === 1 ? people : [EVERY];
  const words = SearchWords.of(query);
  const shown = all.filter((about) => SearchWords.areIn(titleOf(about), words));
  return (
    <>
      <div role="tablist" aria-label={`${name} settings`} className="flex gap-1 overflow-x-auto border-b border-border">
        {TABS.map((label, index) => {
          const count = index === 0 ? places.length : index === 1 ? people.length : undefined;
          return (
            <button
              key={label}
              type="button"
              role="tab"
              aria-selected={tab === index}
              aria-controls={panel}
              id={`${panel}-${index}`}
              tabIndex={tab === index ? 0 : -1}
              className={cn(
                "flex cursor-pointer items-center justify-center gap-1.5 border-b-2 @max-md:flex-1 @max-md:px-1 px-2 py-2 text-sm font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
                tab === index
                  ? "border-primary text-foreground"
                  : "border-transparent text-muted-foreground hover:text-foreground",
              )}
              onKeyDown={(event) => {
                const next = event.key === "ArrowRight" ? index + 1 : event.key === "ArrowLeft" ? index - 1 : undefined;
                if (next !== undefined) {
                  event.preventDefault();
                  const button = event.currentTarget.parentElement?.children[(next + TABS.length) % TABS.length];
                  if (button instanceof HTMLButtonElement) {
                    button.focus();
                    button.click();
                  }
                }
              }}
              onClick={() => {
                setTab(index);
                setQuery("");
              }}
            >
              {label}
              {count !== undefined && data !== undefined && (
                <span
                  aria-hidden
                  className="rounded-sm bg-muted px-1.5 text-xs font-normal text-muted-foreground tabular-nums @max-md:hidden"
                >
                  {count}
                </span>
              )}
            </button>
          );
        })}
      </div>
      <div role="tabpanel" id={panel} aria-labelledby={`${panel}-${tab}`} className="grid min-w-0 grid-cols-1 gap-4">
        {tab === 2 && setup}
        <Failed error={error} />
        {data === undefined || isAsked ? (
          error === null && <SettingsOutline />
        ) : (
          <>
            {tab !== 2 && (
              <ListFilter label={tab === 0 ? "Find a chat" : "Find a person"} value={query} onChange={setQuery} />
            )}
            {tab === 1 && (
              <p className="text-sm text-muted-foreground">
                For other people, the stricter permission level of the person and the chat applies.
              </p>
            )}
            {shown.length === 0 && <Empty>No results</Empty>}
            {shown.map((about) => (
              <RuleCard
                key={keyOf(about)}
                title={titleOf(about)}
                about={about}
                connectionId={id}
                hasGroups={hasGroups}
                zoneId={zoneId}
                rules={rules}
                names={names}
                used={data.threads}
              />
            ))}
          </>
        )}
      </div>
      {data !== undefined && !isAsked && (
        <Outcome
          abouts={abouts}
          known={known}
          rules={rules}
          nameOf={nameOf}
          names={names}
          hasGroups={hasGroups}
          owner={owner}
        />
      )}
    </>
  );
}
