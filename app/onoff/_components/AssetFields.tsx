import type { HrAsset } from "@/db/schema";
import { Input, Select, Textarea } from "@/components/ui";
import { ASSET_CATEGORIES, ASSET_STATUSES, assetAttrs, attrsToLines } from "@/lib/onoff/assets";

/** 貸与物 1 件の入力欄（新規・編集で共通）。 */
export function AssetFields({
  people,
  a,
  defaultCategory,
}: {
  people: { id: number; name: string; status: string; company: string | null }[];
  a?: HrAsset;
  defaultCategory?: string;
}) {
  return (
    <>
      <div className="grid grid-cols-3 gap-4">
        <Select
          label="種別"
          name="category"
          required
          defaultValue={a?.category ?? (defaultCategory && (ASSET_CATEGORIES as readonly string[]).includes(defaultCategory) ? defaultCategory : "")}
          options={[{ value: "", label: "選んでください", disabled: true }, ...ASSET_CATEGORIES.map((c) => ({ value: c, label: c }))]}
        />
        <Input label="管理番号" name="assetNo" defaultValue={a?.assetNo ?? ""} placeholder="IS-N240801 など" />
        <Select
          label="状態"
          name="status"
          defaultValue={a?.status ?? "保管"}
          options={[...new Set([...(a ? [a.status] : []), ...ASSET_STATUSES])].map((s) => ({ value: s, label: s }))}
        />
        <Input label="デバイス名" name="name" defaultValue={a?.name ?? ""} />
        <Input label="仕様（容量など）" name="spec" defaultValue={a?.spec ?? ""} />
        <Input label="電話番号" name="phone" defaultValue={a?.phone ?? ""} />
        <Select
          label="利用者（社員）"
          name="personId"
          defaultValue={a?.personId ?? ""}
          placeholder="社員に貸していない"
          options={people.map((p) => ({
            value: p.id,
            label: `${p.name}${p.company ? `（${p.company}）` : ""}${p.status === "LEFT" ? "・退職" : ""}`,
          }))}
        />
        <Input label="利用者（社員以外）" name="holder" defaultValue={a?.personId ? "" : (a?.holder ?? "")} placeholder="会議室・店舗・税理士用 など" />
        <Input label="利用部門・設置場所" name="place" defaultValue={a?.place ?? ""} />
      </div>
      <Textarea
        label="その他の項目（1 行に「項目：値」）"
        name="attrs"
        rows={3}
        defaultValue={a ? attrsToLines(assetAttrs(a)) : ""}
        placeholder={"F-Secure：●\nIP：192.168.0.10\n購入日：2024/04/01"}
      />
      <Textarea label="備考" name="note" rows={3} defaultValue={a?.note ?? ""} />
    </>
  );
}
