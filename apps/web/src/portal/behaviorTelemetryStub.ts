/**
 * 投稿サイト版(vite.portal.config.ts)で `behaviorTelemetry` と差し替える空の実装。
 * 投稿サイトは外部通信を禁じているため、計測の送信コードごとビルドから外す。
 */
import type { TelemetryEventName, TelemetryPropertiesMap } from "../telemetryContract";

export { bandDuration } from "../telemetryContract";

export function trackBehaviorEvent<N extends TelemetryEventName>(
  _name: N,
  _properties: TelemetryPropertiesMap[N],
): void {
  // 何も送らない
}
