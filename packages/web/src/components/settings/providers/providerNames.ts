import { useModels, useProviders } from "@loft/client/queries/lists";

/** All that there are, also those that an engine has itself. */
export function useProviderNames(): ReadonlyArray<string> {
  const [models, providers] = [useModels(), useProviders()];
  return [...new Set([...providers.map(({ name }) => name), ...models.map(({ provider }) => provider)])];
}
