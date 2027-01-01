import { expect, layer } from "@effect/vitest";
import { programHere } from "@loft/domain/testing/programHere";
import { waitUntil } from "@loft/domain/testing/waiting";
import * as Clock from "effect/Clock";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";

import { givenOf } from "../src/credentials/given.ts";
import { makeBroughtProgram } from "../src/environments/BroughtProgramLive.ts";
import { Machines } from "../src/machines/Machines.ts";
import { forFile } from "./support/forFile.ts";
import { hastened } from "./support/hastened.ts";
import { makePrograms } from "./support/kits/programLoftHere.ts";
import { arrived, awake, bringProvider, endMachines, folders, made, using } from "./support/kits/machinery.ts";
import { keychainHere } from "./support/kits/machinesHere.ts";
import { newGpgKeyHere, newKeyHere, overSsh, shHere, SSHD, storedHere } from "./support/kits/sshHere.ts";
import {
  agentHere,
  folderHere,
  inTerminals,
  keptHere,
  TerminalsHere,
  TerminalsPlace,
} from "./support/kits/terminalsHere.ts";
import { linesIn, make, untilMade } from "./support/plain.ts";

endMachines();

// Where programs in these machines are found.
const SSH_ADD = "/usr/bin/ssh-add";
const { programs, sops, gpg, sshd, ssh } = await forFile(
  Effect.all({
    programs: makePrograms,
    sops: programHere("sops"),
    gpg: programHere("gpg"),
    sshd: programHere(SSHD),
    ssh: programHere(SSH_ADD),
  }),
);
const [hasSshd, hasSsh] = [sshd !== undefined, ssh !== undefined];
const { folder, isStandIn } = programs;
// Whether a machine answers again is looked at every five seconds.
const soon = Effect.provideService(Clock.Clock, hastened("5 seconds"));

const withPrograms = (LOFT_LINK_DIR?: string) =>
  ConfigProvider.layer(ConfigProvider.fromUnknown(LOFT_LINK_DIR === undefined ? {} : { LOFT_LINK_DIR }));

/** A machine that is awake, and its home. */
const boxHere = Effect.fnUntraced(function* (change?: Parameters<typeof bringProvider>[1]) {
  const of = yield* folders();
  yield* bringProvider(of, change);
  const { box } = yield* awake(of);
  const home = `${(yield* made(of)).find(({ label }) => label === box.id)?.folder}/home`;
  return { of, box, home };
});
const publicKeysIn = (text: string) => text.split("\n").filter((line) => line.startsWith("ssh-"));
const sign = (file: string) =>
  `echo ${file} > ${file}; echo "$KEY" > key.pub; ssh-keygen -q -Y sign -n file -f key.pub ${file}`;
const EMAIL = "mira@harbour.example";
const commitsBy = ({ ref, value: { privateKey: key, publicKey } }: Effect.Success<ReturnType<typeof newKeyHere>>) => ({
  config: { "user.name": "Mira Lind", "user.email": EMAIL },
  signer: { ref, key, publicKey, isAsked: false },
  folder: null,
});
const WHO = `git -c user.name=Mira -c user.email=${EMAIL}`;
const COMMIT = "git init -q . && echo one > one && git add one && git commit -qm one";
const looked = (publicKey: string) =>
  `echo '${EMAIL} ${publicKey}' > allowed; git -c gpg.ssh.allowedSignersFile="$PWD/allowed" log -1 --format='%G? %an'`;

layer(Layer.provideMerge(TerminalsHere, withPrograms(folder)), { excludeTestServices: true, timeout: "1 minute" })(
  "a command in a sandbox",
  (it) => {
    it.effect("keeps the program for SSH when the sandbox cache is cleared", () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const { box, home } = yield* boxHere();
        const brought = yield* makeBroughtProgram();
        const program = yield* brought.in(box, Effect.void);

        yield* fs.remove(`${home}/.cache`, { recursive: true, force: true });
        expect(yield* fs.exists(program)).toBe(true);
      }),
    );

    it.effect.skipIf(!hasSsh)("signs with its key, which stays here, and leaves no socket behind", () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const { asked } = yield* keptHere;
        const { box, home } = yield* boxHere();
        const { run } = yield* agentHere();
        const key = yield* newKeyHere("deploy");
        const command = [
          `echo "$SSH_AUTH_SOCK" > socket; stat -c %a "$SSH_AUTH_SOCK" "$(dirname "$SSH_AUTH_SOCK")" | xargs echo`,
          `ssh-add -L; ${sign("one")} && ssh-keygen -Y check-novalidate -n file -s one.sig < one | grep -o Good`,
          `env > environment`,
        ].join("\n");
        const { text } = yield* run(box, command, { given: givenOf([{ name: "KEY", ...key }]) });
        expect(text.trim().split("\n")).toEqual(["600 700", key.value.publicKey, "Good"]);
        expect(asked.filter(({ ref }) => ref === key.ref).map(({ use, at }) => ({ use, at }))).toEqual([
          { use: { _tag: "Signature", namespace: "file", via: [] }, at: box.name },
        ]);
        expect(yield* fs.readFileString(`${home}/environment`)).not.toContain("PRIVATE KEY");
        const socket = (yield* fs.readFileString(`${home}/socket`)).trim();
        expect(yield* fs.exists(socket)).toBe(false);
      }),
    );

    it.effect("is given keys, as none is on a computer with Loft Link", () =>
      Effect.gen(function* () {
        const { gives } = yield* Machines;
        const { box } = yield* boxHere();
        expect(yield* gives(box)).toContain("agent");
        expect(yield* gives({ ...box, target: { _tag: "Computer" } })).not.toContain("agent");
      }),
    );

    it.effect.skipIf(!isStandIn)("does not begin where its program does not work, and says why", () =>
      Effect.gen(function* () {
        const { box, home } = yield* boxHere();
        const { run } = yield* agentHere();
        yield* make(`${home}/broken`);
        const given = givenOf([{ name: "KEY", ...(yield* newKeyHere("unused")) }]);
        const { isError, text } = yield* run(box, "touch ran", { given });
        expect(isError).toBe(true);
        expect(text).toContain("the socket for the keys could not be made there: it is broken");
        expect(yield* (yield* FileSystem.FileSystem).exists(`${home}/ran`)).toBe(false);
      }),
    );

    it.effect.skipIf(!hasSsh)("signs nothing that nobody lets it, and hears why", () =>
      Effect.gen(function* () {
        const { decide } = yield* keptHere;
        const { box } = yield* boxHere();
        const { run } = yield* agentHere();
        const key = yield* newKeyHere("refused");
        yield* decide(({ ref }) => (ref === key.ref ? { isAllowed: false, why: "not here" } : { isAllowed: true }));
        const { isError, text } = yield* run(box, sign("one"), { given: givenOf([{ name: "KEY", ...key }]) });
        expect(isError).toBe(true);
        expect(text).toContain("[Loft: not here]");
      }),
    );

    it.effect.skipIf(!hasSsh)("has its own key alone, beside others that have theirs there", () =>
      Effect.gen(function* () {
        const { box, home } = yield* boxHere();
        const { box: another, home: elsewhere } = yield* boxHere();
        const all = yield* Effect.forEach(
          [
            { at: box, home, name: "one" },
            { at: box, home, name: "two" },
            { at: another, home: elsewhere, name: "three" },
          ],
          Effect.fnUntraced(function* ({ at, home: there, name }) {
            const { run } = yield* agentHere();
            const key = yield* newKeyHere(name);
            const command = `echo >> ${name}; ${untilMade("go")}; ssh-add -L`;
            const running = yield* Effect.forkScoped(run(at, command, { given: givenOf([{ name: "KEY", ...key }]) }));
            yield* linesIn(`${there}/${name}`, 1);
            return { running, publicKey: key.value.publicKey };
          }),
        );
        yield* make(`${home}/go`);
        yield* make(`${elsewhere}/go`);
        for (const { running, publicKey } of all) {
          expect(publicKeysIn((yield* Fiber.join(running)).text)).toEqual([publicKey]);
        }
      }),
    );

    it.effect.skipIf(!hasSshd)("signs in to a host from there, also for git and scp, by the key of that host", () =>
      Effect.gen(function* () {
        const { asked } = yield* keptHere;
        const { box } = yield* boxHere();
        const { run } = yield* agentHere();
        const { login, port, cwd } = yield* overSsh();
        const value = yield* Effect.fromNullishOr((yield* keychainHere).keychain.get(login));
        const how = `-F /dev/null -i $HOME/key.pub -o IdentitiesOnly=yes -o UserKnownHostsFile=$HOME/known -o StrictHostKeyChecking=accept-new -o LogLevel=ERROR`;
        const command = [
          `echo "$KEY" > key.pub; chmod 600 key.pub; git init -q -b main site && ${WHO} -C site commit -q --allow-empty -m one`,
          `ssh ${how} -p ${port} 127.0.0.1 git init -q --bare -b main ${cwd}/site.git && echo in`,
          `export GIT_SSH_COMMAND="ssh ${how}"; remote=ssh://127.0.0.1:${port}${cwd}/site.git`,
          `git -C site push -q $remote main 2>&1; git clone -q $remote again && git -C again log --format=%s`,
          `scp -q -O ${how} -P ${port} key.pub 127.0.0.1:${cwd}/copied && cmp key.pub ${cwd}/copied && echo copied`,
        ].join("\n");
        const { text } = yield* run(box, command, { given: givenOf([{ name: "KEY", ref: login, value }]) });
        expect(text.trim().split("\n")).toEqual(["in", "one", "copied"]);
        const uses = asked.filter(({ ref }) => ref === login).map(({ use }) => use);
        // By the name that Loft has for the key, which is not what the command calls it.
        const signIn = {
          _tag: "SignIn",
          host: `[127.0.0.1]:${port}`,
          hostKey: expect.stringMatching(/^SHA256:/),
          via: [],
        };
        expect(uses).toMatchObject([signIn, signIn, signIn, signIn]);
      }),
    );

    it.effect.skipIf(!isStandIn)(
      "gets no further by what its program makes up, and has no more than some at once",
      () =>
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const { box, home } = yield* boxHere();
          const { run } = yield* agentHere();
          yield* make(`${home}/made-up`);
          const key = yield* newKeyHere("made-up");
          const { text } = yield* run(box, `until [ -s made-up ]; do sleep 0.1; done; ssh-add -L 2>&1`, {
            given: givenOf([{ name: "KEY", ...key }]),
          });
          const said: ReadonlyArray<readonly [isOwn: boolean, isOpen: boolean]> = JSON.parse(
            yield* fs.readFileString(`${home}/made-up`),
          );
          expect(said.filter(([isOwn]) => !isOwn).map(([, isOpen]) => isOpen)).toEqual([false, false]);
          expect(said.filter(([isOwn, isOpen]) => isOwn && isOpen)).toHaveLength(32);
          // It has used up what it may have.
          expect(publicKeysIn(text)).toEqual([]);
        }),
    );

    it.effect.skipIf(sops === undefined)("opens a file of sops there, once somebody lets it", () =>
      Effect.gen(function* () {
        const { box } = yield* boxHere();
        const { run } = yield* agentHere();
        const age = yield* storedHere("opens", { _tag: "NewAge" });
        const sealed = `printf 'port: 5432\\n' > plain.yaml; ${sops} encrypt --age "$AGE" plain.yaml > sealed.yaml`;
        const { text } = yield* run(box, `${sealed}\n${sops} decrypt sealed.yaml`, {
          given: givenOf([{ name: "AGE", ...age }]),
        });
        expect(text.trim()).toBe("port: 5432");
      }),
    );

    it.effect.skipIf(gpg === undefined)("opens with a key of GPG there", () =>
      Effect.gen(function* () {
        const { box } = yield* boxHere();
        const { run } = yield* agentHere();
        const key = yield* newGpgKeyHere(yield* folderHere);
        const command = `echo tide-word | gpg --batch --quiet -r "$KEY" -e > sealed; gpg --batch --quiet -d sealed`;
        const { text } = yield* run(box, command, { given: givenOf([{ name: "KEY", ...key }]) });
        expect(text.trim()).toBe("tide-word");
      }),
    );

    it.effect.skipIf(!hasSsh)("makes signed commits, beside the key that it has there", () =>
      Effect.gen(function* () {
        const { box } = yield* boxHere();
        const { run } = yield* agentHere();
        const [signer, pusher] = [yield* newKeyHere("signs"), yield* newKeyHere("pushes")];
        const given = { ...givenOf([{ name: "KEY", ...pusher }]), commits: commitsBy(signer) };
        const { text } = yield* run(box, `${COMMIT}; ${looked(signer.value.publicKey)}; ssh-add -L`, { given });
        expect(text.trim().split("\n")).toEqual(["G Mira Lind", pusher.value.publicKey]);
      }),
    );

    it.effect.skipIf(!hasSsh)("makes commits without a signature where nothing could sign them", () =>
      Effect.gen(function* () {
        const bin = yield* folderHere;
        yield* shHere(bin, "ln -s /usr/bin/* . && rm ssh-keygen");
        const { box } = yield* boxHere((provider) => ({
          ...provider,
          open: (ref, argv, on) => provider.open(ref, ["env", `PATH=${bin}`, ...argv], on),
        }));
        const { run } = yield* agentHere();
        const signer = yield* newKeyHere("signs-not");
        const given = { ...givenOf([]), commits: commitsBy(signer) };
        const { text } = yield* run(box, `${COMMIT}; git log -1 --format='%G? %an'`, { given });
        expect(text.trim()).toBe("N Mira Lind");
      }),
    );
  },
);

layer(Layer.provideMerge(TerminalsPlace, withPrograms(folder)), { excludeTestServices: true, timeout: "1 minute" })(
  "the agent of a command in a sandbox",
  (it) => {
    it.effect.skipIf(!hasSsh)("is there again after a restart, for a command that went on", () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const command = [
          `echo "$SSH_AUTH_SOCK" > socket; ssh-add -L; echo >> progress; ${untilMade("go")}`,
          `until ssh-add -l > /dev/null 2>&1; do sleep 0.1; done; ssh-add -L`,
        ].join("\n");
        const { of, box, home, thread, publicKey } = yield* Effect.gen(function* () {
          const there = yield* boxHere();
          const agent = yield* agentHere();
          const key = yield* newKeyHere("deploy");
          const how = { given: givenOf([{ name: "KEY", ...key }]), callId: "deploys", isLeft: true };
          yield* Effect.forkScoped(agent.run(there.box, command, how));
          yield* linesIn(`${there.home}/progress`, 1);
          return { ...there, thread: agent.thread, publicKey: key.value.publicKey };
        }).pipe(inTerminals);
        const { text } = yield* Effect.gen(function* () {
          yield* bringProvider(of);
          yield* make(`${home}/go`);
          return yield* (yield* agentHere(thread)).run(box, "", { callId: "deploys" });
        }).pipe(inTerminals, soon);
        expect(publicKeysIn(text)).toEqual([publicKey, publicKey]);
        const socket = (yield* fs.readFileString(`${home}/socket`)).trim();
        yield* fs.exists(socket).pipe(waitUntil("the socket of the agent to go", (yes) => !yes));
      }),
    );

    it.effect.skipIf(!hasSsh)("is there again once the sandbox has slept", () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const { box, home } = yield* boxHere();
        const { run } = yield* agentHere();
        const key = yield* newKeyHere("slept");
        const command = [
          `echo "$SSH_AUTH_SOCK" > socket; echo >> progress; ${untilMade("go")}`,
          `until timeout 1 ssh-add -l > /dev/null 2>&1; do sleep 0.1; done; ssh-add -L > after 2>&1; echo >> progress`,
        ].join("\n");
        const running = yield* Effect.forkScoped(run(box, command, { given: givenOf([{ name: "KEY", ...key }]) }));
        yield* linesIn(`${home}/progress`, 1);
        yield* (yield* Machines).update(box.id, { wanted: "cold" });
        yield* arrived(box.id, "cold");
        yield* Fiber.join(running);
        yield* using(
          box,
          Effect.gen(function* () {
            yield* make(`${home}/go`);
            yield* linesIn(`${home}/progress`, 2);
            expect((yield* fs.readFileString(`${home}/after`)).trim()).toBe(key.value.publicKey);
            const socket = (yield* fs.readFileString(`${home}/socket`)).trim();
            yield* fs.exists(socket).pipe(waitUntil("the socket of the agent to go", (yes) => !yes));
          }),
        );
      }).pipe(inTerminals, soon),
    );

    it.effect.skipIf(!hasSsh)("is there again once what led to it has ended", () =>
      Effect.gen(function* () {
        const { box } = yield* boxHere();
        const { run } = yield* agentHere();
        const key = yield* newKeyHere("broken");
        const command = [
          `ssh-add -L; pkill -f "$HOME/.local/share/loft/[l]oft-.* ssh serve"`,
          `while ssh-add -l > /dev/null 2>&1; do sleep 0.1; done`,
          `until ssh-add -l > /dev/null 2>&1; do sleep 0.1; done; ssh-add -L`,
        ].join("\n");
        const { text } = yield* run(box, command, { given: givenOf([{ name: "KEY", ...key }]) });
        expect(publicKeysIn(text)).toEqual([key.value.publicKey, key.value.publicKey]);
      }).pipe(inTerminals, soon),
    );
  },
);

layer(Layer.provideMerge(TerminalsHere, withPrograms()), { excludeTestServices: true, timeout: "1 minute" })(
  "a sandbox that Loft has no program for",
  (it) => {
    it.effect("begins no command that was to have a key, and says why", () =>
      Effect.gen(function* () {
        const { box, home } = yield* boxHere();
        const { run } = yield* agentHere();
        const given = givenOf([{ name: "KEY", ...(yield* newKeyHere("unused")) }]);
        const { isError, text } = yield* run(box, "touch ran", { given });
        expect(isError).toBe(true);
        expect(text).toContain("this needs the program loft there, and this Loft was built without it");
        expect(yield* (yield* FileSystem.FileSystem).exists(`${home}/ran`)).toBe(false);
      }),
    );
  },
);
