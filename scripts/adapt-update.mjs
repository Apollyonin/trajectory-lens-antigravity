import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { recordAdaptedState, runCompatibilityAudit } from "../server/compat.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "..");

function resolveLivePluginDataDir() {
  const fromEnv = process.env.TRAJ_PLUGIN_DATA?.trim() || process.env.PLUGIN_DATA?.trim();
  if (fromEnv) return path.resolve(fromEnv);
  const appDataDir =
    process.env.ANTIGRAVITY_APP_DATA_DIR?.trim() ||
    path.join(os.homedir(), ".gemini", "antigravity");
  return path.join(appDataDir, "plugin_data", "trajectory-lens");
}

function runNodeScript(relPath) {
  const fullPath = path.join(REPO_ROOT, relPath);
  console.log(`\n>>> Running node ${relPath}`);
  const res = spawnSync(process.execPath, [fullPath], {
    cwd: REPO_ROOT,
    stdio: "inherit",
    env: process.env,
  });
  if (res.status !== 0) {
    throw new Error(`${relPath} exited with status ${res.status}`);
  }
}

async function verifyGetAllPlugins() {
  const addr = process.env.ANTIGRAVITY_LS_ADDRESS?.trim();
  const csrf = process.env.ANTIGRAVITY_CSRF_TOKEN?.trim();
  if (!addr || !csrf) {
    console.log("ANTIGRAVITY_LS_ADDRESS/ANTIGRAVITY_CSRF_TOKEN not set; skipping GetAllPlugins check.");
    return null;
  }
  try {
    const res = await fetch(
      `http://${addr}/exa.language_server_pb.LanguageServerService/GetAllPlugins`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-codeium-csrf-token": csrf,
        },
        body: JSON.stringify({}),
        signal: AbortSignal.timeout(4000),
      }
    );
    if (!res.ok) {
      console.warn(`GetAllPlugins returned HTTP ${res.status}`);
      return null;
    }
    const data = await res.json();
    const plugin = (data.plugins || []).find((p) => p.name === "trajectory-lens");
    if (!plugin) {
      console.warn("trajectory-lens not found in GetAllPlugins response.");
      return null;
    }
    const info = {
      name: plugin.name,
      version: plugin.version,
      disabled: Boolean(plugin.disabled),
      isGlobal: Boolean(plugin.isGlobal),
      skills: (plugin.skills || []).map((s) => s.name),
      hasHooks: Boolean(plugin.hooksJson && plugin.hooksJson.trim().length > 0),
      mcpServer: plugin.mcpServers?.serverName || null,
    };
    console.log("GetAllPlugins verification:", JSON.stringify(info));
    return info;
  } catch (err) {
    console.warn(`GetAllPlugins check warning: ${err.message}`);
    return null;
  }
}

const args = new Set(process.argv.slice(2));
const mode = args.has("--check") ? "check" : "apply";
const pluginDataDir = resolveLivePluginDataDir();

if (mode === "check") {
  const audit = await runCompatibilityAudit({
    pluginRoot: REPO_ROOT,
    pluginDataDir,
    sampleLimit: 15,
  });
  console.log(JSON.stringify(audit, null, 2));
  process.exit(0);
}

console.log("=== Trajectory Lens Self-Adaptation & Update ===");
const preAudit = await runCompatibilityAudit({
  pluginRoot: REPO_ROOT,
  pluginDataDir,
  sampleLimit: 15,
});
console.log(
  `Pre-audit: status=${preAudit.status}, antigravity=${preAudit.currentAntigravityVersion || "unknown"}, adapted=${preAudit.adaptedAntigravityVersion || "none"}, unclassifiedTools=[${preAudit.unclassifiedTools.join(",")}], unknownStepTypes=[${preAudit.unknownStepTypes.join(",")}]`
);

runNodeScript(path.join("ui", "build.mjs"));
runNodeScript(path.join("tests", "parser.test.mjs"));
runNodeScript(path.join("tests", "mcp-smoke.test.mjs"));
runNodeScript(path.join("scripts", "install-global.mjs"));
runNodeScript(path.join("scripts", "pack-release.mjs"));

const manifest = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, "plugin.json"), "utf8"));
const postAudit = await runCompatibilityAudit({
  pluginRoot: REPO_ROOT,
  pluginDataDir,
  sampleLimit: 15,
});

const savedState = recordAdaptedState(pluginDataDir, {
  pluginVersion: manifest.version,
  antigravityVersion: postAudit.currentAntigravityVersion,
  auditSummary: {
    scannedSessions: postAudit.scannedSessions,
    modelsSeen: postAudit.modelsSeen,
    unclassifiedTools: postAudit.unclassifiedTools,
    unknownStepTypes: postAudit.unknownStepTypes,
    newTopKeys: postAudit.newTopKeys,
    conversationApiAvailable: postAudit.conversationApiAvailable,
    hostLimits: postAudit.hostLimits,
  },
});

console.log(`Saved compatibility baseline to ${path.join(pluginDataDir, "compat-state.json")}`);
console.log(JSON.stringify(savedState, null, 2));

await verifyGetAllPlugins();
