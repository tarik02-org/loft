import type { Api, Model } from "@earendil-works/pi-ai";
import { getSupportedThinkingLevels } from "@earendil-works/pi-ai/models";
import { builtinProviders } from "@earendil-works/pi-ai/providers/all";
import type { Price } from "@loft/domain/Model";
import { AgentProtocol, ProviderName } from "@loft/domain/Provider";
import type { ProviderPreset } from "@loft/domain/Provider";
import type { ModelCatalog } from "@loft/plugin/server/ModelCatalog";
import { serviceAt, makerOf, makerNamed, mostUsed } from "@loft/domain/modelNames";
import * as Stream from "effect/Stream";

type Entry = Model<Api>;
interface Service {
  readonly id: string;
  readonly name: string;
  readonly models: ReadonlyArray<Entry>;
}

/** What Pi calls each protocol. */
export const APIS = {
  "anthropic-messages": "anthropic-messages",
  "openai-responses": "openai-responses",
  "openai-completions": "openai-completions",
  google: "google-generative-ai",
} as const satisfies Record<AgentProtocol, Api>;
export const protocolOf = (entry: Entry): AgentProtocol | undefined =>
  AgentProtocol.literals.find((protocol) => APIS[protocol] === entry.api);

const services: ReadonlyArray<Service> = builtinProviders().map((provider) => ({
  id: provider.id,
  name: provider.name,
  models: provider.getModels(),
}));

/** Services of makers of models. The others only run what these made. */
const OF_MAKERS: ReadonlySet<string> = new Set([
  "anthropic",
  "openai",
  "google",
  "deepseek",
  "mistral",
  "xai",
  "moonshotai",
  "minimax",
  "zai",
  "xiaomi",
  "meta",
]);
/** What they sell is a plan, for those who sign in there with a program of its maker. */
const PLANS: ReadonlySet<string> = new Set(["openai-codex", "github-copilot", "google-ai-ultra", "radius"]);

const servicesAt = Map.groupBy(
  services.flatMap(({ models }) => models),
  ({ baseUrl }) => serviceAt(baseUrl),
);

/** By its plain name, the model as its maker offers it. */
const made = new Map(
  services
    .filter(({ id }) => OF_MAKERS.has(id))
    .flatMap(({ id, models }) =>
      models.map((entry) => [makerOf(entry.id).name, { maker: makerNamed(id), entry }] as const),
    ),
);

const priceOf = ({ cost: { input, output, cacheRead, cacheWrite, tiers = [] } }: Entry): Price => ({
  input,
  output,
  cacheRead,
  cacheWrite,
  tiers: tiers
    .map(({ inputTokensAbove: above, ...rates }) => ({ above, ...rates }))
    .toSorted((one, other) => one.above - other.above),
});
const known = (count: number) => (Number.isFinite(count) && count > 0 ? count : null);

interface Found {
  /** What Pi has of it, to speak to it as it needs. */
  readonly entry: Entry;
  /** Whether that is how the very service at the address offers it. */
  readonly isOfService: boolean;
  /** `<maker>/<name>`, if Pi knows who made it. */
  readonly made: string | null;
}

/**
 * First the service at the address, by the exact name. Then the model's maker, by its name alone, as gateways offer it:
 * they pass on what is asked, so it wants to be spoken to in the same way.
 */
export function lookUp(baseUrl: string, id: string): Found | undefined {
  const { maker, name } = makerOf(id);
  const called = made.get(name);
  const own = called !== undefined && (maker === null || maker === called.maker) ? called : undefined;
  const whose = own === undefined ? null : `${own.maker}/${name}`;
  const there = servicesAt.get(serviceAt(baseUrl))?.find((entry) => entry.id === id);
  if (there !== undefined) {
    return { entry: there, isOfService: true, made: whose };
  }
  return own === undefined ? undefined : { entry: own.entry, isOfService: false, made: whose };
}

/** The first ones that a person looks for. The rest is by name. */
const FIRST = ["anthropic", "openai", "google", "openrouter"];
const place = ({ id }: ProviderPreset) => {
  const index = FIRST.indexOf(id);
  return index === -1 ? FIRST.length : index;
};
/** Spoken to in a protocol that Loft has no name for, but in OpenAI's too. */
const MISTRAL: ProviderPreset = {
  id: ProviderName.make("mistral"),
  name: "Mistral",
  baseUrl: "https://api.mistral.ai/v1",
  protocol: "openai-completions",
};

const presetOf = ({ id, name, models }: Service): ReadonlyArray<ProviderPreset> => {
  const spoken = models.filter((entry) => protocolOf(entry) !== undefined);
  const first = mostUsed(spoken);
  if (PLANS.has(id) || first === undefined || first.baseUrl === "" || first.baseUrl.includes("{")) {
    return [];
  }
  const protocols = new Set(spoken.map(protocolOf));
  return [
    {
      id: ProviderName.make(id),
      name,
      baseUrl: first.baseUrl,
      // One that speaks several has it from the catalog for each model.
      protocol: protocols.size === 1 ? (protocolOf(first) ?? null) : null,
    },
  ];
};

/**
 * What Pi knows of models and of who offers them, to do its work. Its window for GPT is 272,000 tokens where the model
 * has 1,050,000: Pi stays below the size from which on OpenAI asks for more. Loft does that itself, see `compactsAt`.
 */
export const catalog: ModelCatalog = {
  name: "Pi",
  isOfEngine: true,
  presets: [...services.flatMap(presetOf), MISTRAL].toSorted(
    (one, other) => place(one) - place(other) || one.name.localeCompare(other.name, "en"),
  ),
  find: (baseUrl, id) => {
    const found = lookUp(baseUrl, id);
    if (found === undefined) {
      return [];
    }
    const { entry, isOfService, made: whose } = found;
    const protocol = isOfService ? protocolOf(entry) : undefined;
    return [
      {
        name: entry.name,
        made: whose,
        isOfService,
        window: known(entry.contextWindow),
        longestInput: null,
        longestAnswer: known(entry.maxTokens),
        efforts: getSupportedThinkingLevels(entry),
        takes: entry.input,
        // It has only what it speaks to itself, and does not say this.
        makes: null,
        released: null,
        price: priceOf(entry),
        spoken: protocol === undefined ? null : { protocol, baseUrl: entry.baseUrl },
      },
    ];
  },
  modelsAt: (baseUrl) =>
    (servicesAt.get(serviceAt(baseUrl)) ?? []).flatMap((entry) => (protocolOf(entry) === undefined ? [] : [entry.id])),
  changes: Stream.empty,
};
