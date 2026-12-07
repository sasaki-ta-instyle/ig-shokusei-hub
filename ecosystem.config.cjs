// PM2 config for ConoHa production
// Always reads server.js / .env.* via the `current` symlink so that
// `pm2 startOrReload ecosystem.config.cjs` picks up the latest release.
//
// AUTH_MODE（password | open）は /var/www/_shared/apps/app-ig-shokusei-hub.env に必ず書く。
// 無い・不正だとアプリは起動時に止まる（instrumentation-node.ts）。

const fs = require("fs");

const SERVER_DIR = "/var/www/app/ig-shokusei-hub/current";

function loadEnvFile(p) {
  if (!fs.existsSync(p)) return {};
  const out = {};
  for (const line of fs.readFileSync(p, "utf-8").split("\n")) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m) out[m[1]] = m[2].replace(/^['"]|['"]$/g, "");
  }
  return out;
}

const envBase = loadEnvFile(SERVER_DIR + "/.env.base");
const envApp = loadEnvFile(SERVER_DIR + "/.env.app");

module.exports = {
  apps: [
    {
      name: "app-ig-shokusei-hub",
      script: SERVER_DIR + "/server.js",
      cwd: SERVER_DIR,
      instances: 1,
      exec_mode: "fork",
      autorestart: true,
      max_memory_restart: "512M",
      env: {
        ...envBase,
        ...envApp,
        NODE_ENV: "production",
        PORT: "3017",
        HOSTNAME: "127.0.0.1",
      },
    },
  ],
};
