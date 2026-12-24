/**
 * 毎朝の通知に載せる種類の一覧。メッセージの節はこの順に並ぶ。
 * 種類を足すとき：lib/notify/providers/ に DigestProvider を 1 ファイル置き、ここに 1 行足す。
 */
import type { DigestProvider } from "./digest";
import { companyLinksProvider } from "./providers/company-links";
import { companyTasksProvider } from "./providers/company-tasks";
import { goalsProvider } from "./providers/goals";
import { logsProvider } from "./providers/logs";
import { onoffProvider } from "./providers/onoff";
import { ordersInProvider, ordersOutProvider } from "./providers/orders";
import { projectsProvider } from "./providers/projects";
import { proposalsInProvider, proposalsOutProvider } from "./providers/proposals";
import { tasksProvider } from "./providers/tasks";

export const PROVIDERS: readonly DigestProvider[] = [
  projectsProvider,
  tasksProvider,
  companyTasksProvider,
  companyLinksProvider,
  ordersInProvider,
  ordersOutProvider,
  proposalsInProvider,
  proposalsOutProvider,
  onoffProvider,
  logsProvider,
  goalsProvider,
];
