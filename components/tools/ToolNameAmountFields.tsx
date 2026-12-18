"use client";
/**
 * ツールの「名前」「月額」の入力欄に、よく使うツール（lib/pl/tool-presets）から選べるプルダウンを添える。
 * 選ぶと名前と月額が入り、そのまま直せる。一覧に無いものは名前と月額を自由に入れる。
 * 個人のツール（TalentForms の MemberToolForm）と職制インフラ（/pl）で同じものを使う。
 */
import { useState } from "react";
import { Field } from "@/components/ui";
import { formatYen } from "@/lib/format";
import { TOOL_PRESETS } from "@/lib/pl/tool-presets";

const FREE = "";

export function ToolNameAmountFields({ idPrefix, namePlaceholder }: { idPrefix: string; namePlaceholder: string }) {
  const [name, setName] = useState("");
  const [amount, setAmount] = useState("");
  // 名前と月額が一覧の行と同じ間だけ、その行を選んだ表示にする。どちらかを直したら「自由に入力」に戻る。
  const picked = TOOL_PRESETS.findIndex((p) => p.name === name && String(p.monthlyAmount) === amount);

  return (
    <>
      <Field label="よく使うツール" htmlFor={`${idPrefix}-preset`}>
        <select
          id={`${idPrefix}-preset`}
          className="select w-72"
          value={picked === -1 ? FREE : String(picked)}
          onChange={(e) => {
            if (e.target.value === FREE) return;
            const p = TOOL_PRESETS[Number(e.target.value)];
            setName(p.name);
            setAmount(String(p.monthlyAmount));
          }}
        >
          <option value={FREE}>自由に入力</option>
          {TOOL_PRESETS.map((p, i) => (
            <option key={p.name} value={String(i)}>
              {p.name}（{formatYen(p.monthlyAmount)}）
            </option>
          ))}
        </select>
      </Field>
      <Field label="名前" htmlFor={`${idPrefix}-name`}>
        <input
          id={`${idPrefix}-name`}
          name="name"
          required
          maxLength={40}
          placeholder={namePlaceholder}
          className="input w-64"
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
      </Field>
      <Field label="月額（円）" htmlFor={`${idPrefix}-monthlyAmount`}>
        <input
          id={`${idPrefix}-monthlyAmount`}
          name="monthlyAmount"
          type="number"
          min={0}
          step={1}
          required
          className="input num w-36 text-right"
          value={amount}
          onChange={(e) => setAmount(e.target.value)}
        />
      </Field>
    </>
  );
}
