/**
 * Notion への写しの共通の形（ベンダーに依らない）。Notion の API の形は client.ts だけが知る。
 */

/** 列の種類。relation は相手の DB（作ったあとで ID が決まるので、呼ぶ側が入れる）。 */
export type NotionColumn = "title" | "text" | "select" | "multi" | "date" | "number" | "url" | { relation: string };
export type NotionSchema = Readonly<Record<string, NotionColumn>>;

/** 1 列の値。 */
export type NotionValue =
  | { type: "title"; text: string }
  | { type: "text"; text: string }
  | { type: "select"; name: string | null }
  | { type: "multi"; names: readonly string[] }
  | { type: "date"; start: string | null; end?: string | null }
  | { type: "number"; value: number | null }
  | { type: "url"; url: string | null }
  | { type: "relation"; pageIds: readonly string[] };
export type NotionProps = Readonly<Record<string, NotionValue>>;

/** Notion を触る口（client.ts が本物、テストは差し替え）。 */
export interface NotionPort {
  createDatabase(input: { parentPageId: string; title: string; description: string; schema: NotionSchema }): Promise<string>;
  /** 名前と列をそろえる（足りない列を足し、型を戻す）。DB が消されていれば "missing"。 */
  updateDatabase(databaseId: string, input: { title: string; schema: NotionSchema }): Promise<"ok" | "missing">;
  createPage(databaseId: string, props: NotionProps): Promise<string>;
  /** ページが消されていれば "missing"（呼ぶ側で作り直す）。 */
  updatePage(pageId: string, props: NotionProps): Promise<"ok" | "missing">;
  /** ゴミ箱に入れる。もう無ければ何もしない。 */
  archivePage(pageId: string): Promise<void>;
}
