import { showHidden } from "@loft/domain/hiddenText";
import { Level } from "@loft/domain/Equipment";
import { MCP_SERVER_NAME, MCP_TITLE_LENGTH, McpServerName } from "@loft/domain/McpServer";
import type { CreateMcpServer, McpAt, McpServer, McpSignInChoice } from "@loft/domain/McpServer";
import type { McpTrial } from "@loft/domain/McpTrial";
import * as Slug from "@loft/utils/Slug";
import * as Equal from "effect/Equal";
import { useState } from "react";

import { tryMcpServer, useCreateMcpServer, useSaveMcpServer } from "@loft/client/queries/mcpServers";
import { LEVEL_HINTS, LEVELS } from "@loft/client/equipment/equipment";
import { useZonesField } from "@loft/plugin/kit/ZonesField";
import { FORM_WIDTH, Modal, ModalForm } from "@loft/ui/dialogs";
import { readBy } from "@loft/utils/answering";
import * as Effect from "effect/Effect";
import { Field, OneOf, text } from "@loft/ui/fields";
import { Note } from "@loft/ui/notes";
import { useMcpAt } from "#/components/settings/connections/McpAtFields.tsx";
import { McpSignInForm, SignInFields, useServerCredential } from "#/components/settings/connections/McpSignInForm.tsx";
import type { Way } from "#/components/settings/connections/McpSignInForm.tsx";

/** That no level is said, for it to be as others are. */
const USUAL = "usual";

interface McpServerDialogProps {
  /** Without one, a new server. */
  readonly server?: McpServer | undefined;
  readonly onClose: () => void;
}

export const McpServerDialog = ({ server, onClose }: McpServerDialogProps) => (
  <Modal className={FORM_WIDTH} onClose={onClose}>
    {server === undefined ? <NewServer onClose={onClose} /> : <ChangeServer server={server} onClose={onClose} />}
  </Modal>
);

type Entered = Omit<CreateMcpServer, "signIn">;

function NewServer({ onClose }: { readonly onClose: () => void }) {
  const create = useCreateMcpServer();
  const zones = useZonesField({ of: "use" });
  const where = useMcpAt();
  const [level, setLevel] = useState<Level | null>(null);
  const [title, setTitle] = useState("");
  /** Made of the title until somebody writes another one. */
  const [ownName, setOwnName] = useState<string>();
  /** What was entered last, and what came of trying it. */
  const [tried, setTried] = useState<{ readonly entered: Entered; readonly trial: McpTrial }>();

  const problem = tried?.trial.problem ?? null;
  if (tried !== undefined && problem?.kind === "SignIn") {
    return <SignInStep {...tried} onClose={onClose} />;
  }
  const isAway = problem?.kind === "Unreachable" || problem?.kind === "Broken" || problem?.kind === "Forbidden";
  return (
    <ModalForm
      title="New MCP server"
      description="Loft checks how to connect and tells you if you need to sign in."
      action={isAway ? "Add anyway" : "Add"}
      onCancel={onClose}
      onSaved={() => undefined}
      onSubmit={(form) => {
        const entered: Entered = {
          title: text(form, "title"),
          name: McpServerName.make(text(form, "name")),
          at: where.read(form),
          zones: zones.zones,
          level,
        };
        const isSame = tried !== undefined && Equal.equals(tried.entered.at, entered.at);
        const add = Effect.map(create.run({ ...entered, signIn: { _tag: "None" } }), onClose);
        return isAway && isSame
          ? add
          : Effect.flatMap(tryMcpServer({ at: entered.at }), (trial) =>
              trial.problem === null
                ? add
                : Effect.sync(() => {
                    setTried({ entered, trial });
                  }),
            );
      }}
    >
      <Field
        label="Title"
        name="title"
        required
        maxLength={MCP_TITLE_LENGTH}
        placeholder="Tracker"
        value={title}
        onChange={({ currentTarget }) => {
          setTitle(currentTarget.value);
        }}
      />
      <Field
        label="Name"
        hint="Agents and rules use this name. It can't be changed later."
        name="name"
        required
        {...MCP_SERVER_NAME}
        placeholder="tracker"
        value={ownName ?? Slug.of(title, MCP_SERVER_NAME.maxLength)}
        onChange={({ currentTarget }) => {
          setOwnName(currentTarget.value === "" ? undefined : currentTarget.value);
        }}
      />
      {where.fields}
      {problem !== null && (
        <Note tone="warning" role="alert">
          {showHidden(problem.text)}
        </Note>
      )}
      {where.way === "Address" && (where.isPrivate || problem?.kind === "Private") && where.privateToggle}
      {zones.field}
      <OneOf
        label="For threads in its zones"
        hint={`${level === null ? "The default for MCP servers." : `${LEVEL_HINTS[level]}.`} Zones and projects can override it.`}
        options={[{ id: USUAL, name: "Default" }, ...Level.literals.map((id) => ({ id, name: LEVELS[id] }))]}
        value={level ?? USUAL}
        onChange={(chosen) => {
          setLevel(chosen === USUAL ? null : chosen);
        }}
      />
    </ModalForm>
  );
}

/** The server wants a sign-in, and has said which. */
function SignInStep({
  entered,
  trial,
  onClose,
}: {
  readonly entered: Entered;
  readonly trial: McpTrial;
  readonly onClose: () => void;
}) {
  const create = useCreateMcpServer();
  const save = useSaveMcpServer();
  /** It may be there while signing in did not start, and then it must not be added twice. */
  const [isAdded, setIsAdded] = useState(false);
  const add = (signIn: McpSignInChoice) =>
    Effect.map(create.run({ ...entered, signIn }), () => {
      setIsAdded(true);
    });
  const { level: _level, ...server } = entered;
  return (
    <McpSignInForm
      server={server}
      trial={trial}
      title={`${entered.title ?? entered.name} asks to sign in`}
      isThere={false}
      onLeave={() => (isAdded ? Effect.void : add({ _tag: "OAuth" }))}
      onSignIn={(ref) => {
        const signIn = { _tag: "Credential", ref } as const;
        return isAdded ? save.run({ ...server, signIn }) : add(signIn);
      }}
      onClose={onClose}
    />
  );
}

const WAYS_AT: Readonly<Record<McpAt["_tag"], ReadonlyArray<Way>>> = {
  Address: ["None", "OAuth", "Credential"],
  AddressThere: ["None", "Credential"],
  Command: ["None"],
};

function ChangeServer({ server, onClose }: { readonly server: McpServer; readonly onClose: () => void }) {
  const save = useSaveMcpServer();
  const { name, signIn } = server;
  const zones = useZonesField({ of: "use", first: server.zones });
  const where = useMcpAt(server.at);
  const [way, setWay] = useState<Way>(signIn._tag);
  const credential = useServerCredential(name, signIn._tag === "Credential" ? { before: signIn.ref } : {});
  // In an environment nobody can open its page, and a command has its credentials in variables.
  const ways = WAYS_AT[where.way];
  const now = ways.find((one) => one === way) ?? "None";
  const change = (form: FormData, chosen: McpSignInChoice) =>
    Effect.flatMap(
      readBy(() => where.read(form)),
      (at) => save.run({ name, title: text(form, "title"), at, zones: zones.zones, signIn: chosen }),
    );
  return (
    <ModalForm
      title={server.title}
      {...(signIn._tag === "OAuth" && signIn.ref !== null
        ? { description: "Changing the address or the way to sign in signs Loft out." }
        : {})}
      onCancel={onClose}
      onSaved={onClose}
      onSubmit={(form) =>
        now === "Credential"
          ? credential.save(form, (ref) => change(form, { _tag: now, ref }))
          : change(form, { _tag: now })
      }
    >
      <Field label="Title" name="title" required maxLength={MCP_TITLE_LENGTH} defaultValue={server.title} />
      <Field label="Name" hint="Agents and rules use this name." disabled value={name} />
      {where.fields}
      <SignInFields ways={ways} way={now} credential={credential.field} onChange={setWay} />
      {where.way === "Address" && where.privateToggle}
      {zones.field}
    </ModalForm>
  );
}
