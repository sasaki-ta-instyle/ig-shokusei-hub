/**
 * サーバ起動時に 1 回だけ呼ばれる。AUTH_MODE が無い・不正ならここで止める（勝手に open で動かさない）。
 * Node 専用の処理（process.exit）は instrumentation-node.ts に分ける。
 */
export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    await import("./instrumentation-node");
  }
}
