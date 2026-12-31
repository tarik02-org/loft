import { legacy } from "@loft/mcp/testing/servers";
import { makeWorkshopServer } from "@loft/mcp/testing/workshop";
import type { Pictured, Workshop } from "@loft/mcp/testing/workshop";
import * as JsonText from "@loft/utils/JsonText";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type { Client } from "yamux-js";

export const EPOCH = "2026-01-01T00:00:00.000Z";

const Rule = Schema.Struct({
  match: Schema.String,
  via: Schema.String,
  to: Schema.optionalKey(Schema.String),
  tls: Schema.optionalKey(Schema.Boolean),
});
/** How a browser's connections are routed. */
export const Proxy = Schema.NullOr(
  Schema.Struct({
    upstreams: Schema.optionalKey(
      Schema.Record(Schema.String, Schema.Struct({ url: Schema.String, auth: Schema.optionalKey(Schema.String) })),
    ),
    rules: Schema.Array(Rule),
  }),
);

export interface FakeTab {
  readonly tab: number;
  readonly title: string;
  readonly url: string;
  readonly watched?: boolean;
  readonly width?: number;
  readonly height?: number;
}

export interface FakeSession {
  readonly id: string;
  readonly label: string | null;
  readonly tags: Readonly<Record<string, string>>;
  readonly workspaceId: string | null;
  desiredState: "running" | "suspended";
  observedState: "running" | "suspended" | "failed" | "gone";
  tabs: ReadonlyArray<FakeTab>;
  proxy: typeof Proxy.Type;
  /** What was said of when it sleeps, in seconds. */
  idle?: number | null;
  /** The tunnel that was attached last. */
  tunnel?: Client;
}

const SHOP: ReadonlyArray<FakeTab> = [
  { tab: 1, title: "Shop", url: "https://shop.example/" },
  { tab: 2, title: "Cart", url: "https://shop.example/cart", watched: true },
];

/** The browsers that there are, each with its tools. */
export const makeSessions = (workshop: Workshop) => {
  const extra = new WeakMap<FakeSession, Workshop["tools"]>();
  const mcps = new Map<string, ReturnType<typeof legacy>>();
  const all = new Map<string, FakeSession>();
  let opened = 0;
  /** For tests to change. */
  const now = {
    /** What new sessions begin with. */
    tabs: SHOP,
    /** Whether a tab takes its size as it opens, or only afterwards. */
    sizesAtOnce: false,
    /** What comes before a tab is open. */
    opening: Effect.void,
    /** What code answers that runs in a page; nothing for what is only noted. */
    runs: (_code: string): string | Pictured | undefined => undefined,
  };

  /** A new one, of which nobody has asked anything yet. */
  const begin = (session: Partial<FakeSession> = {}): FakeSession => {
    const made: FakeSession = {
      id: `session-${all.size + 1}-${crypto.randomUUID().slice(0, 4)}`,
      label: null,
      tags: {},
      workspaceId: null,
      desiredState: "running",
      observedState: "running",
      tabs: now.tabs,
      proxy: null,
      ...session,
    };
    all.set(made.id, made);
    extra.set(made, [...workshop.tools]);
    return made;
  };

  /** Tabs that code can run in: Aperture knows one by its number only once its tool for tabs was asked something. */
  const listed = new WeakMap<FakeSession, ReadonlySet<number>>();
  /** One that has been in use for a while. */
  const add = (session: Partial<FakeSession> = {}): FakeSession => {
    const made = begin(session);
    listed.set(made, new Set(made.tabs.map(({ tab }) => tab)));
    return made;
  };

  /** Its tool for tabs, as far as Loft uses that. */
  const changeTabs = Effect.fnUntraced(function* (
    session: FakeSession,
    { action, tab, url, width }: Record<string, unknown>,
  ) {
    listed.set(session, new Set(session.tabs.map((one) => one.tab)));
    if (action === "list") {
      return JsonText.of(session.tabs);
    }
    if (action === "close") {
      session.tabs = session.tabs.filter((one) => one.tab !== tab);
      return `closed tab ${String(tab)}`;
    }
    if (action === "viewport") {
      return `sized tab ${String(tab)}`;
    }
    yield* now.opening;
    opened += 1;
    const made = { tab: 100 + opened, title: "", url: String(url) };
    session.tabs = [...session.tabs, made];
    listed.set(session, new Set(session.tabs.map((one) => one.tab)));
    const viewport = { width: 1280, height: 720, scale: 1 };
    return JsonText.of([{ ...made, viewport, own_size: now.sizesAtOnce && width !== undefined }]);
  });
  const mcpOf = (session: FakeSession): Pick<ReturnType<typeof legacy>, "serve"> => {
    const mcp =
      mcps.get(session.id) ??
      legacy(() =>
        makeWorkshopServer(workshop, [
          ...(extra.get(session) ?? []),
          {
            name: "execute",
            answer: ({ code, tab }) =>
              typeof tab === "number" &&
              session.tabs.some((one) => one.tab === tab) &&
              listed.get(session)?.has(tab) !== true
                ? Effect.die(new Error(`no tab ${tab}`))
                : Effect.sync(() => (typeof code === "string" ? now.runs(code) : undefined) ?? "called execute"),
          },
          { name: "tabs", answer: (input) => changeTabs(session, input) },
        ]),
      );
    mcps.set(session.id, mcp);
    return mcp;
  };
  return { all, add, begin, mcpOf, now };
};

/** One as Aperture's control API tells of it. */
export const shown = ({ tabs: _tabs, proxy: _proxy, tunnel: _tunnel, idle: _idle, ...session }: FakeSession) => ({
  ...session,
  accountId: "account",
  nodeId: "node",
  nodeName: "node",
  failure: null,
  unreachableSince: null,
  snapshotId: null,
  createdAt: EPOCH,
  observedAt: EPOCH,
  path: `/n/node/sessions/${session.id}`,
  pinned: false,
  starPosition: null,
  suspendedSince: null,
});
