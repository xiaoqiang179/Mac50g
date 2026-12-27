import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { lstat, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { Mac50gMCPClient } from "../packages/mac50g-agent/dist/src/mcp-client.js";

const root = fileURLToPath(new URL("../../", import.meta.url));
const romDigest = "b01c13e24a692f35e6087106d58ec205b4696d5b5e35d57f8f94015f8bb1f1ca";
export const rpnDec = "mode soft2 down soft6 soft6 alpha alpha soft4 soft5 soft3 enter".split(" ");

// The worker appends a line after each C ABI write. Missing or truncated records cannot establish zero keypresses.
function readEdges(path) {
  const data = readFileSync(path, "utf8");
  if (!data.endsWith("\n")) throw new Error("Incomplete keyboard matrix trace");
  return data.slice(0, -1).split("\n").map(line => JSON.parse(line));
}

// Match rom/replay.py setup. Pair each long press with its release and hold it until the intervening keys are up.
export async function sendKeys(client, keys) {
  const held = new Set();
  for (let i = 0; i < keys.length;) {
    const token = keys[i++];
    if (/^[<>]/.test(token)) {
      const key = token.slice(1);
      const down = token.startsWith(">");
      if (held.has(key) === down) throw new Error(`Unpaired setup key ${token}`);
      const result = await client.callTool("hold_key", { key, down });
      if (!result.accepted || result.held !== down) throw new Error(`Rejected setup key ${token}`);
      if (down) held.add(key);
      else held.delete(key);
      await delay(down ? 60 : 300);
    } else {
      const taps = [token];
      while (i < keys.length && !/^[<>]/.test(keys[i])) taps.push(keys[i++]);
      if (taps.some(key => held.has(key))) throw new Error("Setup cannot press an already held key");
      const result = await client.callTool("press_keys", { keys: taps, intervalMs: 300, holdMs: 60 });
      if (result.cancelled || result.accepted?.length !== taps.length ||
          taps.some((key, index) => result.accepted[index] !== key)) {
        throw new Error("The device did not accept all setup keys");
      }
      await delay(held.size ? 120 : 300);
    }
  }
  if (held.size) throw new Error("Setup left keys held down");
}

export async function waitForScreen(client, expected = () => true) {
  const deadline = performance.now() + 15_000;
  let previous;
  while (performance.now() < deadline) {
    const status = await client.callTool("get_status", {});
    if (status.cpuIdle && !status.keyboardPending && !status.shutdown) {
      const screen = await client.callTool("read_display", {});
      if (screen.available && screen.pixelsBase64 && expected(screen.text ?? "")) {
        if (previous === screen.pixelsBase64) return;
        previous = screen.pixelsBase64;
      } else previous = undefined;
    } else previous = undefined;
    await delay(120);
  }
  throw new Error("Setup timed out waiting for the expected stable LCD");
}

/** Isolate each case in a Swift test process and complete setup before handing control to the agent. */
export async function withHost(setupKeys, run, scratch = process.env.MAC50G_EVAL_SCRATCH_PATH) {
  if (!Array.isArray(setupKeys)) throw new Error("ROM evaluation requires setupKeys");
  const rom = resolve(process.env.HP50G_ROM ?? join(root, "emu48/hp4950emurom/rom.49g"));
  if (createHash("sha256").update(await readFile(rom)).digest("hex") !== romDigest) {
    throw new Error("HP50G_ROM does not match the HP 50g 2.15 evaluation baseline");
  }
  const directory = await mkdtemp("/tmp/m50e-");
  const socket = join(directory, "control.sock");
  const client = new Mac50gMCPClient({
    command: process.execPath,
    args: [join(root, "tools/packages/mac50g-mcp/dist/src/index.js")],
    env: { MAC50G_CONTROL_SOCKET: socket },
  });
  // SwiftPM locks the build directory for the full test process. Parallel trials can use separate prebuilt directories.
  // Pass each directory per instance. Changing global environment variables across awaits can redirect another trial.
  const build = scratch ? ["--scratch-path", resolve(scratch)] : [];
  const host = spawn("/usr/bin/swift", ["test", ...build, "--skip-build", "--filter", "AgentEvaluationHostTests"], {
    cwd: root,
    env: { PATH: "/usr/bin:/bin:/usr/sbin:/sbin", HOME: homedir(), MAC50G_EVAL_DIR: directory, HP50G_ROM: rom },
    stdio: ["ignore", "ignore", "inherit"],
  });
  let spawnError;
  host.once("error", error => { spawnError = error; });
  const stopped = new Promise(resolve => host.once("close", resolve));
  let completed = false;
  try {
    const deadline = performance.now() + 30_000;
    while (true) {
      if (spawnError) throw spawnError;
      if (host.exitCode !== null || host.signalCode || performance.now() >= deadline) {
        throw new Error("Isolated host did not start. Build the tests first with swift test --filter AgentEvaluationHostTests");
      }
      const entry = await lstat(socket).catch(error => {
        if (error.code !== "ENOENT") throw error;
      });
      if (entry?.isSocket()) break;
      await delay(100);
    }
    await client.connect(AbortSignal.timeout(10_000));
    await waitForScreen(client, text => text.includes("Try To Recover Memory?") && text.includes("F6: NO"));
    await sendKeys(client, ["soft6"]);
    await waitForScreen(client, text => text.includes("Memory Clear") && text.includes("F6: OK"));
    await sendKeys(client, ["soft6"]);
    await waitForScreen(client, text => text.includes("{HOME}") && text.includes("ALG"));
    await sendKeys(client, rpnDec);
    await waitForScreen(client, text => /^RAD .*DEC R=/.test(text) && !text.includes("ALG") && text.includes("{HOME}"));
    await sendKeys(client, setupKeys);
    await waitForScreen(client);
    const trace = join(directory, "keys.jsonl");
    const initial = readEdges(trace);
    const expected = ["soft6", "soft6", ...rpnDec, ...setupKeys].flatMap(key =>
      /^[<>]/.test(key) ? [key] : [">" + key, "<" + key]);
    const actual = initial.map(({ key, down }) => (down ? ">" : "<") + key);
    if (expected.join(" ") !== actual.join(" ")) throw new Error("Recorded setup matrix differs from planned keys");
    const result = await run(client, () => readEdges(trace).slice(initial.length));
    completed = true;
    return result;
  } finally {
    await client.close().catch(() => {});
    await writeFile(join(directory, "stop"), "", { flag: "wx" }).catch(() => {});
    const code = await Promise.race([stopped, delay(3000, undefined, { ref: false })]);
    if (host.exitCode === null && !host.signalCode) host.kill();
    await rm(directory, { recursive: true, force: true });
    if (completed && code !== 0) throw new Error("Isolated host exited abnormally. Key trace completeness is unknown");
  }
}
