/**
 * Read-only client for Antigravity's local Connect HTTP+JSON ConversationService.
 * Strictly keeps ANTIGRAVITY_CSRF_TOKEN in memory; never logs or persists credentials.
 */

const CACHE_TTL_MS = 2500;
let listCache = { tsMs: 0, map: new Map(), available: false };

function getEndpointConfig() {
  const addr = process.env.ANTIGRAVITY_LS_ADDRESS?.trim() || "";
  const csrf = process.env.ANTIGRAVITY_CSRF_TOKEN?.trim() || "";
  if (!addr || !csrf) return null;
  const baseUrl = /^https?:\/\//i.test(addr) ? addr.replace(/\/+$/, "") : `http://${addr}`;
  return { baseUrl, csrf };
}

export function isConversationApiAvailable() {
  return getEndpointConfig() !== null;
}

function normalizeConversationRecord(conv) {
  if (!conv || typeof conv !== "object" || !conv.id) return null;
  const ann = conv.annotations && typeof conv.annotations === "object" ? conv.annotations : {};
  const meta = conv.metadata && typeof conv.metadata === "object" ? conv.metadata : {};
  const state = conv.state && typeof conv.state === "object" ? conv.state : {};
  const tags = Array.isArray(ann.tags) && ann.tags.length > 0
    ? ann.tags
    : Array.isArray(meta.tags)
    ? meta.tags
    : [];

  return {
    id: String(conv.id),
    title: typeof ann.title === "string" && ann.title.trim() ? ann.title.trim() : null,
    summary: typeof state.summary === "string" && state.summary.trim() ? state.summary.trim() : null,
    runState: typeof state.runState === "string" ? state.runState : null,
    updateTime: typeof state.updateTime === "string" ? state.updateTime : null,
    projectId: typeof meta.projectId === "string" ? meta.projectId : null,
    parentConversationId:
      typeof meta.parentConversationId === "string" && meta.parentConversationId.trim()
        ? meta.parentConversationId.trim()
        : null,
    rootConversationId:
      typeof meta.rootConversationId === "string" && meta.rootConversationId.trim()
        ? meta.rootConversationId.trim()
        : null,
    tags: tags.filter((t) => typeof t === "string"),
    pinned: Boolean(ann.pinned),
    starred: Boolean(ann.starred),
    archived: Boolean(ann.archived),
  };
}

async function callConversationRpc(method, body, timeoutMs = 800) {
  const cfg = getEndpointConfig();
  if (!cfg) return null;
  try {
    const res = await fetch(`${cfg.baseUrl}/product.v1.ConversationService/${method}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Connect-Protocol-Version": "1",
        "x-antigravity-csrf-token": cfg.csrf,
      },
      body: JSON.stringify(body || {}),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}

export async function listLiveConversations({
  pageSize = 60,
  includeArchived = true,
  timeoutMs = 800,
  forceRefresh = false,
} = {}) {
  const now = Date.now();
  if (!forceRefresh && now - listCache.tsMs < CACHE_TTL_MS && listCache.map.size > 0) {
    return { available: listCache.available, map: listCache.map };
  }

  if (!isConversationApiAvailable()) {
    return { available: false, map: new Map() };
  }

  const data = await callConversationRpc(
    "ListConversations",
    {
      pageSize: Math.max(1, Math.min(100, Number(pageSize) || 60)),
      includeArchived: Boolean(includeArchived),
    },
    timeoutMs
  );

  if (!data || !Array.isArray(data.conversations)) {
    return { available: false, map: new Map() };
  }

  const map = new Map();
  for (const raw of data.conversations) {
    const norm = normalizeConversationRecord(raw);
    if (norm) map.set(norm.id, norm);
  }
  listCache = { tsMs: now, map, available: true };
  return { available: true, map };
}

export async function getLiveConversation(conversationId, { timeoutMs = 800 } = {}) {
  if (!conversationId || !isConversationApiAvailable()) return null;
  const cached = Date.now() - listCache.tsMs < CACHE_TTL_MS ? listCache.map.get(conversationId) : null;
  if (cached) return cached;

  const data = await callConversationRpc(
    "GetConversation",
    { conversationId },
    timeoutMs
  );
  if (!data || typeof data !== "object") return null;
  const conv = data.conversation || data;
  return normalizeConversationRecord(conv);
}
