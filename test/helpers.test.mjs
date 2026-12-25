import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { remove } from "./helpers.mjs";

test("the clean-up waits for a process that still holds a folder", async () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "rickshaw-held-"));
  const held = path.join(base, "tree");
  fs.mkdirSync(held);
  // Its input keeps it running until this test says so.
  const holder = spawn(process.execPath, ["-e", "console.log('ready'); process.stdin.resume()"], { cwd: held, stdio: ["pipe", "pipe", "inherit"], windowsHide: true });
  const ended = once(holder, "exit");
  await once(holder.stdout, "data");
  setTimeout(() => holder.stdin.end(), 300);
  await remove(base);
  assert.equal(fs.existsSync(base), false);
  await ended;
});
