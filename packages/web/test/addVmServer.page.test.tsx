import { draw, typeInto } from "./draw.ts";

import { waitUntil } from "@loft/domain/testing/waiting";
import { EnvironmentId } from "@loft/domain/Environment";
import type { Environment } from "@loft/domain/Environment";
import { ProviderId } from "@loft/domain/Template";
import { NO_ZONE } from "@loft/domain/Zones";
import { ScriptFailed } from "@loft/plugin-microsandbox/Server";
import type { Server } from "@loft/plugin-microsandbox/Server";
import { EnvironmentsContext } from "@loft/plugin/host/clientContexts";
import { AddServerDialog } from "@loft/plugin-microsandbox/web/AddServer";
import { DialogPresence } from "@loft/ui/dialogs";
import { Tips } from "@loft/ui/Tip";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import * as Effect from "effect/Effect";
import type { ComponentProps } from "react";
import { expect, it } from "vite-plus/test";

import { servePage } from "./page.ts";

type Client = ComponentProps<typeof AddServerDialog>["client"];

const dialog = () => document.querySelector("[role=dialog]")?.textContent ?? "";
const says = (text: string) =>
  Effect.runPromise(Effect.sync(dialog).pipe(waitUntil(`“${text}” in the dialog`, (words) => words.includes(text))));

interface Around {
  readonly cache?: QueryClient;
  readonly environments?: ReadonlyArray<Environment>;
  readonly renews?: Server;
}
const drawDialog = (client: Client, { cache = new QueryClient(), environments = [], renews }: Around = {}) =>
  draw(
    <QueryClientProvider client={cache}>
      <EnvironmentsContext value={environments}>
        <Tips>
          <DialogPresence>
            <AddServerDialog client={client} {...(renews === undefined ? {} : { renews })} onClose={() => undefined} />
          </DialogPresence>
        </Tips>
      </EnvironmentsContext>
    </QueryClientProvider>,
  );

const environment = (name: string, target: Environment["target"], more: Partial<Environment> = {}): Environment => ({
  id: EnvironmentId.make(name),
  name,
  target,
  zones: NO_ZONE,
  ...more,
});
const HOSTS = [
  environment("here", { _tag: "Local" }),
  environment("laptop", { _tag: "Computer" }),
  environment("resting", { _tag: "Ssh", host: "resting" }, { isTurnedOff: true }),
  environment("attic", { _tag: "Ssh", host: "attic" }),
  environment("cellar", { _tag: "Ssh", host: "cellar" }),
];
const button = (name: string) =>
  [...document.querySelectorAll<HTMLButtonElement>("[role=dialog] button")].find(
    ({ textContent }) => textContent === name,
  );
const select = () => document.querySelector<HTMLElement>("[role=dialog] [role=combobox]");
const options = () => [...document.querySelectorAll<HTMLElement>("[role=option]")];
const until = (what: string, look: () => boolean) =>
  Effect.runPromise(Effect.sync(look).pipe(waitUntil(what, (isSo) => isSo)));
const choose = async (name: string) => {
  select()?.click();
  await until("the environments", () => options().length > 0);
  const names = options().map(({ textContent }) => textContent);
  options()
    .find(({ textContent }) => textContent === name)
    ?.click();
  return names;
};

const WORD = { path: "/link/loft-microsandbox/word", windowsPath: "/link/windows/loft-microsandbox/word" };
const WARNING = "Without HTTPS, anyone on the network path could replace the program.";

it("shows the command for a server, goes on by itself once that has called, and gives the word back when closed", async () => {
  servePage("https:");
  let servers: ReadonlyArray<unknown> = [];
  let [invited, givenBack] = [0, 0];
  // SAFETY: the dialog asks these only.
  const client = {
    servers: () => Effect.sync(() => servers),
    invite: () => {
      invited += 1;
      return Effect.succeed({
        path: `/link/loft-microsandbox/word-${invited}`,
        windowsPath: `/link/windows/loft-microsandbox/word-${invited}`,
        pin: null,
        until: Date.now() + 600_000,
      });
    },
    uninvite: () => Effect.sync(() => void (givenBack += 1)),
  } as unknown as Client;
  const cache = new QueryClient();
  const { leave } = drawDialog(client, { cache });
  await says("Add a microsandbox server");
  await says("curl -fsSL https://loft.test/link/loft-microsandbox/word-1 | sh");
  expect(dialog()).not.toContain(WARNING);

  servers = [{ providerId: ProviderId.make("one"), name: "attic", state: "Here", problem: null }];
  await cache.invalidateQueries();
  await says("attic is connected");
  expect([invited, givenBack]).toEqual([1, 0]);
  leave();
  await Effect.runPromise(Effect.sync(() => givenBack).pipe(waitUntil("the word given back", (times) => times === 1)));
});

it.each([
  ["what it risks there", null, "curl -fsSL http://loft.test/link/loft-microsandbox/word | sh"],
  [
    "goes over TLS where Loft answers that itself",
    "cGlu",
    "curl -fsSk --pinnedpubkey 'sha256//cGlu' https://loft.test:80/link/loft-microsandbox/word | sh",
  ],
])("shows the command without HTTPS too, and %s", async (_, pin, command) => {
  servePage("http:");
  // SAFETY: the dialog asks these only.
  const client = {
    servers: () => Effect.succeed([]),
    invite: () => Effect.succeed({ ...WORD, pin, until: Date.now() + 600_000 }),
    uninvite: () => Effect.void,
  } as unknown as Client;
  drawDialog(client);
  await says(command);
  expect(dialog().includes(WARNING)).toBe(pin === null);
});

const field = (label: string) => {
  const found = [...document.querySelectorAll("[role=dialog] label")].find(
    ({ firstChild }) => firstChild?.textContent === label,
  );
  const input = found?.querySelector("input");
  if (!(input instanceof HTMLInputElement)) {
    throw new Error(`There is no field ${label}`);
  }
  return input;
};

it("adds an environment that has all that is needed, and says what another one lacks", async () => {
  servePage("https:");
  const [asked, added]: [Array<unknown>, Array<unknown>] = [[], []];
  let servers: ReadonlyArray<unknown> = [];
  const attic = ProviderId.make("microsandbox:attic");
  // SAFETY: the dialog asks these only.
  const client = {
    servers: () => Effect.sync(() => servers),
    invite: () => Effect.die(new Error("Nobody needs a command")),
    missing: ({ environmentId }: { environmentId: EnvironmentId }) =>
      Effect.sync(() => {
        asked.push(environmentId);
        return environmentId === "attic" ? [] : ["KVM (/dev/kvm)", "curl"];
      }),
    addOn: (what: unknown) =>
      Effect.sync(() => {
        added.push(what);
        // Another one that comes at the same time is not meant.
        servers = [
          { providerId: ProviderId.make("microsandbox:other"), name: "other", state: "Here", problem: null },
          { providerId: attic, name: "attic", state: "Here", problem: null },
        ];
        return { providerId: attic, endsWith: "kim" };
      }),
  } as unknown as Client;
  drawDialog(client, { environments: HOSTS });
  await says("Agents on attic are the same user and can reach the sandboxes.");
  expect(dialog()).not.toContain("curl");
  // Neither a computer, nor one that is turned off. Those over SSH are first.
  expect(await choose("cellar")).toEqual(["attic", "cellar", "here", "Another server"]);
  await says("Missing on cellar: KVM (/dev/kvm), curl");
  expect(button("Add")?.disabled).toBe(true);
  await choose("attic");
  await until("attic to be fit", () => button("Add")?.disabled === false);
  expect(added).toEqual([]);
  button("Advanced")?.click();
  await says("Sleeping sandboxes");
  typeInto(field("Sleeping sandboxes"), " /mnt/hdd ");
  typeInto(field("Images"), "/mnt");
  typeInto(field("Images"), "");
  button("Add")?.click();
  await says("attic is connected");
  expect(dialog()).toContain("sudo loginctl enable-linger kim");
  expect(added).toEqual([{ environmentId: "attic", origin: "https://loft.test", folders: { asleep: "/mnt/hdd" } }]);
  expect(asked).toEqual(["attic", "cellar", "attic"]);
});

it("shows the last that the script printed if it failed, and the command for another server", async () => {
  servePage("https:");
  // SAFETY: the dialog asks these only.
  const client = {
    servers: () => Effect.succeed([]),
    invite: () => Effect.succeed({ ...WORD, pin: null, until: Date.now() + 600_000 }),
    uninvite: () => Effect.void,
    missing: () => Effect.succeed([]),
    addOn: () => Effect.fail(new ScriptFailed({ environment: "attic", printed: "curl: (6) Could not resolve host" })),
  } as unknown as Client;
  drawDialog(client, { environments: HOSTS });
  await until("attic to be fit", () => button("Add")?.disabled === false);
  button("Add")?.click();
  await says("curl: (6) Could not resolve host");
  await until("another try", () => button("Add")?.disabled === false);
  await choose("Another server");
  await says("curl -fsSL https://loft.test/link/loft-microsandbox/word | sh");
  expect(dialog()).not.toContain("Could not resolve host");
  expect(button("Add")).toBeUndefined();
});

it("has the folders that somebody chooses in the commands of all systems, and in sight once they are folded", async () => {
  servePage("https:");
  // SAFETY: the dialog asks these only.
  const client = {
    servers: () => Effect.succeed([]),
    invite: () => Effect.succeed({ ...WORD, pin: null, until: Date.now() + 600_000 }),
    uninvite: () => Effect.void,
  } as unknown as Client;
  drawDialog(client);
  await says("irm https://loft.test/link/windows/loft-microsandbox/word | iex");
  await says("https://loft.test/link/loft-microsandbox/word | sh");
  expect(dialog()).not.toContain("Sleeping sandboxes");
  button("Advanced")?.click();
  await says("Sleeping sandboxes");
  typeInto(field("Folder"), "G:\\Kim's");
  typeInto(field("Sandboxes"), "/tank/sand boxes");
  await says(
    "$env:LOFT_FOLDER = 'G:\\Kim''s'; $env:LOFT_SANDBOXES = '/tank/sand boxes'; irm https://loft.test/link/windows/loft-microsandbox/word | iex",
  );
  await says("word | LOFT_FOLDER='G:'\\\\'Kim'\\''s' LOFT_SANDBOXES='/tank/sand boxes' sh");
  button("Advanced")?.click();
  await says("AdvancedG:\\Kim's, /tank/sand boxes");
});

it("shows only the command for the system of a server whose program has to be put there again", async () => {
  servePage("https:");
  // SAFETY: the dialog asks these only.
  const client = {
    servers: () => Effect.succeed([]),
    invite: () => Effect.succeed({ ...WORD, pin: null, until: Date.now() + 600_000 }),
    uninvite: () => Effect.void,
  } as unknown as Client;
  // SAFETY: it reads these only.
  const renews = { providerId: ProviderId.make("pc"), name: "pc", state: "Unfit", system: "windows" } as Server;
  drawDialog(client, { renews });
  await says("irm https://loft.test/link/windows/loft-microsandbox/word | iex");
  expect(dialog()).not.toContain("| sh");
  expect(dialog()).not.toContain("Advanced");
});
