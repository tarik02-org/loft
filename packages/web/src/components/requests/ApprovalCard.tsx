import { usePluginActions } from "@loft/client/plugins/plugins";
import { useApproval } from "@loft/client/answering/useApproval";
import { asked as titleOf } from "@loft/client/requests/requests";
import type { AskOf } from "@loft/client/requests/requests";
import { showHidden } from "@loft/domain/hiddenText";

import { ActionWords, GoesByFacts, KeyFacts, SignUpFacts } from "#/components/requests/ApprovalFacts.tsx";
import { LetterFacts } from "#/components/requests/LetterFacts.tsx";
import { PictureFacts } from "#/components/requests/PictureFacts.tsx";
import { FolderFacts } from "#/components/requests/FolderFacts.tsx";
import { RequestFrame } from "#/components/requests/RequestFrame.tsx";
import { useRequest } from "#/components/requests/useRequest.ts";
import type { CardProps } from "#/components/requests/useRequest.ts";
import { within } from "@loft/ui/kept";
import { useViewSet } from "@loft/plugin/client/view";
import { Note } from "@loft/ui/notes";

/** Leave to do something, for this once or for longer. */
export function ApprovalCard({ ask, ...card }: CardProps & { readonly ask: AskOf<"Approval"> }) {
  const { action, key, signUp, folders, letter, pictures } = ask;
  const { request } = card;
  const state = useRequest(request);
  const { longer, keptAs, chosen, written, allow, why } = useApproval(request, ask, state);
  const actions = usePluginActions();
  const open = useViewSet("requests");
  return (
    <RequestFrame
      {...card}
      state={state}
      title={titleOf(ask, actions)}
      onSend={allow}
      offers={[
        letter === undefined
          ? { label: "Allow", press: allow }
          : { label: "Send", press: allow, isDisabled: written?.trim() === "" },
        ...(longer === undefined ? [] : [{ label: "For longer…", press: longer.press }]),
      ]}
      longer={longer}
      why={why}
    >
      {folders !== undefined && chosen !== undefined && (
        <FolderFacts
          of={folders}
          chosen={chosen}
          onChoose={(next) => {
            state.change({ folders: next });
          }}
        />
      )}
      {ask.about !== undefined && folders === undefined && (
        <p className="text-sm wrap-anywhere">{showHidden(ask.about)}</p>
      )}
      {ask.doubt !== undefined && <Note tone="warning">{ask.doubt}</Note>}
      {pictures !== undefined && <PictureFacts of={pictures} />}
      {key !== undefined && <KeyFacts of={key} />}
      {signUp !== undefined && (
        <SignUpFacts
          of={signUp}
          keptAs={keptAs ?? signUp.keptAs}
          onKeep={(ref) => {
            state.change({ keptAs: ref });
          }}
        />
      )}
      {letter !== undefined && (
        <LetterFacts
          of={letter}
          text={action.detail}
          written={written}
          wraps={within(open, request.id)}
          onWrite={(next) => {
            state.change({ letter: next });
          }}
        />
      )}
      {letter === undefined && <ActionWords of={request} ask={ask} />}
      <GoesByFacts ask={ask} />
    </RequestFrame>
  );
}
