import { ConnectionStatuses } from "@loft/domain/ConnectionStatus";
import { CredentialRef } from "@loft/domain/Credential";
import { ProjectId } from "@loft/domain/Project";
import * as Schema from "effect/Schema";
import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";

import { Lead, Missed, PortRef, PortsHere } from "./Port.ts";
import {
  AddServer,
  Admission,
  ApertureProblem,
  Attach,
  Attachable,
  Browser,
  BrowserId,
  BrowserState,
  BrowserTab,
  OpenTab,
  SeenBy,
  LoginHere,
  Server,
  ServerId,
  Shot,
  TabIcon,
  TabRef,
  Use,
} from "./Browser.ts";
import { Blocked, Go, Proxy, ProxyId, SaidWay, SaveProxy, TryProxy, Way, WayPlace } from "./Way.ts";

const one = { id: BrowserId };

/** What the app asks of the plugin. It never gets a token of Aperture, only tickets into single sessions. */
export class ApertureRpcs extends RpcGroup.make(
  Rpc.make("servers", { success: Schema.Array(Server) }),
  /** Of all projects, the one that was used last first. */
  Rpc.make("browsers", { success: Schema.Array(Browser) }),
  /** Of the browsers of a project: those that are open, and then those that were closed, the last one first. */
  Rpc.make("tabs", { payload: { projectId: ProjectId }, success: Schema.Array(BrowserTab) }),
  /** A browser that an agent begins to use, for the person to watch. */
  Rpc.make("uses", { success: Use, stream: true }),
  /** The tabs in which agents have worked in the turns that go on: now, and whenever they are others. */
  Rpc.make("atWork", { success: Schema.Array(TabRef), stream: true }),
  Rpc.make("addServer", { payload: AddServer, success: Server, error: ApertureProblem }),
  Rpc.make("removeServer", { payload: { id: ServerId } }),
  /** How the project's browsers are now. */
  Rpc.make("states", {
    payload: { projectId: ProjectId },
    success: Schema.Array(Schema.Struct({ id: BrowserId, state: BrowserState })),
  }),
  Rpc.make("attachable", {
    payload: { projectId: ProjectId },
    success: Schema.Array(Attachable),
    error: ApertureProblem,
  }),
  Rpc.make("create", { payload: { projectId: ProjectId }, success: Browser, error: ApertureProblem }),
  Rpc.make("attach", { payload: Attach, success: Browser, error: ApertureProblem }),
  /** Deletes a session that goes with its project, and only forgets any other. */
  Rpc.make("remove", { payload: one, error: ApertureProblem }),
  Rpc.make("suspend", { payload: one, error: ApertureProblem }),
  Rpc.make("resume", { payload: one, error: ApertureProblem }),
  /** Wakes one that sat unused, but not one that somebody suspended. */
  Rpc.make("admit", { payload: one, success: Admission, error: ApertureProblem }),
  Rpc.make("openTab", { payload: OpenTab, success: TabRef, error: ApertureProblem }),
  /** The tab that somebody watched last, for who knows only the browser. */
  Rpc.make("lastTab", { payload: one, success: TabRef, error: ApertureProblem }),
  /** One of a browser that sleeps is closed once that wakes. */
  Rpc.make("closeTab", { payload: TabRef, error: ApertureProblem }),
  /** A person works in it, so it does not close by itself any more, as those of agents do. */
  Rpc.make("keepTab", { payload: TabRef }),
  /** Something is another way than `tabs` has it: the app saw it, and the server looks itself. */
  Rpc.make("noticeTabs", { payload: one }),
  Rpc.make("tabIcon", { payload: TabRef, success: Schema.NullOr(TabIcon) }),
  /** The ports of the project's environments: what listens there now, and what browsers may reach. */
  Rpc.make("ports", { payload: { projectId: ProjectId }, success: Schema.Array(PortsHere) }),
  Rpc.make("openPort", { payload: PortRef, error: ApertureProblem }),
  Rpc.make("closePort", { payload: PortRef }),
  Rpc.make("lead", { payload: Lead, error: ApertureProblem }),
  Rpc.make("unlead", { payload: { projectId: ProjectId, address: Schema.String }, error: ApertureProblem }),
  /** What pages wanted in vain, as it happens. */
  Rpc.make("missed", { success: Missed, stream: true }),
  /** Says that somebody watches a browser, for as long as it is asked for: its tunnel is held for that time. */
  Rpc.make("watch", { payload: one, error: ApertureProblem, stream: true }),
  /** Apertures whose browsers cannot reach environments, as far as it was tried. */
  Rpc.make("unable", { success: Schema.Array(ServerId) }),
  /** How each Aperture does, as far as this server knows. */
  Rpc.make("statuses", { success: ConnectionStatuses }),
  /** Somebody looks at one: it is asked whose the token is, if it has not said anything yet. */
  Rpc.make("look", { payload: { id: ServerId } }),
  /** Why browsers may not sleep only after so many seconds, or `null` never, at each Aperture that says so. */
  Rpc.make("refusedSleep", {
    payload: { seconds: Schema.NullOr(Schema.Finite) },
    success: Schema.Array(Schema.String),
  }),
  /** Who sees a browser at Aperture beside the person. */
  Rpc.make("seenBy", { payload: one, success: SeenBy, error: ApertureProblem }),
  /** The logins for the page that a tab shows. */
  Rpc.make("logins", { payload: TabRef, success: Schema.Array(LoginHere), error: ApertureProblem }),
  /** Fills one in there, for the person to send. Agents wait until they have, for two minutes at most. */
  Rpc.make("fillIn", { payload: { ...TabRef.fields, login: CredentialRef }, error: ApertureProblem }),
  Rpc.make("proxies", { success: Schema.Array(Proxy) }),
  Rpc.make("saveProxy", { payload: SaveProxy, success: Proxy, error: ApertureProblem }),
  Rpc.make("removeProxy", { payload: { id: ProxyId } }),
  /** Has a browser ask through it, and says which address a site saw. */
  Rpc.make("tryProxy", { payload: TryProxy, success: Schema.String, error: ApertureProblem }),
  /** Through what browsers of a place may go out. */
  Rpc.make("ways", { payload: { place: WayPlace }, success: Schema.Array(Way) }),
  /** What is said of a browser; nothing for Aperture's own server. */
  Rpc.make("waysOf", { payload: one, success: Schema.Array(SaidWay) }),
  Rpc.make("go", { payload: Go, error: ApertureProblem }),
  /** What was in the way of pages, as it happens, and when it is no more. */
  Rpc.make("blocked", { success: Blocked, stream: true }),
  Rpc.make("shoot", {
    payload: { ...TabRef.fields, width: Schema.optionalKey(Schema.Int) },
    success: Shot,
    error: ApertureProblem,
  }),
) {}
