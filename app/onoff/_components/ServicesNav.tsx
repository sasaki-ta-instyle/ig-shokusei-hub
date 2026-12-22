import { Tabs } from "@/components/ui";

/** アカウントの中の見方（サービスごと・人ごと・契約ごと・作るアカウント）。 */
export function ServicesNav({ active }: { active: "services" | "by-person" | "contracts" | "missing" }) {
  return (
    <div className="mb-6">
      <Tabs
        ariaLabel="表示"
        active={active}
        items={[
          { key: "services", label: "サービスごと", href: "/onoff/services" },
          { key: "by-person", label: "人ごと", href: "/onoff/services/by-person" },
          { key: "contracts", label: "契約ごと", href: "/onoff/services/contracts" },
          { key: "missing", label: "作るアカウント", href: "/onoff/services/missing" },
        ]}
      />
    </div>
  );
}
