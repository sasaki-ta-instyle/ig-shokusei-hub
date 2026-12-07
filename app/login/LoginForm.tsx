"use client";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { SignIn } from "@phosphor-icons/react";
import { Button, Input, Select } from "@/components/ui";
import { withBasePath } from "@/lib/base-path";

export function LoginForm({ members, next }: { members: { id: number; name: string }[]; next: string }) {
  const router = useRouter();
  const [memberId, setMemberId] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        setError(null);
        startTransition(async () => {
          const res = await fetch(withBasePath("/api/auth/login"), {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ memberId: Number(memberId), password }),
          });
          if (!res.ok) {
            const body = (await res.json().catch(() => ({}))) as { error?: string };
            setError(body.error ?? "ログインできませんでした");
            return;
          }
          router.push(next);
          router.refresh();
        });
      }}
    >
      <Select
        label="名前"
        name="memberId"
        required
        placeholder="選んでください"
        value={memberId}
        onChange={(e) => setMemberId(e.target.value)}
        options={members.map((m) => ({ value: m.id, label: m.name }))}
      />
      <Input
        label="パスワード"
        name="password"
        type="password"
        required
        autoComplete="current-password"
        value={password}
        onChange={(e) => setPassword(e.target.value)}
      />
      {error ? <div className="notice notice-error">{error}</div> : null}
      <Button type="submit" variant="primary" icon={<SignIn size={16} />} disabled={pending || !memberId || !password}>
        ログイン
      </Button>
    </form>
  );
}
