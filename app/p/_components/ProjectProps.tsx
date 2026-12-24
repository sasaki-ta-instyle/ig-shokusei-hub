"use client";
/**
 * プロジェクトのプロパティ欄（Notion のプロパティ相当）。項目ごとに変更したら即保存（PATCH /api/projects/[id]）。
 * canEdit = project.editProps（サーバでも assertCan で再判定）。false なら表示だけ。
 */
import { useState } from "react";
import { ArrowSquareOut, LockSimple } from "@phosphor-icons/react";
import { Badge, IconPicker, ItemIcon } from "@/components/ui";
import { PROJECT_STATUS, PROJECT_STATUSES, type ProjectStatus } from "@/lib/status";
import { formatDate } from "@/lib/format";
import { EXTERNAL_LABEL } from "@/lib/master-labels";
import { SaverMessage, useSaver } from "./useSaver";
import { SavedSelect } from "./SavedSelect";
import { SavedDateInput } from "./SavedDateInput";

export type ProjectPropsData = {
  id: number;
  name: string;
  status: ProjectStatus;
  companyId: number | null;
  /** ブランド・プロジェクト（会社のもの）。null = なし。 */
  brandId: number | null;
  shokuseiId: number;
  memberIds: number[];
  startDate: string | null;
  endDate: string | null;
  kgi: string | null;
  kgiMeasureAt: string | null;
  kgiResult: string | null;
  url: string | null;
  progressNote: string | null;
  isPrivate: boolean;
  /** 予算時間。null = 未設定。 */
  budgetHours: number | null;
  /** 主（プロジェクトの責任者）。 */
  ownerMemberId: number | null;
};

/** external：外部の人（メンバーの名前の横に「外部」を出す）。 */
type Opt = { id: number; name: string; external?: boolean };
type BrandOpt = { id: number; companyId: number; name: string; archived: boolean };

export function ProjectTitle({ id, name, icon, canEdit }: { id: number; name: string; icon: string | null; canEdit: boolean }) {
  const { status, run } = useSaver();
  const [value, setValue] = useState(name);
  if (!canEdit)
    return (
      <h2 className="flex min-w-0 items-center gap-2 break-words">
        <ItemIcon icon={icon} size={24} />
        {name}
      </h2>
    );
  return (
    <div className="flex min-w-0 flex-1 flex-col gap-1">
      <div className="flex min-w-0 items-center gap-2">
        <IconPicker icon={icon} size={24} label="プロジェクトのアイコン" onChange={(next) => void run("PATCH", `/api/projects/${id}`, { icon: next }, "アイコンを保存しました")} />
        <input
          aria-label="プロジェクト名"
          className="hub-title-input"
          value={value}
          onChange={(e) => setValue(e.target.value)}
          onBlur={() => {
            if (value.trim() && value !== name) void run("PATCH", `/api/projects/${id}`, { name: value }, "名前を保存しました");
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter") (e.target as HTMLInputElement).blur();
          }}
        />
      </div>
      <SaverMessage status={status} />
    </div>
  );
}

export function ProjectProps({
  p,
  canEdit,
  canEditKgi = false,
  companies,
  brands,
  shokusei,
  members,
  owners,
}: {
  p: ProjectPropsData;
  canEdit: boolean;
  /** KGI・測る時期・結果だけを直せる（project.editKgi。主）。canEdit なら全部直せる。 */
  canEditKgi?: boolean;
  companies: Opt[];
  /** ブランド（アーカイブも含む）。選択肢はプロジェクトの会社の、アーカイブしていないものだけ。 */
  brands: BrandOpt[];
  shokusei: Opt[];
  members: Opt[];
  /** 主の候補（上長 → ほかのメンバー）。主は基本はその職制の上長。 */
  owners: { leads: Opt[]; others: Opt[] };
}) {
  const { status, run } = useSaver();
  const save = (patch: Record<string, unknown>) => run("PATCH", `/api/projects/${p.id}`, patch);
  const nameOf = (list: Opt[], id: number | null) => list.find((x) => x.id === id)?.name ?? "—";
  const currentBrand = brands.find((b) => b.id === p.brandId);
  // 今付いているブランドは、アーカイブ済みでも選択肢に残す（表示が「なし」に化けないように）
  const brandOptions = brands.filter((b) => b.companyId === p.companyId && (!b.archived || b.id === p.brandId));

  const editable = (key: string) => canEdit || (canEditKgi && (key === "kgi" || key === "kgiResult" || key === "kgiMeasureAt"));
  const textField = (key: "kgi" | "kgiResult" | "url" | "progressNote", label: string, multiline = false) => {
    const current = p[key] ?? "";
    if (!editable(key)) {
      return key === "url" && current ? (
        <a href={current} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 underline">
          {current} <ArrowSquareOut size={16} />
        </a>
      ) : (
        <span className="whitespace-pre-wrap break-words">{current || "—"}</span>
      );
    }
    const onBlur = (v: string) => {
      if (v !== current) void save({ [key]: v.trim() === "" ? null : v });
    };
    return (
      <div className="flex items-start gap-2">
        {multiline ? (
          <textarea
            key={`${key}:${current}`}
            aria-label={label}
            className="input"
            rows={2}
            defaultValue={current}
            onBlur={(e) => onBlur(e.target.value)}
          />
        ) : (
          <input
            key={`${key}:${current}`}
            aria-label={label}
            className="input"
            type={key === "url" ? "url" : "text"}
            defaultValue={current}
            placeholder={key === "url" ? "https://" : ""}
            onBlur={(e) => onBlur(e.target.value)}
          />
        )}
        {key === "url" && current ? (
          <a href={current} target="_blank" rel="noreferrer" className="btn btn-ghost btn-sm" aria-label="URL を開く">
            <ArrowSquareOut size={16} />
          </a>
        ) : null}
      </div>
    );
  };

  const dateField = (key: "startDate" | "endDate" | "kgiMeasureAt", label: string) =>
    editable(key) ? (
      <SavedDateInput aria-label={label} className="input" value={p[key]} onSave={(v) => save({ [key]: v })} />
    ) : (
      <span className="num text-left">{formatDate(p[key], { withYear: true })}</span>
    );

  const rows: { label: string; node: React.ReactNode }[] = [
    {
      label: "ステータス",
      node: canEdit ? (
        <SavedSelect
          aria-label="ステータス"
          className="select"
          value={p.status}
          onSave={(v) => save({ status: v })}
        >
          {PROJECT_STATUSES.map((s) => (
            <option key={s} value={s}>
              {PROJECT_STATUS[s].label}
            </option>
          ))}
        </SavedSelect>
      ) : (
        <Badge status={p.status} />
      ),
    },
    {
      label: "会社",
      node: canEdit ? (
        <SavedSelect
          aria-label="会社"
          className="select"
          value={p.companyId === null ? "" : String(p.companyId)}
          onSave={(v) => save({ companyId: v ? Number(v) : null })}
        >
          <option value="">未設定</option>
          {companies.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </SavedSelect>
      ) : (
        nameOf(companies, p.companyId)
      ),
    },
    {
      label: "ブランド",
      node: canEdit ? (
        <SavedSelect
          aria-label="ブランド"
          className="select"
          value={p.brandId === null ? "" : String(p.brandId)}
          disabled={p.companyId === null}
          title={p.companyId === null ? "先に会社を選んでください" : undefined}
          onSave={(v) => save({ brandId: v ? Number(v) : null })}
        >
          <option value="">なし</option>
          {brandOptions.map((b) => (
            <option key={b.id} value={b.id}>
              {b.archived ? `${b.name}（アーカイブ）` : b.name}
            </option>
          ))}
        </SavedSelect>
      ) : (
        (currentBrand?.name ?? "—")
      ),
    },
    {
      label: "職制",
      node: canEdit ? (
        <SavedSelect
          aria-label="職制"
          className="select"
          value={String(p.shokuseiId)}
          onSave={(v) => (window.confirm("このプロジェクトを別の職制の DB に移します。よろしいですか？") ? save({ shokuseiId: Number(v) }) : null)}
        >
          {shokusei.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </SavedSelect>
      ) : (
        nameOf(shokusei, p.shokuseiId)
      ),
    },
    {
      label: "主",
      node: canEdit ? (
        <SavedSelect
          aria-label="主"
          className="select"
          value={p.ownerMemberId === null ? "" : String(p.ownerMemberId)}
          onSave={(v) => save({ ownerMemberId: v ? Number(v) : null })}
        >
          <option value="">未設定</option>
          {[
            { label: "上長", list: owners.leads },
            { label: "ほかのメンバー", list: owners.others },
            // 職制の外の人が主になっている場合も今の値を出す
            { label: "職制の外", list: members.filter((m) => m.id === p.ownerMemberId && ![...owners.leads, ...owners.others].some((o) => o.id === m.id)) },
          ]
            .filter((g) => g.list.length > 0)
            .map((g) => (
              <optgroup key={g.label} label={g.label}>
                {g.list.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name}
                  </option>
                ))}
              </optgroup>
            ))}
        </SavedSelect>
      ) : (
        nameOf(members, p.ownerMemberId)
      ),
    },
    {
      label: "予算時間",
      node: canEdit ? (
        <input
          key={`budgetHours:${p.budgetHours ?? ""}`}
          aria-label="予算時間"
          type="number"
          min={0}
          step={0.5}
          className="input num w-32 text-right"
          defaultValue={p.budgetHours ?? ""}
          placeholder="未設定"
          onBlur={(e) => {
            const v = e.target.value.trim();
            if (v !== (p.budgetHours === null ? "" : String(p.budgetHours))) void save({ budgetHours: v === "" ? null : v });
          }}
        />
      ) : (
        <span className="num text-left">{p.budgetHours === null ? "未設定" : `${p.budgetHours}h`}</span>
      ),
    },
    {
      label: "メンバー",
      node: <MemberPicker value={p.memberIds} members={members} canEdit={canEdit} onSave={(ids) => void save({ memberIds: ids })} />,
    },
    {
      label: "期間",
      node: (
        <div className="flex flex-wrap items-center gap-2">
          {dateField("startDate", "開始日")}
          <span className="text-muted">〜</span>
          {dateField("endDate", "終了日")}
        </div>
      ),
    },
    { label: "KGI", node: textField("kgi", "KGI", true) },
    { label: "測る時期", node: dateField("kgiMeasureAt", "測る時期") },
    { label: "KGI の結果", node: textField("kgiResult", "KGI の結果") },
    { label: "URL", node: textField("url", "URL") },
    { label: "進捗", node: textField("progressNote", "進捗", true) },
    {
      label: "非公開",
      node: canEdit ? (
        <label className="inline-flex items-center gap-2 text-sm">
          <input type="checkbox" checked={p.isPrivate} onChange={(e) => void save({ isPrivate: e.target.checked })} />
          参加メンバーと職制の人だけが見られる
        </label>
      ) : p.isPrivate ? (
        <span className="inline-flex items-center gap-1">
          <LockSimple size={16} /> 非公開
        </span>
      ) : (
        "公開"
      ),
    },
  ];

  return (
    <section className="card hub-props" aria-label="プロパティ">
      <dl className="hub-props-grid">
        {rows.map((r) => (
          <div key={r.label} className="hub-prop">
            <dt className="field-label">{r.label}</dt>
            <dd className="min-w-0 text-sm">{r.node}</dd>
          </div>
        ))}
      </dl>
      <div className="mt-2 flex min-h-5 justify-end">
        {canEdit ? (
          <SaverMessage status={status} />
        ) : canEditKgi ? (
          <span className="flex items-center gap-2">
            <span className="text-xs text-muted">主は KGI・測る時期・結果を直せます。ほかは職制長・上長が編集できます</span>
            <SaverMessage status={status} />
          </span>
        ) : (
          <span className="text-xs text-muted">プロパティは職制長・上長が編集できます</span>
        )}
      </div>
    </section>
  );
}

function MemberPicker({
  value,
  members,
  canEdit,
  onSave,
}: {
  value: number[];
  members: Opt[];
  canEdit: boolean;
  onSave: (ids: number[]) => void;
}) {
  const chosen = members.filter((m) => value.includes(m.id));
  const chips = (
    <span className="flex flex-wrap gap-1">
      {chosen.length === 0 ? (
        <span className="text-muted">—</span>
      ) : (
        chosen.map((m) => (
          <Badge key={m.id} tone={m.external ? "warning" : undefined}>
            {m.external ? `${m.name}（${EXTERNAL_LABEL}）` : m.name}
          </Badge>
        ))
      )}
    </span>
  );
  if (!canEdit) return chips;
  return (
    <details className="hub-picker">
      <summary className="cursor-pointer list-none">{chips}</summary>
      <div className="hub-picker-pop">
        {members.map((m) => (
          <label key={m.id} className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={value.includes(m.id)}
              onChange={(e) => onSave(e.target.checked ? [...value, m.id] : value.filter((x) => x !== m.id))}
            />
            {m.name}
            {m.external ? <Badge tone="warning">{EXTERNAL_LABEL}</Badge> : null}
          </label>
        ))}
      </div>
    </details>
  );
}
