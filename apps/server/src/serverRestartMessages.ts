/**
 * Failure texts startup reconciliation writes for work a server restart cut off.
 * Routines match them to tell an interrupted run from a broken one.
 */

/** The error a chat's session gets when its provider session did not survive a restart. */
export const ORPHANED_PROVIDER_SESSION_ERROR =
  "Provider session did not survive a server restart. Send a new message to continue.";

/** The failure bot work gets when the server restarted before it finished. */
export const DELEGATION_RESTART_FAILURE_MESSAGE = "The server restarted before this work finished.";
