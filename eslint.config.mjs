import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

export default defineConfig([
  ...nextVitals,
  ...nextTs,
  // components/motion は ig-motion からそのまま写した部品。motion[tag]（motionComponent）は motion が作り置きした
  // 同じ部品を返すだけで、描画のたびに新しい部品を作ってはいない（static-components の誤検知）。
  { files: ["components/motion/**"], rules: { "react-hooks/static-components": "off" } },
  globalIgnores([".next/**", "out/**", "build/**", "next-env.d.ts", "db/migrations/**", "ecosystem.config.cjs"]),
]);
