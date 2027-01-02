import type { CredentialRef } from "@loft/domain/Credential";
import type { PagePlace } from "@loft/domain/Site";
import { Passwords } from "@loft/plugin/server/Passwords";
import type { LoginToFill, PasswordCall } from "@loft/plugin/server/Passwords";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as HttpClient from "effect/http/HttpClient";

import type { Browser } from "../Browser.ts";
import { Browsers } from "./Browsers.ts";
import { FieldsSeen } from "./fields.ts";
import { inFrames } from "./page/inFrames.ts";
import type { Within } from "./page/inFrames.ts";
import { loginFields } from "./page/loginFields.ts";
import { makeHolding } from "./holdingKeys.ts";
import { failed, makePagePlace } from "./pagePlace.ts";
import { runCode, lastWatched, targetsOf } from "./session.ts";
import type { SessionRoutes } from "./session.ts";

/** Before what code of Loft answers, among what the browser says itself. */
const ANSWER = "loft: ";
const WITHIN = 15_000;
const encode = Schema.encodeSync(Schema.fromJsonString(Schema.Json));
const decodeSeen = Schema.decodeUnknownEffect(
  Schema.fromJsonString(Schema.Struct({ ...FieldsSeen.fields, frame: Schema.NullOr(Schema.Int) })),
);
const codeOf = (within: Within): string =>
  `return ${encode(ANSWER)} + JSON.stringify(await (${String(inFrames)})(page, ${String(loginFields)}, ${encode({ ...within })}));`;
/** What the browser says of its own trouble may have the code in it that ran there, and so what was filled in. */
const NOT_SAID = failed("The browser did not do it. Look at the page, and try again.");

const NAMES = ["username", "password", "code"] as const;
/** What a login did in a page. A passkey is ready in it, for the button of the site. */
export const Filled = Schema.Literals([...NAMES, "passkey"]);

interface FillWanted {
  readonly routes: SessionRoutes;
  /** Without it, the tab that was watched last. */
  readonly tab?: number | undefined;
  readonly login?: CredentialRef | undefined;
  readonly why: string;
  readonly onTab?: (tab: number) => void;
}

/** Puts logins into the fields that a page has now. Opening it, sending it and going on is for whoever asks. */
const makeFilling = Effect.fn("makeFilling")(function* () {
  const browsers = yield* Browsers;
  const passwords = yield* Passwords;
  const placeOf = yield* makePagePlace();
  const hold = yield* makeHolding();
  const http = yield* HttpClient.HttpClient;
  const withHttp = Effect.provideService(HttpClient.HttpClient, http);

  const run = Effect.fnUntraced(
    function* (routes: SessionRoutes, tab: number, within: Within) {
      const { text } = yield* runCode(routes, { tab, code: codeOf(within), timeoutMs: WITHIN });
      const line = text.split("\n").find((one) => one.startsWith(ANSWER));
      return yield* decodeSeen(line?.slice(ANSWER.length));
    },
    withHttp,
    Effect.catchTag(["ToolFailure", "SchemaError"], () => NOT_SAID),
  );
  const tabOf = (routes: SessionRoutes, tab: number | undefined) =>
    Effect.map(withHttp(targetsOf(routes)), (all) =>
      tab === undefined ? lastWatched(all) : all.find((one) => one.tab === tab),
    );

  /** The page of a tab, with what it has for a login. */
  const lookAt = Effect.fnUntraced(function* (
    browser: Browser,
    { routes, tab, onTab }: Pick<FillWanted, "routes" | "tab" | "onTab">,
  ) {
    const target = yield* tabOf(routes, tab);
    if (target === undefined || !/^https?:/.test(target.url)) {
      return yield* failed("This is no page of a site. Open the one with the form first.");
    }
    onTab?.(target.tab);
    const seen = yield* run(routes, target.tab, {});
    return { target, seen, page: yield* placeOf(browser, seen.url) };
  });

  /** Finds the fields, has the login opened for the page that has them, and fills them in. */
  const fill = Effect.fnUntraced(function* <E>(
    browser: Browser,
    where: Pick<FillWanted, "routes" | "tab" | "onTab">,
    {
      hasPasskey,
      open,
    }: {
      /** Whether it is for a login with a passkey, which needs no field. */
      readonly hasPasskey: (page: PagePlace) => Effect.Effect<boolean, E>;
      readonly open: (page: PagePlace) => Effect.Effect<LoginToFill & { readonly ref: CredentialRef }, E>;
    },
  ) {
    const { routes } = where;
    const { target, seen, page } = yield* lookAt(browser, where);
    if (!NAMES.some((name) => seen[name]) && !(yield* hasPasskey(page))) {
      const others = seen.fields.length === 0 ? "It has none at all." : `It has: ${seen.fields.join(", ")}.`;
      return yield* failed(`There is no field for a login now on “${seen.title}” (${seen.url}). ${others}`);
    }
    const login = yield* open(page);
    const { username, password, before, passkey } = login;
    const code = seen.code ? yield* login.codeNow : undefined;
    const now = yield* run(routes, target.tab, {
      frame: seen.frame,
      filling: {
        origin: new URL(seen.url).origin,
        username,
        password: Redacted.value(password),
        ...(before === undefined ? {} : { before: Redacted.value(before) }),
        ...(code === undefined ? {} : { code: Redacted.value(code) }),
      },
    });
    const filled = NAMES.filter((name) => now[name]);
    const isOnlyKey = Redacted.value(password) === "";
    const holding = hold(`${browser.id} ${target.tab}`, { routes, target: target.id, login });
    // Where there is a password too, it does without: some Apertures let nobody hold one.
    const isHeld =
      isOnlyKey || passkey !== undefined
        ? yield* isOnlyKey ? holding : Effect.orElseSucceed(holding, () => false)
        : false;
    if (filled.length === 0 && !isHeld) {
      return yield* failed(
        seen.code && !seen.username && !seen.password && code === undefined
          ? `The page asks for a code, and ${login.ref} has none. The person may have it.`
          : "Nothing was filled in, as the page is another one now. Look at it, and try again.",
      );
    }
    return { tab: target.tab, login: login.ref, filled: [...filled, ...(isHeld ? (["passkey"] as const) : [])] };
  });

  const choose = Effect.fnUntraced(function* (by: PasswordCall, page: PagePlace) {
    const fitting = yield* passwords.forPage(by, page);
    const [first, ...others] = fitting;
    if (first === undefined) {
      const site = page._tag === "Web" ? new URL(page.url).host : `port ${page.port}`;
      return yield* failed(
        `There is no login for ${site} here. The person can add one in Settings → Keychain with this site, or sign in themselves in the tab.`,
      );
    }
    return others.length === 0
      ? first.ref
      : yield* failed(
          `There are several. Say which with \`login\`: ${fitting.map(({ ref, username }) => `${ref}${username === undefined ? "" : ` (${username})`}`).join(", ")}`,
        );
  });

  return {
    forAgent: Effect.fn("Filling.forAgent")(function* (
      by: PasswordCall,
      browser: Browser,
      { login, why, ...where }: FillWanted,
    ) {
      return yield* fill(browser, where, {
        hasPasskey: (page) =>
          Effect.map(passwords.forPage(by, page), (all) =>
            all.some(({ ref, hasPasskey }) => hasPasskey && (ref === login || all.length === 1)),
          ),
        open: Effect.fnUntraced(function* (page) {
          const ref = login ?? (yield* choose(by, page));
          return { ...(yield* passwords.take(by, { ref, page, why, at: browser.label })), ref };
        }),
      });
    }),
    /** What a new login is for, by the page that a tab shows: whose it is, and how long a password may be there. */
    pageAt: Effect.fnUntraced(function* (browser: Browser, where: Pick<FillWanted, "routes" | "tab">) {
      const { target, seen, page } = yield* lookAt(browser, where);
      return { tab: target.tab, page, longest: seen.longest };
    }),
    choose,
    /** The logins for the page of a tab that a person looks at. */
    loginsAt: Effect.fnUntraced(function* (browser: Browser, tab: number) {
      const url = (yield* tabOf(yield* browsers.reach(browser), tab))?.url ?? "";
      return /^https?:/.test(url)
        ? yield* passwords.ofPerson.forPage(browser.projectId, yield* placeOf(browser, url))
        : [];
    }),
    forPerson: Effect.fn("Filling.forPerson")(function* (browser: Browser, tab: number, ref: CredentialRef) {
      const routes = yield* browsers.reach(browser);
      yield* fill(
        browser,
        { routes, tab },
        {
          hasPasskey: (page) =>
            Effect.map(passwords.ofPerson.forPage(browser.projectId, page), (all) =>
              all.some((one) => one.ref === ref && one.hasPasskey),
            ),
          open: (page) =>
            Effect.map(passwords.ofPerson.open(browser.projectId, { ref, page }), (login) => ({ ...login, ref })),
        },
      );
    }),
  };
});

export class Filling extends Context.Service<Filling, Effect.Success<ReturnType<typeof makeFilling>>>()(
  "@loft/plugin-aperture/server/Filling",
) {}
export const FillingLive = Layer.effect(Filling, makeFilling());
