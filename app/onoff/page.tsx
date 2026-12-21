import { Pending } from "./_components/Pending";
import { requireOnoffPage } from "./_lib/guard";

export default async function OnoffHomePage() {
  await requireOnoffPage();
  return <Pending eyebrow="ONBOARDING / OFFBOARDING" title="今週やること" />;
}
