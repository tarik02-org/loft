import { PROJECT_KEY } from "../contract/Forge.ts";

/** What an agent may write for a pull request or an issue. */
type Reference =
  | { readonly _tag: "Address"; readonly address: string }
  /** `acme/app#12`, `ABC-12`, or a number alone. */
  | { readonly _tag: "Name"; readonly repository: string | undefined; readonly number: number };

/** The key of a project is a part of the name. */
const KEY = new RegExp(String.raw`^(?<project>${PROJECT_KEY})-(?<number>\d+)$`, "i");
/**
 * Without a sign it is a number alone: `acme/app2` is the name of a repository. The signs are fixed here, though names are
 * written with those that a host has (`pull.sign`): no host has others so far.
 */
const SIGNED = /^(?:(?<repository>\S+?)[#!]|[#!]?)(?<number>\d+)$/;

/** Nothing if it is none of these. */
export const readReference = (text: string): Reference | undefined => {
  const said = text.trim();
  if (/^https?:/.test(said)) {
    return { _tag: "Address", address: said };
  }
  const { project } = KEY.exec(said)?.groups ?? {};
  const { repository, number } = (KEY.exec(said) ?? SIGNED.exec(said))?.groups ?? {};
  return number === undefined
    ? undefined
    : { _tag: "Name", repository: project?.toUpperCase() ?? repository, number: Number(number) };
};
