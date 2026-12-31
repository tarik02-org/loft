import type { Credential } from "./Credential.ts";
import { isForPage } from "./Site.ts";

const HUB = "docker.io";
const USUAL_TAG = "latest";

/** With a digest, that alone counts, and a tag beside it only tells people what it is. */
const partsOf = (image: string) => {
  const [name = "", digest] = image.split("@", 2);
  const [, repository = name, tag] = /^(.*?)(?::([^:/]+))?$/.exec(name) ?? [];
  return { repository, tag, digest };
};
const placeOf = (image: string) => {
  const { repository } = partsOf(image);
  const [first = "", ...rest] = repository.split("/");
  return rest.length > 0 && (/[.:]/.test(first) || first === "localhost")
    ? { registry: first, name: rest.join("/") }
    : { registry: HUB, name: repository };
};

/** The registry that an image is from, as `docker pull` reads its name: `ghcr.io`, `registry.example.com:8443`. */
export const registryOf = (image: string): string => placeOf(image).registry;
/** What its registry calls it: `kim/box`, and `library/node` for `node`. */
export const nameInRegistry = (image: string): string => {
  const { registry, name } = placeOf(image);
  return registry === HUB && !name.includes("/") ? `library/${name}` : name;
};
export const isOfHub = (image: string): boolean => registryOf(image) === HUB;

/** Whether a credential is a login for the registry of an image, as its sites say. */
export const isLoginFor = ({ kind, sites = [] }: Pick<Credential, "kind" | "sites">, image: string): boolean => {
  // People sign in to that one at another address.
  const hosts = isOfHub(image) ? [HUB, "hub.docker.com"] : [registryOf(image)];
  return kind === "login" && hosts.some((host) => isForPage(sites, { _tag: "Web", url: `https://${host}/` }));
};

/** As it was written: `node`, `ghcr.io/kim/box`. */
export const repositoryOf = (image: string): string => partsOf(image).repository;
export const tagOf = (image: string): string => partsOf(image).tag ?? USUAL_TAG;
export const digestOf = (image: string): string | undefined => partsOf(image).digest;
/** One build of it, which no tag that moves takes away. */
export const pinnedTo = (image: string, digest: string, tag?: string): string =>
  `${repositoryOf(image)}${tag === undefined ? "" : `:${tag}`}@${digest}`;

const shortDigest = (digest: string) => digest.replace(/^\w+:/, "").slice(0, 12);
/** One build in a word: its tag, or the beginning of its digest. */
export const buildOf = (image: string): string => {
  const { tag, digest } = partsOf(image);
  return tag ?? (digest === undefined ? USUAL_TAG : shortDigest(digest));
};
/** For people, who read no digest where a tag says the same. */
export const shownImage = (image: string): string => {
  const { repository, tag, digest } = partsOf(image);
  return digest === undefined ? image : `${repository}${tag === undefined ? `@${shortDigest(digest)}` : `:${tag}`}`;
};

/** Whether both are the same, as far as their names say it. */
export const isSameImage = (one: string, other: string): boolean => {
  const [a, b] = [partsOf(one), partsOf(other)];
  if (a.repository !== b.repository) {
    return false;
  }
  if (a.digest !== undefined && b.digest !== undefined) {
    return a.digest === b.digest;
  }
  // One build without a tag may be of any.
  const isUnnamed = [a, b].some(({ tag, digest }) => digest !== undefined && tag === undefined);
  return !isUnnamed && tagOf(one) === tagOf(other);
};
