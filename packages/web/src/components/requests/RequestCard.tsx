import { ApprovalCard } from "#/components/requests/ApprovalCard.tsx";
import { ChangeCard } from "#/components/requests/ChangeCard.tsx";
import { CredentialCard } from "#/components/requests/CredentialCard.tsx";
import { FormCard } from "#/components/requests/FormCard.tsx";
import { InstallCard } from "#/components/requests/InstallCard.tsx";
import type { CardProps } from "#/components/requests/useRequest.ts";
import { QuestionsCard } from "#/components/requests/QuestionsCard.tsx";
import { UnlockCard } from "#/components/requests/UnlockCard.tsx";
import { VisitCard } from "#/components/requests/VisitCard.tsx";

/** Something an agent waits for the person with, as its kind is answered. All of them are drawn in a `RequestFrame`. */
export function RequestCard(card: CardProps) {
  const { ask } = card.request;
  switch (ask._tag) {
    case "Approval":
      return <ApprovalCard {...card} ask={ask} />;
    case "Form":
      return <FormCard {...card} ask={ask} />;
    case "Visit":
      return ask.unlock === undefined ? (
        <VisitCard {...card} ask={ask} />
      ) : (
        <UnlockCard {...card} ask={ask} unlock={ask.unlock} />
      );
    case "Credential":
      return <CredentialCard {...card} ask={ask} />;
    case "Install":
      return <InstallCard {...card} ask={ask} />;
    case "Change":
      return <ChangeCard {...card} ask={ask} />;
    case "Questions":
      return <QuestionsCard {...card} ask={ask} />;
  }
}
