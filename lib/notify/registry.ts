/**
 * 毎朝の通知に載せる種類の一覧。メッセージの節はこの順に並ぶ。
 * 種類を足すとき：lib/notify/providers/ に DigestProvider を 1 ファイル置き、ここに 1 行足す。
 */
import type { DigestProvider } from "./digest";
import { goalsProvider } from "./providers/goals";
import { logsProvider } from "./providers/logs";
import { onoffProvider } from "./providers/onoff";
import { projectsProvider } from "./providers/projects";
import { tasksProvider } from "./providers/tasks";

export const PROVIDERS: readonly DigestProvider[] = [projectsProvider, tasksProvider, onoffProvider, logsProvider, goalsProvider];
