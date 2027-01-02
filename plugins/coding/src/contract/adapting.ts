import { isThrottling } from "@distilled.cloud/core/category";
import * as Retry from "@distilled.cloud/core/retry";
import type { LfsPointer } from "@loft/domain/LfsPointer";
import * as JsonText from "@loft/utils/JsonText";
import * as UrlPath from "@loft/utils/UrlPath";
import type { ConfigError } from "@distilled.cloud/core/config";
import type * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as HttpClient from "effect/http/HttpClient";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpClientResponse from "effect/http/HttpClientResponse";

import type { RepositoryAt } from "./Adapters.ts";
import { ForgeProblem, commentsOf } from "./Forge.ts";
import { isSameText } from "./sameText.ts";
export { LISTED } from "./listed.ts";
export { pathOn } from "../pages.ts";
import type { AsSeen, Comment, Entry, WholeFile } from "./Forge.ts";
import { makeLogReader } from "./jobLog.ts";
import type { LogLine, LogRead, LogWanted } from "./jobLog.ts";
import { accepted, answered, problemOfAnswer } from "./problem.ts";

/** The most that is read of what a pull request or an issue has: comments, files, checks. */
export const MOST = 500;
/** The most labels that are looked through for one. */
export const LABELS = 2000;
/** The most repositories of an account that somebody may choose from: each hundred of them is one more answer to wait for. */
export const OWN = 300;

export const upTo = <A, E, R>(items: Stream.Stream<A, E, R>, most = MOST): Effect.Effect<Array<A>, E, R> =>
  Stream.runCollect(Stream.take(items, most));

export const tooMany = () =>
  new ForgeProblem({ reason: { _tag: "Refused" }, detail: `This finds more than ${MOST}. Narrow it down.` });
/** All of a search that is compared with the last time. */
export const allOf = <A, E, R>(items: Stream.Stream<A, E, R>): Effect.Effect<Array<A>, E | ForgeProblem, R> =>
  Effect.filterOrFail(upTo(items, MOST + 1), (found) => found.length <= MOST, tooMany);

/** Fails if something is otherwise by now than who wants to change it has seen. */
export const asSeen = (
  { title, body, commit }: AsSeen = {},
  now: { readonly title: string; readonly body: string; readonly commit?: string | undefined },
): Effect.Effect<void, ForgeProblem> => {
  const detail =
    commit !== undefined && commit !== now.commit
      ? "There are new commits since you looked. Look at them first."
      : title !== undefined && !isSameText(title, now.title)
        ? "Somebody has changed the title since you began."
        : body !== undefined && !isSameText(body, now.body)
          ? "Somebody has changed the description since you began."
          : undefined;
  return detail === undefined ? Effect.void : Effect.fail(new ForgeProblem({ reason: { _tag: "Changed" }, detail }));
};

/** None where the host has no such thing, or none that the account may see. */
export const ifThere = <A>(asked: Effect.Effect<A, ForgeProblem>): Effect.Effect<ReadonlyArray<A>, ForgeProblem> =>
  asked.pipe(
    Effect.map((one) => [one]),
    Effect.catchReasons("ForgeProblem", { Forbidden: () => Effect.succeed([]), Missing: () => Effect.succeed([]) }),
  );

export const saidOf = (comments: ReadonlyArray<Comment>): ReadonlyArray<Entry> =>
  comments.map((comment) => ({ _tag: "Said", comment }));

const startOf = (entry: Entry): number => commentsOf(entry)[0]?.at ?? 0;
/** Hosts answer with each kind of entry by itself. */
export const inOrder = (entries: ReadonlyArray<Entry>): ReadonlyArray<Entry> =>
  entries.toSorted((one, other) => startOf(one) - startOf(other));

/** GraphQL has no other way to read, and what is written by it here may be done twice: a thread is resolved or not. */
const isReading = ({ method, url }: HttpClientRequest.HttpClientRequest): boolean =>
  method === "GET" || method === "HEAD" || url.endsWith("/graphql");

/**
 * How hosts are asked again, for one use of a client. It has a rule of its own, by which a comment could stand there
 * twice in the person's name, as an answer that is lost says nothing of whether it was written.
 *
 * - From the first request on that writes, nothing is asked again. It goes by the requests, so no write can be forgotten.
 * - What was refused as too much is not asked again either: the account has to rest.
 */
const askingOnce = (http: HttpClient.HttpClient) => {
  // The rule is asked without an effect.
  let hasWritten = false;
  const client = HttpClient.tapRequest(http, (request) =>
    Effect.sync(() => {
      hasWritten ||= !isReading(request);
    }),
  );
  const policy: Retry.Factory = (last) => {
    const usual = Retry.makeDefault(last);
    return { ...usual, while: (error) => !hasWritten && !isThrottling(error) && usual.while?.(error) === true };
  };
  return { client, policy };
};

interface Asking<Own, Rule> {
  /** Of the host, for people. */
  readonly name: string;
  readonly http: HttpClient.HttpClient;
  /** What the client needs of its own, such as whom it signs in as. */
  readonly own: Layer.Layer<Own, ConfigError>;
  /** By what the client finds its rule. */
  readonly retry: Context.Key<Rule, Retry.Policy>;
}

/** Runs what asks a host by its client, each time as one use of it. */
export const asking = <Own, Rule>({ name, http, own, retry }: Asking<Own, Rule>) => {
  const services = Layer.unwrap(
    Effect.sync(() => {
      const { client, policy } = askingOnce(http);
      return Layer.mergeAll(own, Layer.succeed(HttpClient.HttpClient, client), Layer.succeed(retry, policy));
    }),
  );
  return <A, E extends { readonly _tag: string; readonly message: string }>(
    effect: Effect.Effect<A, E, Layer.Success<typeof services>>,
  ): Effect.Effect<A, ForgeProblem> => effect.pipe(Effect.provide(services), answered(name));
};

/** So often a host sends whoever asks for a picture to somewhere else. */
const TURNS = 5;
/** Where it sends them from `address`, if it does. */
const nextOf = (address: string, response: HttpClientResponse.HttpClientResponse): URL | undefined => {
  const next = ({ headers }: HttpClientResponse.HttpClientResponse) => {
    const to = URL.parse(headers["location"] ?? "", address);
    return to !== null && (to.protocol === "https:" || to.protocol === new URL(address).protocol) ? to : undefined;
  };
  return HttpClientResponse.matchStatus(response, {
    301: next,
    302: next,
    303: next,
    307: next,
    308: next,
    orElse: () => undefined,
  });
};

interface StoredAt {
  readonly http: HttpClient.HttpClient;
  /** Of the host, for people. */
  readonly name: string;
  /** Without it, the requests to these places say themselves who asks. */
  readonly token?: Redacted.Redacted;
  readonly range: string | undefined;
  /** Where the host may have it: the next one is asked if there is nothing. */
  readonly places: ReadonlyArray<HttpClientRequest.HttpClientRequest>;
  /** What is wanted, for people. */
  readonly what: string;
}

/**
 * Gets a file that a host keeps. The token goes to the addresses of the host itself, and to none that these lead to: files are
 * mostly in a storage of somebody else, whose address says by itself that one may.
 */
export const storedFrom = ({
  http,
  name,
  token,
  range,
  places,
  what,
}: StoredAt): Effect.Effect<HttpClientResponse.HttpClientResponse, ForgeProblem> => {
  const ask = (request: HttpClientRequest.HttpClientRequest) =>
    http
      .execute(range === undefined ? request : HttpClientRequest.setHeader(request, "range", range))
      .pipe(Effect.provideService(FetchHttpClient.RequestInit, { redirect: "manual" }));
  return Effect.gen(function* () {
    for (const place of places) {
      let response = yield* ask(token === undefined ? place : HttpClientRequest.bearerToken(place, token));
      let next = nextOf(place.url, response);
      for (let turn = 0; next !== undefined && turn < TURNS; turn += 1) {
        response = yield* ask(HttpClientRequest.get(next.href));
        next = nextOf(next.href, response);
      }
      const found = yield* HttpClientResponse.matchStatus(response, {
        200: (answer) => Effect.succeed(answer),
        206: (answer) => Effect.succeed(answer),
        404: () => Effect.undefined,
        orElse: (answer) => problemOfAnswer(name, answer),
      });
      if (found !== undefined) {
        return found;
      }
    }
    return yield* new ForgeProblem({ reason: { _tag: "Missing" }, detail: `${name} has no such ${what}.` });
  }).pipe(answered(name));
};
export const pictureFrom = (at: Omit<StoredAt, "what">) => storedFrom({ ...at, what: "picture" });

/** What a server of Git LFS answers: https://github.com/git-lfs/git-lfs/blob/main/docs/api/batch.md */
const Batch = Schema.Struct({
  objects: Schema.Array(
    Schema.Struct({
      actions: Schema.optionalKey(
        Schema.Struct({
          download: Schema.optionalKey(
            Schema.Struct({
              href: Schema.String,
              header: Schema.optionalKey(Schema.Record(Schema.String, Schema.String)),
            }),
          ),
        }),
      ),
    }),
  ),
});
const LFS_TYPE = "application/vnd.git-lfs+json";

interface InLfs extends Pick<StoredAt, "http" | "name" | "range"> {
  readonly at: RepositoryAt;
  readonly stored: LfsPointer;
}

/** Gets what Git LFS has beside a repository: the host says where that is, and signs the way there itself. */
export const storedInLfs = Effect.fn("storedInLfs")(function* ({ http, name, range, at, stored }: InLfs) {
  const { address, repository, token } = at;
  const { oid, size } = stored;
  const request = HttpClientRequest.post(
    UrlPath.make`${UrlPath.raw(address)}/${UrlPath.segments(repository)}.git/info/lfs/objects/batch`,
  ).pipe(
    // Any name does beside a token.
    HttpClientRequest.basicAuth("oauth2", token),
    HttpClientRequest.accept(LFS_TYPE),
    HttpClientRequest.bodyText(
      JsonText.of({ operation: "download", transfers: ["basic"], objects: [{ oid, size }] }),
      LFS_TYPE,
    ),
  );
  const { objects } = yield* http.execute(request).pipe(
    Effect.flatMap((said) =>
      HttpClientResponse.matchStatus(said, {
        200: (found) => HttpClientResponse.schemaBodyJson(Batch)(found),
        orElse: (refused) => problemOfAnswer(name, refused),
      }),
    ),
    answered(name),
  );

  const download = objects[0]?.actions?.download;
  const url = URL.parse(download?.href ?? "");
  const isSafe = url?.protocol === "https:" || url?.protocol === new URL(address).protocol;
  if (download === undefined || url === null || !isSafe) {
    return yield* new ForgeProblem({
      reason: { _tag: "Missing" },
      detail: `Git LFS of ${name} doesn't have this file.`,
    });
  }

  const place = HttpClientRequest.setHeaders(HttpClientRequest.get(url), download.header ?? {});
  return yield* storedFrom({ http, name, range, places: [place], what: "file" });
});

/** The most parts that the name of a branch is taken to have. */
const PARTS = 4;
/**
 * What an address of a file says after the repository: `feature/tides/docs/map.png`. Nobody can tell from that where the
 * name of the branch ends, so these are all ways to read it, the shortest name first.
 */
export function fileInRepository(rest: string): ReadonlyArray<{ readonly ref: string; readonly path: string }> {
  const parts = rest.replace(/^refs\/(?:heads|tags)\//, "").split("/");
  return Array.from({ length: Math.min(PARTS, parts.length - 1) }, (_, index) => ({
    ref: parts.slice(0, index + 1).join("/"),
    path: parts.slice(index + 1).join("/"),
  }));
}

/** The largest file that is read of a host, in bytes: the app shows no longer one of an environment either. */
export const LARGEST_FILE = 512 * 1024;

interface WholeAt extends Pick<StoredAt, "http" | "name"> {
  readonly token: Redacted.Redacted;
  /** Answers with the file as it is. */
  readonly at: HttpClientRequest.HttpClientRequest;
}
export const wholeFrom = ({ http, name, token, at }: WholeAt): Effect.Effect<WholeFile, ForgeProblem> =>
  Effect.gen(function* () {
    const response = yield* http.execute(HttpClientRequest.bearerToken(at, token)).pipe(
      Effect.flatMap((said) =>
        HttpClientResponse.matchStatus(said, {
          200: (found) => Effect.succeed(found),
          orElse: (refused) => problemOfAnswer(name, refused),
        }),
      ),
    );
    let size = 0;
    const pieces = yield* response.stream.pipe(
      Stream.tap((piece) =>
        Effect.sync(() => {
          size += piece.byteLength;
        }),
      ),
      Stream.takeUntil(() => size > LARGEST_FILE),
      Stream.runCollect,
    );
    if (size > LARGEST_FILE) {
      return { _tag: "Other", why: "large" } as const;
    }
    // A patch has the mark at the beginning of a file too.
    const decoder = new TextDecoder("utf-8", { ignoreBOM: true });
    const text = pieces.map((piece) => decoder.decode(piece, { stream: true })).join("") + decoder.decode();
    return text.includes("\0") ? ({ _tag: "Other", why: "noText" } as const) : ({ _tag: "Text", text } as const);
  }).pipe(answered(name));

interface LogAt {
  readonly http: HttpClient.HttpClient;
  /** Of the host, for people. */
  readonly name: string;
  readonly token: Redacted.Redacted;
  readonly check: string;
  /** Where the host has it. Only asked with the number of a job. */
  readonly at: (job: string) => string;
  readonly wanted: LogWanted;
  /** What the lines of a job mean, which are given in their order. */
  readonly meaning: (job: string) => Effect.Effect<(line: string) => LogLine, ForgeProblem>;
}

/** What is wanted of what a check printed. It is a text, which the clients of hosts do not expect. */
export const logOf = ({ http, name, token, check, at, wanted, meaning }: LogAt): Effect.Effect<LogRead, ForgeProblem> =>
  /^\d+$/.test(check)
    ? Effect.gen(function* () {
        const log = makeLogReader(wanted, yield* meaning(check));
        const response = yield* Effect.flatMap(
          http.execute(HttpClientRequest.bearerToken(HttpClientRequest.get(at(check)), token)),
          accepted(name),
        );
        yield* response.stream.pipe(
          Stream.decodeText(),
          Stream.runForEach((chunk) => Effect.sync(() => log.push(chunk))),
        );
        return log.read();
      }).pipe(answered(name))
    : Effect.fail(new ForgeProblem({ reason: { _tag: "Missing" }, detail: `${name} keeps no output of this check` }));
