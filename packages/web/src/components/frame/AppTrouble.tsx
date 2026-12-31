import { Trouble } from "@loft/ui/Trouble";
import { isMissingPart, whyMissing } from "@loft/ui/missingPart";
import { detailsOf } from "@loft/ui/troubleDetails";

export const reload = () => {
  window.location.reload();
};

/** Only the path: what is behind it may have a secret in it. */
export const detailsHere = (error: unknown) => detailsOf(error, window.location.pathname);

/** For when nothing of the app is left that could show it. Everything begins anew from here. */
export const AppTrouble = ({ error }: { readonly error: unknown }) => (
  <Trouble
    isPage
    {...(isMissingPart(error) ? whyMissing() : { kind: "broken", says: "Something went wrong in Loft" })}
    actions={[
      { name: "Reload", onAct: reload },
      {
        name: "Home",
        onAct: () => {
          window.location.assign("/");
        },
      },
    ]}
    details={detailsHere(error)}
  />
);
