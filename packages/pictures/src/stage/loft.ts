import * as NodeHttpClient from "@effect/platform-node/NodeHttpClient";
import { LoftRpcs } from "@loft/domain/LoftRpcs";
import { ModelId } from "@loft/domain/Model";
import { ProviderName } from "@loft/domain/Provider";
import * as UrlPath from "@loft/utils/UrlPath";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import * as RpcClient from "effect/rpc/RpcClient";
import * as RpcSerialization from "effect/rpc/RpcSerialization";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";

import { MODELS_AT, serveModel } from "./model.ts";
import { FOLDERS, MODELS, PROJECTS } from "./Story.ts";

/** When the pictures are taken: a Thursday morning, in the year in which the story plays. */
export const NOW = Date.UTC(2050, 9, 6, 9, 24);
const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const PORT = 4480;
const CLOCK = 4481;
const HOST = `http://localhost:${PORT}`;
const PASSWORD = "only for the pictures";
const LINK = /#setup=(?<secret>[\w-]+)\s/;

class NotTold extends Schema.TaggedError<NotTold>()("NotTold", { what: Schema.String }) {}

const Http = Layer.provide(NodeHttpClient.layerUndiciNoDispatcher, NodeHttpClient.dispatcherLayerGlobal);
const often = { schedule: Schedule.spaced("200 millis"), times: 300 };
const id = (kind: number, count: number) =>
  `00000000-0000-4000-8${String(kind).padStart(3, "0")}-${String(count).padStart(12, "0")}`;

/** A Loft of its own with all that is in `Story.ts`, until the scope closes. */
export const tellStory = Effect.fnUntraced(function* (drawn: Uint8Array) {
  const [fs, path, spawner, http] = [
    yield* FileSystem.FileSystem,
    yield* Path.Path,
    yield* ChildProcessSpawner.ChildProcessSpawner,
    yield* HttpClient.HttpClient,
  ];
  const top = yield* path.fromFileUrl(new URL("../../../..", import.meta.url));
  const home = "/home/spaceport";
  yield* fs.makeDirectory(home, { recursive: true });
  yield* fs.writeFileString(`${home}/.bash_profile`, String.raw`PS1='\[\e[36m\]\w\[\e[0m\] $ '` + "\n");
  yield* fs.makeDirectory(`${home}/.drawn`, { recursive: true });
  yield* fs.writeFile(`${home}/.drawn/shuttles.png`, drawn);
  const stamp = DateTime.formatIso(DateTime.makeUnsafe(NOW - 9 * DAY));
  const git = (cwd: string, ...args: ReadonlyArray<string>) =>
    spawner.string(
      ChildProcess.make("git", args, {
        cwd,
        env: {
          HOME: home,
          GIT_AUTHOR_NAME: "Robin",
          GIT_AUTHOR_EMAIL: "robin@spaceport.example",
          GIT_AUTHOR_DATE: stamp,
          GIT_COMMITTER_NAME: "Robin",
          GIT_COMMITTER_EMAIL: "robin@spaceport.example",
          GIT_COMMITTER_DATE: stamp,
        },
        extendEnv: true,
      }),
    );
  for (const [name, files] of Object.entries(FOLDERS)) {
    const folder = `${home}/${name}`;
    for (const [file, text] of Object.entries(files)) {
      yield* fs.makeDirectory(path.dirname(`${folder}/${file}`), { recursive: true });
      yield* fs.writeFileString(`${folder}/${file}`, text);
    }
    yield* git(folder, "init", "--quiet", "--initial-branch=main");
    yield* git(folder, "add", ".");
    yield* git(folder, "commit", "--quiet", "--message=as it was");
  }

  let now = NOW;
  const setTime = Effect.fnUntraced(function* (to: number) {
    now = to;
    yield* http.get(UrlPath.make`http://127.0.0.1:${CLOCK}/${to}`).pipe(Effect.orDie);
  });
  yield* serveModel((seconds) => setTime(now + seconds * 1000));

  let log = "";
  const server = yield* spawner.spawn(
    ChildProcess.make(
      process.execPath,
      [
        "--experimental-import-text",
        "--import",
        UrlPath.make`${UrlPath.raw(new URL("NodeStageClock.ts", import.meta.url).href)}?now=${NOW - 8 * DAY}&port=${CLOCK}`,
        `${top}/packages/server/src/main.ts`,
      ],
      {
        cwd: home,
        extendEnv: false,
        env: {
          PATH: `${path.dirname(process.execPath)}:/usr/local/bin:/usr/bin:/bin`,
          HOME: home,
          SHELL: "/bin/bash",
          LANG: "C.UTF-8",
          TZ: "UTC",
          LOFT_DATA_DIR: `${home}/.loft`,
          LOFT_LOCAL_ENVIRONMENT: "true",
          LOFT_MODELS_DEV_URL: "off",
          LOFT_ORIGIN: HOST,
          LOFT_PORT: String(PORT),
          LOFT_WEB_DIR: `${top}/packages/web/dist`,
        },
        // An agent that is in the middle of something would have it wait.
        forceKillAfter: "1 second",
      },
    ),
  );
  yield* server.all.pipe(
    Stream.decodeText(),
    Stream.runForEach((text) =>
      Effect.suspend(() => {
        log += text;
        return Effect.logInfo(text.trimEnd());
      }),
    ),
    Effect.forkScoped,
  );
  yield* http.get(`${HOST}/api/health`).pipe(
    Effect.flatMap(
      HttpClientResponse.matchStatus({
        200: () => Effect.void,
        orElse: () => Effect.fail(new NotTold({ what: "the server is not ready" })),
      }),
    ),
    Effect.retry(often),
  );
  const secret = yield* Effect.suspend(() => Effect.fromNullishOr(LINK.exec(log)?.groups?.["secret"])).pipe(
    Effect.retry(often),
  );
  const setUp = yield* HttpClientRequest.post(`${HOST}/api/auth/setup`).pipe(
    HttpClientRequest.setHeader("origin", HOST),
    HttpClientRequest.bodyJsonUnsafe({ secret, password: PASSWORD }),
    http.execute,
  );
  // Without its end, which is some time after 2050: the browser has a clock of its own.
  const [session = ""] = (setUp.headers["set-cookie"] ?? "").split(";");
  const [name = "", value = ""] = session.split("=");

  // Whoever runs Loft from its sources has it on.
  yield* HttpClientRequest.delete(`${HOST}/api/auth/developer-mode`).pipe(
    HttpClientRequest.setHeaders({ cookie: session, origin: HOST }),
    http.execute,
  );

  const loft = yield* RpcClient.make(LoftRpcs).pipe(
    Effect.provideServiceEffect(
      RpcClient.Protocol,
      RpcClient.makeProtocolHttp(
        http.pipe(
          HttpClient.mapRequest((asked) =>
            asked.pipe(
              HttpClientRequest.prependUrl(`${HOST}/api/rpc`),
              HttpClientRequest.setHeaders({ cookie: session }),
            ),
          ),
        ),
      ),
    ),
    Effect.provide(RpcSerialization.layerNdjson),
  );

  const provider = { name: ProviderName.make("spaceport") };
  yield* loft["providers.save"]({
    ...provider,
    baseUrl: MODELS_AT,
    protocol: "openai-completions",
    key: { _tag: "None" },
    headers: [],
    offersAll: true,
  });
  yield* loft["providers.saveModels"]({
    ...provider,
    models: MODELS.map(({ id: model, name: called, window, efforts, price: [input, output] }) => ({
      id: model,
      own: { name: called, window, efforts, price: { input, output, cacheRead: input / 10, cacheWrite: input } },
    })),
  });
  const chosen = (model: string) => ModelId.make(`${provider.name}/${model}`);
  yield* loft["settings.change"]({ model: chosen("pilot-3"), smallModel: chosen("lookout-mini") });
  const [local] = yield* loft["environments.list"]();
  if (local === undefined) {
    return yield* new NotTold({ what: "there is no environment" });
  }
  const { id: environmentId, target, zones } = local;
  yield* loft["environments.update"]({ environmentId, name: "workshop", target, zones });
  const [zone] = yield* loft["zones.list"]();
  if (zone === undefined) {
    return yield* new NotTold({ what: "there is no zone" });
  }

  const threads = new Map<string, string>();
  const projects = new Map<string, string>();
  const told = PROJECTS.flatMap((project) => project.threads.map((thread) => ({ project, thread }))).toSorted(
    (one, other) => other.thread.ago - one.thread.ago,
  );
  for (const [at, { project, thread }] of told.entries()) {
    yield* setTime(NOW - thread.ago * MINUTE);
    let projectId = projects.get(project.name);
    if (projectId === undefined) {
      const made = yield* loft["projects.create"]({
        newId: id(1, projects.size + 1),
        parentId: null,
        name: project.name,
        zoneId: zone.id,
        settings: {},
      });
      projectId = made.id;
      projects.set(project.name, projectId);
      yield* loft["projects.equip"]({ projectId: made.id, attach: [environmentId] });
      if (project.folder !== undefined) {
        yield* loft["folders.add"]({ projectId: made.id, environmentId, path: `${home}/${project.folder}` });
      }
    }
    const projectHere = (yield* loft["projects.list"]()).find((one) => one.id === projectId);
    if (projectHere === undefined) {
      return yield* new NotTold({ what: `there is no project ${project.name}` });
    }
    const started = yield* loft["threads.start"]({
      newId: id(2, at + 1),
      place: { projectId: projectHere.id },
      model: chosen(thread.model),
      effort: null,
      level: thread.level,
      message: { text: thread.asked, attachmentIds: [] },
    });
    threads.set(thread.title, started.id);
    if (thread.isAllowedFirst === true) {
      yield* Effect.gen(function* () {
        const [asked] = yield* loft["requests.ofThread"]({ threadId: started.id });
        const { id: requestId } = yield* Effect.fromNullishOr(asked);
        yield* loft["requests.answer"]({ requestId, answer: { _tag: "Approved" } });
      }).pipe(Effect.retry(often));
    }
    yield* Effect.gen(function* () {
      const [here] = yield* loft["threads.some"]({ threadIds: [started.id] });
      const asks = (yield* loft["requests.ofThread"]({ threadId: started.id })).some(({ answer }) => answer === null);
      const is = asks
        ? "asking"
        : here?.state === "running"
          ? "working"
          : here?.unread === true
            ? undefined
            : "starting";
      return is === thread.ends ? undefined : yield* new NotTold({ what: `${thread.title} is ${is ?? "at rest"}` });
    }).pipe(Effect.retry(often));
    yield* loft["threads.update"]({
      threadId: started.id,
      title: thread.title,
      ...(thread.isUnread === true ? {} : { unread: false }),
    });
  }
  yield* setTime(NOW);
  return { address: HOST, cookie: { name, value }, threads };
}, Effect.provide(Http));
export type Told = Effect.Success<ReturnType<typeof tellStory>>;
