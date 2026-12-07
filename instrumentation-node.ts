import { parseAuthMode } from "./lib/auth-mode";

try {
  const mode = parseAuthMode(process.env.AUTH_MODE);
  console.log(`[ig-shokusei-hub] AUTH_MODE=${mode}`);
} catch (err) {
  console.error(`[ig-shokusei-hub] 起動を止めます: ${(err as Error).message}`);
  process.exit(1);
}
