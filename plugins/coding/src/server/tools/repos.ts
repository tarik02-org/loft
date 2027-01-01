import { isImage } from "@loft/domain/Attachment";
import * as Tool from "@loft/engine/Tool";
import { Caller } from "@loft/plugin/server/Caller";
import * as PluginTool from "@loft/plugin/server/PluginTool";
import { Tools } from "@loft/plugin/server/Tools";
import * as Iso from "@loft/utils/Iso";
import { growing } from "@loft/utils/Pause";
import * as UrlPath from "@loft/utils/UrlPath";
import * as Effect from "effect/Effect";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";

import type { MadeRepository, Release, Repos, RepositoryAt, Run } from "../../contract/Adapters.ts";
import { accountName, checkedOf } from "../../contract/Forge.ts";
import type { Account, AccountId, Check, ForgeProblem, RepositoryRef } from "../../contract/Forge.ts";
import { Repositories } from "../Repositories.ts";
import { LARGEST_READ, makePictures } from "../pictures.ts";
import { makeUsable, refused } from "../usable.ts";
import { LogPart, logOf, wantedOf } from "./answer.ts";
import { ReleaseListed, ReleaseRead, RepositoryMade, RunRead, RunStarted } from "./answers.ts";
import { makeGitTools } from "./git.ts";
import { As, makeKit, tool } from "./kit.ts";

const Repository = {
  repository: Schema.optionalKey(Schema.String),
  ...As,
};
interface Named {
  readonly repository: string | undefined;
  readonly account: string | undefined;
}
const RARE = { rareFor: "making and forking repositories, releases, running workflows" };

const CREATE = PluginTool.makeAction({ plugin: "coding", name: "create-repository", does: "make the repository" });
const RUN = PluginTool.makeAction({ plugin: "coding", name: "run-workflow", does: "run *" });
const RELEASE = PluginTool.makeAction({ plugin: "coding", name: "release", does: "make a release of" });

/** How often a run is looked at: soon at first, as many are short. */
const LOOKS = growing({ first: "15 seconds", longest: "2 minutes" });
/** For about an hour a host may not answer. */
const PATIENCE = { schedule: LOOKS, times: 30 };

/** Hosts know a run by its number only some moments after they have started it. */
const FRESH = {
  schedule: Schedule.spaced("3 seconds"),
  times: 5,
  while: ({ reason }: ForgeProblem) => reason._tag === "Missing",
};
const runAs = ({ id, url, ref, commit }: Pick<Run, "id" | "url" | "ref" | "commit">) => ({
  run: id,
  url,
  ...(ref === undefined ? {} : { ref }),
  ...(commit === undefined ? {} : { commit }),
});

const listedAs = ({ tag, url, title, isDraft, isPrerelease, at }: Release): ReleaseListed => ({
  tag,
  url,
  title,
  ...(isDraft ? { isDraft } : {}),
  ...(isPrerelease ? { isPrerelease } : {}),
  published: at === null ? null : Iso.of(at),
});
const readAs = (release: Release) => ({
  ...listedAs(release),
  files: release.files,
  notes: release.notes,
});

const jobAs = ({ id, name, state, hasLog }: Check) => (hasLog ? { name, state, job: id } : { name, state });

/** Whose a new one becomes: `acme/app`, or `app` alone for one of the account's own. Groups can be in groups. */
const placeFor = (repository: string, { person }: Pick<Account, "person">) => {
  const at = repository.lastIndexOf("/");
  const [owner, name] = at === -1 ? [person.login, repository] : [repository.slice(0, at), repository.slice(at + 1)];
  if (owner === "" || name === "" || !UrlPath.canHold(repository)) {
    return refused(`"${repository}" is not the name of a repository, such as acme/app or app.`);
  }
  const isOwn = owner.toLowerCase() === person.login.toLowerCase();
  return Effect.succeed({ owner: isOwn ? undefined : owner, name, full: `${owner}/${name}` });
};

/** What agents do with repositories as a whole. */
export const repoTools = Tools.addMade(
  Effect.gen(function* () {
    const { accounts, using, meant, areUseful } = yield* makeKit();
    const repositories = yield* Repositories;
    const pictures = yield* makePictures;
    const gitTools = yield* makeGitTools();
    const usable = yield* makeUsable;

    /** Asks about a repository, with an account that may do that there. */
    const asking = Effect.fnUntraced(function* <A>(
      { repository, account }: Named,
      ask: (repos: Repos, at: RepositoryAt) => Effect.Effect<A, ForgeProblem>,
    ) {
      const { threadId } = yield* Caller;
      return yield* using(meant.repository("repos", repository, account), ({ accountId, repository: name }) =>
        accounts.askRepos(accountId, (repos, host) => ask(repos, { ...host, repository: name }), threadId),
      );
    });

    const made = Effect.fnUntraced(function* (accountId: AccountId, one: MadeRepository) {
      // Somebody may have asked for it before it was there.
      yield* Effect.ignore(repositories.look({ accountId, repository: one.repository }), {
        log: "Debug",
        message: "A new repository was not looked at",
      });
      const { repository, url, clone, isPublic } = one;
      return { repository, url, clone, isPublic };
    });

    const kindsOf = Effect.fnUntraced(function* (
      { accountId }: RepositoryRef,
      wanted: Readonly<Record<"draft" | "prerelease", boolean>>,
    ) {
      const has = yield* accounts.askRepos(accountId, ({ releasesAs }) => Effect.succeed(releasesAs));
      const missing = (["draft", "prerelease"] as const).find((kind) => wanted[kind] && !has.includes(kind));
      return missing === undefined ? undefined : yield* refused(`On its host a release cannot be a ${missing}.`);
    });

    return {
      set: "repos",
      areUseful: areUseful("repos"),
      insteadOfLogin: usable("repos", undefined).pipe(
        Effect.map((all) =>
          all
            .filter(({ problem }) => problem === null)
            .map((account) => ({
              address: account.address,
              use: `Loft is signed in as ${accountName(account)}, and \`git\` is not: use \`repos__pull\` for \`git fetch\` and \`git pull\`, which fetches all branches at once, \`repos__clone\` for \`git clone\`, and \`repos__push\` for \`git push\`.`,
            })),
        ),
        Effect.catchTag("ForgeProblem", () => Effect.succeed([])),
      ),
      instructions:
        "To clone, fetch or pull, or push, use `repos__clone`, `repos__pull` and `repos__push`, and commit with `git` as always. The other `repos__` tools make or fork a repository, make a release or run a workflow (on GitLab a pipeline). Loft is signed in for all of them: do not ask for a token or a login for Git, and do not look for `gh` or `glab`.",
      tools: [
        ...gitTools,
        tool({
          name: "create",
          ...RARE,
          category: "write",
          description: "Makes an empty repository, for only its members to see.",
          input: Schema.Struct({
            repository: Schema.NonEmptyString.annotate({
              description: "`acme/app` for an organization or a group, or `app` for the account itself",
            }),
            ...As,
            description: Schema.optionalKey(Schema.String),
            isPublic: Schema.optionalKey(Schema.Boolean.annotate({ description: "For all to see" })),
          }),
          output: RepositoryMade,
          asks: {
            action: CREATE,
            of: Effect.fnUntraced(function* ({ repository, account, description = "", isPublic = false }) {
              const by = yield* meant.host("repos", account);
              const { full } = yield* placeFor(repository, by);
              return [
                {
                  category: isPublic ? "dangerous" : "write",
                  target: full,
                  detail: [`${isPublic ? "Public" : "Private"}, on ${new URL(by.address).host}`, description]
                    .filter((line) => line !== "")
                    .join("\n\n"),
                  ...(isPublic ? { doubt: "It is public: everybody sees what comes into it." } : {}),
                },
              ];
            }),
          },
          run: Effect.fnUntraced(function* ({ repository, account, description, isPublic = false }) {
            const { threadId } = yield* Caller;
            const by = yield* meant.host("repos", account);
            const { owner, name } = yield* placeFor(repository, by);
            const one = yield* accounts.askRepos(
              by.id,
              (repos, host) => repos.create(host, { owner, name, description, isPublic }),
              threadId,
            );
            return yield* made(by.id, one);
          }),
        }),
        tool({
          name: "fork",
          ...RARE,
          category: "write",
          description: "Forks a repository. It may take a moment until the fork can be cloned.",
          input: Schema.Struct({
            ...Repository,
            to: Schema.optionalKey(
              Schema.NonEmptyString.annotate({
                description: "`acme/app`, or `app` for the account itself; under the same name without it",
              }),
            ),
          }),
          output: RepositoryMade,
          run: Effect.fnUntraced(function* ({ repository, account, to }) {
            const { threadId } = yield* Caller;
            return yield* using(
              meant.repository("repos", repository, account),
              Effect.fnUntraced(function* ({ accountId, repository: from }) {
                const by = (yield* accounts.list).find(({ id }) => id === accountId);
                const { owner, name } =
                  to === undefined || by === undefined
                    ? { owner: undefined, name: undefined }
                    : yield* placeFor(to, by);
                const one = yield* accounts.askRepos(
                  accountId,
                  (repos, host) => repos.fork({ ...host, repository: from }, { owner, name }),
                  threadId,
                );
                return yield* made(accountId, one);
              }),
            );
          }),
        }),
        PluginTool.make({
          name: "read_picture",
          rareFor: "looking at pictures in pull requests and issues",
          category: "read",
          description: "Shows you a picture that a pull request, an issue or a comment has.",
          input: Schema.Struct({
            ...Repository,
            address: Schema.NonEmptyString.annotate({ description: "As the text has it" }),
          }),
          run: Effect.fnUntraced(
            function* ({ repository, account, address }) {
              const { name, type, bytes } = yield* using(
                meant.picture(address, { repository, account }),
                ({ accountId, repository: found }) =>
                  pictures({ accountId, repository: found, address }, { most: LARGEST_READ }),
              );
              const image = { mimeType: type, bytes: yield* Stream.mkUint8Array(bytes) };
              return isImage(image)
                ? { text: name, images: [image] }
                : yield* refused(`${name} is ${type}, which you cannot be shown.`);
            },
            Effect.catchTag("ForgeProblem", Tool.toFailure),
          ),
        }),
        tool({
          name: "list_releases",
          ...RARE,
          category: "read",
          description: "Lists the releases of a repository, the newest first.",
          input: Schema.Struct(Repository),
          output: Schema.Array(ReleaseListed),
          run: Effect.fnUntraced(function* ({ repository, account }) {
            const all = yield* asking({ repository, account }, (repos, at) => repos.releases(at));
            return all.map(listedAs);
          }),
        }),
        tool({
          name: "read_release",
          ...RARE,
          category: "read",
          description: "Reads a release with its notes.",
          input: Schema.Struct({
            ...Repository,
            tag: Schema.optionalKey(Schema.NonEmptyString.annotate({ description: "The latest one without it" })),
          }),
          output: ReleaseRead,
          run: Effect.fnUntraced(function* ({ repository, account, tag }) {
            return readAs(yield* asking({ repository, account }, (repos, at) => repos.release(at, tag)));
          }),
        }),
        tool({
          name: "create_release",
          ...RARE,
          category: "dangerous",
          description: "Makes a release, of a tag that is there or of a new one.",
          input: Schema.Struct({
            ...Repository,
            tag: Schema.NonEmptyString,
            from: Schema.optionalKey(
              Schema.NonEmptyString.annotate({
                description: "The branch or commit that a new tag is made of; the main branch without it",
              }),
            ),
            title: Schema.optionalKey(Schema.NonEmptyString),
            notes: Schema.String.annotate({ description: "Markdown." }),
            isDraft: Schema.optionalKey(Schema.Boolean.annotate({ description: "Not seen yet. Only GitHub has it" })),
            isPrerelease: Schema.optionalKey(Schema.Boolean.annotate({ description: "Only GitHub has it" })),
          }),
          output: ReleaseRead,
          asks: {
            action: RELEASE,
            of: Effect.fnUntraced(function* ({
              repository,
              account,
              tag,
              from = "the main branch",
              title,
              notes,
              isDraft = false,
              isPrerelease = false,
            }) {
              const ref = yield* meant.repository("repos", repository, account);
              yield* kindsOf(ref, { draft: isDraft, prerelease: isPrerelease });
              return [
                {
                  category: isDraft ? "write" : "dangerous",
                  target: ref.repository,
                  detail: [
                    `${isDraft ? "A draft of " : ""}${tag}${isPrerelease ? ", a prerelease" : ""}. If there is no such tag, it is made of ${from}.`,
                    ...(title === undefined ? [] : [title]),
                    notes,
                  ].join("\n\n"),
                },
              ];
            }),
          },
          run: Effect.fnUntraced(function* ({
            repository,
            account,
            tag,
            from,
            title,
            notes,
            isDraft = false,
            isPrerelease = false,
          }) {
            const release = { tag, from, title, notes, isDraft, isPrerelease };
            return readAs(yield* asking({ repository, account }, (repos, at) => repos.createRelease(at, release)));
          }),
        }),
        tool({
          name: "run_workflow",
          ...RARE,
          category: "dangerous",
          // Its target is one workflow, so that a leave for the tests is none for a release.
          mayBeUsual: true,
          description:
            "Runs a workflow of GitHub Actions that has `workflow_dispatch`, or a pipeline of GitLab. `repos__read_run` says what comes of it.",
          input: Schema.Struct({
            ...Repository,
            workflow: Schema.optionalKey(
              Schema.NonEmptyString.annotate({ description: "On GitHub: its file, such as `release.yml`" }),
            ),
            ref: Schema.optionalKey(
              Schema.NonEmptyString.annotate({ description: "A branch or a tag; the main branch without it" }),
            ),
            inputs: Schema.optionalKey(
              Schema.Record(Schema.String, Schema.Union([Schema.String, Schema.Finite, Schema.Boolean])),
            ),
            variables: Schema.optionalKey(
              Schema.Record(Schema.String, Schema.String).annotate({ description: "On GitLab: CI/CD variables" }),
            ),
          }),
          output: RunStarted,
          asks: {
            action: RUN,
            mayBeForOthers: true,
            of: Effect.fnUntraced(function* ({ repository, account, workflow, ref, inputs = {}, variables = {} }) {
              const { repository: name, workflow: file } = yield* asking({ repository, account }, (repos, at) =>
                repos.runOf(at, workflow),
              );
              return [
                {
                  target: file === undefined ? name : `${name}:${file}`,
                  does: `run ${file ?? "the pipeline"} of ${name}`,
                  about: `On ${ref ?? "the main branch"}`,
                  detail: [...Object.entries(inputs), ...Object.entries(variables)]
                    .map(([key, value]) => `${key}: ${value}`)
                    .join("\n"),
                },
              ];
            }),
          },
          run: Effect.fnUntraced(function* ({ repository, account, workflow, ref, inputs = {}, variables = {} }) {
            const { id, url } = yield* asking({ repository, account }, (repos, at) =>
              repos.start(at, { workflow, ref, inputs, variables }),
            );
            const run = yield* asking({ repository, account }, (repos, at) => repos.run(at, id)).pipe(
              Effect.retry(FRESH),
              // It runs, whatever is known of it.
              Effect.catchTag("ForgeProblem", () => Effect.succeed({ id, url, ref, commit: undefined })),
            );
            return runAs(run);
          }),
        }),
        tool({
          name: "read_run",
          ...RARE,
          category: "read",
          leavable: true,
          description:
            "Reads how a run of a workflow or a pipeline is, with its jobs. With `untilOver` it answers once that is over: never poll.",
          input: Schema.Struct({
            ...Repository,
            run: Schema.Int,
            untilOver: Schema.optionalKey(Schema.Boolean),
          }),
          output: RunRead,
          run: Effect.fnUntraced(function* ({ repository, account, run: id, untilOver: waits = false }) {
            // Which account it is each time anew: it may be gone from here by then.
            const look = asking({ repository, account }, (repos, at) => repos.run(at, id)).pipe(Effect.retry(FRESH));
            const run = yield* waits
              ? look.pipe(
                  Effect.retry({
                    ...PATIENCE,
                    while: ({ reason }) => reason._tag === "Unavailable" || reason._tag === "Busy",
                  }),
                  Effect.repeat({ schedule: LOOKS, until: (now) => checkedOf([now]) !== "pending" }),
                )
              : look;
            return {
              ...runAs(run),
              state: run.state,
              jobs: run.jobs.map(jobAs),
            };
          }),
        }),
        tool({
          name: "read_run_log",
          ...RARE,
          category: "read",
          description:
            "Reads what a job of a run printed: where it failed, or else the end. `text` or `from` get another part.",
          input: Schema.Struct({
            ...Repository,
            job: Schema.String.annotate({ description: "Its `job` in `repos__read_run`" }),
            ...LogPart,
          }),
          output: Schema.String,
          run: Effect.fnUntraced(function* ({ repository, account, job, ...part }, { inScript }) {
            const { threadId } = yield* Caller;
            const log = yield* using(meant.repository("code", repository, account), ({ accountId, repository: name }) =>
              accounts.askCode(
                accountId,
                (code, host) => code.checkLog({ ...host, repository: name }, job, wantedOf(part, inScript)),
                threadId,
              ),
            );
            return logOf(log);
          }),
        }),
      ],
    };
  }),
);
