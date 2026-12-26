/**
 * Notion API のアダプタ（REST・バージョン 2022-06-28）。NotionPort の本物。ほかのファイルは Notion の形を知らない。
 * 書き込みの上限（1 秒に約 3 回）に合わせて、呼び出しを 1 本ずつ 350ms 以上空けて出す。429 は Retry-After だけ待ち、5xx とあわせて 3 回までやり直す。
 * トークンは env NOTION_TOKEN（内部インテグレーション）。親ページにインテグレーションを接続しておく。
 */
import type { NotionColumn, NotionPort, NotionProps, NotionSchema, NotionValue } from "./types";

const API = "https://api.notion.com/v1";
const VERSION = "2022-06-28";
const GAP_MS = 350;
const RETRIES = 3;
/** rich_text 1 つの上限。 */
const TEXT_MAX = 2000;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Notion の URL・ハイフン付き・無しのどれでも 32 桁の ID にする。読めなければ null。 */
export function notionPageId(raw: string | undefined): string | null {
  const m = raw?.replace(/-/g, "").match(/([0-9a-f]{32})(?:\?.*)?$/i);
  return m ? m[1].toLowerCase() : null;
}

/** select・multi_select の名前（カンマは使えない・100 字まで）。 */
export function selectName(name: string): string {
  return name.replace(/,/g, "、").slice(0, 100);
}

function richText(text: string) {
  return text ? [{ type: "text", text: { content: text.slice(0, TEXT_MAX) } }] : [];
}

function columnSchema(c: NotionColumn): Record<string, unknown> {
  if (typeof c === "object") return { relation: { database_id: c.relation, type: "single_property", single_property: {} } };
  switch (c) {
    case "title":
      return { title: {} };
    case "text":
      return { rich_text: {} };
    case "select":
      return { select: {} };
    case "multi":
      return { multi_select: {} };
    case "date":
      return { date: {} };
    case "number":
      return { number: { format: "number" } };
    case "url":
      return { url: {} };
  }
}

function schemaBody(schema: NotionSchema) {
  return Object.fromEntries(Object.entries(schema).map(([k, c]) => [k, columnSchema(c)]));
}

function valueBody(v: NotionValue): Record<string, unknown> {
  switch (v.type) {
    case "title":
      return { title: richText(v.text) };
    case "text":
      return { rich_text: richText(v.text) };
    case "select":
      return { select: v.name ? { name: selectName(v.name) } : null };
    case "multi":
      return { multi_select: [...new Set(v.names.map(selectName))].map((name) => ({ name })) };
    case "date":
      return { date: v.start ? { start: v.start, end: v.end ?? null } : null };
    case "number":
      return { number: v.value };
    case "url":
      return { url: v.url };
    case "relation":
      return { relation: v.pageIds.map((id) => ({ id })) };
  }
}

function propsBody(props: NotionProps) {
  return Object.fromEntries(Object.entries(props).map(([k, v]) => [k, valueBody(v)]));
}

export class NotionApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(`Notion ${status} ${code}: ${message}`);
  }
}

export function createNotionClient(token: string, fetchImpl: typeof fetch = fetch): NotionPort {
  let last = 0;
  async function call(method: "POST" | "PATCH", path: string, body: unknown): Promise<{ id?: string }> {
    for (let attempt = 0; ; attempt++) {
      const wait = last + GAP_MS - Date.now();
      if (wait > 0) await sleep(wait);
      last = Date.now();
      const res = await fetchImpl(`${API}${path}`, {
        method,
        headers: { Authorization: `Bearer ${token}`, "Notion-Version": VERSION, "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      if (res.ok) return (await res.json()) as { id?: string };
      if ((res.status === 429 || res.status >= 500) && attempt < RETRIES) {
        const retryAfter = Number(res.headers.get("retry-after"));
        await sleep(Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : 1000 * 2 ** attempt);
        continue;
      }
      const j = (await res.json().catch(() => ({}))) as { code?: string; message?: string };
      throw new NotionApiError(res.status, j.code ?? "unknown", j.message ?? res.statusText);
    }
  }
  const missing = (e: unknown) =>
    e instanceof NotionApiError && (e.status === 404 || (e.status === 400 && /archived|trash/i.test(e.message)));
  return {
    async createDatabase({ parentPageId, title, description, schema }) {
      const r = await call("POST", "/databases", {
        parent: { type: "page_id", page_id: parentPageId },
        title: richText(title),
        description: richText(description),
        properties: schemaBody(schema),
      });
      if (!r.id) throw new Error("Notion が DB の ID を返しませんでした");
      return r.id;
    },
    async updateDatabase(databaseId, { title, schema }) {
      try {
        await call("PATCH", `/databases/${databaseId}`, { title: richText(title), properties: schemaBody(schema) });
        return "ok";
      } catch (e) {
        if (missing(e)) return "missing";
        throw e;
      }
    },
    async createPage(databaseId, props) {
      const r = await call("POST", "/pages", { parent: { database_id: databaseId }, properties: propsBody(props) });
      if (!r.id) throw new Error("Notion がページの ID を返しませんでした");
      return r.id;
    },
    async updatePage(pageId, props) {
      try {
        await call("PATCH", `/pages/${pageId}`, { properties: propsBody(props) });
        return "ok";
      } catch (e) {
        if (missing(e)) return "missing";
        throw e;
      }
    },
    async archivePage(pageId) {
      try {
        await call("PATCH", `/pages/${pageId}`, { archived: true });
      } catch (e) {
        if (!missing(e)) throw e;
      }
    },
  };
}
