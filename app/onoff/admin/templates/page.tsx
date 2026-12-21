import { Pending } from "../../_components/Pending";
import { requireOnoffAdminPage } from "../../_lib/guard";

export default async function OnoffTemplatesPage() {
  await requireOnoffAdminPage();
  return <Pending eyebrow="TEMPLATES" title="手順ひな形" />;
}
