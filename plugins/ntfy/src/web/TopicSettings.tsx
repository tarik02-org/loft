import { NEW_TOKEN } from "@loft/plugin/client/credentialEntered";
import { credentialNameOf } from "@loft/domain/Credential";
import { settingsParts } from "@loft/domain/SettingsPart";
import { useCredentialField } from "@loft/plugin/kit/CredentialField";
import { Button } from "@loft/ui/button";
import { DialogPresence, FormDialog } from "@loft/ui/dialogs";
import { Field, text } from "@loft/ui/fields";
import { Problem } from "@loft/ui/notes";
import { SettingsRow, SettingsSection } from "@loft/ui/settingsLayout";
import { useState } from "react";

import { PLUGIN } from "../Topic.ts";
import type { Topic } from "../Topic.ts";
import { useRemoveTopic, useSaveTopic, useTopic } from "./topic.ts";

export const PARTS = settingsParts({
  topic: { title: "Topic", words: "ntfy server address token notifications phone" },
});

function TopicDialog({ topic, onClose }: { readonly topic: Topic | undefined; readonly onClose: () => void }) {
  const save = useSaveTopic();
  const token = useCredentialField({
    label: "Token",
    hint: "Only needed if the topic is protected.",
    none: "None",
    before: topic?.credential ?? undefined,
    kinds: ["secret"],
    ways: [NEW_TOKEN],
    name: PLUGIN,
    purpose: "To send notifications through ntfy.",
  });
  return (
    <FormDialog
      title={topic === undefined ? "Set up ntfy" : "Edit topic"}
      description="Subscribe to the same topic in the ntfy app. Anyone who knows the name of an unprotected topic can read it."
      action="Save"
      onClose={onClose}
      onSubmit={(form) => {
        const address = text(form, "address");
        return token.save(
          form,
          (credential) => save.run({ address, credential }),
          () => save.run({ address, credential: null }),
        );
      }}
    >
      <Field
        label="Topic address"
        name="address"
        type="url"
        required
        placeholder="https://ntfy.sh/a-name-nobody-guesses"
        defaultValue={topic?.address}
      />
      {token.field}
    </FormDialog>
  );
}

/** Where the person listens. */
export function TopicSettings() {
  const { data: topic, error } = useTopic();
  const remove = useRemoveTopic();
  const [isOpen, setOpen] = useState(false);
  return (
    <>
      <SettingsSection {...PARTS.topic}>
        {topic !== undefined && (
          <SettingsRow
            id={null}
            title={topic === null ? "Not set up" : topic.address}
            description={
              topic === null || topic.credential === null
                ? undefined
                : `Uses the token ${credentialNameOf(topic.credential)}`
            }
            control={
              <div className="flex gap-2">
                <Button
                  size="xs"
                  variant={topic === null ? "default" : "outline"}
                  onClick={() => {
                    setOpen(true);
                  }}
                >
                  {topic === null ? "Set up…" : "Edit…"}
                </Button>
                {topic !== null && (
                  <Button
                    size="xs"
                    variant="outline"
                    disabled={remove.isPending}
                    onClick={() => {
                      remove.mutate(undefined, { failed: "Couldn't remove the topic" });
                    }}
                  >
                    Remove
                  </Button>
                )}
              </div>
            }
          />
        )}
      </SettingsSection>
      <Problem error={error} />
      <DialogPresence>
        {isOpen ? (
          <TopicDialog
            topic={topic ?? undefined}
            onClose={() => {
              setOpen(false);
            }}
          />
        ) : undefined}
      </DialogPresence>
    </>
  );
}
