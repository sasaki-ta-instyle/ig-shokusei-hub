// 認証なしで 200 を返す（GitHub Actions のヘルスチェック用）。DB には触らない。
export async function GET() {
  return Response.json({ ok: true, ts: new Date().toISOString() });
}
