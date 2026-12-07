// src/constants.ts
var NATIVE_HOST_NAME = "io.whirlwin.chromefile";
var ENABLED_KEY = "enabled";
var DUPLICATES_KEY = "duplicates";
var STATUS_KEY = "status";
var LOG_KEY = "log";
var LOG_LIMIT = 50;
var EXTERNAL_SPAWN_EXTENSIONS = [
  "ifijanjjndpinimkbobdpkejgdepfddf",
  "kjdbfiikhillaafopiklhjhjcioejedh"
];
function userScriptsHint(extensionId) {
  return `Enable 'Allow User Scripts' on the extension's Details page (chrome://extensions/?id=${extensionId})`;
}
function duplicateAction(stored) {
  return stored === "ask" || stored === "auto-close-duplicates" ? stored : "none";
}

// src/commandLog.ts
function appendLog(log, entry, limit) {
  return [...log, entry].slice(-limit);
}

// src/enabled.ts
async function isEnabled() {
  const stored = await chrome.storage.local.get(ENABLED_KEY);
  return stored[ENABLED_KEY] !== false;
}

// src/protocol.ts
var BridgeError = class extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
  code;
};
function errorMessage(error) {
  if (error instanceof Error) return error.message;
  return String(error);
}

// src/timeout.ts
function withTimeout(promise, ms, what) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new BridgeError("internal", `${what} timed out after ${ms / 1e3}s`)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

// src/debugger.ts
var PROTOCOL_VERSION = "1.3";
var CDP_TIMEOUT_MS = 25e3;
var attached = /* @__PURE__ */ new Set();
function initDebugger() {
  chrome.debugger.onDetach.addListener((source) => {
    if (source.tabId !== void 0) attached.delete(source.tabId);
  });
}
async function ensureAttached(tabId) {
  if (attached.has(tabId)) return;
  try {
    await chrome.debugger.attach({ tabId }, PROTOCOL_VERSION);
  } catch (error) {
    if (!await isOurs(tabId)) throw error;
  }
  if (!await isEnabled()) {
    await chrome.debugger.detach({ tabId }).catch(() => void 0);
    throw new BridgeError("disabled", "Chromefile was disabled in the extension popup");
  }
  attached.add(tabId);
}
async function isOurs(tabId) {
  const targets = await chrome.debugger.getTargets();
  return targets.some((t) => t.tabId === tabId && t.attached && t.extensionId === chrome.runtime.id);
}
async function sendCommand(tabId, method, params, timeoutMs = CDP_TIMEOUT_MS) {
  const run2 = async () => {
    await ensureAttached(tabId);
    return await chrome.debugger.sendCommand({ tabId }, method, params);
  };
  return withTimeout(run2(), timeoutMs, method);
}
async function detachAll() {
  const targets = await chrome.debugger.getTargets().catch(() => []);
  const tabIds = new Set(attached);
  for (const t of targets) {
    if (t.attached && t.extensionId === chrome.runtime.id && t.tabId !== void 0) tabIds.add(t.tabId);
  }
  attached.clear();
  await Promise.all(
    [...tabIds].map(
      (tabId) => chrome.debugger.detach({ tabId }).catch((error) => {
        console.warn(`detach tab ${tabId}: ${errorMessage(error)}`);
      })
    )
  );
}

// src/dispatcher.ts
var NOT_FOUND_PATTERN = /\bNo (tab|window|group|frame|target) with id\b/i;
async function dispatch(handlers2, message, options) {
  if (!isObject(message) || typeof message.id !== "string" && typeof message.id !== "number") {
    return null;
  }
  const id = String(message.id);
  try {
    if (!await options.isEnabled()) {
      throw new BridgeError("disabled", "Chromefile is disabled in the extension popup");
    }
    const { method, params = {} } = message;
    if (typeof method !== "string") throw new BridgeError("bad_request", "method must be a string");
    if (!isObject(params)) throw new BridgeError("bad_request", "params must be an object");
    const handler = Object.hasOwn(handlers2, method) ? handlers2[method] : void 0;
    if (!handler) throw new BridgeError("bad_request", `Unknown method: ${method}`);
    return { id, result: await handler(params) ?? {} };
  } catch (error) {
    return { id, error: toErrorBody(error) };
  }
}
function toErrorBody(error) {
  if (error instanceof BridgeError) return { code: error.code, message: error.message };
  const message = errorMessage(error);
  return { code: NOT_FOUND_PATTERN.test(message) ? "not_found" : "internal", message };
}
function isObject(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

// src/duplicatePrompt.ts
function showDuplicatePrompt(kind, count) {
  const CLOSE_OLDER_TYPE = "duplicates.closeOlder";
  const UNDO_TYPE = "duplicates.undo";
  const KEEP_TYPE = "duplicates.keep";
  const MARKER = "data-chromefile-duplicates";
  const HIDE_MS = 15e3;
  const style = (node, styles) => {
    for (const [name, value] of Object.entries(styles)) node.style.setProperty(name, value, "important");
  };
  const make = (tag, text, styles) => {
    const node = document.createElement(tag);
    node.textContent = text;
    style(node, styles);
    return node;
  };
  for (const old of document.querySelectorAll(`[${MARKER}]`)) old.remove();
  const dark = matchMedia("(prefers-color-scheme: dark)").matches;
  const colors = dark ? { bg: "#1e1f22", fg: "#e6e6e6", muted: "#9ca3af", border: "#3a3b3f", shadow: "rgba(0, 0, 0, 0.5)" } : { bg: "#ffffff", fg: "#1f2328", muted: "#6b7280", border: "#e5e7eb", shadow: "rgba(0, 0, 0, 0.15)" };
  const accent = "#d97757";
  const host = document.createElement("div");
  host.setAttribute(MARKER, "");
  style(host, { all: "initial" });
  style(host, { position: "fixed", top: "16px", right: "16px", "z-index": "2147483647" });
  const root = host.attachShadow({ mode: "closed" });
  const card = make("div", "", {
    display: "block",
    "box-sizing": "border-box",
    "max-width": "320px",
    padding: "12px 14px",
    "border-radius": "10px",
    border: `1px solid ${colors.border}`,
    background: colors.bg,
    color: colors.fg,
    "box-shadow": `0 6px 24px ${colors.shadow}`,
    "font-family": "system-ui, -apple-system, sans-serif",
    "font-size": "13px",
    "line-height": "1.4"
  });
  const label = make("div", "Chromefile", { "font-size": "11px", color: colors.muted, "margin-bottom": "4px" });
  const asking = kind === "ask";
  const tabs = count === 1 ? "tab" : "tabs";
  const message = make("div", asking ? `Already open in ${count} other ${tabs}` : `Closed ${count} older ${tabs}`, {});
  const buttons = make("div", "", { display: "flex", gap: "8px", "justify-content": "flex-end", "margin-top": "10px" });
  const button = (text, primary) => {
    const node = make("button", text, {
      padding: "5px 10px",
      "border-radius": "6px",
      border: `1px solid ${primary ? accent : colors.border}`,
      background: primary ? accent : "transparent",
      color: primary ? "#ffffff" : colors.fg,
      "font-family": "inherit",
      "font-size": "inherit",
      "font-weight": "600",
      cursor: "pointer"
    });
    node.type = "button";
    return node;
  };
  const primaryButton = button(asking ? `Close older ${tabs}` : "Undo", true);
  const secondaryButton = button(asking ? "Keep" : "OK", false);
  let timer;
  const hide = () => {
    clearTimeout(timer);
    host.remove();
  };
  const arm = () => {
    clearTimeout(timer);
    timer = setTimeout(hide, HIDE_MS);
  };
  primaryButton.addEventListener("click", (event) => {
    if (!event.isTrusted) return;
    hide();
    try {
      chrome.runtime.sendMessage({ type: asking ? CLOSE_OLDER_TYPE : UNDO_TYPE }).catch(() => {
      });
    } catch {
    }
  });
  secondaryButton.addEventListener("click", (event) => {
    if (!event.isTrusted) return;
    hide();
    if (!asking) return;
    try {
      chrome.runtime.sendMessage({ type: KEEP_TYPE }).catch(() => {
      });
    } catch {
    }
  });
  card.addEventListener("mouseenter", () => clearTimeout(timer));
  card.addEventListener("mouseleave", arm);
  buttons.append(secondaryButton, primaryButton);
  card.append(label, message, buttons);
  root.append(card);
  document.documentElement.append(host);
  if (document.visibilityState === "visible") {
    arm();
  } else {
    const onVisible = () => {
      if (document.visibilityState !== "visible") return;
      document.removeEventListener("visibilitychange", onVisible);
      if (host.isConnected) arm();
    };
    document.addEventListener("visibilitychange", onVisible);
  }
}

// src/duplicates.ts
var CLOSE_OLDER = "duplicates.closeOlder";
var UNDO = "duplicates.undo";
var KEEP = "duplicates.keep";
var QUIET_MS = 1e4;
var SKIP_MS = 6e4;
var STARTED_AT_KEY = "startedAt";
var BLANK_URLS = /* @__PURE__ */ new Set(["chrome://newtab/", "chrome://new-tab-page/", "about:blank"]);
var UNDO_RETRY_MS = 200;
var shownKey = (tabId) => `shown:${tabId}`;
var bridgeTabKey = (tabId) => `bridgeTab:${tabId}`;
var undoKey = (tabId) => `undo:${tabId}`;
var skipKey = (tabId) => `skip:${tabId}`;
var keptKey = (tabId) => `kept:${tabId}`;
var activatedKey = (tabId) => `activated:${tabId}`;
var TAB_KEYS = [shownKey, bridgeTabKey, undoKey, skipKey, keptKey, activatedKey];
var tabKeys = (tabId) => TAB_KEYS.map((key) => key(tabId));
function pageKey(url) {
  if (!url) return null;
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
    parsed.hash = "";
    return parsed.href;
  } catch {
    return null;
  }
}
function olderDuplicates(tab, tabs) {
  const key = pageKey(tab.url);
  if (key === null) return [];
  return tabs.filter(
    (other) => other.id !== tab.id && !other.pinned && other.incognito === tab.incognito && pageKey(other.url) === key
  );
}
function toAutoClose(tab, tabs) {
  return olderDuplicates(tab, tabs).filter((other) => other.active !== true);
}
function undoSessionIds(closed, recent, since) {
  const free = recent.map((entry) => entry.lastModified >= since ? restorableUrls(entry) : []);
  const used = /* @__PURE__ */ new Set();
  let matched = 0;
  for (const { url } of closed) {
    if (url === void 0) continue;
    const index = free.findIndex((urls2) => urls2.includes(url));
    const urls = free[index];
    if (!urls) continue;
    urls.splice(urls.indexOf(url), 1);
    used.add(index);
    matched++;
  }
  const sessionIds = recent.flatMap((entry, index) => {
    const sessionId = sessionIdOf(entry);
    return used.has(index) && sessionId !== void 0 ? [sessionId] : [];
  });
  return { sessionIds: [...new Set(sessionIds)], matched };
}
function sessionIdOf(entry) {
  return entry.tab ? entry.tab.sessionId : entry.window?.sessionId;
}
function restorableUrls(entry) {
  if (sessionIdOf(entry) === void 0) return [];
  const tabs = entry.tab ? [entry.tab] : entry.window?.tabs ?? [];
  return tabs.flatMap((tab) => tab.url === void 0 ? [] : [tab.url]);
}
function isApplyHelper(url) {
  if (!url) return false;
  try {
    const parsed = new URL(url);
    return (parsed.protocol === "chrome:" || parsed.protocol === "chrome-extension:") && parsed.searchParams.has("chromefile");
  } catch {
    return false;
  }
}
function isBlankPage(url) {
  return !url || BLANK_URLS.has(url);
}
function inQuietPeriod(createdAt, startedAt) {
  return typeof startedAt === "number" && createdAt < startedAt + QUIET_MS;
}
function isSkipped(mark, now) {
  return typeof mark === "number" && now - mark < SKIP_MS;
}
function pageChange(shown, url, active, startedAt, now) {
  if (typeof shown === "number") {
    if (isBlankPage(url)) return { act: false };
    const key = pageKey(url);
    return { record: key ?? "", act: key !== null && !inQuietPeriod(shown, startedAt) };
  }
  const page = pageKey(url) ?? "";
  if (page === shown) return { act: false };
  if (typeof shown !== "string") return { record: page, act: false };
  return { record: page, act: page !== "" && active === true && !inQuietPeriod(now, startedAt) };
}
function activationActs(page, active, kept, skip, startedAt, now) {
  return page !== null && active === true && kept !== page && !isSkipped(skip, now) && !inQuietPeriod(now, startedAt);
}
function loadActs(change, activated, active, page, kept, skip, startedAt, now) {
  return change.act && !isSkipped(skip, now) || activated === true && activationActs(page, active, kept, skip, startedAt, now);
}
async function currentAction() {
  const stored = await chrome.storage.local.get(DUPLICATES_KEY);
  return duplicateAction(stored[DUPLICATES_KEY]);
}
async function markBridgeTab(tabId) {
  try {
    await chrome.storage.session.set({ [bridgeTabKey(tabId)]: true });
  } catch (error) {
    console.warn("duplicates: could not mark bridge tab", tabId, error);
  }
}
async function markBridgeAction(tabId) {
  try {
    await chrome.storage.session.set({ [skipKey(tabId)]: Date.now() });
  } catch (error) {
    console.warn("duplicates: could not mark bridge action", tabId, error);
  }
}
async function leftAlone(tabId) {
  const key = bridgeTabKey(tabId);
  return (await chrome.storage.session.get(key))[key] !== void 0;
}
var recordQueue = Promise.resolve();
function recordQueued(task) {
  const result = recordQueue.then(task);
  recordQueue = result.then(
    () => {
    },
    () => {
    }
  );
  return result;
}
async function tabCreated(tab) {
  const tabId = tab.id;
  if (tabId === void 0) return;
  const now = Date.now();
  await recordQueued(async () => {
    const session = await chrome.storage.session.get(STARTED_AT_KEY);
    if (!inQuietPeriod(now, session[STARTED_AT_KEY])) await chrome.storage.session.set({ [shownKey(tabId)]: now });
  });
}
async function tabLoaded(tab, completed) {
  const tabId = tab.id;
  if (tabId === void 0) return;
  if (!await recordQueued(() => recordPage(tabId, tab, completed))) return;
  const action = await currentAction();
  if (action === "ask") await offerToClose(tabId, tab);
  if (action === "auto-close-duplicates") await autoCloseQueued(tabId);
}
async function tabActivated(tabId) {
  const switched = await recordQueued(async () => {
    const action = await currentAction();
    if (action === "none") return void 0;
    const tab = await switchedTo(tabId);
    return tab === void 0 ? void 0 : { action, tab };
  });
  if (switched === void 0) return;
  if (switched.action === "ask") await offerToClose(tabId, switched.tab);
  if (switched.action === "auto-close-duplicates") await autoCloseQueued(tabId);
}
async function switchedTo(tabId) {
  const tab = await chrome.tabs.get(tabId).catch(() => void 0);
  if (tab === void 0) return void 0;
  const windowTabs = await chrome.tabs.query({ windowId: tab.windowId });
  if (windowTabs.some((other) => isApplyHelper(other.url) || isApplyHelper(other.pendingUrl))) return void 0;
  if (tab.status !== "complete") {
    await chrome.storage.session.set({ [activatedKey(tabId)]: true });
    return void 0;
  }
  const kept = keptKey(tabId);
  const skip = skipKey(tabId);
  const session = await chrome.storage.session.get([kept, skip, STARTED_AT_KEY]);
  const page = pageKey(tab.url);
  return activationActs(page, tab.active, session[kept], session[skip], session[STARTED_AT_KEY], Date.now()) ? tab : void 0;
}
async function recordPage(tabId, tab, completed) {
  const key = shownKey(tabId);
  const skip = skipKey(tabId);
  const kept = keptKey(tabId);
  const activated = activatedKey(tabId);
  const session = await chrome.storage.session.get([key, skip, kept, activated, STARTED_AT_KEY]);
  const now = Date.now();
  const change = pageChange(session[key], tab.url, tab.active, session[STARTED_AT_KEY], now);
  if (change.record !== void 0) await chrome.storage.session.set({ [key]: change.record });
  const switched = completed ? session[activated] : void 0;
  if (switched !== void 0) await chrome.storage.session.remove(activated);
  const page = pageKey(tab.url);
  return loadActs(change, switched, tab.active, page, session[kept], session[skip], session[STARTED_AT_KEY], now);
}
async function recordOpenTabs() {
  const tabs = (await chrome.tabs.query({})).flatMap(
    (tab) => tab.id === void 0 || !tab.url ? [] : [{ key: shownKey(tab.id), url: tab.url }]
  );
  const recorded = await chrome.storage.session.get(tabs.map(({ key }) => key));
  const missing = tabs.filter(({ key }) => recorded[key] === void 0);
  await chrome.storage.session.set(Object.fromEntries(missing.map(({ key, url }) => [key, pageKey(url) ?? ""])));
}
async function tabReplaced(addedTabId, removedTabId) {
  const pairs = TAB_KEYS.map((key) => ({ from: key(removedTabId), to: key(addedTabId) }));
  const session = await chrome.storage.session.get(pairs.flatMap(({ from, to }) => [from, to]));
  const carried = pairs.flatMap(
    ({ from, to }) => session[to] === void 0 && session[from] !== void 0 ? [[to, session[from]]] : []
  );
  if (carried.length > 0) await chrome.storage.session.set(Object.fromEntries(carried));
  await chrome.storage.session.remove(pairs.map(({ from }) => from));
}
async function offerToClose(tabId, tab) {
  const count = olderDuplicates(tab, await chrome.tabs.query({})).length;
  if (count === 0 || await leftAlone(tabId)) return;
  await chrome.scripting.executeScript({ target: { tabId }, world: "ISOLATED", func: showDuplicatePrompt, args: ["ask", count] });
}
var autoCloseQueue = Promise.resolve();
function autoCloseQueued(tabId) {
  const task = autoCloseQueue.then(() => autoClose(tabId));
  autoCloseQueue = task.catch(() => {
  });
  return task;
}
async function autoClose(tabId) {
  const tabs = await chrome.tabs.query({});
  const tab = tabs.find((other) => other.id === tabId);
  if (!tab) return;
  const copies = toAutoClose(tab, tabs).filter((other) => other.id !== void 0);
  if (copies.length === 0) return;
  const marks = await chrome.storage.session.get([tabId, ...copies.map((other) => other.id)].map(bridgeTabKey));
  if (marks[bridgeTabKey(tabId)] !== void 0) return;
  const targets = copies.filter((other) => marks[bridgeTabKey(other.id)] === void 0);
  if (targets.length === 0) return;
  const since = Math.floor(Date.now() / 1e3) - 1;
  await chrome.tabs.remove(targets.map((other) => other.id));
  try {
    await recordUndo(tabId, targets, since);
  } catch (error) {
    console.warn("duplicates: could not record undo", tabId, error);
  }
  await chrome.scripting.executeScript({
    target: { tabId },
    world: "ISOLATED",
    func: showDuplicatePrompt,
    args: ["closed", targets.length]
  });
}
async function recordUndo(tabId, closed, since) {
  let match = undoSessionIds(closed, await chrome.sessions.getRecentlyClosed({ maxResults: 25 }), since);
  if (match.matched < closed.length) {
    await new Promise((resolve) => setTimeout(resolve, UNDO_RETRY_MS));
    match = undoSessionIds(closed, await chrome.sessions.getRecentlyClosed({ maxResults: 25 }), since);
  }
  await chrome.storage.session.set({ [undoKey(tabId)]: { sessionIds: match.sessionIds } });
}
async function undo(tabId) {
  const key = undoKey(tabId);
  const record = (await chrome.storage.session.get(key))[key];
  await chrome.storage.session.remove(key);
  try {
    await keep(tabId);
  } catch (error) {
    console.warn("duplicates: could not keep", tabId, error);
  }
  let restored = 0;
  for (const sessionId of recordedSessionIds(record)) {
    try {
      const session = await chrome.sessions.restore(sessionId);
      const tabs = session.tab ? [session.tab] : session.window?.tabs ?? [];
      const ids = tabs.flatMap((tab) => tab.id === void 0 ? [] : [tab.id]);
      restored += ids.length;
      const now = Date.now();
      const kept = tabs.flatMap((tab) => {
        const page = pageKey(tab.url || tab.pendingUrl);
        return tab.id === void 0 || page === null ? [] : [[keptKey(tab.id), page]];
      });
      await chrome.storage.session.set(Object.fromEntries([...ids.map((id) => [skipKey(id), now]), ...kept]));
    } catch (error) {
      console.warn("duplicates: could not restore", sessionId, error);
    }
  }
  return { restored };
}
function recordedSessionIds(record) {
  if (typeof record !== "object" || record === null) return [];
  const { sessionIds } = record;
  return Array.isArray(sessionIds) ? sessionIds.filter((id) => typeof id === "string") : [];
}
async function closeOlder(tabId) {
  if (await currentAction() !== "ask") return { closed: 0 };
  const tab = await chrome.tabs.get(tabId);
  const ids = olderDuplicates(tab, await chrome.tabs.query({})).flatMap((other) => other.id === void 0 ? [] : [other.id]);
  if (ids.length > 0) await chrome.tabs.remove(ids);
  return { closed: ids.length };
}
function keep(tabId) {
  return recordQueued(async () => {
    const tab = await chrome.tabs.get(tabId);
    const page = pageKey(tab.url);
    if (page === null) return { kept: false };
    const tabs = await chrome.tabs.query({});
    const copies = olderDuplicates(tab, tabs.map((other) => ({ ...other, pinned: false }))).flatMap(
      (other) => other.id === void 0 ? [] : [other.id]
    );
    await chrome.storage.session.set(Object.fromEntries([tabId, ...copies].map((id) => [keptKey(id), page])));
    return { kept: true };
  });
}
function run(what, task) {
  task().catch((error) => console.warn(`duplicates: ${what} failed`, error));
}
function initDuplicates() {
  run("record open tabs", () => recordQueued(recordOpenTabs));
  chrome.runtime.onStartup.addListener(
    () => run("startup", async () => chrome.storage.session.set({ [STARTED_AT_KEY]: Date.now() }))
  );
  chrome.tabs.onCreated.addListener((tab) => run("tab created", () => tabCreated(tab)));
  chrome.tabs.onUpdated.addListener((_tabId, changeInfo, tab) => {
    if (changeInfo.status === "complete" || changeInfo.url !== void 0 && tab.status === "complete") {
      run("tab loaded", () => tabLoaded(tab, changeInfo.status === "complete"));
    }
  });
  chrome.tabs.onActivated.addListener(({ tabId }) => run("tab activated", () => tabActivated(tabId)));
  chrome.tabs.onReplaced.addListener(
    (addedTabId, removedTabId) => run("tab replaced", () => recordQueued(() => tabReplaced(addedTabId, removedTabId)))
  );
  chrome.tabs.onRemoved.addListener(
    (tabId) => run("tab removed", () => recordQueued(async () => chrome.storage.session.remove(tabKeys(tabId))))
  );
  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    const type = typeof message === "object" && message !== null ? message.type : void 0;
    if (type !== CLOSE_OLDER && type !== UNDO && type !== KEEP) return;
    const tabId = sender.tab?.id;
    if (sender.id !== chrome.runtime.id || tabId === void 0 || sender.frameId !== 0) return;
    const task = type === CLOSE_OLDER ? closeOlder(tabId) : type === UNDO ? undo(tabId) : keep(tabId);
    const failed = type === CLOSE_OLDER ? { closed: 0 } : type === UNDO ? { restored: 0 } : { kept: false };
    task.then(sendResponse, (error) => {
      console.warn(`duplicates: ${type} failed`, error);
      sendResponse(failed);
    });
    return true;
  });
}

// src/chromePath.ts
function resolveChromePath(root, path) {
  const segments = path.split(".");
  if (segments.some((s) => s === "")) {
    throw new BridgeError("bad_request", `Invalid path: "${path}"`);
  }
  let parent = void 0;
  let current = root;
  for (const segment of segments) {
    if (typeof current !== "object" && typeof current !== "function" || current === null) {
      throw new BridgeError("not_found", `chrome.${path} does not exist`);
    }
    parent = current;
    current = current[segment];
  }
  if (current === void 0 || current === null) {
    throw new BridgeError("not_found", `chrome.${path} does not exist`);
  }
  if (typeof current !== "function") {
    throw new BridgeError("bad_request", `chrome.${path} is not a function`);
  }
  return current.bind(parent);
}

// src/params.ts
function bad(message) {
  throw new BridgeError("bad_request", message);
}
function str(params, key) {
  const value = params[key];
  if (typeof value !== "string" || value === "") bad(`${key} must be a non-empty string`);
  return value;
}
function optStr(params, key) {
  return params[key] === void 0 ? void 0 : str(params, key);
}
function optNum(params, key) {
  const value = params[key];
  if (value === void 0) return void 0;
  if (typeof value !== "number" || !Number.isInteger(value)) bad(`${key} must be an integer`);
  return value;
}
function optBool(params, key) {
  const value = params[key];
  if (value === void 0) return void 0;
  if (typeof value !== "boolean") bad(`${key} must be a boolean`);
  return value;
}
function numList(params, key) {
  const value = params[key];
  if (!Array.isArray(value) || value.length === 0 || !value.every((v) => Number.isInteger(v))) {
    bad(`${key} must be a non-empty array of integers`);
  }
  return value;
}
function strList(params, key) {
  const value = params[key];
  if (!Array.isArray(value) || value.length === 0 || !value.every((v) => typeof v === "string")) {
    bad(`${key} must be a non-empty array of strings`);
  }
  return value;
}
function objList(params, key) {
  const value = params[key];
  if (!Array.isArray(value) || !value.every((v) => typeof v === "object" && v !== null && !Array.isArray(v))) {
    bad(`${key} must be an array of objects`);
  }
  return value;
}
function oneOf(params, key, allowed) {
  const value = optStr(params, key);
  if (value !== void 0 && !allowed.includes(value)) {
    bad(`${key} must be one of: ${allowed.join(", ")}`);
  }
  return value;
}

// src/methods/chromeCall.ts
var chromeCallMethods = {
  "chrome.call": async (params) => {
    const args = params.args ?? [];
    if (!Array.isArray(args)) throw new BridgeError("bad_request", "args must be an array");
    const fn = resolveChromePath(chrome, str(params, "path"));
    return { result: await fn(...args) };
  }
};

// src/userScriptMessages.ts
var NOT_CONNECTED = "Chromefile is not connected";
var UNSUPPORTED = "unsupported message";
var SENDER_NOT_ALLOWED = "sender not allowed";
var HOST_REQUEST_TIMEOUT_MS = 15e3;
var DRAFT_TIMEOUT_MS = 12e4;
var HOST_ID_PREFIX = "x-";
var MAX_PROMPT = 1e4;
var MAX_FIELD = 2e3;
var MAX_BODY = 2e5;
var MAX_TITLE = 200;
var PERMISSION_MODES = ["plan", "auto"];
var TRUNCATED = "\n[truncated]";
var EMAIL_FIELDS = ["subject", "from", "to", "cc", "date", "body"];
var MAX_TWEET_TEXT = 4e3;
var MAX_TWEET_FIELD = 500;
var TWEET_FIELDS = ["author", "handle", "url"];
var PERSONA_NAME = /^[a-z][a-z0-9-]{0,31}$/;
function parseUserScriptMessage(message, senderUrl) {
  if (!isObject2(message)) return { ok: false, error: UNSUPPORTED };
  if (message.type === "claude.spawn") return parseSpawn(message, senderUrl, ["plan"]);
  if (message.type === "claude.draft") return parseDraft(message, senderUrl);
  return { ok: false, error: UNSUPPORTED };
}
function parseExternalMessage(message, senderId, allowed = EXTERNAL_SPAWN_EXTENSIONS) {
  if (senderId === void 0 || !allowed.includes(senderId)) return { ok: false, error: SENDER_NOT_ALLOWED };
  if (!isObject2(message) || message.type !== "claude.spawn") return { ok: false, error: UNSUPPORTED };
  return parseSpawn(message, httpsOrigin(message.origin), PERMISSION_MODES);
}
function httpsOrigin(value) {
  if (typeof value !== "string") return void 0;
  try {
    const url = new URL(value);
    return url.protocol === "https:" ? url.origin : void 0;
  } catch {
    return void 0;
  }
}
function parseSpawn(message, senderUrl, allowedModes) {
  const { prompt, email, title, permissionMode } = message;
  if (typeof prompt !== "string" || prompt.trim() === "") return { ok: false, error: "prompt must be a non-empty string" };
  if (prompt.length > MAX_PROMPT) return { ok: false, error: `prompt exceeds ${MAX_PROMPT} characters` };
  let parsedEmail = null;
  if (email !== void 0 && email !== null) {
    if (!isObject2(email)) return { ok: false, error: "email must be an object or null" };
    parsedEmail = {};
    for (const key of EMAIL_FIELDS) {
      const raw = email[key];
      if (raw === void 0) continue;
      if (typeof raw !== "string") return { ok: false, error: `email.${key} must be a string` };
      let value = raw;
      if (key === "body") {
        if (value.length > MAX_BODY) value = value.slice(0, MAX_BODY) + TRUNCATED;
      } else if (value.length > MAX_FIELD) {
        return { ok: false, error: `email.${key} exceeds ${MAX_FIELD} characters` };
      }
      parsedEmail[key] = value;
    }
  }
  if (title !== void 0 && title !== null && typeof title !== "string") return { ok: false, error: "title must be a string or null" };
  if (permissionMode !== void 0 && permissionMode !== null && !allowedModes.includes(permissionMode)) {
    return { ok: false, error: `permissionMode must be one of ${allowedModes.join(", ")}, or null` };
  }
  const params = { prompt, email: parsedEmail, origin: originOf(senderUrl) };
  if (permissionMode) params.permissionMode = permissionMode;
  if (typeof title === "string" && title.trim() !== "") params.title = title.slice(0, MAX_TITLE);
  return { ok: true, method: "claude.spawn", params };
}
function parseDraft(message, senderUrl) {
  const { persona, tweet } = message;
  if (typeof persona !== "string" || !PERSONA_NAME.test(persona)) {
    return { ok: false, error: "persona must be a lowercase name: a-z, 0-9 and -, at most 32 characters, starting with a letter" };
  }
  if (!isObject2(tweet)) return { ok: false, error: "tweet must be an object" };
  const { text } = tweet;
  if (typeof text !== "string" || text.trim() === "") return { ok: false, error: "tweet.text must be a non-empty string" };
  if (text.length > MAX_TWEET_TEXT) return { ok: false, error: `tweet.text exceeds ${MAX_TWEET_TEXT} characters` };
  const parsedTweet = { text };
  for (const key of TWEET_FIELDS) {
    const value = tweet[key];
    if (value === void 0) continue;
    if (typeof value !== "string") return { ok: false, error: `tweet.${key} must be a string` };
    if (value.length > MAX_TWEET_FIELD) return { ok: false, error: `tweet.${key} exceeds ${MAX_TWEET_FIELD} characters` };
    parsedTweet[key] = value;
  }
  return {
    ok: true,
    method: "claude.draft",
    params: { persona, tweet: parsedTweet, origin: originOf(senderUrl) }
  };
}
function originOf(url) {
  try {
    return url ? new URL(url).origin : "unknown";
  } catch {
    return "unknown";
  }
}
function isHostReply(message) {
  return isObject2(message) && typeof message.id === "string" && message.id.startsWith(HOST_ID_PREFIX) && !("method" in message);
}
var HostRequests = class {
  constructor(timeoutMs = HOST_REQUEST_TIMEOUT_MS) {
    this.timeoutMs = timeoutMs;
  }
  timeoutMs;
  pending = /* @__PURE__ */ new Map();
  next = 1;
  request(method, params, post, timeoutMs = this.timeoutMs) {
    const id = `${HOST_ID_PREFIX}${this.next++}`;
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        resolve({ ok: false, error: `No reply from the host within ${timeoutMs / 1e3}s` });
      }, timeoutMs);
      this.pending.set(id, { resolve, timer });
      try {
        post({ id, method, params });
      } catch (error) {
        this.settle(id, { ok: false, error: errorMessage(error) });
      }
    });
  }
  /**
   * Settles the matching request. Unknown or late replies are dropped. A
   * string `text` in the result (claude.draft) is passed on to the mod.
   */
  handleReply(message) {
    if (message.error) {
      this.settle(message.id, { ok: false, error: String(message.error.message ?? "Unknown error") });
    } else if (isObject2(message.result) && typeof message.result.text === "string") {
      this.settle(message.id, { ok: true, text: message.result.text });
    } else {
      this.settle(message.id, { ok: true });
    }
  }
  /** The port went away or the kill switch flipped: fail everything now. */
  failAll(error) {
    for (const id of [...this.pending.keys()]) this.settle(id, { ok: false, error });
  }
  settle(id, reply) {
    const entry = this.pending.get(id);
    if (!entry) return;
    this.pending.delete(id);
    clearTimeout(entry.timer);
    entry.resolve(reply);
  }
};
function enableUserScriptMessaging() {
  try {
    void chrome.userScripts?.configureWorld({ messaging: true }).catch(() => void 0);
  } catch {
  }
}
function isObject2(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

// src/methods/mods.ts
async function userScripts() {
  const unavailable = new BridgeError("unavailable", userScriptsHint(chrome.runtime.id));
  let api;
  try {
    api = chrome.userScripts;
    if (!api) throw unavailable;
    await api.getScripts({ ids: [] });
  } catch {
    throw unavailable;
  }
  return api;
}
var registerQueue = Promise.resolve();
function serialized(task) {
  const run2 = registerQueue.then(task, task);
  registerQueue = run2.catch(() => void 0);
  return run2;
}
var modsMethods = {
  "mods.list": async () => {
    const api = await userScripts();
    return { mods: await api.getScripts() };
  },
  "mods.register": async (params) => {
    const script = {
      id: str(params, "id"),
      matches: strList(params, "matches"),
      js: [{ code: str(params, "js") }],
      runAt: oneOf(params, "runAt", ["document_start", "document_end", "document_idle"]) ?? "document_idle",
      world: oneOf(params, "world", ["MAIN", "USER_SCRIPT"]) ?? "USER_SCRIPT"
    };
    const api = await userScripts();
    return serialized(async () => {
      const existing = await api.getScripts({ ids: [script.id] });
      try {
        await (existing.length > 0 ? api.update([script]) : api.register([script]));
      } catch (error) {
        throw new BridgeError("bad_request", errorMessage(error));
      }
      enableUserScriptMessaging();
      return {};
    });
  },
  "mods.unregister": async (params) => {
    const ids = strList(params, "ids");
    const api = await userScripts();
    await api.unregister({ ids });
    return {};
  }
};

// src/methods/net.ts
async function updateRules(options) {
  try {
    await chrome.declarativeNetRequest.updateDynamicRules(options);
  } catch (error) {
    throw new BridgeError("bad_request", errorMessage(error));
  }
}
var netMethods = {
  "net.rules.list": async () => ({ rules: await chrome.declarativeNetRequest.getDynamicRules() }),
  "net.rules.add": async (params) => {
    const rules = objList(params, "rules");
    await updateRules({ addRules: rules });
    return {};
  },
  "net.rules.remove": async (params) => {
    await updateRules({ removeRuleIds: numList(params, "ids") });
    return {};
  }
};

// src/target.ts
async function resolveTabId(params) {
  const tabId = optNum(params, "tabId");
  if (tabId !== void 0) return tabId;
  const win = await chrome.windows.getLastFocused({ windowTypes: ["normal"] }).catch(() => void 0);
  const [tab] = await chrome.tabs.query(win?.id !== void 0 ? { active: true, windowId: win.id } : { active: true, lastFocusedWindow: true });
  if (tab?.id === void 0) throw new BridgeError("not_found", "No active tab");
  return tab.id;
}

// src/methods/page.ts
var AWAIT_TIMEOUT_MS = 115e3;
async function evaluate(tabId, expression, awaitPromise) {
  const response = await sendCommand(
    tabId,
    "Runtime.evaluate",
    { expression, returnByValue: true, awaitPromise, userGesture: true },
    awaitPromise ? AWAIT_TIMEOUT_MS : CDP_TIMEOUT_MS
  );
  const details = response.exceptionDetails;
  if (details) {
    throw new BridgeError("internal", details.exception?.description ?? details.text);
  }
  return response.result.value ?? null;
}
var TEXT_EXPRESSION = "({url: location.href, title: document.title, text: document.body?.innerText ?? ''})";
var pageMethods = {
  "page.eval": async (params) => {
    const tabId = await resolveTabId(params);
    const value = await evaluate(tabId, str(params, "expression"), optBool(params, "awaitPromise") ?? true);
    return { value };
  },
  "page.cdp": async (params) => {
    const tabId = await resolveTabId(params);
    const cdpParams = params.params;
    if (cdpParams !== void 0 && (typeof cdpParams !== "object" || cdpParams === null || Array.isArray(cdpParams))) {
      throw new BridgeError("bad_request", "params must be an object");
    }
    const result = await sendCommand(tabId, str(params, "method"), cdpParams);
    return { result };
  },
  "page.css": async (params) => {
    const injection = { target: { tabId: await resolveTabId(params) }, css: str(params, "css") };
    if (optBool(params, "remove")) {
      await chrome.scripting.removeCSS(injection);
    } else {
      await chrome.scripting.insertCSS(injection);
    }
    return {};
  },
  "page.screenshot": async (params) => {
    const tabId = await resolveTabId(params);
    const format = oneOf(params, "format", ["png", "jpeg"]) ?? "png";
    const { data } = await sendCommand(tabId, "Page.captureScreenshot", { format, captureBeyondViewport: false });
    return { data, mimeType: `image/${format}` };
  },
  "page.text": async (params) => {
    const tabId = await resolveTabId(params);
    return await evaluate(tabId, TEXT_EXPRESSION, false);
  }
};

// src/methods/tabs.ts
var GROUP_COLORS = ["grey", "blue", "red", "yellow", "green", "pink", "purple", "cyan", "orange"];
function summarize(tab) {
  return {
    id: tab.id,
    windowId: tab.windowId,
    url: tab.url ?? tab.pendingUrl,
    title: tab.title,
    active: tab.active,
    groupId: tab.groupId
  };
}
var tabsMethods = {
  "tabs.list": async () => {
    const tabs = await chrome.tabs.query({});
    return { tabs: tabs.map(summarize) };
  },
  "tabs.open": async (params) => {
    const tab = await chrome.tabs.create({ url: str(params, "url"), active: optBool(params, "active") ?? true });
    if (tab.id !== void 0) await markBridgeTab(tab.id);
    return { tab: summarize(tab) };
  },
  "tabs.close": async (params) => {
    await chrome.tabs.remove(numList(params, "tabIds"));
    return {};
  },
  "tabs.navigate": async (params) => {
    const tabId = await resolveTabId(params);
    const url = str(params, "url");
    await markBridgeAction(tabId);
    const tab = await chrome.tabs.update(tabId, { url });
    return { tab: tab ? summarize(tab) : void 0 };
  },
  "tabs.focus": async (params) => {
    const tabId = await resolveTabId(params);
    await markBridgeAction(tabId);
    const tab = await chrome.tabs.update(tabId, { active: true });
    if (tab) await chrome.windows.update(tab.windowId, { focused: true });
    return {};
  },
  "tabs.group": async (params) => {
    const tabIds = numList(params, "tabIds");
    const title = optStr(params, "title");
    const color = oneOf(params, "color", GROUP_COLORS);
    const groupId = await chrome.tabs.group({ tabIds });
    if (title !== void 0 || color !== void 0) {
      await chrome.tabGroups.update(groupId, { title, color });
    }
    return { groupId };
  }
};

// src/methods/index.ts
var handlers = {
  ...tabsMethods,
  ...pageMethods,
  ...modsMethods,
  ...netMethods,
  ...chromeCallMethods
};

// src/shortcuts.ts
var SHORTCUT_STEPS = {
  "select-previous-tab": -1,
  "select-next-tab": 1
};
function wrapIndex(current, step, count) {
  return ((current + step) % count + count) % count;
}
async function switchTab(step) {
  const tabs = await chrome.tabs.query({ lastFocusedWindow: true });
  const current = tabs.findIndex((tab) => tab.active);
  if (current === -1 || tabs.length < 2) return;
  const target = tabs[wrapIndex(current, step, tabs.length)];
  if (target?.id !== void 0) await chrome.tabs.update(target.id, { active: true });
}
function initShortcuts() {
  chrome.commands.onCommand.addListener((command) => {
    const step = SHORTCUT_STEPS[command];
    if (step !== void 0) switchTab(step).catch((err) => console.error("shortcut failed", command, err));
  });
}

// src/background.ts
var RETRY_ALARM = "reconnect";
var RETRY_MIN_MS = 1e3;
var RETRY_MAX_MS = 6e4;
var ALARM_MIN_MS = 3e4;
var STABLE_MS = 1e4;
var ALIVE_MS = 500;
var port = null;
var starting = false;
var retryDelay = RETRY_MIN_MS;
var retryTimer;
var generation = 0;
var hostRequests = new HostRequests();
async function start() {
  enableUserScriptMessaging();
  if (port || starting) return;
  starting = true;
  try {
    let enabled;
    let seen;
    do {
      seen = generation;
      enabled = await isEnabled();
    } while (seen !== generation);
    if (!enabled) {
      await setStatus({ state: "disabled", since: Date.now() });
      return;
    }
    connect();
  } catch (error) {
    console.error("start failed", error);
  } finally {
    starting = false;
  }
}
function connect() {
  clearRetry();
  const p = chrome.runtime.connectNative(NATIVE_HOST_NAME);
  const connectedAt = Date.now();
  port = p;
  let alive = false;
  const markAlive = () => {
    clearTimeout(aliveTimer);
    if (port === p && !alive) {
      alive = true;
      void setStatus({ state: "connected", since: Date.now() });
    }
  };
  const aliveTimer = setTimeout(markAlive, ALIVE_MS);
  p.onMessage.addListener((message) => {
    markAlive();
    void handleMessage(p, message);
  });
  p.onDisconnect.addListener(() => {
    clearTimeout(aliveTimer);
    const error = chrome.runtime.lastError?.message;
    console.warn("native port disconnected:", error ?? "(no error)");
    if (port !== p) return;
    port = null;
    hostRequests.failAll(NOT_CONNECTED);
    if (Date.now() - connectedAt >= STABLE_MS) retryDelay = RETRY_MIN_MS;
    scheduleRetry(error);
  });
  p.postMessage({ event: "hello", version: chrome.runtime.getManifest().version, userAgent: navigator.userAgent });
  void setStatus({ state: "connecting", since: connectedAt });
}
function scheduleRetry(error) {
  const delay = retryDelay;
  retryDelay = Math.min(retryDelay * 2, RETRY_MAX_MS);
  const retryAt = Date.now() + delay;
  retryTimer = setTimeout(() => void start(), delay);
  void chrome.alarms.create(RETRY_ALARM, { when: Date.now() + Math.max(delay, ALARM_MIN_MS) });
  void setStatus({ state: "disconnected", since: Date.now(), error, retryAt });
}
function clearRetry() {
  clearTimeout(retryTimer);
  retryTimer = void 0;
  void chrome.alarms.clear(RETRY_ALARM);
}
async function disable() {
  clearRetry();
  const p = port;
  port = null;
  p?.disconnect();
  hostRequests.failAll(NOT_CONNECTED);
  const seen = generation;
  await detachAll();
  if (seen === generation) await setStatus({ state: "disabled", since: Date.now() });
}
async function handleMessage(p, message) {
  if (isHostReply(message)) {
    hostRequests.handleReply(message);
    return;
  }
  const response = await dispatch(handlers, message, { isEnabled });
  if (!response) {
    console.warn("dropping message without an id", message);
    return;
  }
  const method = message.method;
  void recordCommand(typeof method === "string" ? method : "?", "result" in response);
  send(p, response);
}
function send(p, response) {
  try {
    p.postMessage(response);
  } catch (error) {
    console.warn("postMessage failed", error);
    if (!("result" in response)) return;
    try {
      p.postMessage({ id: response.id, error: { code: "internal", message: `Could not send result: ${String(error)}` } });
    } catch {
    }
  }
}
var logQueue = Promise.resolve();
function recordCommand(method, ok) {
  logQueue = logQueue.then(async () => {
    const stored = await chrome.storage.session.get(LOG_KEY);
    const log = stored[LOG_KEY] ?? [];
    const entry = { time: (/* @__PURE__ */ new Date()).toISOString(), method, ok };
    await chrome.storage.session.set({ [LOG_KEY]: appendLog(log, entry, LOG_LIMIT) });
  }).catch((error) => console.warn("command log write failed", error));
  return logQueue;
}
async function forwardToHost(parsed) {
  if (!parsed.ok) return parsed;
  const p = port;
  if (!p || !await isEnabled()) return { ok: false, error: NOT_CONNECTED };
  const timeout = parsed.method === "claude.draft" ? DRAFT_TIMEOUT_MS : HOST_REQUEST_TIMEOUT_MS;
  const reply = await hostRequests.request(parsed.method, parsed.params, (m) => p.postMessage(m), timeout);
  if (!reply.ok) console.warn(`${parsed.method} failed:`, reply.error);
  void recordCommand(parsed.method, reply.ok);
  return reply;
}
var BADGES = {
  connecting: { text: "...", color: "#d97757" },
  connected: { text: "ON", color: "#16a34a" },
  disabled: { text: "OFF", color: "#6b7280" },
  disconnected: { text: "...", color: "#d97757" }
};
async function setStatus(status) {
  const badge = BADGES[status.state];
  await Promise.all([
    chrome.action.setBadgeText({ text: badge.text }),
    chrome.action.setBadgeBackgroundColor({ color: badge.color }),
    chrome.storage.session.set({ [STATUS_KEY]: status })
  ]).catch((error) => console.warn("status update failed", error));
}
initDebugger();
initShortcuts();
initDuplicates();
chrome.runtime.onUserScriptMessage?.addListener((message, sender, sendResponse) => {
  forwardToHost(parseUserScriptMessage(message, sender.url)).then(
    sendResponse,
    (error) => sendResponse({ ok: false, error: String(error) })
  );
  return true;
});
chrome.runtime.onMessageExternal.addListener((message, sender, sendResponse) => {
  forwardToHost(parseExternalMessage(message, sender.id)).then(
    sendResponse,
    (error) => sendResponse({ ok: false, error: String(error) })
  );
  return true;
});
chrome.runtime.onStartup.addListener(() => void start());
chrome.runtime.onInstalled.addListener(() => void start());
chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === RETRY_ALARM) void start();
});
chrome.storage.onChanged.addListener((changes, area) => {
  const change = changes[ENABLED_KEY];
  if (area !== "local" || !change) return;
  generation++;
  if (change.newValue === false) {
    void disable();
  } else {
    retryDelay = RETRY_MIN_MS;
    void start();
  }
});
void start();
