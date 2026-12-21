import { Pending } from "../../_components/Pending";
import { requireOnoffAdminPage } from "../../_lib/guard";

export default async function OnoffTeamsPage() {
  await requireOnoffAdminPage();
  return <Pending eyebrow="TEAMS" title="担当区分と担当者" />;
}
