// @module-tag database
import { MethodId, ServiceId } from "@loft/domain/Connection";
import { CredentialRef } from "@loft/domain/Credential";
import { onlyIn } from "@loft/domain/Zones";
import { CodingRpcs } from "@loft/plugin-coding/CodingRpcs";
import { ForgeKind } from "@loft/plugin-coding/contract/Forge";
import { codingPlugin } from "@loft/plugin-coding/server/plugin";
import { atlassianPluginAt } from "@loft/plugin-atlassian/server/plugin";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";
import * as Scope from "effect/Scope";
import { expect, it } from "@effect/vitest";

import { CLIENT, startService } from "./support/fakes/serviceServer.ts";
import { PASSWORD, cookieOf, makeMachine, signIn } from "./support/loft/apiServer.ts";
import { askPlugin } from "./support/loft/openPage.ts";
import { forFile } from "./support/forFile.ts";
import { signedInBy, startSignIn } from "./support/kits/serviceSignIn.ts";

const scope = await forFile(Effect.scope);

/** The sites that the person let Loft into, for tests to change. */
const open = new Set(["one", "two"]);
const nobody = Response.json({ code: 401, message: "Unauthorized" }, { status: 401 });

/** Atlassian: where people sign in, the gateway for all sites, and the sites, each below a path of its own. */
const atlassian = await forFile(
  Scope.provide(
    startService({
      more: ({ origin, pathname }, login) => {
        const [, tenant] = /^\/(\w+)\/_edge\/tenant_info$/.exec(pathname) ?? [];
        if (tenant !== undefined) {
          return Response.json({ cloudId: `id-${tenant}` });
        }
        if (login === undefined) {
          return nobody.clone();
        }
        if (pathname === "/oauth/token/accessible-resources") {
          const siteOf = (name: string, scopes: ReadonlyArray<string>) => ({
            id: `id-${name}`,
            url: `${origin}/${name}`,
            name: `Site ${name}`,
            scopes,
          });
          return Response.json([
            ...[...open].flatMap((name) => [siteOf(name, ["read:jira-work"]), siteOf(name, ["write:jira-work"])]),
            siteOf("wiki", ["search:confluence"]),
          ]);
        }
        if (pathname === "/ex/confluence/id-wiki/wiki/rest/api/user/current") {
          return Response.json({ accountId: `${login}-id`, displayName: "Ann Lee", email: `${login}@acme.dev` });
        }
        const [, name = "", path] = /^\/ex\/jira\/id-(\w+)\/rest\/api\/3(\/.*)$/.exec(pathname) ?? [];
        return path === "/myself"
          ? open.has(name)
            ? Response.json({ accountId: `${login}-id`, displayName: "Ann Lee", emailAddress: `${login}@acme.dev` })
            : nobody.clone()
          : undefined;
      },
    }),
    scope,
  ),
);
const { origin } = atlassian;

const machine = await forFile(makeMachine);
const server = await forFile(
  machine.start({}, { plugins: [codingPlugin, atlassianPluginAt({ auth: origin, api: origin })] }),
);
await forFile(server.request("POST /api/auth/setup", { body: { secret: server.setupSecret(), password: PASSWORD } }));
const session = await forFile(
  Effect.gen(function* () {
    return cookieOf(yield* signIn(server));
  }),
);

const forgesOver = askPlugin(server.host, { cookie: session }, "coding", CodingRpcs);
const run = <A, E>(effect: Effect.Effect<A, E, Scope.Scope>) => effect.pipe(Effect.scoped);

const loft = await forFile(server.loft({ cookie: session }));
const zones = await forFile(loft["zones.list"]());
const service = ServiceId.make("atlassian");
const kind = ForgeKind.make("atlassian");

const app = await forFile(
  run(
    loft["connections.createApp"]({
      name: null,
      service,
      address: origin,
      clientId: CLIENT.id,
      secret: Redacted.make(CLIENT.secret),
    }),
  ),
);

/** As the browser does it: to Atlassian's page, and back. */
const signInOnPage = Effect.fnUntraced(function* () {
  const started = yield* startSignIn(server, session, {
    service,
    address: origin,
    method: MethodId.make("oauth"),
    app,
    name: null,
    zones: onlyIn(...zones.map(({ id }) => id)),
    again: null,
    settings: "coding",
  });
  const { connection = "" } = yield* signedInBy(server, started);
  return { page: started.page, credential: CredentialRef.make(connection) };
});
const overview = (forges: Effect.Success<typeof forgesOver>) =>
  forges.accounts().pipe(
    Effect.map(({ accounts, sites }) => ({
      accounts: accounts.map(({ address, person, opens, problem }) => [address, person.login, opens, problem]),
      sites: sites.map(({ address }) => address),
    })),
  );

it.live("makes accounts of the sites that a person chooses from one sign-in, and sees which come and go", () =>
  Effect.gen(function* () {
    const { page, credential } = yield* signInOnPage();
    expect(Object.fromEntries(page.searchParams)).toMatchObject({
      audience: "api.atlassian.com",
      prompt: "consent",
      code_challenge_method: "S256",
      scope: "read:jira-work write:jira-work read:jira-user read:me offline_access",
    });
    const [one, two, three, wiki] = [`${origin}/one`, `${origin}/two`, `${origin}/three`, `${origin}/wiki`];
    yield* run(
      Effect.gen(function* () {
        const forges = yield* forgesOver;
        const found = yield* forges.sites({ kind, credential });
        expect(found).toEqual([
          { address: one, name: "Site one" },
          { address: two, name: "Site two" },
          { address: wiki, name: "Site wiki" },
        ]);
        yield* forges.addAccount({ kind, address: one, credential });
        expect(yield* overview(forges)).toEqual({
          accounts: [[one, "octocat@acme.dev", ["Jira"], null]],
          sites: [two, wiki],
        });

        yield* forges.addAccount({ kind, address: two, credential });
        open.delete("one");
        open.add("three");
        yield* forges.sites({ kind, credential });
        const changed = yield* overview(forges);
        expect(changed.accounts).toEqual([
          [one, "octocat@acme.dev", ["Jira"], expect.stringContaining("does not open this site any more")],
          [two, "octocat@acme.dev", ["Jira"], null],
        ]);
        expect(changed.sites).toEqual([three, wiki]);

        // Nothing of Jira is there, and Confluence says whose it is.
        yield* forges.addAccount({ kind, address: wiki, credential });
        expect((yield* overview(forges)).accounts.at(-1)).toEqual([wiki, "octocat@acme.dev", ["Confluence"], null]);

        open.add("one");
        yield* forges.sites({ kind, credential });
        expect((yield* overview(forges)).accounts).toEqual([
          [one, "octocat@acme.dev", ["Jira"], null],
          [two, "octocat@acme.dev", ["Jira"], null],
          [wiki, "octocat@acme.dev", ["Confluence"], null],
        ]);
      }),
    );
    // The token went to the gateway and to nobody else: the sites are asked only which they are.
    const withToken = atlassian.asked.filter(({ authorization }) => authorization?.startsWith("Bearer "));
    expect(withToken.every(({ path }) => /^\/(?:me|ex\/(?:jira|confluence)|oauth\/token)/.test(path))).toBe(true);
  }),
);

it.live("goes on with a token that was renewed, as each refresh token counts once", () =>
  Effect.gen(function* () {
    atlassian.now.expiresIn = 1;
    const { credential } = yield* signInOnPage();
    const before = atlassian.refreshes();
    // The next ones run out at once too.
    for (const _ of [1, 2]) {
      const found = yield* run(Effect.flatMap(forgesOver, (forges) => forges.sites({ kind, credential })));
      expect(found.map(({ name }) => name)).toContain("Site two");
    }
    expect(atlassian.refreshes() - before).toBe(2);
  }),
);
