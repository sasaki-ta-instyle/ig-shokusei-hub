import { Pending } from "../_components/Pending";
import { requireOnoffPage } from "../_lib/guard";

export default async function OnoffCasesPage() {
  await requireOnoffPage();
  return <Pending eyebrow="CASES" title="入社・退職者" />;
}
