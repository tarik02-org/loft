// oxlint-disable-next-line loft/node-in-adapters -- The SEA asset interface is synchronous.
import { readFileSync } from "node:fs";
import archive from "../dist/binary/bundle.zip" with { type: "file" };
import about from "../dist/binary/about.json" with { type: "text" };

export const getAsset = () => about;
export const getRawAsset = () => readFileSync(archive);
