import { ApertureUIRoot } from "@aperture-browser/session-react";
import { Toaster } from "sonner";

/** Where Aperture's workbenches say what has happened. */
export default function ApertureToasts() {
  return (
    <ApertureUIRoot theme="system">
      <Toaster theme="system" richColors closeButton position="bottom-center" />
    </ApertureUIRoot>
  );
}
