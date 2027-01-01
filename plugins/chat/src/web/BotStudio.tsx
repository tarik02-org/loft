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
import { ArrowLeftIcon, ChevronRightIcon, PlusIcon, EllipsisIcon, LinkIcon, UserRoundXIcon } from "lucide-react";
import { useId, useRef, useState } from "react";
import type { ReactNode } from "react";

import { useRules, useSaveRule, useUnlinkAccount } from "../client/chat.ts";
import type { Names } from "../client/ruleWords.ts";
import { aboutName, saysInWords, settledInWords } from "../client/ruleWords.ts";
import type { ShownConnection } from "../contract/Chat.ts";
import type { ChatAction } from "../contract/ChatServices.ts";
import { settle, keyOf, type About } from "../rules.ts";
import { LINK, useConnectionsOf, useDetailOf } from "./ChatsKnown.tsx";
import type { OfServiceProps } from "./ChatsKnown.tsx";
import { LinkAccount } from "./LinkAccount.tsx";
import { NewGroups } from "./NewGroups.tsx";
import { ALWAYS_THERE, EVERY, saidOf, Outcome, RuleCard, writingOf } from "./ruleEditor.tsx";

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
  const start = useRef<HTMLDivElement>(null);
  const save = useSaveRule(id);
  const focusStart = () => {
    start.current?.focus({ preventScroll: true });
    start.current?.scrollIntoView({ block: "start" });
  };
  const [query, setQuery] = useState("");
  const [mode, setMode] = useState<"rules" | "add" | "all">("rules");
  const [page, setPage] = useState(0);
  const [editing, setEditing] = useState<About>();
  const showRules = (focus = true) => {
    save.reset();
    if (focus) {
      focusStart();
    }
    setEditing(undefined);
    setMode("rules");
    setQuery("");
    setPage(0);
  };
  const back = (
    <Button
      disabled={save.isPending}
      className="justify-self-start"
      variant="ghost"
      size="sm"
      onClick={() => {
        showRules();
      }}
    >
      <ArrowLeftIcon />
      Back to rules
    </Button>
  );

  const projects = useProjects();
  const threads = useThreads();
  const names: Names = {
    levels: useLevels(),
    project: (project) => projects.find((one) => one.id === project)?.name ?? "Deleted project",
    thread: (thread) => threads.find((one) => one.id === thread)?.title ?? "gone",
  };
  useBringThreads(editing === undefined && tab !== 2 ? [] : (data?.threads ?? []).map(({ threadId }) => threadId));
  const { rules = [], known = [] } = data ?? {};
  const named = new Map(known.map((one) => [keyOf(one.about), one]));
  const nameOf = (about: About) => named.get(keyOf(about))?.name;
  const titleOf = (about: About) => aboutName(about, nameOf);
  const pending = new Set(newGroups.map(({ place }) => place));
  const available = (about: About) => about._tag !== "Place" || !pending.has(about.place);
  const stored = new Map(
    rules.filter(({ says }) => Object.keys(says).length > 0).map((rule) => [keyOf(rule.about), rule]),
  );
  const directory = known.map(({ about }) => about).filter(available);
  const abouts = [
    ...new Map(
      [...ALWAYS_THERE, ...directory, ...rules.map(({ about }) => about).filter(available)].map((about) => [
        keyOf(about),
        about,
      ]),
    ).values(),
  ];
  const defaults = abouts.filter(({ _tag }) => (tab === 0 ? _tag === "Direct" : _tag === "Kind"));
  const subject = tab === 0 ? "Place" : "Person";
  const entries = directory.filter(({ _tag }) => _tag === subject);
  const exceptions = abouts.filter((about) => about._tag === subject && stored.has(keyOf(about)));
  const candidates = entries.filter((about) => !stored.has(keyOf(about)));
  const words = SearchWords.of(query);
  const items = (mode === "rules" ? exceptions : mode === "add" ? candidates : entries).filter((about) =>
    SearchWords.areIn(titleOf(about), words),
  );
  const size = 20;
  const pages = Math.ceil(items.length / size);
  const current = Math.max(0, Math.min(page, pages - 1));
  const selected = tab === 2 ? EVERY : editing !== undefined && available(editing) ? editing : undefined;
  const browse = tab === 0 ? "All known chats" : "All known people";
  const visible = items.slice(current * size, (current + 1) * size);
  const shown = new Set([...defaults, ...visible].map(keyOf));
  const isAsked = useBringThreads(
    rules
      .filter(({ about }) => selected !== undefined || shown.has(keyOf(about)))
      .flatMap(({ says: { goesTo, writesFirst } }) =>
        [goesTo, writesFirst].map((one) =>
          typeof one === "object" && one?._tag === "Thread" ? one.threadId : undefined,
        ),
      ),
  );
  const rows = (list: ReadonlyArray<About>) => (
    <div className="divide-y divide-border/60 rounded-xl border border-border/60 bg-card empty:hidden">
      {list.map((about) => {
        const key = keyOf(about);
        const says =
          about._tag === "Kind" || about._tag === "Direct"
            ? saidOf(rules, about, hasGroups)
            : (stored.get(key)?.says ?? {});
        const kind = about._tag === "Person" && about.userId !== owner?.userId ? named.get(key)?.kind : "member";
        const person = about._tag === "Kind" || about._tag === "Person";
        const result =
          kind === null || kind === undefined
            ? undefined
            : settle(rules, writingOf(person ? about : undefined, kind, person ? undefined : about, hasGroups, owner));
        const access =
          result === undefined
            ? "Unknown level"
            : `${person ? "Direct chats" : "Members"}: ${settledInWords(result, "may", names)}${keyOf(result.may.from) === key ? "" : ` · ${titleOf(result.may.from)}`}`;
        const summary = isAsked ? undefined : saysInWords(says, names);
        return (
          <button
            type="button"
            key={key}
            className="flex w-full cursor-pointer items-center gap-3 px-3 py-2.5 text-left text-sm hover:bg-muted"
            onClick={() => {
              focusStart();
              setEditing(about);
            }}
          >
            <span className="flex min-w-0 flex-1 flex-wrap items-baseline justify-between gap-x-3">
              <span className="font-medium wrap-anywhere">{titleOf(about)}</span>
              <span className="min-w-0 text-xs wrap-anywhere text-muted-foreground">{access}</span>
              {summary &&
                (says.may === undefined || Object.keys(says).length > 1 || result?.may.value !== says.may) && (
                  <span className="basis-full truncate text-xs text-muted-foreground">Rule: {summary}</span>
                )}
            </span>
            <ChevronRightIcon className="size-4 shrink-0 text-muted-foreground" />
          </button>
        );
      })}
    </div>
  );

  return (
    <>
      <div role="tablist" aria-label={`${name} settings`} className="flex gap-1 overflow-x-auto border-b border-border">
        {TABS.map((label, index) => {
          return (
            <button
              key={label}
              type="button"
              role="tab"
              disabled={save.isPending}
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
                showRules(false);
              }}
            >
              {label}
            </button>
          );
        })}
      </div>
      <div
        role="tabpanel"
        tabIndex={-1}
        ref={start}
        id={panel}
        aria-labelledby={`${panel}-${tab}`}
        className="grid min-w-0 grid-cols-1 gap-4 outline-none"
      >
        {tab === 2 && setup}
        <Failed error={error} />
        {data === undefined || (selected !== undefined && isAsked) ? (
          error === null && <SettingsOutline />
        ) : selected !== undefined ? (
          <>
            {tab !== 2 && back}
            <RuleCard
              key={keyOf(selected)}
              title={titleOf(selected)}
              about={selected}
              save={save}
              hasGroups={hasGroups}
              zoneId={zoneId}
              rules={rules}
              names={names}
              used={data.threads}
            />
            <Outcome
              key={`preview ${keyOf(selected)}`}
              selected={selected}
              abouts={abouts}
              known={known}
              rules={rules}
              nameOf={nameOf}
              names={names}
              hasGroups={hasGroups}
              owner={owner}
            />
          </>
        ) : (
          <>
            {mode === "rules" ? (
              <>
                <div className="grid gap-2 text-sm">
                  <h3 className="font-medium">Default rules</h3>
                  {rows(defaults)}
                </div>
                <div className="flex items-center justify-between gap-2 text-sm">
                  <h3 className="font-medium">Exceptions ({exceptions.length})</h3>
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={candidates.length === 0}
                    onClick={() => {
                      showRules();
                      setMode("add");
                    }}
                  >
                    <PlusIcon />
                    Add rule
                  </Button>
                </div>
              </>
            ) : (
              <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
                {back}
                <h3 className="font-medium">{mode === "add" ? "Add rule" : browse}</h3>
              </div>
            )}
            {(mode !== "rules" || exceptions.length > size || query.length > 0) && (
              <ListFilter
                label={tab === 0 ? "Find a chat" : "Find a person"}
                value={query}
                onChange={(value) => {
                  setQuery(value);
                  setPage(0);
                }}
              />
            )}
            {items.length === 0 && (mode !== "rules" || query.length > 0) && <Empty>No results</Empty>}
            {rows(visible)}
            {pages > 1 && (
              <div className="flex items-center justify-between gap-2 text-sm">
                <Button
                  size="sm"
                  variant="outline"
                  disabled={current === 0}
                  onClick={() => {
                    focusStart();
                    setPage(current - 1);
                  }}
                >
                  Previous
                </Button>
                {current + 1} of {pages}
                <Button
                  size="sm"
                  variant="outline"
                  disabled={current + 1 === pages}
                  onClick={() => {
                    focusStart();
                    setPage(current + 1);
                  }}
                >
                  Next
                </Button>
              </div>
            )}
            {mode === "rules" && (
              <Button
                variant="outline"
                className="justify-between"
                onClick={() => {
                  showRules();
                  setMode("all");
                }}
              >
                {browse} ({entries.length})<ChevronRightIcon />
              </Button>
            )}
          </>
        )}
      </div>
    </>
  );
}
