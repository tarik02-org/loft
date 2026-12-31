import { PluginId } from "@loft/domain/Plugin";
import type * as Context from "effect/Context";
import type * as Layer from "effect/Layer";

import type { Others } from "./Others.ts";

/** Names a service that one plugin gives to others. Its key begins with the ID of that plugin: `coding/Forges`. */
// oxlint-disable-next-line typescript/no-explicit-any -- a list of them cannot say what each is of
export type AnyTag = Context.Key<any, any>;

/** One half of a plugin: what runs in the server, or what runs in the app. Both have the same `id`. */
export interface Plugin<in Provides = never> {
  readonly id: PluginId;
  readonly name: string;
  /** What it is good for, in a sentence. */
  readonly description: string;
  /** Those whose services it uses. It runs only while they do. */
  readonly needs: ReadonlyArray<Plugin>;
  /**
   * Services of other plugins that it cannot do without, by their tags alone: it runs only while somebody gives them. For
   * what it can do without there is `whileThere`.
   */
  readonly uses: ReadonlyArray<AnyTag>;
  /** Services that it gives to others. */
  readonly gives: ReadonlyArray<AnyTag>;
  /** Whether it waits for a person to turn it on, such as one that needs something first. */
  readonly isOffAtFirst: boolean;
  /** What stays outside of Loft when its data is deleted, in a sentence or two; `null` if nothing does. */
  readonly leaves: string | null;
  /**
   * All it does, for as long as the layer lives. What it provides is there for the plugins that need it. Whatever it
   * asks for was checked where it was made, against its host and what it `needs`.
   */
  readonly layer: Layer.Layer<Provides, never, unknown>;
}

/** The services that plugins give to those that need them. */
export type Provided<Needed extends Plugin> = Needed extends Plugin<infer Provides> ? Provides : never;

type Named<Tags extends ReadonlyArray<AnyTag>> = Context.Service.Identifier<Tags[number]>;

export interface PluginOptions<
  Host,
  Provides,
  Needs extends ReadonlyArray<Plugin>,
  Uses extends ReadonlyArray<AnyTag>,
  Gives extends ReadonlyArray<AnyTag>,
> {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly needs?: Needs;
  readonly uses?: Uses;
  /** The layer has to provide all of them. */
  readonly gives?: [Named<Gives>] extends [Provides] ? Gives : never;
  readonly isOffAtFirst?: boolean;
  readonly leaves?: string;
  readonly layer: Layer.Layer<Provides, never, Host | Others | Named<Uses> | Provided<Needs[number]>>;
}

/** Makes plugins for a host that has the services `Host` for them. */
export const makerFor =
  <Host>() =>
  <
    Provides,
    const Needs extends ReadonlyArray<Plugin> = readonly [],
    const Uses extends ReadonlyArray<AnyTag> = readonly [],
    const Gives extends ReadonlyArray<AnyTag> = readonly [],
  >({
    id,
    name,
    description,
    needs,
    uses,
    gives,
    isOffAtFirst = false,
    leaves,
    layer,
  }: PluginOptions<Host, Provides, Needs, Uses, Gives>): Plugin<Provides> => ({
    id: PluginId.make(id),
    name,
    description,
    needs: needs ?? [],
    uses: uses ?? [],
    gives: gives ?? [],
    isOffAtFirst,
    leaves: leaves ?? null,
    layer,
  });
