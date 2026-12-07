// The native messaging host registered by the installer (see host/).
export const NATIVE_HOST_NAME = "io.whirlwin.chromefile";

// chrome.storage.local: the kill switch, toggled from the popup.
export const ENABLED_KEY = "enabled";
// chrome.storage.local: Chromefile's `tabs.duplicate.action`, written by
// `chromefile apply` through apply.html. Missing means "none".
export const DUPLICATES_KEY = "duplicates";
// chrome.storage.session: written by the worker, read by the popup.
export const STATUS_KEY = "status";
export const LOG_KEY = "log";
export const LOG_LIMIT = 50;

// Other extensions allowed to send claude.spawn through
// chrome.runtime.onMessageExternal, so a companion extension can reuse the
// native host. See docs/architecture.md, "External extensions".
// ifijanjjndpinimkbobdpkejgdepfddf: Browser 2 Agent, loaded unpacked (id pinned
// by its manifest key).
// kjdbfiikhillaafopiklhjhjcioejedh: Browser 2 Agent from the Chrome Web Store.
export const EXTERNAL_SPAWN_EXTENSIONS: readonly string[] = [
  "ifijanjjndpinimkbobdpkejgdepfddf",
  "kjdbfiikhillaafopiklhjhjcioejedh",
];

export function userScriptsHint(extensionId: string): string {
  return `Enable 'Allow User Scripts' on the extension's Details page (chrome://extensions/?id=${extensionId})`;
}

// What happens when a tab starts showing a page that is already open. "none":
// nothing. "ask": that tab offers to close the older tabs.
// "auto-close-duplicates": the older tabs close at once and that tab offers
// Undo.
export type DuplicateAction = "none" | "ask" | "auto-close-duplicates";

// The one reading of DUPLICATES_KEY, so the worker and apply.html agree:
// anything but "ask" or "auto-close-duplicates" is "none", including nothing
// stored and the "allow" an earlier version stored.
export function duplicateAction(stored: unknown): DuplicateAction {
  return stored === "ask" || stored === "auto-close-duplicates" ? stored : "none";
}

// What the worker publishes for the popup under STATUS_KEY.
export type ConnectionState = "connecting" | "connected" | "disconnected" | "disabled";
export interface Status {
  state: ConnectionState;
  since: number; // epoch ms
  error?: string; // last chrome.runtime.lastError on disconnect
  retryAt?: number; // epoch ms of the next reconnect attempt
}
