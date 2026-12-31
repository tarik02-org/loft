import type { SettingsPageId } from "@loft/domain/SettingsPlace";
import { useNavigate } from "@tanstack/react-router";
import { useEffect } from "react";

import { toSettings } from "#/components/frame/SettingsLink.tsx";

interface GoOnProps {
  readonly page: SettingsPageId;
  readonly row?: string;
}

/** Goes to another page in place of the one that a link has led to: the way back is to where the link was. */
export function GoOn({ page, row }: GoOnProps) {
  const navigate = useNavigate();
  useEffect(() => {
    void navigate({ to: ".", search: (search) => ({ ...search, ...toSettings(page, row) }), replace: true });
  }, [navigate, page, row]);
  return null;
}
