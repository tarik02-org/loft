import type { CredentialKind } from "@loft/domain/Credential";
import type { NewValue } from "@loft/domain/Keychain";
import { Field, Labeled, typed } from "@loft/ui/fields";
import { Textarea } from "@loft/ui/textarea";
import type { ComponentProps } from "react";

import { valueOf } from "../client/credentialEntered.ts";
import type { ValueWords } from "../client/credentialEntered.ts";

// The fields for the value of a credential, and what a form says in them.

/** What the form says the value is; nothing if it was left empty. `prefix` is that of the names of its fields. */
export const valueIn = (
  form: FormData,
  kind: CredentialKind,
  prefix = "",
  words: ValueWords = {},
): NewValue | undefined => valueOf(kind, (field) => typed(form, `${prefix}${field}`), words);

/** A text of several lines that nobody can read over a shoulder. */
const HiddenText = ({
  label,
  hint,
  ...props
}: { readonly label: string; readonly hint?: string } & ComponentProps<typeof Textarea>) => (
  <Labeled label={label} hint={hint}>
    <Textarea
      rows={2}
      autoComplete="off"
      spellCheck={false}
      className="font-mono [&_textarea:not(:placeholder-shown)]:[-webkit-text-security:disc]"
      {...props}
    />
  </Labeled>
);

interface ValueFieldsProps {
  readonly kind: CredentialKind;
  /** Whether there is a value, which stays if nothing is written. */
  readonly isKept?: boolean;
  readonly prefix?: string;
  /** What the value of a text is at first. */
  readonly entered?: string;
  /** What the place that asks calls them. */
  readonly words?: ValueWords;
}

const NO_WORDS: ValueWords = {};

export function ValueFields({ kind, isKept = false, prefix = "", words = NO_WORDS, entered }: ValueFieldsProps) {
  const needed = isKept ? { placeholder: "Leave empty to keep the current one" } : { placeholder: " ", required: true };
  switch (kind) {
    case "secret":
      // What a place has a name for, such as a token, is one line. Any other text may have more.
      return words.value === undefined ? (
        <HiddenText key={kind} label="Value" name={`${prefix}value`} {...needed} defaultValue={entered} />
      ) : (
        <Field
          label={words.value}
          name={`${prefix}value`}
          type="password"
          autoComplete="new-password"
          {...needed}
          defaultValue={entered}
        />
      );
    case "login":
      return (
        <div className="grid gap-3 sm:grid-cols-2">
          <Field
            label={words.username ?? "User name"}
            name={`${prefix}username`}
            {...needed}
            placeholder={isKept ? "Unchanged" : ""}
          />
          <Field
            label={words.password ?? "Password"}
            name={`${prefix}password`}
            type="password"
            autoComplete="new-password"
            {...needed}
            placeholder={isKept ? "Unchanged" : ""}
          />
        </div>
      );
    case "oauth":
      return (
        <>
          <HiddenText key={kind} label="Access token" name={`${prefix}accessToken`} {...needed} />
          <Field label="Refresh token" hint="If there is one." name={`${prefix}refreshToken`} type="password" />
          <Field label="Expires" hint="If it does." name={`${prefix}expires`} type="datetime-local" />
        </>
      );
    case "ssh":
      return (
        <HiddenText
          key={kind}
          label="Private key"
          hint="Without a passphrase."
          name={`${prefix}privateKey`}
          {...needed}
        />
      );
    case "gpg":
      return (
        <>
          <HiddenText
            key={kind}
            label="Private key"
            hint="From gpg --armor --export-secret-keys, with RSA or Curve25519."
            name={`${prefix}privateKey`}
            {...needed}
          />
          <Field
            label="Passphrase"
            hint="If the key has one. Loft uses it once and doesn't keep it."
            name={`${prefix}passphrase`}
            type="password"
            autoComplete="off"
          />
        </>
      );
    case "age":
      return (
        <HiddenText
          key={kind}
          label="Private key"
          hint="As age-keygen wrote it: AGE-SECRET-KEY-1…"
          name={`${prefix}identity`}
          {...needed}
        />
      );
  }
}
