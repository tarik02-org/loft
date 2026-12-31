import { ask as askStore } from "@loft/database/Store";
import { isOwnTool } from "@loft/domain/OwnTool";
import { EngineId } from "@loft/domain/Engine";
import type { PluginId } from "@loft/domain/Plugin";
import type { ProjectId } from "@loft/domain/Project";
import type { PluginPlace } from "@loft/domain/Storage";
import * as Tool from "@loft/engine/Tool";
import type { Self } from "@loft/plugin/Self";
import { underOwnName } from "@loft/plugin/host/ownName";
import type { Underway } from "@loft/plugin/host/underway";
import { Belongings } from "@loft/plugin/server/Belongings";
import { Engines } from "@loft/plugin/server/Engines";
import { Environments } from "@loft/plugin/server/Environments";
import type { Conversation } from "@loft/plugin/server/Handover";
import { Generators, NotMade } from "@loft/plugin/server/Generators";
import { Handovers } from "@loft/plugin/server/Handovers";
import { Harnesses } from "@loft/plugin/server/Harnesses";
import { Hooks } from "@loft/plugin/server/Hooks";
import { Hosts } from "@loft/plugin/server/Hosts";
import type { HostsBelow } from "@loft/plugin/server/Hosts";
import { Items } from "@loft/plugin/server/Items";
import { Mentions } from "@loft/plugin/server/Mentions";
import type { PluginMentions } from "@loft/plugin/server/Mentions";
import { Models } from "@loft/plugin/server/Models";
import { NotificationChannels } from "@loft/plugin/server/NotificationChannels";
import { Outcomes } from "@loft/plugin/server/Outcomes";
import { PasswordPlaces } from "@loft/plugin/server/PasswordPlaces";
import type { PluginTool } from "@loft/plugin/server/PluginTool";
import { People } from "@loft/plugin/server/People";
import { Programs } from "@loft/plugin/server/Programs";
import { ProjectSplits } from "@loft/plugin/server/ProjectSplits";
import type { CallingProgram } from "@loft/plugin/server/Programs";
import { Projections } from "@loft/plugin/server/Projections";
import { Requests as RequestsOfPlugins } from "@loft/plugin/server/Requests";
import type { AnsweredRequests } from "@loft/plugin/server/Requests";
import { Rests } from "@loft/plugin/server/Rests";
import { Returns } from "@loft/plugin/server/Returns";
import { AboutThreads } from "@loft/plugin/server/AboutThreads";
import { Approvers } from "@loft/plugin/server/Approvers";
import { Origins } from "@loft/plugin/server/Origins";
import { Updatables } from "@loft/plugin/server/Updatables";
import { Versions } from "@loft/plugin/server/Versions";
import { Waits } from "@loft/plugin/server/Waits";
import { Wants } from "@loft/plugin/server/Wants";
import { WhoIs } from "@loft/plugin/server/WhoIs";
import { Rpcs } from "@loft/plugin/server/Rpcs";
import { SignIns } from "@loft/plugin/server/SignIns";
import { Skills } from "@loft/plugin/server/Skills";
import { Spending } from "@loft/plugin/server/Spending";
import { StorageKinds as StorageKindsOfPlugins } from "@loft/plugin/server/StorageKinds";
import { Told } from "@loft/plugin/server/Told";
import { Tools } from "@loft/plugin/server/Tools";
import * as UrlPath from "@loft/utils/UrlPath";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import { memoize } from "effect/Function";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as SqlClient from "effect/sql/SqlClient";

import { Approving } from "../access/Approving.ts";
import { Requests } from "../access/Requests.ts";
import { StorageKinds } from "../blobs/StorageKinds.ts";
import { StorageStore } from "../blobs/StorageStore.ts";
import { Changes } from "../changes/Changes.ts";
import { Connections } from "../credentials/Connections.ts";
import { CredentialPlaces } from "../credentials/CredentialPlaces.ts";
import { Engines as EnginesHere } from "../engines/Engines.ts";
import { Handovers as HandoversHere } from "../engines/Handovers.ts";
import { SideModels } from "../asking/SideModels.ts";
import { makePluginPrepared } from "../engines/preparedHandovers.ts";
import { EnvironmentProviders } from "../environments/EnvironmentProviders.ts";
import { isProgram, ProgramFiles } from "../environments/ProgramFiles.ts";
import { ItemKinds } from "../history/ItemKinds.ts";
import { ImageModels } from "../images/ImageModels.ts";
import { Spendings } from "../history/Spendings.ts";
import { ToolSets } from "../mcp/ToolSets.ts";
import { AddedChannels } from "../notifications/AddedChannels.ts";
import { AddedWants } from "../notifications/AddedWants.ts";
import { Projections as ProjectionsHere } from "../projections/Projections.ts";
import { Belongings as BelongingsHere } from "../projects/Belongings.ts";
import { ProjectOutcomes } from "../projects/ProjectOutcomes.ts";
import { Splits } from "../projects/Splits.ts";
import { Providers } from "../providers/Providers.ts";
import { RepeatingTools } from "../references/RepeatingTools.ts";
import { servePluginRpcs } from "../rpc/serveRpcs.ts";
import type { ServedPlugin } from "../rpc/serveRpcs.ts";
import { OwnTls } from "../secrets/OwnTls.ts";
import { Site } from "../site/Site.ts";
import { isNewer } from "../site/isNewer.ts";
import { loftVersion } from "../site/version.ts";
import { Harnesses as HarnessesHere } from "../providers/Harnesses.ts";
import { Skills as SkillsHere } from "../skills/Skills.ts";
import { RestHooks } from "../threads/RestHooks.ts";
import { Waiting } from "../threads/Waiting.ts";
import { AllUpdates } from "../updates/AllUpdates.ts";
import { calledAs } from "./Plugins.ts";
import type { ContextOfPlugin, PluginOffer } from "./Plugins.ts";
import { makePluginEnvironments } from "./environments.ts";
import type { Hooks as HooksHere } from "./hooks.ts";
import { makePluginPeople } from "./people.ts";
import { putWhileOpen } from "./putWhileOpen.ts";

type By = Self["Service"];

/** By their names rules find them, and agents call them. */
const mustBeNamedWell = ({ plugin, set, areNamedPlainly, tools }: PluginOffer): Effect.Effect<void> => {
  if (areNamedPlainly && set !== plugin) {
    return Effect.die(new Error(`Tools of ${set} cannot be named plainly: that is not the ID of ${plugin}`));
  }
  const names = tools.map((tool) => calledAs({ set, areNamedPlainly }, tool));
  const taken = names.find((name) => isOwnTool(name));
  if (taken !== undefined) {
    return Effect.die(new Error(`Loft has a tool called ${taken} itself`));
  }
  // With two of these it would be one of another set.
  const unclear = tools.find(({ knownAs }) => knownAs !== undefined && !/^[a-z][a-z\d]*(?:_[a-z\d]+)*$/.test(knownAs));
  if (unclear !== undefined) {
    return Effect.die(new Error(`${unclear.knownAs} is no name for a tool`));
  }
  const strange = tools.find(({ asks }) => asks !== undefined && !asks.action.kind.startsWith(`${plugin}.`));
  return strange === undefined
    ? Effect.void
    : Effect.die(new Error(`What ${set}/${strange.name} is about to do is not named by ${plugin}`));
};

/** Where plugins add to the server, and what of it only plugins have. */
export const makeOpenings = Effect.fn("makeOpenings")(function* ({
  underway,
  hooks,
  usedIn,
  versionOf,
}: {
  readonly underway: Underway;
  readonly hooks: HooksHere;
  /** Which plugins are used in a project. */
  readonly usedIn: (id: ProjectId) => Effect.Effect<ReadonlySet<PluginId>>;
  /** Of one that did not come with Loft. */
  readonly versionOf: (id: PluginId) => string | undefined;
}) {
  const { describe } = yield* Connections;
  const changes = yield* Changes;
  const credentialPlaces = yield* CredentialPlaces;
  const engines = yield* EnginesHere;
  const handovers = yield* HandoversHere;
  const environmentProviders = yield* EnvironmentProviders;
  const kinds = yield* ItemKinds;
  const projections = yield* ProjectionsHere;
  const providers = yield* Providers;
  const harnesses = yield* HarnessesHere;
  const belongings = yield* BelongingsHere;
  const imageModels = yield* ImageModels;
  const toolSets = yield* ToolSets;
  const repeating = yield* RepeatingTools;
  const skills = yield* SkillsHere;
  const { home, publicHome, besides } = yield* Site;
  const { offered } = yield* OwnTls;
  const files = yield* ProgramFiles;
  const requests = yield* Requests;
  const restHooks = yield* RestHooks;
  const approving = yield* Approving;
  const channels = yield* AddedChannels;
  const wants = yield* AddedWants;
  const loft = yield* Effect.orDie(loftVersion);
  const updates = yield* AllUpdates;
  const threadWaits = yield* Waiting;
  const outcomes = yield* ProjectOutcomes;
  const spendings = yield* Spendings;
  const splits = yield* Splits;
  const storageKinds = yield* StorageKinds;
  const storages = yield* StorageStore;
  const sql = yield* SqlClient.SqlClient;
  const prepared = yield* makePluginPrepared();

  const offers = new Set<PluginOffer>();
  const contexts = new Map<string, ContextOfPlugin>();
  const answering = new Map<PluginId, ServedPlugin>();
  /** By the link up to the ID. */
  const mentioned = new Map<string, PluginMentions>();
  /** By what they call as. */
  const programs = new Map<string, CallingProgram>();
  /** By their domains. */
  const hosts = new Map<string, HostsBelow>();
  const requested = new Map<PluginId, AnsweredRequests>();
  /** Until the scope closes: who waits for it hears then that nobody answers any more. */
  const whileOpen = Effect.fnUntraced(function* <R>(
    answer: Effect.Effect<HttpServerResponse.HttpServerResponse, never, R>,
  ) {
    const over = yield* Deferred.make<void>();
    yield* Effect.addFinalizer(() => Deferred.succeed(over, undefined));
    const gone = Effect.as(Deferred.await(over), HttpServerResponse.empty({ status: 503 }));
    return { answer: Effect.raceFirst(answer, gone) };
  });
  /** What tools are called, by whose they are. */
  const known = new Map<string, PluginId>();
  const takeName = (called: string, plugin: PluginId) =>
    known.has(called)
      ? Effect.die(new Error(`${known.get(called)} has a tool called ${called} already`))
      : putWhileOpen(known, called, plugin);

  const people = yield* makePluginPeople({
    mentioned: (projectId, { plugin, kind }) =>
      Effect.map(usedIn(projectId), (used) => (used.has(plugin) ? mentioned.get(`${plugin}/${kind}`) : undefined)),
  });

  /** For what an agent asks of a plugin: it is told if the plugin is turned off meanwhile. */
  const forAgent = ({ id, name }: By) => {
    const { during } = underway.of(id);
    const stopped = {
      refused: Tool.failed(`${name} is being turned off, and begins nothing new. Go on without it.`),
      cut: Tool.failed(`${name} was turned off before this was done. Nobody knows how far it came.`),
    };
    return <A, R>(what: string, effect: Effect.Effect<A, Tool.ToolFailure, R>) => during(what, effect, stopped);
  };

  const openings = Context.make(Tools, {
    add: (tools, by) => {
      const { id, name } = by;
      const set = tools.set ?? id;
      const counted = forAgent(by);
      const guarded = memoize((tool: PluginTool): PluginTool => ({
        ...tool,
        run: (input, call) => counted(`${set}/${tool.name}`, tool.run(input, call)),
      }));
      const offer: PluginOffer = {
        ...tools,
        set,
        areNamedPlainly: tools.areNamedPlainly ?? false,
        plugin: id,
        name,
        tools: tools.tools.map(guarded),
        ...(tools.moreTools && { moreTools: Effect.map(tools.moreTools, (more) => more.map(guarded)) }),
      };
      return Effect.andThen(
        Effect.all([
          mustBeNamedWell(offer),
          toolSets.take(set, { id, name }),
          Effect.forEach(offer.tools, (tool) => takeName(calledAs(offer, tool), id)),
          repeating.register(offer.tools.flatMap((tool) => (tool.isRepeating === true ? [calledAs(offer, tool)] : []))),
        ]),
        Effect.acquireRelease(
          Effect.sync(() => {
            offers.add(offer);
          }),
          () => Effect.sync(() => offers.delete(offer)),
        ),
      );
    },
  })
    .pipe(
      Context.add(Told, {
        add: (told, { id, name }) => putWhileOpen(contexts, `${id}/${told.id}`, { ...told, plugin: id, name }),
      }),
      Context.add(Handovers, {
        add: (strategy, { id }) => {
          const withPrepared = (request: Conversation) => ({ ...request, prepared: prepared(id, request.threadId) });
          return handovers.register(`${id}/${strategy.id}`, {
            ...strategy,
            takes: (request, options) => strategy.takes(withPrepared(request), options),
            make: (request, options) => strategy.make(withPrepared(request), options),
          });
        },
      }),
      Context.add(Skills, {
        add: (skill, { id }) =>
          // By that people know whose it is, and no two plugins have the same.
          `${skill.name}-`.startsWith(`${id}-`)
            ? skills.bring(id, skill)
            : Effect.die(new Error(`The name ${skill.name} of a skill does not begin with ${id}`)),
      }),
      Context.add(Mentions, {
        add: (mentions, by) => {
          const counted = forAgent(by);
          return putWhileOpen(mentioned, `${by.id}/${mentions.kind}`, {
            ...mentions,
            read: (one, call) => counted(mentions.like, mentions.read(one, call)),
          });
        },
      }),
      Context.add(Items, {
        add: (items, { id }) => underOwnName(id, { what: "a kind of items", name: items.kind }, kinds.register(items)),
      }),
      Context.add(Projections, { add: (projection, { id }) => projections.register(id, projection) }),
      Context.add(ProjectSplits, { add: (follow) => splits.register(follow) }),
      Context.add(SignIns, { add: describe }),
      Context.add(People, { ...people.service, add: (source, { id }) => people.register(id, source) }),
      Context.add(WhoIs, { add: (whoIs, { id }) => approving.registerWhoIs(id, whoIs) }),
      Context.add(Engines, {
        // By that its sessions are found when the plugin's data is deleted.
        add: (engine, { id }) =>
          underOwnName(id, { what: "an engine", name: engine.id, isWhole: true }, engines.register(engine)),
      }),
      Context.add(Environments, {
        ...(yield* makePluginEnvironments()),
        // By that its environments are known while it is not there.
        add: (provider, { id }) =>
          underOwnName(
            id,
            { what: "what makes environments", name: provider.id },
            environmentProviders.register(provider),
          ),
      }),
      Context.add(PasswordPlaces, {
        changed: changes.tell("credentials"),
        opened: Effect.fnUntraced(function* (name) {
          const waiting = (yield* requests.open).filter(
            ({ ask }) => ask._tag === "Visit" && ask.unlock?.place === name,
          );
          // One that somebody answered in this moment needs no other answer.
          yield* Effect.forEach(waiting, (one) => Effect.ignore(requests.answer(one.id, { _tag: "Visited" })), {
            discard: true,
          });
        }),
        add: (place, { id }) =>
          `${place.name}-`.startsWith(`${id}-`)
            ? Effect.andThen(
                credentialPlaces.register({ ...place, plugin: id }),
                Effect.acquireRelease(changes.tell("credentials"), () => changes.tell("credentials")),
              )
            : Effect.die(new Error(`The name ${place.name} of a place for passwords does not begin with ${id}`)),
      }),
      Context.add(Models, {
        ...(yield* SideModels),
        add: providers.know,
        providers: providers.opened,
        changes: changes.topics.pipe(
          Stream.filter((news) => news.includes("providers")),
          Stream.map(() => {}),
        ),
        services: Effect.map(providers.list, (all) =>
          all.map(({ baseUrl, models }) => ({ baseUrl, models: models.map(({ id }) => id) })),
        ),
      }),
      Context.add(Harnesses, {
        add: (program, { id }) => harnesses.know(program, EngineId.make(id)),
        there: harnesses.there,
      }),
    )
    .pipe(
      Context.add(Generators, {
        add: (generator, by) => {
          const { during } = underway.of(by.id);
          const stopped = {
            refused: new NotMade({ detail: `${by.name} is being turned off` }),
            cut: new NotMade({
              detail: `${by.name} was turned off before an answer came. The provider may count the image all the same`,
            }),
          };
          return imageModels.register({
            ...generator,
            make: (wanted) => during("images", generator.make(wanted), stopped),
          });
        },
      }),
      Context.add(Belongings, { add: (own) => belongings.register(own) }),
      Context.add(Hooks, {
        add: (hook, { id }) => hooks.take(id, hook, underway.of(id).counted),
        addressOf: (hook, key) => {
          const path = UrlPath.make`/api/hooks/${hook}/${key}`;
          return { path, url: publicHome === null ? null : `${publicHome}${path}` };
        },
      }),
      Context.add(Hosts, {
        home,
        originOf: besides,
        add: Effect.fnUntraced(function* (below: HostsBelow) {
          yield* putWhileOpen(hosts, below.domain, { ...below, ...(yield* whileOpen(below.answer)) });
        }),
      }),
      Context.add(Programs, {
        add: (program) => putWhileOpen(programs, program.name, program),
        script: Effect.fnUntraced(function* (name, word, reader = "shell") {
          const isThere = isProgram(name) && (yield* files.hashes(name)) !== undefined;
          const path =
            reader === "powershell" ? UrlPath.make`/link/windows/${name}/${word}` : UrlPath.make`/link/${name}/${word}`;
          return isThere ? { path, pin: (yield* offered) ?? null } : null;
        }),
        newer: Effect.fnUntraced(function* (name, than) {
          const version = isProgram(name) ? yield* files.version(name) : undefined;
          return version !== undefined && isNewer(version, than) ? version : undefined;
        }),
        signed: (name, computer) => (isProgram(name) ? files.signed(name, computer) : Effect.undefined),
      }),
      Context.add(RequestsOfPlugins, {
        add: (answer, { id }) => Effect.flatMap(whileOpen(answer), (open) => putWhileOpen(requested, id, open.answer)),
      }),
      Context.add(Rests, { add: (run, { id }) => restHooks.resting.register({ plugin: id, run }) }),
      Context.add(AboutThreads, { add: ({ of }, { id }) => restHooks.about.register({ plugin: id, run: of }) }),
      Context.add(Returns, { add: (run, { id }) => restHooks.returning.register({ plugin: id, run }) }),
      Context.add(Approvers, { add: (approver, { id }) => approving.register(id, approver) }),
      Context.add(Updatables, {
        add: (kind, { id }) =>
          underOwnName(id, { what: "a kind of things to update", name: kind.id }, updates.add(kind)),
        changed: changes.tell("updates"),
      }),
      Context.add(Origins, { add: (origins, { id }) => approving.registerOrigins(id, origins) }),
      Context.add(NotificationChannels, { add: channels.add, turnOn: channels.turnOn }),
      Context.add(Waits, { add: (waits, { id }) => threadWaits.register(id, waits) }),
      Context.add(Wants, { add: wants.add, changed: wants.changed }),
      Context.add(Versions, {
        loft,
        ofTool: (called) =>
          Effect.sync(() => {
            const id = known.get(called);
            const name = [...offers].find(({ plugin }) => plugin === id)?.name;
            const version = id === undefined ? undefined : versionOf(id);
            return id === undefined || name === undefined
              ? undefined
              : { id, name, ...(version === undefined ? {} : { version }) };
          }),
      }),
      Context.add(Outcomes, { add: (all, { id }) => outcomes.register(id, all) }),
      Context.add(Spending, {
        add: spendings.register,
        ofThreads: sql`(
        SELECT b.thread_id, o.project_id, t.ended_at AS at, t.usage AS used
        FROM turns t JOIN branches b ON b.id = t.branch_id JOIN threads o ON o.id = b.thread_id
        UNION ALL SELECT id, project_id, updated_at, side_used FROM threads
      )`,
      }),
      Context.add(StorageKindsOfPlugins, {
        places: Effect.map(askStore(storages.places), (all) =>
          all.filter((place): place is PluginPlace => place._tag === "Plugin"),
        ),
        // By that a storage says whose it is while the plugin is not there.
        add: (kind, { id }) =>
          underOwnName(
            id,
            { what: "a kind of storage", name: kind.id },
            Effect.andThen(
              // Said once it is there, and again once it is gone.
              Effect.acquireRelease(Effect.void, () => changes.tell("storages")),
              Effect.andThen(storageKinds.register(kind), changes.tell("storages")),
            ),
          ),
      }),
      Context.add(Rpcs, {
        answer: (group, { id }) => {
          const { counted } = underway.of(id);
          return Effect.flatMap(
            servePluginRpcs(group, { plugin: id, counted: (answer) => counted("a request of the app", answer) }),
            (served) => putWhileOpen(answering, id, served),
          );
        },
      }),
    );
  return { openings, offers, contexts, mentioned, answering, programs, hosts, requested };
});
