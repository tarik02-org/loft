import { useEnvironments } from "@loft/client/queries/lists";
import type { CredentialRef } from "@loft/domain/Credential";
import { isKey } from "@loft/domain/Credential";
import { EnvironmentId } from "@loft/domain/Environment";
import { environmentOf, VARIABLE_NAME } from "@loft/domain/McpServer";
import type { McpAt } from "@loft/domain/McpServer";
import { CredentialPicker } from "@loft/plugin/kit/CredentialField";
import { Button } from "@loft/ui/button";
import { Field, FieldGroup, Labeled, OneOf, SwitchField, text, typed } from "@loft/ui/fields";
import { Input } from "@loft/ui/input";
import { Note } from "@loft/ui/notes";
import { Select } from "@loft/ui/select";
import { PlusIcon, XIcon } from "lucide-react";
import { useState } from "react";
import type { ReactNode } from "react";

type Way = McpAt["_tag"];

interface Variable {
  readonly id: string;
  readonly name: string;
  readonly value: string;
}
interface Given {
  readonly id: string;
  readonly name: string;
  readonly ref: CredentialRef | undefined;
}

const fresh = () => crypto.randomUUID();

/** Where a server is, as a person says it. `read` makes of the form what they have entered. */
export function useMcpAt(before?: McpAt) {
  const environments = useEnvironments().filter(
    ({ id, isTurnedOff }) => isTurnedOff !== true || (before !== undefined && environmentOf(before) === id),
  );
  const [way, setWay] = useState<Way>(before?._tag ?? "Address");
  const [isPrivate, setIsPrivate] = useState(before?._tag === "Address" && before.isPrivate);
  const [variables, setVariables] = useState<ReadonlyArray<Variable>>(() =>
    before?._tag === "Command"
      ? Object.entries(before.variables).map(([name, value]) => ({ id: fresh(), name, value }))
      : [],
  );
  const [given, setGiven] = useState<ReadonlyArray<Given>>(() =>
    before?._tag === "Command"
      ? Object.entries(before.credentials).map(([name, ref]) => ({ id: fresh(), name, ref }))
      : [],
  );

  const read = (form: FormData): McpAt => {
    if (way === "Address") {
      return { _tag: way, url: text(form, "url"), isPrivate };
    }
    const environmentId = EnvironmentId.make(text(form, "environment"));
    if (way === "AddressThere") {
      return { _tag: way, environmentId, url: text(form, "urlThere") };
    }
    const names = [...variables, ...given].map(({ id }) => text(form, `variable ${id}`));
    const twice = names.find((name, index) => names.indexOf(name) !== index);
    if (twice !== undefined) {
      throw new Error(`${twice} is there more than once`);
    }
    const folder = text(form, "folder");
    return {
      _tag: way,
      environmentId,
      command: text(form, "command"),
      folder: folder === "" ? null : folder,
      variables: Object.fromEntries(
        variables.map(({ id }) => [text(form, `variable ${id}`), typed(form, `value ${id}`)] as const),
      ),
      credentials: Object.fromEntries(
        given.map(({ id, ref }) => {
          const name = text(form, `variable ${id}`);
          if (ref === undefined) {
            throw new Error(`Choose a credential for ${name}`);
          }
          return [name, ref] as const;
        }),
      ),
    };
  };

  const there = (
    <>
      <Labeled label="Environment" hint="Only threads with this environment can use the MCP server.">
        {environments.length === 0 ? (
          <Note tone="warning">No environments yet.</Note>
        ) : (
          <Select
            name="environment"
            required
            {...(before === undefined || before._tag === "Address" ? {} : { defaultValue: before.environmentId })}
            options={environments.map(({ id, name }) => [id, name] as const)}
          />
        )}
      </Labeled>
      <OneOf<Exclude<Way, "Address">>
        label="Connect through"
        options={[
          { id: "Command", name: "A command" },
          { id: "AddressThere", name: "An address in it" },
        ]}
        value={way === "Address" ? undefined : way}
        onChange={setWay}
      />
    </>
  );

  return {
    way,
    isPrivate,
    read,
    fields: (
      <>
        <OneOf
          label="Where"
          options={[
            { id: "outside", name: "At an address" },
            { id: "inside", name: "In an environment" },
          ]}
          value={way === "Address" ? "outside" : "inside"}
          onChange={(chosen) => {
            setWay(chosen === "outside" ? "Address" : way === "Address" ? "Command" : way);
          }}
        />
        {way !== "Address" && there}
        {way === "Address" && (
          <Field
            key={way}
            label="Address"
            name="url"
            type="url"
            required
            pattern="https?://\S+"
            placeholder="https://mcp.example.com/mcp"
            defaultValue={before?._tag === "Address" ? before.url : undefined}
          />
        )}
        {way === "AddressThere" && (
          <Field
            key={way}
            label="Address"
            hint="Loft connects from inside the environment and opens nothing to the outside. With https, any certificate is accepted."
            name="urlThere"
            type="url"
            required
            pattern="https?://(localhost|127\.\d+\.\d+\.\d+|\[::1\])([:\/]\S*)?"
            title="An address on localhost"
            placeholder="http://localhost:3000/mcp"
            defaultValue={before?._tag === "AddressThere" ? before.url : undefined}
          />
        )}
        {way === "Command" && (
          <>
            <Field
              label="Command"
              hint="Runs only while a thread uses it, and talks over stdio."
              name="command"
              required
              spellCheck={false}
              className="font-mono"
              placeholder="npx -y @example/mcp-server"
              defaultValue={before?._tag === "Command" ? before.command : undefined}
            />
            <Field
              label="Folder"
              name="folder"
              spellCheck={false}
              placeholder="Where commands start"
              defaultValue={before?._tag === "Command" ? (before.folder ?? undefined) : undefined}
            />
            <FieldGroup label="Variables">
              {variables.map(({ id, name, value }) => (
                <VariableRow
                  key={id}
                  id={id}
                  name={name}
                  onRemove={() => {
                    setVariables(variables.filter((one) => one.id !== id));
                  }}
                >
                  <Input
                    name={`value ${id}`}
                    aria-label="Value of the variable"
                    autoComplete="off"
                    spellCheck={false}
                    defaultValue={value}
                    placeholder="Value"
                  />
                </VariableRow>
              ))}
              {given.map(({ id, name, ref }) => (
                <VariableRow
                  key={id}
                  id={id}
                  name={name}
                  onRemove={() => {
                    setGiven(given.filter((one) => one.id !== id));
                  }}
                >
                  <div className="min-w-0 flex-1">
                    <CredentialPicker
                      label="From the keychain"
                      isLabelHidden
                      choice={ref === undefined ? undefined : { _tag: "Stored", ref }}
                      ways={[]}
                      whyNot={({ kind }) => (isKey(kind) ? "This key signs or decrypts files" : undefined)}
                      onChange={(choice) => {
                        if (choice._tag === "Stored") {
                          setGiven(given.map((one) => (one.id === id ? { ...one, ref: choice.ref } : one)));
                        }
                      }}
                    />
                  </div>
                </VariableRow>
              ))}
              <div className="flex flex-wrap gap-1.5">
                <Button
                  size="xs"
                  variant="ghost-muted"
                  onClick={() => {
                    setVariables([...variables, { id: fresh(), name: "", value: "" }]);
                  }}
                >
                  <PlusIcon />
                  Add a value
                </Button>
                <Button
                  size="xs"
                  variant="ghost-muted"
                  onClick={() => {
                    setGiven([...given, { id: fresh(), name: "", ref: undefined }]);
                  }}
                >
                  <PlusIcon />
                  Add from the keychain
                </Button>
              </div>
            </FieldGroup>
          </>
        )}
      </>
    ),
    privateToggle: (
      <SwitchField
        label="In my own network"
        hint="Allows private addresses, http, and redirects to other private addresses."
        checked={isPrivate}
        onChange={setIsPrivate}
      />
    ),
  };
}

interface VariableRowProps {
  readonly id: string;
  readonly name: string;
  readonly children: ReactNode;
  readonly onRemove: () => void;
}

const VariableRow = ({ id, name, children, onRemove }: VariableRowProps) => (
  <div className="flex items-center gap-2">
    <Input
      name={`variable ${id}`}
      aria-label="Name of the variable"
      autoComplete="off"
      spellCheck={false}
      required
      {...VARIABLE_NAME}
      defaultValue={name}
      placeholder="API_TOKEN"
      className="w-44 shrink-0 font-mono"
    />
    {children}
    <Button size="icon-sm" variant="ghost-muted" aria-label="Remove the variable" onClick={onRemove}>
      <XIcon />
    </Button>
  </div>
);
