import { describe, expect, it } from "@effect/vitest";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as HttpClient from "effect/http/HttpClient";
import type * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpClientResponse from "effect/http/HttpClientResponse";

import * as TestClock from "effect/testing/TestClock";
import * as GitHub from "./GitHub.ts";
import * as Preview from "./Preview.ts";
import * as Registry from "./Registry.ts";

const api = "https://api.github.test";

const versionJson = (id: number) => ({
  id,
  name: `sha256:${id}`,
  created_at: "2026-01-01T00:00:00Z",
  metadata: { container: { tags: [`pr-${id}`] } },
});

const decodeBody = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Json));
/** Nothing for one that is no JSON. */
const bodyOf = ({ body }: HttpClientRequest.HttpClientRequest) =>
  body._tag === "Uint8Array" ? Option.getOrUndefined(decodeBody(new TextDecoder().decode(body.body))) : undefined;
/** What a release or a file of it is to be from now on. */
const patch = Schema.decodeUnknownSync(
  Schema.Struct({
    name: Schema.optionalKey(Schema.String),
    body: Schema.optionalKey(Schema.String),
    draft: Schema.optionalKey(Schema.Boolean),
    tag_name: Schema.optionalKey(Schema.String),
  }),
);
const isDraft = Schema.is(Schema.Struct({ draft: Schema.Literal(true) }));

/** As a person writes it: what is asked for in any order, and a tag with its slash. */
const plain = ({ origin, pathname, searchParams }: URL) => {
  const asked = [...searchParams].toSorted(([one], [other]) => other.localeCompare(one));
  const query = asked.map(([name, value]) => `${name}=${value}`).join("&");
  return `${origin}${pathname.replaceAll("%2F", "/")}${query === "" ? "" : `?${query}`}`;
};
const layerOver = (client: HttpClient.HttpClient) =>
  GitHub.layer.pipe(
    Layer.provide(Layer.succeed(HttpClient.HttpClient, client)),
    Layer.provide(
      ConfigProvider.layer(
        ConfigProvider.fromUnknown({ GITHUB_REPOSITORY: "acme/widget", GH_TOKEN: "token", GITHUB_API_URL: api }),
      ),
    ),
  );
/**
 * GitHub's API as far as the client goes: `routes` answers by method and URL, anything else is a 404. Every request
 * is recorded as `METHOD url`.
 */
const gitHubOver = (routes: Record<string, (body: Schema.Json | undefined) => Response>) => {
  const requests: Array<string> = [];
  const client = HttpClient.make((request, url) =>
    Effect.sync(() => {
      const key = `${request.method} ${plain(url)}`;
      requests.push(key);
      const route = routes[key];
      return HttpClientResponse.fromWeb(
        request,
        route === undefined ? new Response(null, { status: 404 }) : route(bodyOf(request)),
      );
    }),
  );
  return { requests, layer: layerOver(client) };
};

const file = (name: string) => ({ name, bytes: new Uint8Array() });
/** A file of a release, whose digest is what is in it. */
const added = (name: string, text: string, id: number) => ({
  id,
  name,
  digest: `sha256:${text}`,
  created_at: new Date(id * 1000).toISOString(),
});
const missing = () => new Response(null, { status: 404 });

describe("GitHub", () => {
  it.effect("reads every page of an organization's package versions", () => {
    const versions = `${api}/orgs/acme/packages/container/widget/versions`;
    const { requests, layer } = gitHubOver({
      [`GET ${versions}?per_page=100`]: () =>
        Response.json([versionJson(1), versionJson(2)], {
          headers: {
            link: `<${versions}?per_page=100&page=2>; rel="next", <${versions}?per_page=100&page=2>; rel="last"`,
          },
        }),
      [`GET ${versions}?per_page=100&page=2`]: () =>
        Response.json([versionJson(3)], {
          headers: {
            link: `<${versions}?per_page=100&page=1>; rel="prev", <${versions}?per_page=100&page=1>; rel="first"`,
          },
        }),
    });
    return Effect.gen(function* () {
      const github = yield* GitHub.GitHub;
      const found = yield* github.packageVersions;
      expect(found.map((each) => each.id)).toEqual([1, 2, 3]);
      expect(requests).toEqual([`GET ${versions}?per_page=100`, `GET ${versions}?per_page=100&page=2`]);
    }).pipe(Effect.provide(layer));
  });

  it.effect("deletes a package version", () => {
    const version = `${api}/orgs/acme/packages/container/widget/versions/7`;
    const { requests, layer } = gitHubOver({ [`DELETE ${version}`]: () => new Response(null, { status: 204 }) });
    return Effect.gen(function* () {
      const github = yield* GitHub.GitHub;
      yield* github.deletePackageVersion(7);
      expect(requests).toEqual([`DELETE ${version}`]);
    }).pipe(Effect.provide(layer));
  });

  it.effect("tells a package not pushed yet from a failure", () => {
    const { layer } = gitHubOver({});
    return Effect.gen(function* () {
      const github = yield* GitHub.GitHub;
      const error = yield* Effect.flip(github.packageVersions);
      expect(error).toBeInstanceOf(GitHub.PackageNotFound);
      const failed = yield* Effect.flip(github.deletePackageVersion(7));
      expect(failed).toBeInstanceOf(GitHub.GitHubError);
      expect(failed.status).toEqual(404);
    }).pipe(Effect.provide(layer));
  });

  it.effect("takes nothing else that is missing for a package that was never pushed", () => {
    const versions = `${api}/orgs/acme/packages/container/widget/versions`;
    const next = `<${versions}?per_page=100&page=2>; rel="next"`;
    const { layer } = gitHubOver({
      [`GET ${versions}?per_page=100`]: () => Response.json([versionJson(1)], { headers: { link: next } }),
    });
    return Effect.gen(function* () {
      const { packageVersions } = yield* GitHub.GitHub;
      expect(yield* Effect.flip(packageVersions)).toBeInstanceOf(GitHub.GitHubError);
    }).pipe(Effect.provide(layer));
  });

  it.effect("keeps one comment of its own on a pull request, and leaves those of others", () => {
    const mark = "<!-- preview -->";
    const comments = new Map([[1, `I read "${mark}"`]]);
    const all = `${api}/repos/acme/widget/issues/7/comments`;
    const write = (id: number) => (body: Schema.Json | undefined) => {
      const text = patch(body).body ?? "";
      comments.set(id, text);
      return Response.json({ id, body: text });
    };
    const { layer } = gitHubOver({
      [`GET ${all}?per_page=100`]: () => Response.json([...comments].map(([id, body]) => ({ id, body }))),
      [`POST ${all}`]: write(2),
      [`PATCH ${api}/repos/acme/widget/issues/comments/2`]: write(2),
      [`DELETE ${api}/repos/acme/widget/issues/comments/2`]: () => {
        comments.delete(2);
        return new Response(null, { status: 204 });
      },
    });
    return Effect.gen(function* () {
      const github = yield* GitHub.GitHub;
      yield* github.renewComment(7, mark, "one");
      yield* github.renewComment(7, mark, "two");
      expect([...comments.values()]).toEqual([`I read "${mark}"`, `${mark}\ntwo`]);
      yield* github.deleteComment(7, mark);
      yield* github.deleteComment(7, mark);
      expect([...comments.keys()]).toEqual([1]);
    }).pipe(Effect.provide(layer));
  });

  it.effect("deletes a release with its tag, and what is left of one", () => {
    const isThere = { release: true, tag: true };
    const gone = (what: keyof typeof isThere) => () => {
      isThere[what] = false;
      return new Response(null, { status: 204 });
    };
    const { layer } = gitHubOver({
      [`GET ${api}/repos/acme/widget/releases/tags/pr-7`]: () =>
        isThere.release ? Response.json({ id: 5, upload_url: "", body: "" }) : missing(),
      [`GET ${api}/repos/acme/widget/git/ref/tags/pr-7`]: () =>
        isThere.tag ? Response.json({ ref: "refs/tags/pr-7" }) : missing(),
      [`DELETE ${api}/repos/acme/widget/releases/5`]: gone("release"),
      [`DELETE ${api}/repos/acme/widget/git/refs/tags/pr-7`]: gone("tag"),
    });
    return Effect.gen(function* () {
      const github = yield* GitHub.GitHub;
      yield* github.deleteRelease("pr-7");
      expect(isThere).toEqual({ release: false, tag: false });
      isThere.tag = true;
      yield* github.deleteRelease("pr-7");
      expect(isThere.tag).toBe(false);
      yield* github.deleteRelease("pr-7");
    }).pipe(Effect.provide(layer));
  });

  it.effect("tells whether a tag is there", () => {
    const { layer } = gitHubOver({
      [`GET ${api}/repos/acme/widget/git/ref/tags/v0.1.0`]: () => Response.json({ ref: "refs/tags/v0.1.0" }),
    });
    return Effect.gen(function* () {
      const github = yield* GitHub.GitHub;
      expect(yield* github.hasTag("v0.1.0")).toBe(true);
      expect(yield* github.hasTag("v0.2.0")).toBe(false);
    }).pipe(Effect.provide(layer));
  });

  it.effect("fails if GitHub does not say whether a tag is there", () => {
    const { layer } = gitHubOver({
      [`GET ${api}/repos/acme/widget/git/ref/tags/v0.1.0`]: () => new Response("Bad gateway", { status: 502 }),
    });
    return Effect.gen(function* () {
      const github = yield* GitHub.GitHub;
      expect((yield* Effect.flip(github.hasTag("v0.1.0"))).status).toBe(502);
    }).pipe(Effect.provide(layer));
  });

  it.effect("sends a file again where the line broke, in the place of the part that is there", () => {
    const releases = `${api}/repos/acme/widget/releases`;
    const uploads = "https://uploads.github.test/repos/acme/widget/releases/5/assets";
    let part: { readonly id: number; readonly name: string } | undefined;
    let whole = 0;
    const { layer } = gitHubOver({
      [`POST ${releases}`]: () => Response.json({ id: 5, upload_url: `${uploads}{?name,label}` }, { status: 201 }),
      [`POST ${uploads}?name=loft.tar.gz`]: () => {
        if (part !== undefined) {
          return new Response(null, { status: 422 });
        }
        if (whole === 0) {
          whole += 1;
          part = { id: 7, name: "loft.tar.gz" };
          return new Response(null, { status: 502 });
        }
        whole += 1;
        return new Response(null, { status: 201 });
      },
      [`GET ${releases}/5/assets?per_page=100`]: () =>
        Response.json([{ id: 6, name: "SHA256SUMS" }, ...(part === undefined ? [] : [part])]),
      [`DELETE ${releases}/assets/7`]: () => {
        part = undefined;
        return new Response(null, { status: 204 });
      },
      [`PATCH ${releases}/5`]: () => Response.json({}),
    });
    return Effect.gen(function* () {
      const github = yield* GitHub.GitHub;
      const made = yield* Effect.forkChild(github.createRelease("v0.1.0", "The first.", [file("loft.tar.gz")], true));
      yield* TestClock.adjust("1 minute");
      yield* Fiber.join(made);
      expect([whole, part]).toEqual([2, undefined]);
    }).pipe(Effect.provide(layer));
  });

  it.effect("shows a release only once its files are there", () => {
    const release = `${api}/repos/acme/widget/releases/5`;
    const uploads = "https://uploads.github.test/repos/acme/widget/releases/5/assets";
    const files: Array<string> = [];
    /** What everybody could load whenever it was shown. */
    const shown: Array<ReadonlyArray<string>> = [];
    const show = (body: Schema.Json | undefined) => {
      if (!isDraft(body)) {
        shown.push([...files]);
      }
    };
    const { layer } = gitHubOver({
      [`POST ${api}/repos/acme/widget/releases`]: (body) => {
        files.length = 0;
        show(body);
        return Response.json({ id: 5, upload_url: `${uploads}{?name,label}` }, { status: 201 });
      },
      ...Object.fromEntries(
        ["SHA256SUMS", "loft.tar.gz"].map((name) => [
          `POST ${uploads}?name=${name}`,
          () => {
            files.push(name);
            return new Response(null, { status: 201 });
          },
        ]),
      ),
      [`PATCH ${release}`]: (body) => {
        show(body);
        return Response.json({});
      },
    });
    return Effect.gen(function* () {
      const github = yield* GitHub.GitHub;
      yield* github.createRelease("v0.1.0", "The first.", [file("SHA256SUMS"), file("loft.tar.gz")], true);
      expect(shown).toEqual([["SHA256SUMS", "loft.tar.gz"]]);

      yield* Effect.flip(github.createRelease("v0.1.0", "The first.", [file("SHA256SUMS"), file("lost.tar.gz")], true));
      expect(shown).toHaveLength(1);
    }).pipe(Effect.provide(layer));
  });

  const releases = `${api}/repos/acme/widget/releases`;
  const uploads = "https://uploads.github.test/9";

  it.effect(
    "removes only unfinished previews of this pull across pages even without a published release or tag",
    () => {
      const draft = { tag_name: "pr-7", name: "Preview of #7", draft: true, prerelease: true };
      const pending = new Set([1, 2]);
      const remove = (id: number) => () => (pending.delete(id) ? new Response(null, { status: 204 }) : missing());
      const { layer } = gitHubOver({
        [`GET ${api}/repos/acme/widget/issues/7/comments?per_page=100`]: () => Response.json([]),
        [`GET ${api}/orgs/acme/packages/container/widget/versions?per_page=100`]: () => Response.json([]),
        [`GET ${releases}?per_page=100`]: () =>
          Response.json(
            [
              ...(pending.has(1) ? [{ ...draft, id: 1 }] : []),
              { ...draft, id: 3, tag_name: "pr-70" },
              { ...draft, id: 4, name: "Manual" },
              { ...draft, id: 5, prerelease: false },
              { ...draft, id: 6, draft: false },
              { ...draft, id: 7, tag_name: "nightly", name: "Nightly" },
            ],
            { headers: { link: `<${releases}?per_page=100&page=2>; rel="next"` } },
          ),
        [`GET ${releases}?per_page=100&page=2`]: () => Response.json(pending.has(2) ? [{ ...draft, id: 2 }] : []),
        [`DELETE ${releases}/1`]: remove(1),
        [`DELETE ${releases}/2`]: remove(2),
      });

      return Effect.gen(function* () {
        yield* Preview.remove(7);
        expect(pending.size).toBe(0);
        yield* Preview.remove(7);
      }).pipe(
        Effect.provide(layer),
        Effect.provideService(Registry.Registry, { childDigests: () => Effect.succeed([]) }),
      );
    },
  );

  it.effect("lists only published nightly tags, newest first across pages", () => {
    const newest = "v0.1.0-nightly.20261226.0012345";
    const older = "v0.1.0-nightly.20261226.fffffff";
    const release = { draft: false, prerelease: true, published_at: "2026-12-26T14:00:00Z" };
    const { layer } = gitHubOver({
      [`GET ${releases}?per_page=100`]: () =>
        Response.json(
          [
            { ...release, tag_name: "nightly" },
            { ...release, tag_name: "pr-1" },
            { ...release, tag_name: "v0.1.0-nightly.20261225.1234567-mine" },
            { ...release, tag_name: "v0.1.0" },
            { ...release, tag_name: newest, draft: true, published_at: null },
            { ...release, tag_name: older, prerelease: false },
            { ...release, tag_name: older, published_at: "2026-12-26T10:00:00Z" },
          ],
          { headers: { link: `<${releases}?per_page=100&page=2>; rel="next"` } },
        ),
      [`GET ${releases}?per_page=100&page=2`]: () => Response.json([{ ...release, tag_name: newest }]),
    });
    return Effect.gen(function* () {
      const github = yield* GitHub.GitHub;
      expect(yield* github.nightlies).toEqual([newest, older]);
    }).pipe(Effect.provide(layer));
  });

  it.effect("targets the tested commit, not master at publication time, and never makes a nightly latest", () => {
    const tag = "v0.1.0-nightly.20261226.c0ffee1";
    const commit = "c0ffee1".padEnd(40, "0");
    const sent: Array<Schema.Json | undefined> = [];
    const { layer } = gitHubOver({
      [`GET ${releases}?per_page=100`]: () => Response.json([{ tag_name: tag, id: 7, draft: true, prerelease: true }]),
      [`DELETE ${releases}/7`]: () => new Response(null, { status: 204 }),
      [`POST ${releases}`]: (body) => {
        sent.push(body);
        return Response.json({ id: 8, upload_url: uploads }, { status: 201 });
      },
      [`POST ${uploads}?name=bundle.json.sig`]: () => new Response(null, { status: 201 }),
      [`PATCH ${releases}/8`]: (body) => {
        sent.push(body);
        return Response.json({});
      },
    });
    return Effect.gen(function* () {
      const github = yield* GitHub.GitHub;
      const draft = yield* github.draftNightly(tag, commit, "Notes", [file("bundle.json.sig")]);
      expect(sent).toMatchObject([
        { tag_name: tag, target_commitish: commit, body: "Notes", prerelease: true, draft: true },
      ]);
      yield* github.publishNightly(draft);
      expect(sent[1]).toMatchObject({ draft: false, make_latest: "false" });
    }).pipe(Effect.provide(layer));
  });

  const NIGHTLY = "Nightly (0.2.0)";
  /** The prerelease `nightly` with these files, if it is there, and what everybody finds in it after each request. */
  const nightlyWith = (names: ReadonlyArray<string> | undefined, { mayTag = true, loses = "" } = {}) => {
    const files = new Map((names ?? []).map((name, at) => [at + 1, { id: at + 1, name, of: "before" }]));
    let release = names === undefined ? undefined : { name: "Nightly (0.1.0)", body: "both are old", draft: false };
    let tagged = "before";
    let next = 100;
    let isNamed = true;
    const shown = new Array<ReadonlyArray<string>>();
    const look = () => {
      shown.push(
        release === undefined || release.draft ? [] : [...files.values()].map(({ name, of }) => `${name} ${of}`),
      );
    };
    const about = () => ({ id: 9, tag_name: "nightly", ...release, upload_url: `${uploads}{?name,label}` });
    const client = HttpClient.make((request, url) =>
      Effect.sync(() => {
        const [method, path] = [request.method, plain(url)];
        const asset = Number(/assets\/(\d+)$/.exec(path)?.[1] ?? 0);
        const done = (() => {
          if (path === `${releases}/tags/nightly`) {
            return release === undefined || !isNamed ? new Response(null, { status: 404 }) : Response.json(about());
          }
          if (method === "POST" && path === releases) {
            release = { name: NIGHTLY, body: "", draft: true };
            return Response.json(about(), { status: 201 });
          }
          if (method === "POST" && path.startsWith(uploads)) {
            const name = url.searchParams.get("name") ?? "";
            const isLost = loses !== "" && name.startsWith(loses);
            // GitHub takes no second file by a name.
            if (isLost || [...files.values()].some((one) => one.name === name)) {
              return new Response(null, { status: 422 });
            }
            next += 1;
            files.set(next, { id: next, name, of: "now" });
            return new Response(null, { status: 201 });
          }
          if (path.startsWith(`${releases}/9/assets`)) {
            return Response.json([...files.values()]);
          }
          if (method === "DELETE" && asset > 0) {
            files.delete(asset);
            return new Response(null, { status: 204 });
          }
          if (method === "PATCH" && asset > 0) {
            const { name = "" } = patch(bodyOf(request));
            const old = files.get(asset);
            if (old === undefined || [...files.values()].some((one) => one.name === name)) {
              return new Response(null, { status: 422 });
            }
            files.set(asset, { ...old, name });
            return Response.json({ id: asset, name });
          }
          if (method === "PATCH" && path === `${releases}/9`) {
            const { tag_name: named, ...said } = patch(bodyOf(request));
            // It takes the tag from a draft where nobody says it again.
            isNamed = named === "nightly" || said.draft === false;
            release = { name: "", body: "", draft: false, ...release, ...said };
            return Response.json(about());
          }
          if (path.endsWith("/git/ref/tags/nightly")) {
            return Response.json({});
          }
          if (path.endsWith("/git/refs/tags/nightly") && mayTag) {
            tagged = "c0ffee";
            return Response.json({});
          }
          return Response.json({ message: "Resource not accessible by integration" }, { status: 403 });
        })();
        look();
        return HttpClientResponse.fromWeb(request, done);
      }),
    );
    const now = () => ({
      tagged,
      name: release?.name,
      body: release?.body,
      files: [...files.values()].map(({ name, of }) => `${name} ${of}`).toSorted(),
    });
    return { layer: layerOver(client), now, shown };
  };
  const renewal = {
    tag: "nightly",
    files: [file("bundle.json"), file("bundle-2.zip")],
    owns: (name: string) => name.startsWith("bundle"),
    notes: (before: string) => before.replace("both are", "one is"),
    moved: { commit: "c0ffee", title: NIGHTLY },
  };
  const BEFORE = ["bundle.json", "bundle-1.zip", "app.exe"];

  it.effect("renews a part of the prerelease, and leaves the other as it was", () => {
    // Of a run that was broken off, and of the other part, which is being renewed too.
    const { layer, now, shown } = nightlyWith([...BEFORE, "bundle.json.new", "app.exe.new"]);
    return Effect.gen(function* () {
      const github = yield* GitHub.GitHub;
      expect(yield* github.renewPrerelease(renewal)).toBe(true);
      const after = {
        tagged: "c0ffee",
        name: NIGHTLY,
        body: "one is old",
        files: ["app.exe before", "app.exe.new before", "bundle-2.zip now", "bundle.json now"],
      };
      expect(now()).toEqual(after);
      // A Loft that has read what was there before may still get it, until the new one can be read.
      const first = shown.findIndex((all) => all.includes("bundle.json now"));
      expect(shown.slice(0, first - 1).every((all) => all.includes("bundle.json before"))).toBe(true);
      expect(shown[first]).toContain("bundle-2.zip now");
      // As when the step after it has failed, and the job runs again.
      expect(yield* github.renewPrerelease(renewal)).toBe(true);
      expect(now()).toEqual(after);
    }).pipe(Effect.provide(layer));
  });

  it.effect("leaves the prerelease as it was where a file does not arrive", () => {
    const { layer, now } = nightlyWith(BEFORE, { loses: "bundle-2" });
    return Effect.gen(function* () {
      const { renewPrerelease } = yield* GitHub.GitHub;
      const before = now();
      yield* Effect.flip(renewPrerelease(renewal));
      expect(now()).toEqual({ ...before, files: [...before.files, "bundle.json.new now"].toSorted() });
    }).pipe(Effect.provide(layer));
  });

  it.effect("leaves the prerelease as it was where GitHub does not let the commit be tagged", () => {
    const { layer, now } = nightlyWith(BEFORE, { mayTag: false });
    return Effect.gen(function* () {
      const { renewPrerelease } = yield* GitHub.GitHub;
      const before = now();
      expect(yield* renewPrerelease(renewal)).toBe(false);
      expect(now()).toEqual(before);
    }).pipe(Effect.provide(layer));
  });

  it.effect("makes the prerelease where there is none, and shows it once its files are there", () => {
    const { layer, now, shown } = nightlyWith(undefined);
    return Effect.gen(function* () {
      const { renewPrerelease } = yield* GitHub.GitHub;
      expect(yield* renewPrerelease(renewal)).toBe(true);
      expect(now()).toMatchObject({ tagged: "c0ffee", files: ["bundle-2.zip now", "bundle.json now"] });
      expect(shown.filter((all) => all.length === 1)).toEqual([]);
    }).pipe(Effect.provide(layer));
  });

  /** The prerelease `edge` with these files, by what is in them, and whether everybody found whole builds all the time. */
  const edgeWith = (before: Readonly<Record<string, string>> | undefined, { loses = "" } = {}) => {
    const files = new Map(Object.entries(before ?? {}).map(([name, text], id) => [id, added(name, text, id)]));
    let release = before === undefined ? undefined : { name: "one", body: "of one", draft: false };
    let next = 100;
    const uploaded = new Array<string>();
    const broken = new Array<string>();
    const about = () => ({ id: 9, tag_name: "edge", ...release, upload_url: `${uploads}{?name,label}` });
    const client = HttpClient.make((request, url) =>
      Effect.sync(() => {
        const [method, path] = [request.method, plain(url)];
        const done = (() => {
          if (path === `${releases}/tags/edge`) {
            return release === undefined || release.draft ? missing() : Response.json(about());
          }
          if (path === `${releases}?per_page=100`) {
            return Response.json([]);
          }
          if (method === "POST" && path === releases) {
            release = { name: "", body: "", draft: true };
          }
          if (method === "PATCH" || (method === "POST" && path === releases)) {
            release = { name: "", body: "", draft: false, ...release, ...patch(bodyOf(request)) };
            return Response.json(about());
          }
          if (method === "POST" && request.body._tag === "Uint8Array") {
            const name = url.searchParams.get("name") ?? "";
            // GitHub takes no second file by a name.
            if (name === loses || [...files.values()].some((one) => one.name === name)) {
              return new Response(null, { status: 422 });
            }
            next += 1;
            files.set(next, added(name, new TextDecoder().decode(request.body.body), next));
            uploaded.push(name);
            return new Response(null, { status: 201 });
          }
          if (method === "DELETE") {
            files.delete(Number(path.split("/").at(-1)));
            return new Response(null, { status: 204 });
          }
          return Response.json([...files.values()]);
        })();
        const texts = new Set([...files.values()].map(({ name, digest }) => `${name} ${digest}`));
        if (
          release?.draft === false &&
          !["bundle", "update"].every((kind) => texts.has(`${kind}-${release?.name} sha256:${release?.name}`))
        ) {
          broken.push(`${method} ${path}`);
        }
        return HttpClientResponse.fromWeb(request, done);
      }),
    );
    const names = () => [...files.values()].map(({ name }) => name).toSorted();
    return { layer: layerOver(client), names, uploaded, broken, now: () => release };
  };
  const advance = {
    tag: "edge",
    commit: "c0ffee",
    title: "two",
    notes: "of two",
    files: ["bundle-two two", "program-a a", "update-two two"].map((one) => {
      const [name = "", text = ""] = one.split(" ");
      return { name, bytes: new TextEncoder().encode(text), sha256: text };
    }),
    stale: (names: ReadonlyArray<string>) => names.filter((name) => name.endsWith("-zero")),
  };
  const ONE = { "bundle-zero": "zero", "bundle-one": "one", "update-one": "one", "program-a": "a" };

  it.effect("leads from one whole Edge build to the next, also after a run that was broken off", () => {
    const { layer, names, uploaded, broken, now } = edgeWith({ ...ONE, "update-two": "another build of two" });
    return Effect.gen(function* () {
      const { advancePrerelease, titleOf } = yield* GitHub.GitHub;
      yield* advancePrerelease(advance);
      expect(broken).toEqual([]);
      expect(yield* titleOf("edge")).toBe("two");
      expect(now()).toMatchObject({ body: "of two", draft: false });
      expect(uploaded).toEqual(["bundle-two", "update-two"]);
      expect(names()).toEqual(["bundle-one", "bundle-two", "program-a", "update-one", "update-two"]);
    }).pipe(Effect.provide(layer));
  });

  it.effect("stays with the Edge build before where a file of the next does not arrive", () => {
    const { layer, broken, now } = edgeWith(ONE, { loses: "update-two" });
    return Effect.gen(function* () {
      const { advancePrerelease } = yield* GitHub.GitHub;
      yield* Effect.flip(advancePrerelease(advance));
      expect(broken).toEqual([]);
      expect(now()).toMatchObject({ name: "one", body: "of one" });
    }).pipe(Effect.provide(layer));
  });

  it.effect("makes the prerelease of Edge with the first build", () => {
    const { layer, names, broken, now } = edgeWith(undefined);
    return Effect.gen(function* () {
      const { advancePrerelease, titleOf } = yield* GitHub.GitHub;
      expect(yield* titleOf("edge")).toBeUndefined();
      yield* advancePrerelease(advance);
      expect(broken).toEqual([]);
      expect(now()).toMatchObject({ name: "two", draft: false });
      expect(names()).toEqual(["bundle-two", "program-a", "update-two"]);
    }).pipe(Effect.provide(layer));
  });

  it.effect("knows whether a check run has succeeded on a commit", () => {
    const runsOf = (sha: string, checkRuns: ReadonlyArray<object>, headers?: Record<string, string>) => ({
      [`GET ${api}/repos/acme/widget/commits/${sha}/check-runs?per_page=100&check_name=passed`]: () =>
        Response.json(
          { total_count: checkRuns.length, check_runs: checkRuns },
          headers === undefined ? undefined : { headers },
        ),
    });
    const { layer } = gitHubOver({
      ...runsOf("passed-sha", [{ id: 1, name: "passed", status: "completed", conclusion: "success" }]),
      ...runsOf("failed-sha", [{ id: 2, name: "passed", status: "completed", conclusion: "failure" }]),
      ...runsOf("running-sha", [{ id: 3, name: "passed", status: "in_progress", conclusion: null }]),
      ...runsOf("empty-sha", []),
      ...runsOf("paged-sha", [{ id: 4, name: "passed", status: "completed", conclusion: "failure" }], {
        link: `<${api}/repos/acme/widget/commits/paged-sha/check-runs?check_name=passed&per_page=100&page=2>; rel="next"`,
      }),
      [`GET ${api}/repos/acme/widget/commits/paged-sha/check-runs?per_page=100&page=2&check_name=passed`]: () =>
        Response.json({
          total_count: 2,
          check_runs: [{ id: 5, name: "passed", status: "completed", conclusion: "success" }],
        }),
    });
    return Effect.gen(function* () {
      const { hasPassedCheck } = yield* GitHub.GitHub;
      const results = yield* Effect.forEach(
        ["passed-sha", "failed-sha", "running-sha", "empty-sha", "paged-sha"],
        (sha) => hasPassedCheck(sha, "passed"),
      );
      expect(results).toEqual([true, false, false, false, true]);
    }).pipe(Effect.provide(layer));
  });
});
