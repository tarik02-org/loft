import { HostKeyChangedError, HostKeyUnknownError, RemoteError } from "@earendil-works/pi-env";
import { EnvironmentId, EnvironmentUnavailable } from "@loft/domain/Environment";
import type { Environment, Target } from "@loft/domain/Environment";
import { NO_ZONE } from "@loft/domain/Zones";
import * as ErrorText from "@loft/utils/ErrorText";
import * as Schema from "effect/Schema";
import { describe, expect, it } from "vite-plus/test";

import { MachineClosed, reasonOfSsh, unavailable, unconnected, wasCut } from "./failures.ts";

const at = (target: Target): Environment => ({
  id: EnvironmentId.make("00000000-0000-4000-8000-000000000001"),
  name: "box",
  target,
  zones: NO_ZONE,
});
const far = at({ _tag: "Ssh", host: "far.example.com" });
const here = at({ _tag: "Local" });
/** As Pi's library says that a connection did not start: of why, it has only the text. */
const notStarted = (message: string) => new RemoteError({ code: "spawn_error", message, lost: true });

describe("what ssh says of a host's key", () => {
  // As OpenSSH 10 and Pi's library write it.
  it.each([
    [
      "ssh, of one that it does not know",
      "No ED25519 host key is known for loft-1 and you have requested strict checking.\r\nHost key verification failed.",
      "UnknownHostKey",
    ],
    [
      "ssh, of one that has changed",
      "@    WARNING: REMOTE HOST IDENTIFICATION HAS CHANGED!     @\r\nHost key for loft-1 has changed and you have requested strict checking.\r\nHost key verification failed.",
      "ChangedHostKey",
    ],
    ["Pi, of one that it does not know", "The host key of far.example.com is not trusted yet", "UnknownHostKey"],
    [
      "Pi, of one that has changed",
      "The host key of far.example.com changed; remove the old key to continue",
      "ChangedHostKey",
    ],
    [
      "Pi, as it is to trust another one",
      "The ssh-ed25519 host key of far.example.com changed; forget the old key first",
      "ChangedHostKey",
    ],
    [
      "ssh, of a host that does not answer",
      "ssh far.example.com failed with exit code 255: ssh: connect to host far.example.com port 22: Connection refused",
      "Unreachable",
    ],
  ])("%s", (_who, said, reason) => {
    expect(reasonOfSsh(said)).toBe(reason);
    expect(unconnected(far)(notStarted(said))).toMatchObject({
      reason: { _tag: reason },
      detail: said,
      environment: "box",
    });
  });

  it("is known by its error where there is one", () => {
    expect(unconnected(far)(new HostKeyChangedError("in other words")).reason._tag).toBe("ChangedHostKey");
    expect(unconnected(far)(new HostKeyUnknownError("in other words")).reason._tag).toBe("UnknownHostKey");
  });

  it("is not read out of what something else says", () => {
    const said = "The host key of far.example.com is not trusted yet";
    expect(unconnected(here)(notStarted(said)).reason._tag).toBe("Unreachable");
    expect(unconnected(far)(new RemoteError({ code: "EIO", message: said })).reason._tag).toBe("Unreachable");
  });
});

it("is that of the machine where Loft itself kept the connection from starting", () => {
  const asleep = unavailable(here, "Asleep", "it is asleep");
  const stopped = unconnected(here)(new MachineClosed(asleep));
  expect(stopped).toBe(asleep);
  expect(wasCut(stopped)).toBe(false);
});

const encodeUnavailable = Schema.encodeSync(EnvironmentUnavailable);
it("has what it came of for the log, and not for the app", () => {
  const failure = unconnected(far)(notStarted("ssh is not there"));
  expect(ErrorText.causesOf(failure).map(({ name }) => name)).toEqual(["EnvironmentUnavailable", "RemoteError"]);
  expect(JSON.stringify(failure)).not.toContain('"cause"');
  expect(encodeUnavailable(failure)).toEqual({
    _tag: "EnvironmentUnavailable",
    environment: "box",
    reason: "Unreachable",
    detail: "ssh is not there",
  });
});
