import { missingGoogleEnv, parseAuthMode } from "./lib/auth-mode";

try {
  const mode = parseAuthMode(process.env.AUTH_MODE);
  if (mode === "google") {
    // Google ログインに要る env が揃っていなければ止める（値は出さない）
    const missing = missingGoogleEnv();
    if (missing.length > 0) throw new Error(`AUTH_MODE=google に要る env がありません: ${missing.join(", ")}`);
  }
  console.log(`[ig-shokusei-hub] AUTH_MODE=${mode}`);
} catch (err) {
  console.error(`[ig-shokusei-hub] 起動を止めます: ${(err as Error).message}`);
  process.exit(1);
}
