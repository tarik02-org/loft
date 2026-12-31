import type { ModelFacts } from "@loft/domain/Model";
import type { Protocol, ProviderPreset } from "@loft/domain/Provider";
import type * as Stream from "effect/Stream";

/** What a catalog has of a model. A value that it is not sure of is `null`: a wrong one is worse than none. */
export interface KnownModel extends ModelFacts {
  readonly name: string | null;
  /** `<maker>/<the maker's name for it>`, where it is certain which model it is, and not only alike. */
  readonly made: string | null;
  /** When it came out: `2026-12-08`. */
  readonly released: string | null;
  /** Whether the very service that is asked has it so. Otherwise it is what the model's maker says. */
  readonly isOfService: boolean;
  /** Only of the very service, and with where that speaks it. */
  readonly spoken: { readonly protocol: Protocol; readonly baseUrl: string } | null;
}

/** What is known of models, whoever answers for them. */
export interface ModelCatalog {
  /** People read it beside each value that is from here. */
  readonly name: string;
  /**
   * It is what an engine knows of models to do its work. A catalog that is made for people to rely on counts before it,
   * but for how a model is spoken to: that is what the engine has tried.
   */
  readonly isOfEngine: boolean;
  readonly presets: ReadonlyArray<ProviderPreset>;
  /** What it has of a model, by the name that the service at the address has for it; the surest first. */
  readonly find: (baseUrl: string, id: string) => ReadonlyArray<KnownModel>;
  /** All models of the service at the address; none if the catalog does not have it. */
  readonly modelsAt: (baseUrl: string) => ReadonlyArray<string>;
  /** Tells each time that it says something else than before. */
  readonly changes: Stream.Stream<void>;
}
