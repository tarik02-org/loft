import { ZoneId } from "@loft/domain/Zone";
import { draw, typeInto } from "./draw.ts";

import { MethodId, OAuthAppId, ServiceId } from "@loft/domain/Connection";
import type { Connection, Connections, NewOAuthApp, OtherService, Service, StartSignIn } from "@loft/domain/Connection";
import { CredentialRef } from "@loft/domain/Credential";
import { McpServerName } from "@loft/domain/McpServer";
import { waitForSome, waitUntil } from "@loft/domain/testing/waiting";
import { useSignInField } from "@loft/plugin/kit/CredentialField";
import { useSignIn } from "@loft/plugin/kit/SignIn";
import type { SignedIn } from "@loft/plugin/kit/SignIn";
import { LoftProvider } from "@loft/plugin/host/LoftProvider";
import type { LoftProviderProps } from "@loft/plugin/host/LoftProvider";
import { DialogPresence, FormDialog } from "@loft/ui/dialogs";
import { Tips } from "@loft/ui/Tip";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";
import { useState } from "react";
import type { ComponentType } from "react";
import { flushSync } from "react-dom";
import { expect, it } from "vite-plus/test";

// The form with which a plugin asks whom to be at a service.

const method = (id: string, name: string) => ({ id: MethodId.make(id), name, hint: "", page: null });
const forge = {
  id: ServiceId.make("forge"),
  name: "Forge",
  address: "https://forge.example",
  isElsewhere: true,
  methods: [
    { _tag: "OAuth", ...method("page", "On its page"), address: null, needsSecret: true, scopes: [] },
    { _tag: "Token", ...method("token", "With a token") },
  ],
} as const;
const APP = OAuthAppId.make("0a1b2c3d-0000-4000-8000-000000000001");
const account = (login: string, more: Partial<Connection> = {}): Connection => ({
  ref: CredentialRef.make(`loft/${login}`),
  service: forge.id,
  address: forge.address,
  method: forge.methods[0].id,
  login,
  problem: null,
  app: APP,
  lacks: [],
  ...more,
});
const app = {
  id: APP,
  name: "Loft at work",
  service: forge.id,
  address: forge.address,
  clientId: "c",
  hasSecret: true,
  callback: null,
};

const nobody = () => Effect.die("Nobody asks for this here");
const nothing = () => undefined;

interface Did {
  readonly used: Array<SignedIn>;
  readonly started: Array<StartSignIn>;
  readonly made: Array<NewOAuthApp>;
  readonly described: Array<OtherService>;
}

/** What a test has the app do for the form. */
type Kit = Partial<Pick<LoftProviderProps["credentials"], "startSignIn" | "finishSignIn" | "onSignInBack">>;

const accountForm = (did: Did): ComponentType =>
  function AccountForm() {
    const signIn = useSignInField({ service: forge, settings: "keychain", whyNot: () => undefined, action: "Add" });
    return (
      <FormDialog
        title="New account"
        action={signIn.action}
        onClose={() => undefined}
        onSubmit={(form) =>
          signIn.save(form, (signedIn) => {
            did.used.push(signedIn);
            return Effect.void;
          })
        }
      >
        {signIn.field}
      </FormDialog>
    );
  };

/** Opens a form with these there, and keeps what is done. */
function open(
  { apps = [], connections = [] }: Partial<Pick<Connections, "apps" | "connections">>,
  formOf: (did: Did) => ComponentType = accountForm,
  more: Kit = {},
) {
  const did: Did = { used: [], started: [], made: [], described: [] };
  const Form = formOf(did);
  const kit = {
    zones: [],
    credentials: [],
    createCredential: nobody,
    removeCredential: nobody,
    moveCredential: nobody,
    PublicKey: () => null,
    CredentialUsers: () => null,
    CredentialUse: () => null,
    connect: nobody,
    saveService: (other: OtherService): Effect.Effect<Service> => {
      did.described.push(other);
      return Effect.succeed({
        ...forge,
        id: ServiceId.make("other-1"),
        name: other.name,
        methods: [forge.methods[0]],
      });
    },
    createApp: (made: NewOAuthApp) => {
      did.made.push(made);
      return Effect.succeed(APP);
    },
    startSignIn: (started: StartSignIn) => {
      did.started.push(started);
      return Effect.undefined;
    },
    finishSignIn: nobody,
    onSignInBack: () => nothing,
    ...more,
  };
  draw(
    <QueryClientProvider client={new QueryClient()}>
      <LoftProvider
        parts={{}}
        placeEntries={() => []}
        upload={() => Effect.never}
        zoneForNew={() => ZoneId.make("zone")}
        credentials={kit}
        projects={[]}
        zones={[]}
        levels={{ made: [], visible: [] }}
        models={[]}
        threads={[]}
        older={{ inProjects: [], bring: () => Promise.resolve(), bringOf: () => Promise.resolve() }}
        environments={[]}
        equipment={{ equipmentIn: () => [], whereElse: nothing, bringIn: nobody }}
        connections={{ services: [forge], apps, connections }}
        turnedOff={{ list: [], set: () => {} }}
        signedIn={null}
        isAway={false}
        properties={{ light: {}, dark: {} }}
      >
        <Tips>
          <Form />
        </Tips>
      </LoftProvider>
    </QueryClientProvider>,
  );
  return did;
}
const inDialog = (query: string) => [...document.querySelectorAll<HTMLElement>(`[role=dialog] ${query}`)];
const rows = () => inDialog("ul button").map(({ textContent }) => textContent);
const press = (words: string) =>
  Effect.sync(() => inDialog("button").find(({ textContent }) => textContent.includes(words))).pipe(
    waitForSome(`the button that says ${words}`),
    Effect.map((button) => {
      flushSync(() => {
        button.click();
      });
    }),
    Effect.runPromise,
  );
const until = (what: string, isSo: () => boolean) =>
  Effect.runPromise(waitUntil(what, (yes: boolean) => yes)(Effect.sync(isSo)));
const fill = (name: string, value: string) => {
  const [field] = inDialog(`input[name=${name}]`);
  if (field instanceof HTMLInputElement) {
    field.value = value;
  }
};

it("uses an account with one press, without another sign-in", async () => {
  const did = open({ apps: [app], connections: [account("ann")] });
  await until("the list", () => rows().length === 4);
  expect(rows()[0]).toContain("ann on forge.example");
  await press("ann on forge.example");
  await until("the account to be used", () => did.used.length > 0);
  expect(did).toEqual({
    used: [{ credential: "loft/ann", address: forge.address, isNew: false }],
    started: [],
    made: [],
    described: [],
  });
});

it("leads to the service at once by an app that there is, and for what an account lacks", async () => {
  const did = open({ apps: [app], connections: [account("ann", { lacks: ["admin"] })] });
  await press("Needs admin");
  await until("the way there", () => did.started.length === 1);
  expect(did.started).toMatchObject([{ app: APP, again: "loft/ann", method: "page" }]);
  // It takes no other press until it is through with the first.
  await until("the way there", () => {
    flushSync(() => {
      inDialog("ul button")
        .find(({ textContent }) => textContent.includes("Loft at work"))
        ?.click();
    });
    return did.started.length === 2;
  });
  expect(did.started[1]).toMatchObject({ app: APP, again: null, service: forge.id, address: forge.address });
  expect(did.used).toEqual([]);
});

it("has an app registered with another address where the service may not take that of Loft", async () => {
  const did = open({});
  await press("New OAuth app at Forge");
  // This page is at http, and on another machine.
  await until("the field for it", () => inDialog("input[name=callback]").length === 1);
  const registered = () => inDialog("code")[0]?.textContent;
  expect(registered()).toBe("http://loft.test/api/connections/callback");
  const callback = "http://localhost:4400/api/connections/callback";
  const [field] = inDialog("input[name=callback]");
  flushSync(() => {
    if (field instanceof HTMLInputElement) {
      typeInto(field, callback);
    }
  });
  expect(registered()).toBe(callback);
  fill("clientId", "loft-1");
  fill("clientSecret", "a secret");
  await press("Add and go to forge.example");
  await until("the way there", () => did.started.length === 1);
  expect(did.made).toMatchObject([{ clientId: "loft-1", callback }]);
});

it("asks for a new app once, keeps it, and signs in by it", async () => {
  const did = open({});
  await press("New OAuth app at Forge");
  await until("the fields of an app", () => inDialog("input[name=clientId]").length === 1);
  fill("clientId", "loft-1");
  fill("clientSecret", "a secret");
  await press("Add and go to forge.example");
  await until("the way there", () => did.started.length === 1);
  expect(did.made.map(({ secret, ...made }) => [made, secret && Redacted.value(secret)])).toEqual([
    [{ name: null, service: forge.id, address: forge.address, clientId: "loft-1" }, "a secret"],
  ]);
  expect(did.started).toMatchObject([{ app: APP }]);
});

it("leaves for a service only once what the sign-in is for is ready, and says what that is", async () => {
  const wants = { scopes: ["mcp"], mcpServer: { name: McpServerName.make("tracker"), url: "https://mcp.example/mcp" } };
  const steps = Array<string>();
  const formFor = (did: Did): ComponentType =>
    function ServerForm() {
      const signIn = useSignIn({
        services: [forge],
        address: forge.address,
        settings: "mcp",
        wants,
        onLeave: () => {
          steps.push(`ready, with ${did.started.length} started`);
          return Effect.void;
        },
        others: [{ title: "With another credential", onPress: () => steps.push("another") }],
      });
      return (
        <FormDialog title="Sign in" action={signIn.action} onClose={() => undefined} onSubmit={signIn.submit}>
          {signIn.fields}
        </FormDialog>
      );
    };
  const did = open({ apps: [app] }, formFor);
  await press("With another credential");
  expect(did.started).toEqual([]);
  await press("Loft at work");
  await until("the way there", () => did.started.length === 1);
  expect(steps).toEqual(["another", "ready, with 0 started"]);
  expect(did.started).toMatchObject([{ app: APP, settings: "mcp", ...wants }]);
});

const said = () => document.querySelector("[role=dialog]")?.textContent ?? "";

function AnyForm() {
  const signIn = useSignIn({ services: [], takesOther: true, settings: "keychain" });
  return (
    <FormDialog title="Sign in" action={signIn.action} onClose={() => undefined} onSubmit={signIn.submit}>
      {signIn.fields}
    </FormDialog>
  );
}

it("describes a service that nobody knows, and signs in by the app there", async () => {
  const did = open({}, () => AnyForm);
  // It is the only thing to do, so there is no list.
  await until("the fields of a service", () => inDialog("input[name=tokenUrl]").length === 1);
  fill("serviceName", "Acme");
  fill("authorizeUrl", "https://id.acme.example/authorize");
  fill("tokenUrl", "http://api.acme.example/token/");
  fill("scopes", 'read "write"');
  fill("clientId", "loft-1");
  await press("Add and go to its page");
  await until("what is wrong with the address", () => said().includes("Token address: it needs https"));
  fill("tokenUrl", "https://api.acme.example/token/");
  await press("Add and go to its page");
  await until("what is wrong with a scope", () => said().includes('"write" isn\'t a valid scope'));
  expect(did.described).toEqual([]);
  fill("scopes", "read, write  offline_access");
  await press("Add and go to its page");
  await until("the way there", () => did.started.length === 1);
  expect(did.described).toEqual([
    {
      name: "Acme",
      authorize: "https://id.acme.example/authorize",
      token: "https://api.acme.example/token/",
      scopes: ["read", "write", "offline_access"],
      pkce: true,
      secretIn: "post",
      who: null,
    },
  ]);
  expect(did.made).toMatchObject([{ service: "other-1", clientId: "loft-1", name: null, secret: null }]);
  expect(did.started).toMatchObject([{ service: "other-1", app: APP, method: "page" }]);
});

/** The form of an account in a list, which closes it. */
const listForm =
  (used: Promise<unknown>) =>
  (did: Did): ComponentType =>
    function ListForm() {
      const [isOpen, setIsOpen] = useState(true);
      return (
        <DialogPresence>
          {isOpen ? (
            <NewAccount
              did={did}
              used={used}
              onClose={() => {
                setIsOpen(false);
              }}
            />
          ) : undefined}
        </DialogPresence>
      );
    };
function NewAccount({
  did,
  used,
  onClose,
}: {
  readonly did: Did;
  readonly used: Promise<unknown>;
  readonly onClose: () => void;
}) {
  const signIn = useSignInField({ service: forge, settings: "keychain", whyNot: () => undefined, action: "Add" });
  return (
    <FormDialog
      title="New account"
      action={signIn.action}
      onClose={onClose}
      onSubmit={(form) =>
        signIn.save(form, (signedIn) => {
          did.used.push(signedIn);
          return Effect.promise(() => used);
        })
      }
    >
      {signIn.field}
    </FormDialog>
  );
}
/** Also by the fieldset that it is in, which the page of tests does not go by itself. */
const isDisabled = (words: string) => {
  const button = inDialog("button").find(({ textContent }) => textContent.includes(words));
  return button?.hasAttribute("disabled") === true || button?.closest("fieldset")?.hasAttribute("disabled") === true;
};
const isGone = () => document.querySelector("[role=dialog]") === null;

it("stays open and takes nothing else while the browser leaves for the service's page, but can be cancelled", async () => {
  const left = Promise.withResolvers<undefined>();
  const wanted = Array<() => boolean>();
  open({ apps: [app] }, listForm(Promise.resolve()), {
    startSignIn: (_input, isWanted) => {
      wanted.push(isWanted);
      return Effect.promise(() => left.promise);
    },
  });
  await press("Loft at work");
  await until("the form to be busy", () => isDisabled("Loft at work"));
  expect(isDisabled("New OAuth app at Forge")).toBe(true);
  expect(inDialog("ul button")[0]?.querySelector("[role=status]")).not.toBeNull();
  expect(isDisabled("Cancel")).toBe(false);
  expect(wanted.map((isWanted) => isWanted())).toEqual([true]);
  await press("Cancel");
  await until("the end of the dialog", isGone);
  expect(wanted.map((isWanted) => isWanted())).toEqual([false]);
});

const PAGE = { kind: "service", page: "https://forge.example/login?state=s", leadsBack: true } as const;
const BACK = "https://loft.example/api/connections/callback?code=c&state=s";

it("goes on in the same dialog while the page is beside the app, and closes once the account is there", async () => {
  const there = Promise.withResolvers<undefined>();
  const finished = Array<string>();
  let comeBack: ((address: string) => void) | undefined;
  const did = open({ apps: [app] }, listForm(there.promise), {
    startSignIn: () => Effect.succeed(PAGE),
    finishSignIn: (_kind, address) => {
      finished.push(address);
      return Effect.succeed(
        finished.length === 1 ? { end: "denied", connection: null } : { end: "done", connection: account("ann") },
      );
    },
    onSignInBack: (heed) => {
      comeBack = heed;
      return nothing;
    },
  });
  await press("Loft at work");
  await until("the page to be told of", () => said().includes("forge.example is open in your browser"));
  expect(inDialog("a")[0]?.getAttribute("href")).toBe(PAGE.page);
  fill("address", BACK);
  await press("Continue");
  // Its page is good for nothing more, so one begins again.
  await until("why nobody is signed in", () => said().includes("Access was declined") && rows().length > 0);
  await press("Loft at work");
  await until("the page to be told of", () => inDialog("input[name=address]").length === 1);
  comeBack?.(BACK);
  await until("the account to be added", () => did.used.length === 1);
  await until("the form to be busy", () => isDisabled("Continue"));
  expect(finished).toEqual([BACK, BACK]);
  expect(did.used).toEqual([{ credential: "loft/ann", address: forge.address, isNew: false }]);
  expect(isGone()).toBe(false);
  there.resolve(undefined);
  await until("the end of the dialog", isGone);
});
