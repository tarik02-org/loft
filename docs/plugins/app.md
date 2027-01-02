# In the app

What the web half can add: pages, tabs, menus, commands, and the looks of its things. It draws with React and `@loft/ui`, so it looks like Loft without any effort.

| Opening                                                             | Adds                                                                     |
| ------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| `Pages`                                                             | a page or a part of one, `at: "app"`, `"settings"` or `"projects"`       |
| `TabKinds`                                                          | a kind of tab                                                            |
| `Entries`                                                           | something to do in the menu of a project, thread, message, file or place |
| `Commands`                                                          | a command with keys, and a `/word`                                       |
| `Blocks`                                                            | something drawn beside a thread, in Project settings or over the app     |
| `Items`, `Calls`                                                    | how the plugin's items and tool calls look                               |
| `Mentions`, `Suggestions`                                           | things people can mention with `@` or `#`                                |
| `Connections`                                                       | an account or server on the **Connections** page                         |
| `Listed`, `Abouts`, `Hints`, `Looks`, `FolderChanges`, `FolderWays` | smaller places, explained in their files                                 |
| `CardFacts`, `ModelLimits`, `ModelTasks`, `PlaceOptions`            | words and settings, from `client/`                                       |

They are in `packages/plugin/src/web` and `packages/plugin/src/client`.

## Do something

Whatever a person starts is an effect, and the app runs it. A plugin uses no promises, no `try` and no toasts of its own:

```tsx
const start = useStart();
start(client.rename({ id, name }).pipe(tell(`Renamed to “${name}”`), orTell("Couldn't rename it")));
```

- **`start`** takes an effect that can't fail. `orTell` shows the failure with its reason, and `tell` shows a success that the page doesn't show by itself. `tell` can have an action such as "Undo".
- **In a form or dialog**, return the effect from `onSubmit` or `onConfirm`. The button is busy until it ends, and a failure appears beside it. No `orTell` there.
- **For a query:** `queryFn: asking(() => client.list())`.
- **For a change** whose result the page shows: `usePluginChange`. It reads the plugin's queries again.

The React Compiler skips components that contain a generator. So use `pipe` in components and hooks, and put `Effect.gen` into a function outside.

For something that lasts as long as a component is there, use `useFork`, or `useStream` for a stream.

## What Loft does for you

Three services work both in an effect, `yield* Tabs`, and in a component, `useTabs()`:

|           |                                                                                                                      |
| --------- | -------------------------------------------------------------------------------------------------------------------- |
| `Tabs`    | `open` for what a person pressed, `offer` for what an agent did, `toggle`, `close`, `replace`. Only inside a project |
| `GoTo`    | leads to a thread, a new one about something, a project, a page of the settings, or a tab as a page                  |
| `Message` | puts a quote, a mention or a picture into the message being written                                                  |

`GoTo.newThread(mention, needs)` starts a draft. `GoTo.sendToThread(mention, needs)` lets the person choose an open thread and adds the mention to its draft. Neither sends a message. `needs` can be a credential or the zones that can use what is mentioned.

What the app knows is asked for piece by piece, from `@loft/plugin/client/known`: `useThreads`, `useProjects`, `useZones`, `useEnvironments` and others. The list of threads has only recent ones. If you hold an ID, use `useThread(id)`.

`packages/plugin/src/kit` has larger parts, each in a file of its own, such as `@loft/plugin/kit/SignIn`: `useCredentialField`, `SignInDialog`, `WorkFields` for a model and environments, `ThreadField` for a thread that is found by its title, `TerminalScreen`, `ListSearch` for a page that is a long list, `PageApart` for HTML that somebody else wrote.

## Pages

```tsx
Pages.add({
  at: "settings",
  about: "plugin",
  title: "Launches",
  icon: RocketIcon,
  parts: Object.values(PARTS), // by which the search finds its settings
  body: LaunchesPage,
});
```

`about: "plugin"` gives the plugin a page of its own, under **Plugins**. Use a group such as `agents` or `access` only for something that people look for by itself.

**What people look at or work with** is `at: "app"`, without `about`: a page of its own beside Projects and Environments. Links call it by your plugin's ID, and `GoTo.settings` leads there, too.

**It has a row in the sidebar**, behind **Show more** at first, so that no plugin makes the sidebar longer by itself. The person decides where it goes from there. A tab with a `bar` has one in the same way. If something may wait for the person there, add a `Count`. It is drawn as long as the app is open, so it must not ask any other service, and it says `undefined` unless it is sure:

```tsx
Pages.add({ at: "app", title: "Launches", icon: RocketIcon, Count: LaunchesWaiting, body: LaunchesPage });

function LaunchesWaiting({ children }: ComponentProps<WaitingCount>) {
  return children(useLaunches().data?.filter(({ isApproved }) => !isApproved).length);
}
```

- An app page can use `approvalsFor` instead of `Count` to count open requests for one action, such as `memory.change`. A `Mark` draws a sign other than a number, such as the ring on Usage. It can appear on **Show more**, too, so use only what is known already.
- **`Count`** of a page draws a number beside it in the list of the settings, too, for what waits for the person there.
- **A setting for each zone and project** is one of `PlaceOptions`. Loft resolves it like all others, and your server half reads it with `option` of `Projects`.
- **A section in Project settings → Work** is a block `at: "project"` after Events, or `at: "project.byItself"` before it.
- **A row beside a thread** is a `GlanceRow` in a block `at: "glance"`. With `onCarry={carrying(mention)}` from `@loft/plugin/kit/carried` it can be dragged into a message, for a kind that you have in `Mentions`.

## Tabs

`client/` says what a tab is of and where it opens, `web/` how it looks:

```tsx
// client/tabs.ts
export const PAD_TAB = tabOf({
  plugin: "launches",
  name: "pad",
  params: Schema.Struct({ pad: Schema.String }),
  area: "side",
});

// web/tabs.tsx
TabKinds.add(
  makeTab(PAD_TAB, {
    render: ({ params }) => <Pad name={params.pad} />,
    Label: ({ params, children }) => children({ title: params.pad, icon: <RocketIcon /> }),
    entry: { title: "Launches", icon: RocketIcon, params: { pad: "Pad 2" } }, // under "+"
  }),
);
```

- **`params`** must be enough to show the tab again. Loft stores them with the layout.
- **`link`** beside the title is the address of what the tab shows, if it has one outside of Loft. The menu of the tab copies it.
- **`Choices`** in `entry` lists what there is to open, and what matches the typed words.
- **`page`** lets the tab open outside a project, too, and `bar` gives that a row in the sidebar, and a button on a phone if there is room.
- **`onClose`** runs when a person closes it, not when it is only hidden.
- **`comesBack`** says what to show if the person wants the closed tab back. Without it, that is the same tab. Say it if `onClose` ends something: answer with another address, or with nothing.
- **`keeps`** keeps a connection alive while nobody looks. Everything else stops when the tab is out of sight.

## Menus

```tsx
Entries.add({
  at: "thread",
  label: "Plan a flight…",
  icon: RocketIcon,
  isFor: ({ closedAt }) => closedAt === null,
  Dialog: ({ thread, onClose }) => <FlightDialog thread={thread} onClose={onClose} />,
});
```

`at` is `project`, `thread`, `passage`, `file`, `provider` or `place`. An entry has a `Dialog`, or `run` with an effect. For `place` it has `entriesOf`, which answers with several of these.

A `passage` is a message, a call, or selected words. Its `reference` holds the words, who said them, and where. You can store it, and it leads back there later.

## Commands

```tsx
const SHOW = makeCommand({
  plugin: "launches",
  name: "show",
  title: "Show launches",
  group: "Tabs",
  keys: ["Mod+Shift+U"],
});

Commands.add({
  command: SHOW,
  run: () => Effect.flatMap(Tabs, (tabs) => tabs.toggle(PAD_TAB.at({ pad: "Pad 2" }))),
});
```

It is in the search, and people can change its keys. If only a component can do it, add the command without `run`, and call `useCommand` there.

With `slash: { word: "launches", takes: "a pad" }`, a message can begin with `/launches Pad 2`.

## Items and calls

```tsx
Items.add(
  makeItemRow(NOTICE, ({ data, children }) =>
    children({ icon: <RocketIcon />, title: data.pad, summary: data.text, tab: PAD_TAB.at(data) }),
  ),
);

Calls.add({
  icon: "book",
  kind: "online",
  together: (count) => (count === 1 ? "Looked up launch windows" : `Looked up launch windows ${count} times`),
  labels: {
    launches__read: callLabel(callVerbs("Looking up", "Looked up", "Didn't look up", "looking up"), (call) =>
      textIn(call, "pad"),
    ),
  },
});
```

Without them, an item shows its plain text and a call the name of its tool.

**`kind` says what the calls are for.** By it, people choose [what of an agent's work they see](../guide/threads.md#choose-what-you-see). If some tools are for something else, `kinds` says so by their names. Be honest about what others see: pull requests, comments and messages stay in sight at first.

| Kind                                       | For a call that                                          |
| ------------------------------------------ | -------------------------------------------------------- |
| `command`, `git`, `test`, `script`, `host` | runs something                                           |
| `file`, `knowledge`, `online`              | only reads: files, what Loft knows, or another service   |
| `edit`                                     | changes files                                            |
| `picture`, `page`, `craft`                 | looks at or shows a picture, a page in a browser, a file |
| `subagent`, `thread`                       | starts or stops an agent                                 |
| `agentMessage`, `chat`, `comment`          | writes to an agent, to a chat, or under something        |
| `push`, `pull`, `service`                  | changes something in another service                     |
| `loft`, `wait`, `server`                   | is about Loft itself, waits, or calls an MCP server      |

For a tool whose `code` is JavaScript, `scripts` maps its name to a function of the call. The strings it returns appear as badges above the code, as the tab and browser do for Aperture. For other tools that need a view of their own when opened, add a `Looks` entry with `of: "call"` mapping tool names to React components.

If plugins add several `Calls`, each has its own icon and its own words for several calls in one line.

A tool can link its row to a mention with `call.linkTo?.({ plugin, kind, id })` in `run`. Call it again as the target becomes more precise. The last link stays with the answer, outside the text the agent reads. The mention’s `CallAction` draws a button at the end of the row. Stop the click from bubbling and call `open()` to show the tab. `CallPreview` is drawn on demand when the pointer rests anywhere on the row.

What a person should see without opening anything can stand by itself, whatever is folded around it: say which calls in `byItself` of `Calls`, by the name of the tool. That counts once a call is done. `rows` of `Looks.add({ of: "call", … })` draws such a row, with a title, a summary, how it stands now and small buttons. Keep it rare.

## Mentions

A mention is a link `loft:launches/pad/<id>`. The server half says what agents read of it, with `Mentions` there. The web half says how it looks and which tab it opens. A thing without a tab can be a row on the plugin's page of the app, by its ID: with `row`, a mention opens it there. `rowAddress({ plugin, id })` from `@loft/plugin/kit/rowAddress` is its address, which becomes the mention again when it is pasted into a message. `Suggestions` offers things behind the `sign` that it names, `@` or `#`. `#` is a sign only while a plugin offers for it.

Anybody can write a link. So check in the server whether the thread may read what it points to.

## Forms

`FormDialog` and the fields of `@loft/ui/fields` cover most forms. For one in which people write a lot, `FormDraft` keeps what they typed, on all their devices.

## Style

Use the components and colors of `@loft/ui`, so that your page fits every theme. Classes of Tailwind work as everywhere in Loft, and the server adds those that only your plugin uses. For the words on settings and buttons, see [CONTEXT.md](../../CONTEXT.md).

Show pictures with `MediaButton` and videos with `Video` of `@loft/ui/media`: they open in the viewer, and the player has Loft's controls. Put a `MediaGroup` around those that belong together, so that a person goes from one to the next. `Markdown` does all of that by itself.
