import * as Base64 from "effect/encoding/Base64";
import * as Result from "effect/Result";
import { expect, it } from "vite-plus/test";

import { hasKey, lineToFind, secretsIn } from "./sopsFile.ts";
import { placesIn } from "../terminals/sopsSearch.ts";

// Written by `sops` 3.13.3 for a key that is gone, with the keys of the files beside them.

const key = (text: string) => Result.getOrThrow(Base64.decode(text));
const YAML_KEY = key("bSgnboYvZp7fXFy6vUJMG3+2L5hQfk/3bHVZyGZkF3A=");
const YAML = `db:
    user: ENC[AES256_GCM,data:JZu+iw==,iv:f7ajQQZuB5esnWwO8WjM2BicL7td+rnSBEdzM9m4fDA=,tag:6YMZBHpkwptuUHQUNSdM8g==,type:str]
    password: ENC[AES256_GCM,data:LpnzvuTmQZvlwxsXNQX/91sY6A==,iv:+QnF3Xc21dz7wCLyod7OcyMIN4yt8vXBy/9tqJVF7QA=,tag:+uGGJ0FI8KPWMN9ch9dTgw==,type:str]
port: ENC[AES256_GCM,data:rqqiQQoaKcg=,iv:aBjsc8iaUdOaZa/XIeMWWMuEZj/qLtU1MEPxEQw/PUc=,tag:eoWNuU7o+BdLo5Fij5p0Qw==,type:int]
list:
    - ENC[AES256_GCM,data:XxIKVTFYxJpzCP3zCfhW,iv:VEK62s29b9CqfLSR3Z3bm/dMNJxdbtK+h+SwWV/K4BE=,tag:H9WKuqCsSkwx0m5x1HCtkQ==,type:str]
    - ENC[AES256_GCM,data:dzFsxHTXVhW3bJw1978Y2S8NisXjnST3Do7hWHVSGzKXkIg=,iv:Mg7igHdgiTByY1JALjH3GUj5hyQ7DLMKKun6rQtB5QY=,tag:yWp8f/2haNQ2wJbvidZagw==,type:str]
---
other: ENC[AES256_GCM,data:3zFX1bbj0BODxFGlUrg0LHU=,iv:nFXtDhWl4SC386oZwNrLfYpnlfMqZOaFDHkW5HZZHMQ=,tag:gjIjAH8uu4PTUgwWlIr+yQ==,type:str]`;
const ENV_KEY = key("YDlTKqFcasc718FAGJ0DhnXj2WQf6Mr+eh068xuKHIE=");
const ENV = `API_TOKEN=ENC[AES256_GCM,data:JGZjJ2SqMsZZuRKEYsHVIk5L,iv:S65NStgSfJ/W5mH1WUiIRUTu5BvguOzq+1FG8PlWusk=,tag:UGiK5iaGyxeW1Jh6iAlBAw==,type:str]`;
const INI_KEY = key("uooT6njwIrf6xEljodkA80cLqfg2nOfs0jZGMSB1wWY=");
const INI = `[db]
password = ENC[AES256_GCM,data:xlHdrqXpInGMcI7L6ddfBQ==,iv:B8M20qZttWVzL1zVbAukA/yz+d5XZ2MCU54WMpa8I08=,tag:5fGR7nk888eEQkC6EHm9mg==,type:str]`;

const ENCRYPTED = `-----BEGIN AGE ENCRYPTED FILE-----
YWdlLWVuY3J5cHRpb24ub3JnL3YxCi0+IFgyNTUxOSBpQmlTK3ZQaDNHc0ZnREY3
M3hCU2ViZExLM2N6WUVZVFNLSXppU3RaNFJJCnV4Y3pZVDJDS2kxY3A4Rk1xMitK
SXZYVDNWanRwdXBmMmd4MUVpNkVqdlEKLS0tIGkrVmNUTC9ZU29TakRrRUl0VG1Z
MlV6b0YwZndtQ2dvYnBVVkJLaWN5RGsK2ZqMizFNAMnZSywChKHTYBrTIypzDVDZ
IE4jAi5NLJEjlE3eHhNKsU9ioqwO0yxtMhkyXkcPTF/VXg/VHJpisQ==
-----END AGE ENCRYPTED FILE-----
`;

it("knows the secrets of a file in each of its formats, but for numbers and short words", () => {
  expect(secretsIn(YAML, YAML_KEY)).toEqual([
    "tide-and-lantern-42",
    "one-secret-word",
    "first line of it\nsecond line of it",
    "first line of it",
    "second line of it",
    "in-the-second-one",
  ]);
  expect(secretsIn(ENV, ENV_KEY)).toEqual(["lantern-token-7788"]);
  expect(secretsIn(INI, INI_KEY)).toEqual(["ini-secret-value"]);
});

it("knows none with the key of another file, or where a value was moved to another place", () => {
  expect(secretsIn(YAML, ENV_KEY)).toEqual([]);
  expect(secretsIn(YAML.replace("password:", "user2:"), YAML_KEY)).not.toContain("tide-and-lantern-42");
  expect(secretsIn("{ not a file", YAML_KEY)).toEqual([]);
});

it("finds the key of a file as each format writes it", () => {
  const inYaml = `sops:\n    age:\n        - enc: |\n${ENCRYPTED.replaceAll(/^/gm, "            ")}`;
  const inOneLine = `sops_age__list_0__map_enc=${ENCRYPTED.replaceAll("\n", String.raw`\n`)}`;
  const line = lineToFind(ENCRYPTED);
  for (const file of [inYaml, inOneLine]) {
    expect(hasKey(file, ENCRYPTED)).toBe(true);
    expect(file).toContain(line);
  }
  // One line of it is in there, and not all: somebody has put it there to be taken for the file.
  expect(hasKey(`sops: ${line}`, ENCRYPTED)).toBe(false);
  expect(lineToFind("nothing of the kind")).toBeUndefined();
});

it("looks where a command goes, beside its own folder", () => {
  expect(placesIn(`cd /srv/app && sops -d prod.yaml > "$HOME/out"; cat ~/keys/a.yaml ../b.env ./c / x/y`)).toEqual([
    "/srv/app",
    "~/out",
    "~/keys/a.yaml",
    "../b.env",
  ]);
});
