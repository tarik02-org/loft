import type { Connection, Connections, OAuthApp, Service, SignInMethod } from "@loft/domain/Connection";

// What a person can do to sign in, as one list: an account that there is, an app that Loft is already known as at a
// service, a new app, or what they have from the service, such as a token.

type MethodOf<Tag extends SignInMethod["_tag"]> = Extract<SignInMethod, { readonly _tag: Tag }>;
export type OAuthMethod = MethodOf<"OAuth">;
export type EnteredMethod = MethodOf<"Token" | "Login">;

export interface Place<Method> {
  readonly service: Service;
  readonly method: Method;
}

export type SignInWay =
  | {
      readonly _tag: "Account";
      readonly id: string;
      readonly connection: Connection;
      /** What it was signed in by, where that is one of several at its address. */
      readonly app: OAuthApp | undefined;
      readonly service: Service;
      /** Whether it can be used as it is. Otherwise its service is asked again, for what is missing or because it is over. */
      readonly isReady: boolean;
    }
  | {
      readonly _tag: "App";
      readonly id: string;
      readonly app: OAuthApp;
      readonly service: Service;
      readonly method: OAuthMethod;
    }
  | {
      readonly _tag: "NewApp";
      readonly id: "app";
      readonly places: ReadonlyArray<Place<OAuthMethod>>;
      readonly takesOther: boolean;
    }
  | { readonly _tag: "Entered"; readonly id: "entered"; readonly places: ReadonlyArray<Place<EnteredMethod>> };

interface Asked {
  readonly services: ReadonlyArray<Service>;
  /** The accounts that can be used where this is asked. */
  readonly accounts?: ReadonlyArray<Connection>;
  /** Only what is at this one, which signs in again. */
  readonly again?: Connection | undefined;
  /** Only what is at this address. */
  readonly address?: string | undefined;
  /** Whether a new app may be at a service that nobody has described yet. */
  readonly takesOther?: boolean;
}

export const isReady = ({ problem, lacks }: Connection): boolean => problem === null && lacks.length === 0;

const placesOf = <Method extends SignInMethod>(
  services: ReadonlyArray<Service>,
  isOne: (method: SignInMethod) => method is Method,
): ReadonlyArray<Place<Method>> =>
  services.flatMap((service) => service.methods.filter(isOne).map((method) => ({ service, method })));
const isOnPage = (method: SignInMethod): method is OAuthMethod => method._tag === "OAuth";
const isEntered = (method: SignInMethod): method is EnteredMethod => method._tag !== "OAuth";

/** The best first: what takes the fewest steps. */
export function waysToSignIn(
  { apps }: Pick<Connections, "apps">,
  { services: asked, accounts = [], again, address: only = again?.address, takesOther = false }: Asked,
): ReadonlyArray<SignInWay> {
  const services = again === undefined ? asked : asked.filter(({ id }) => id === again.service);
  const onPage = placesOf(services, isOnPage);
  const entered = placesOf(services, isEntered);
  const fitting = apps
    .filter(({ address }) => only === undefined || address === only)
    // Its own app first, by which it has been signed in so far.
    .toSorted((one, other) => Number(other.id === again?.app) - Number(one.id === again?.app));
  return [
    ...accounts
      // One that turns out to lack something stays where it is, or the next press would be on another one.
      .toSorted((one, other) => Number(one.problem !== null) - Number(other.problem !== null))
      .flatMap((connection): ReadonlyArray<SignInWay> => {
        const service = services.find(({ id }) => id === connection.service);
        const there = apps.filter((app) => app.service === connection.service && app.address === connection.address);
        const app = there.length > 1 ? there.find(({ id }) => id === connection.app) : undefined;
        const id = `account ${connection.ref}`;
        return service === undefined
          ? []
          : [{ _tag: "Account", id, connection, app, service, isReady: isReady(connection) }];
      }),
    ...fitting.flatMap((app): ReadonlyArray<SignInWay> => {
      const place = onPage.find(({ service }) => service.id === app.service);
      return place === undefined ? [] : [{ _tag: "App", id: `app ${app.id}`, app, ...place }];
    }),
    ...(onPage.length === 0 && !takesOther ? [] : [{ _tag: "NewApp", id: "app", places: onPage, takesOther } as const]),
    ...(entered.length === 0 ? [] : [{ _tag: "Entered", id: "entered", places: entered } as const]),
  ];
}

/** Where people are signed in to a service already, or have an app: so that nobody writes an address twice. */
export const knownAddresses = (
  { id, address }: Service,
  { apps, connections }: Pick<Connections, "apps" | "connections">,
): ReadonlyArray<string> => [
  ...new Set([...[...connections, ...apps].filter((one) => one.service === id).map((one) => one.address), address]),
];
