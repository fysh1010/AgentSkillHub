// Standalone market validation: own application id, WebView profile, port and library.
// Run from a VS developer environment with --build to compile the isolated binary.
import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { spawn, execFileSync } from "node:child_process";
import { setTimeout as pause } from "node:timers/promises";
import { verifyIntegratedMarkets } from "./verify-integrated-markets.mjs";

const identifier = "com.agentskillhub.validation.codex-integrated-market";
const port = 9245;
const root = await mkdtemp(path.join(tmpdir(), "agentskillhub-market-test-"));
const app = path.join(process.env.APPDATA, identifier);
const library = path.join(root, "library");
const target = path.resolve("src-tauri/target");
const exe = path.join(target, "debug/agentskillhub.exe");
await Promise.all([mkdir(app, { recursive: true }), mkdir(library, { recursive: true })]);
await writeFile(path.join(app, "config.json"), JSON.stringify({ skills_root: library, agents: [], agent_configs: {}, audit: [] }));
await writeFile(path.join(app, "update-settings.json"), '{"check_on_start":false}');
await writeFile(path.join(app, "mcp-library.json"), "{}");
if (process.argv.includes("--build")) {
  const config = JSON.parse(await readFile("src-tauri/tauri.conf.json", "utf8"));
  const override = { identifier, app: { windows: config.app.windows.map(window => ({ ...window, additionalBrowserArgs: `--remote-debugging-port=${port}`, dataDirectory: path.join(root, "webview") })) } };
  const child = spawn("cargo", ["build", "--manifest-path", "src-tauri/Cargo.toml", "--locked"], { env: { ...process.env, CARGO_TARGET_DIR: target, CARGO_INCREMENTAL: "0", TAURI_CONFIG: JSON.stringify(override) }, stdio: "inherit", windowsHide: true });
  await new Promise((resolve, reject) => { child.once("error", reject); child.once("exit", code => code ? reject(new Error(`market validation build failed ${code}`)) : resolve()); });
}
const launcher = spawn("powershell.exe", ["-NoProfile", "-Command", 'Start-Process -FilePath $env:MARKET_TEST_EXE -WindowStyle Hidden -PassThru | Select-Object -ExpandProperty Id'], { env: { ...process.env, MARKET_TEST_EXE: exe }, windowsHide: true });
let pid = "";
launcher.stdout.on("data", bytes => { pid += bytes; });
await new Promise((resolve, reject) => { launcher.once("error", reject); launcher.once("exit", code => code ? reject(new Error(`market test launch failed ${code}`)) : resolve()); });
const appPid = Number(pid.trim());
assert(appPid > 0);
let socket;
try {
  let page;
  for (let i = 0; i < 80; i++) {
    try { page = (await (await fetch(`http://127.0.0.1:${port}/json/list`, { signal: AbortSignal.timeout(1000) })).json()).find(page => page.webSocketDebuggerUrl); } catch { /* startup */ }
    if (page) break;
    await pause(200);
  }
  assert(page, "market validation WebView2 not ready");
  socket = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject; });
  let sequence = 0;
  const pending = new Map();
  socket.onmessage = event => {
    const message = JSON.parse(event.data);
    const operation = pending.get(message.id);
    if (!operation) return;
    pending.delete(message.id);
    if (message.error) operation.reject(new Error(message.error.message));
    else operation.resolve(message.result);
  };
  const evaluate = expression => new Promise((resolve, reject) => {
    const id = ++sequence;
    pending.set(id, { resolve: result => result.exceptionDetails ? reject(new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.exception?.value || result.exceptionDetails.text)) : resolve(result.result?.value), reject });
    socket.send(JSON.stringify({ id, method: "Runtime.evaluate", params: { expression, awaitPromise: true, returnByValue: true } }));
  });
  const invoke = async (command, args = {}) => {
    try { return await evaluate(`window.__TAURI_INTERNALS__.invoke(${JSON.stringify(command)},${JSON.stringify(args)})`); }
    catch (error) { throw new Error(`${command}: ${error.message}`); }
  };
  for (let i = 0; i < 80; i++) { if (await evaluate('typeof window.__TAURI_INTERNALS__?.invoke === "function"')) break; await pause(100); }
  const checks = [];
  await verifyIntegratedMarkets({ invoke, root, checks, online: process.argv.includes("--online") });
  if (process.argv.includes('--ui')) {
    const { verifyIntegratedMarketUi } = await import('./verify-integrated-market-ui.mjs');
    await verifyIntegratedMarketUi({ evaluate, invoke, checks });
  }
  console.log(JSON.stringify({ passed: checks.length, checks, fixture: root, identifier }, null, 2));
} finally {
  socket?.close();
  try { execFileSync("taskkill", ["/F", "/T", "/PID", String(appPid)], { windowsHide: true, stdio: "ignore" }); } catch { /* already exited */ }
  await rm(app, { recursive: true, force: true });
}
