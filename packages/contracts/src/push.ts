import * as Schema from "effect/Schema";

import { BotId, TrimmedNonEmptyString } from "./baseSchemas.ts";

/** Platforms that can receive remote push. Only iOS (APNs) today. */
export const PushPlatform = Schema.Literal("ios");
export type PushPlatform = typeof PushPlatform.Type;

/** The APNs host a device token belongs to: debug builds use sandbox, release builds production. */
export const ApnsEnvironment = Schema.Literals(["sandbox", "production"]);
export type ApnsEnvironment = typeof ApnsEnvironment.Type;

/** A hex APNs device token, as returned by `getDevicePushTokenAsync()` on iOS. */
export const PushDeviceToken = Schema.String.check(Schema.isPattern(/^[0-9a-fA-F]{32,200}$/));
export type PushDeviceToken = typeof PushDeviceToken.Type;

/** The app's bundle id, used as the APNs topic. */
export const PushBundleId = Schema.String.check(
  Schema.isPattern(/^[A-Za-z0-9][A-Za-z0-9.-]{0,154}$/),
);
export type PushBundleId = typeof PushBundleId.Type;

/**
 * Registers this device for remote push on the caller's session. Registering
 * the same token again replaces its settings, so clients send it on every
 * launch and whenever the muted bots change.
 */
export const PushDeviceRegisterInput = Schema.Struct({
  token: PushDeviceToken,
  platform: PushPlatform,
  apnsEnvironment: ApnsEnvironment,
  bundleId: PushBundleId,
  /** Bots muted on this device. A group chat stays quiet only when every member bot is muted. */
  mutedBotIds: Schema.Array(BotId),
  /** BCP 47 locale for notification copy. Copy is English today. */
  locale: Schema.optional(TrimmedNonEmptyString),
});
export type PushDeviceRegisterInput = typeof PushDeviceRegisterInput.Type;

export const PushDeviceRegisterResult = Schema.Struct({
  /**
   * Whether this environment can send remote push (APNs credentials are set
   * up). Clients keep local notifications while this is false.
   */
  enabled: Schema.Boolean,
});
export type PushDeviceRegisterResult = typeof PushDeviceRegisterResult.Type;

export const PushDeviceUnregisterInput = Schema.Struct({
  token: PushDeviceToken,
});
export type PushDeviceUnregisterInput = typeof PushDeviceUnregisterInput.Type;

export const PushDeviceUnregisterResult = Schema.Struct({
  removed: Schema.Boolean,
});
export type PushDeviceUnregisterResult = typeof PushDeviceUnregisterResult.Type;

export class PushDeviceError extends Schema.TaggedErrorClass<PushDeviceError>()("PushDeviceError", {
  message: TrimmedNonEmptyString,
}) {}
