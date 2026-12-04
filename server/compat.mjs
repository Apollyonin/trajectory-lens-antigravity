import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { isConversationApiAvailable, listLiveConversations } from "./conversation-api.mjs";
import {
  KNOWN_STEP_TYPES,
  KNOWN_TOP_KEYS,
  parseJsonlDeduplicated,
  parseTrajectory,
} from "./parser.mjs";
import {
  discoverBrainRoots,
  getPluginDataDir,
  getPluginRoot,
  listAllSessions,
  resolveSessionPaths,
} from "./paths.mjs";

function readJsonSafe(filePath) {
  try {
    if (!fs.existsSync(filePath)) return null;
    return JSON.parse(fs.readFileSync(filePath, "utf8"));
  } catch {
    return null;
  }
}

export function atomicWriteJson(targetPath, obj) {
  const dir = path.dirname(targetPath);
  fs.mkdirSync(dir, { recursive: true });
  const tmpPath = `${targetPath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(obj, null, 2) + "\n", "utf8");
  try {
    fs.renameSync(tmpPath, targetPath);
  } catch {
    fs.copyFileSync(tmpPath, targetPath);
    try {
      fs.unlinkSync(tmpPath);
    } catch {}
  }
}

export function getCompatStatePath(pluginDataDir = getPluginDataDir()) {
  return path.join(pluginDataDir, "compat-state.json");
}

export function readCompatState(pluginDataDir = getPluginDataDir()) {
  return readJsonSafe(getCompatStatePath(pluginDataDir)) || {};
}

export function recordAdaptedState(
  pluginDataDir = getPluginDataDir(),
  { pluginVersion, antigravityVersion, auditSummary } = {}
) {
  const prev = readCompatState(pluginDataDir);
  const next = {
    ...prev,
    adaptedAntigravityVersion: antigravityVersion ?? prev.adaptedAntigravityVersion ?? null,
    lastSeenAntigravityVersion: antigravityVersion ?? prev.lastSeenAntigravityVersion ?? null,
    pluginVersion: pluginVersion ?? prev.pluginVersion ?? null,
    adaptedAtIso: new Date().toISOString(),
    checksSummary: auditSummary ?? prev.checksSummary ?? null,
  };
  atomicWriteJson(getCompatStatePath(pluginDataDir), next);
  return next;
}

export function detectAntigravityRuntime() {
  const lsVersion = process.env.ANTIGRAVITY_LS_VERSION?.trim() || null;
  const appDataDir =
    process.env.ANTIGRAVITY_APP_DATA_DIR?.trim() ||
    path.join(os.homedir(), ".gemini", "antigravity");

  const hostLimits = {
    maxInFlightAppCalls: 4,
    maxCallToolResultMiB: 1,
    maxUiResourceMiB: 10,
    supportedHookEvents: [
      "SessionStart",
      "PreToolUse",
      "PostToolUse",
      "PreInvocation",
      "PostInvocation",
      "Stop",
    ],
    conversationServiceSupported: false,
    docsParsed: [],
  };

  const mcpSkillPath = path.join(appDataDir, "builtin", "skills", "mcp-app-development", "SKILL.md");
  try {
    if (fs.existsSync(mcpSkillPath)) {
      const txt = fs.readFileSync(mcpSkillPath, "utf8");
      hostLimits.docsParsed.push("mcp-app-development");
      const inFlightMatch = txt.match(/At most\s+(\d+)\s+calls in flight per app/i);
      if (inFlightMatch) hostLimits.maxInFlightAppCalls = Number(inFlightMatch[1]);
      const capMatch = txt.match(/CallToolResult[^\n]*capped at\s+(\d+)\s*MiB/i);
      if (capMatch) hostLimits.maxCallToolResultMiB = Number(capMatch[1]);
      const uiLimitMatch = txt.match(/Limit:\s*(\d+)\s*MiB/i);
      if (uiLimitMatch) hostLimits.maxUiResourceMiB = Number(uiLimitMatch[1]);
    }
  } catch {}

  const hooksDocPath = path.join(appDataDir, "builtin", "skills", "agy-customizations", "docs", "hooks.md");
  try {
    if (fs.existsSync(hooksDocPath)) {
      const txt = fs.readFileSync(hooksDocPath, "utf8");
      hostLimits.docsParsed.push("hooks.md");
      const eventMatches = txt.matchAll(/\|\s*`(SessionStart|PreToolUse|PostToolUse|PreInvocation|PostInvocation|Stop|[A-Z][A-Za-z]+)`\s*\|/g);
      const events = new Set();
      for (const m of eventMatches) events.add(m[1]);
      if (events.size > 0) hostLimits.supportedHookEvents = Array.from(events);
    }
  } catch {}

  const convSkillPath = path.join(appDataDir, "builtin", "skills", "conversations", "SKILL.md");
  try {
    if (fs.existsSync(convSkillPath)) {
      hostLimits.docsParsed.push("conversations");
      hostLimits.conversationServiceSupported = true;
    }
  } catch {}

  return {
    lsVersion,
    appDataDir,
    hostLimits,
  };
}

export async function runCompatibilityAudit({
  pluginRoot = getPluginRoot(),
  pluginDataDir = getPluginDataDir(),
  brainRoots,
  sampleLimit = 15,
  liveApiAvailable,
} = {}) {
  const roots = brainRoots && brainRoots.length > 0 ? brainRoots : discoverBrainRoots(pluginDataDir);
  const runtime = detectAntigravityRuntime();
  const compatState = readCompatState(pluginDataDir);

  const localManifest = readJsonSafe(path.join(pluginRoot, "plugin.json"));
  const pluginVersion = localManifest?.version || null;

  const globalPluginDir = path.join(os.homedir(), ".gemini", "config", "plugins", "trajectory-lens");
  const globalManifest = readJsonSafe(path.join(globalPluginDir, "plugin.json"));
  const installedVersion = globalManifest?.version || null;

  const hooksJson = readJsonSafe(path.join(pluginRoot, "hooks.json"));
  const hookEventsConfigured = [];
  let hasPreToolUse = false;
  if (hooksJson && typeof hooksJson === "object") {
    for (const group of Object.values(hooksJson)) {
      if (!group || typeof group !== "object") continue;
      for (const k of Object.keys(group)) {
        if (k === "enabled") continue;
        hookEventsConfigured.push(k);
        if (k === "PreToolUse") hasPreToolUse = true;
      }
    }
  }

  let liveReachable = false;
  if (typeof liveApiAvailable === "boolean") {
    liveReachable = liveApiAvailable;
  } else if (isConversationApiAvailable()) {
    const res = await listLiveConversations({ pageSize: 1, timeoutMs: 700 });
    liveReachable = Boolean(res?.available);
  }

  const sessions = listAllSessions({
    brainRoots: roots,
    limit: Math.max(1, Math.min(50, Number(sampleLimit) || 15)),
    pluginDataDir,
  });

  const modelsSeen = new Set();
  const unclassifiedTools = new Set();
  const unknownStepTypes = new Set();
  const newTopKeys = new Set();
  let largestSession = null;

  for (const s of sessions) {
    try {
      const sp = resolveSessionPaths(s.conversationId, roots);
      if (sp) {
        const parsedRaw = parseJsonlDeduplicated(sp.transcriptPath);
        for (const r of parsedRaw.rows) {
          if (!KNOWN_STEP_TYPES.has(r.type)) unknownStepTypes.add(r.type);
          for (const k of Object.keys(r)) {
            if (!KNOWN_TOP_KEYS.has(k)) newTopKeys.add(k);
          }
        }
      }
      const traj = parseTrajectory(s.conversationId, {
        brainRoots: roots,
        pluginDataDir,
        previewChars: 240,
        includeSubagentTree: false,
      });
      for (const m of traj.meta.modelsUsed || []) modelsSeen.add(m);
      for (const turn of traj.turns || []) {
        for (const inv of turn.invocations || []) {
          for (const tc of inv.toolCalls || []) {
            if (tc.category === "other") unclassifiedTools.add(tc.name);
          }
        }
      }
      const rawBytes = Buffer.byteLength(JSON.stringify(traj), "utf8");
      if (!largestSession || rawBytes > largestSession.rawBytes) {
        largestSession = {
          conversationId: s.conversationId,
          stepCount: traj.meta.stepCount,
          rawBytes,
          rawKiB: Number((rawBytes / 1024).toFixed(1)),
        };
      }
    } catch {
      continue;
    }
  }

  const currentAntigravityVersion =
    runtime.lsVersion || compatState.lastSeenAntigravityVersion || null;
  const adaptedAntigravityVersion = compatState.adaptedAntigravityVersion || null;

  const findings = [];
  if (hasPreToolUse) {
    findings.push({
      severity: "error",
      code: "PRE_TOOL_USE_FORBIDDEN",
      message: "hooks.json must not register PreToolUse.",
    });
  }
  if (
    currentAntigravityVersion &&
    adaptedAntigravityVersion &&
    currentAntigravityVersion !== adaptedAntigravityVersion
  ) {
    findings.push({
      severity: "warning",
      code: "ANTIGRAVITY_VERSION_CHANGED",
      message: `Antigravity updated from ${adaptedAntigravityVersion} to ${currentAntigravityVersion}.`,
    });
  } else if (currentAntigravityVersion && !adaptedAntigravityVersion) {
    findings.push({
      severity: "info",
      code: "NOT_YET_RECORDED",
      message: `Antigravity ${currentAntigravityVersion} detected; compat-state.json has not recorded an adaptation baseline yet.`,
    });
  }
  if (pluginVersion && installedVersion && pluginVersion !== installedVersion) {
    findings.push({
      severity: "warning",
      code: "GLOBAL_INSTALL_DRIFT",
      message: `Workspace plugin version (${pluginVersion}) differs from global installed version (${installedVersion}).`,
    });
  }
  if (unclassifiedTools.size > 0) {
    findings.push({
      severity: "info",
      code: "UNCLASSIFIED_TOOLS",
      message: `Tools classified as 'other': ${Array.from(unclassifiedTools).sort().join(", ")}`,
    });
  }
  if (unknownStepTypes.size > 0) {
    findings.push({
      severity: "warning",
      code: "UNKNOWN_STEP_TYPES",
      message: `Unknown transcript step types: ${Array.from(unknownStepTypes).sort().join(", ")}`,
    });
  }
  if (newTopKeys.size > 0) {
    findings.push({
      severity: "info",
      code: "NEW_TRANSCRIPT_KEYS",
      message: `New transcript JSON keys detected: ${Array.from(newTopKeys).sort().join(", ")}`,
    });
  }

  let status = "up_to_date";
  if (
    hasPreToolUse ||
    findings.some((f) => f.code === "ANTIGRAVITY_VERSION_CHANGED" || f.code === "UNKNOWN_STEP_TYPES" || f.code === "NOT_YET_RECORDED")
  ) {
    status = "needs_adaptation";
  } else if (findings.some((f) => f.code === "GLOBAL_INSTALL_DRIFT" || f.code === "UNCLASSIFIED_TOOLS")) {
    status = "drift_detected";
  }

  return {
    status,
    currentAntigravityVersion,
    adaptedAntigravityVersion,
    lastSeenAntigravityVersion: compatState.lastSeenAntigravityVersion || null,
    adaptedAtIso: compatState.adaptedAtIso || null,
    pluginVersion,
    installedVersion,
    hostLimits: runtime.hostLimits,
    hookSafety: {
      hasPreToolUse,
      configuredEvents: Array.from(new Set(hookEventsConfigured)),
    },
    conversationApiAvailable: liveReachable,
    scannedSessions: sessions.length,
    modelsSeen: Array.from(modelsSeen).sort(),
    unclassifiedTools: Array.from(unclassifiedTools).sort(),
    unknownStepTypes: Array.from(unknownStepTypes).sort(),
    newTopKeys: Array.from(newTopKeys).sort(),
    largestSession,
    findings,
    recommendedCommand: "npm run adapt",
  };
}
