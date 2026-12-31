/** Makers of models by what others put before the names of these, where that is not the maker's own word. */
const MAKERS: Readonly<Record<string, string>> = {
  bytedance: "bytedance-seed",
  "deepseek-ai": "deepseek",
  gemini: "google",
  "ibm-granite": "ibm",
  "meta-llama": "meta",
  minimaxai: "minimax",
  mistralai: "mistral",
  moonshot: "moonshotai",
  qwen: "alibaba",
  "stepfun-ai": "stepfun",
  "x-ai": "xai",
  xiaomimimo: "xiaomi",
  "z-ai": "zhipuai",
  zai: "zhipuai",
  "zai-org": "zhipuai",
};
export const makerNamed = (word: string): string => (Object.hasOwn(MAKERS, word) ? (MAKERS[word] ?? word) : word);

/**
 * Whose model it is, as far as the name says so, and what all call it: `anthropic/claude-opus-5.6` is
 * `claude-opus-5-6` of `anthropic`. A name that is only like another one, such as with `-fast` after it, is another
 * model: it may cost more.
 */
export const makerOf = (id: string): { readonly maker: string | null; readonly name: string } => {
  const whole = id.toLowerCase().replace(/^models\//, "");
  const at = whole.lastIndexOf("/");
  return {
    maker: at === -1 ? null : makerNamed(whole.slice(0, at)),
    name: whole.slice(at + 1).replaceAll(".", "-"),
  };
};

/** `claude-opus-5-6` is version 5.6 of `claude-opus`; `gpt-6.1-sol` is version 6.1 of `gpt-sol`. */
const VERSION = /-(?<major>\d+)(?:[.-](?<minor>\d{1,2}))?(?=-|$)/;
const DATE = /-(?:\d{8}|\d{4}-\d{2}-\d{2})$/;
export const hasVersion = (id: string): boolean => VERSION.test(id);

/** Which release a name says that it is. */
export const releaseOf = (id: string) => {
  const undated = id.replace(DATE, "");
  const found = VERSION.exec(undated);
  const { major, minor } = found?.groups ?? {};
  return {
    line: undated.replace(VERSION, ""),
    /** What is before the version: `gpt-image` of `gpt-image-2.6-flare`, whose line is `gpt-image-flare`. */
    stem: undated.slice(0, found?.index),
    version: Number(major ?? 0) * 100 + Number(minor ?? 0),
    dated: undated !== id,
  };
};

/** The first of those at the address where most of a service's models are. */
export const mostUsed = <At extends { readonly baseUrl: string }>(all: ReadonlyArray<At>): At | undefined =>
  [...Map.groupBy(all, ({ baseUrl }) => baseUrl).values()].toSorted((one, other) => other.length - one.length)[0]?.[0];

/** The same service, whether its address is written with a version or without. */
export const serviceAt = (baseUrl: string): string =>
  baseUrl
    .toLowerCase()
    .replace(/\/+$/, "")
    .replace(/\/v\d+(?:beta|alpha)?$/, "");
