import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { isQuiet, look, newestRelease, suggestUpdate } from "../lib/update.mjs";
import { commit, project, rickshaw, write } from "./helpers.mjs";

const HOUR = 60 * 60 * 1000;
const NOW = 1_800_000_000_000;
const BIN = fileURLToPath(new URL("../bin/rickshaw.mjs", import.meta.url));

/** A local HTTP stand-in for the npm registry. */
async function registry(t, respond) {
  const requests = [];
  const server = http.createServer((req, res) => {
    requests.push({ method: req.method, url: req.url, headers: req.headers });
    const { status = 200, body = JSON.stringify({ version: "0.10.0" }) } = respond(req) ?? {};
    res.writeHead(status, { "Content-Type": "application/json", Connection: "close" });
    res.end(body);
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise((resolve) => server.close(() => resolve())));
  const { port } = server.address();
  return { url: `http://127.0.0.1:${port}`, requests };
}

/** A cache folder of its own, and a local stand-in registry. */
async function setUp(t, version = "0.10.0") {
  const root = project(t);
  const cache = path.join(root, "../cache");
  const server = await registry(t, (req) =>
    req.url === "/rickshaw-cli/latest"
      ? { body: JSON.stringify(version === null ? {} : { version }) }
      : { status: 404, body: "{}" },
  );
  const { RICKSHAW_NO_UPDATE_CHECK: _, CI: __, npm_config_registry: ___, ...rest } = process.env;
  const env = { ...rest, XDG_CACHE_HOME: cache, LOCALAPPDATA: cache, npm_config_registry: server.url };
  let looks = 0;
  const suggest = (now, more = {}) => {
    const mock = t.mock.method(process.stderr, "write", () => true);
    try {
      suggestUpdate({ env, now, own: "0.9.0", later: () => (looks += 1), ...more });
      return mock.mock.calls.map((call) => call.arguments[0]).join("");
    } finally {
      mock.mock.restore();
    }
  };
  return { root, cache, env, server, suggest, looks: () => looks };
}

test("a newer release is named once a day, and looked for once a day", async (t) => {
  const { env, suggest, looks } = await setUp(t);
  assert.equal(suggest(NOW), "", "nothing is known yet");
  assert.equal(looks(), 1);
  await look({ env });
  assert.equal(suggest(NOW + HOUR), "rickshaw: version 0.10.0 is out, and yours is 0.9.0. To update: npm install -g rickshaw-cli\n");
  assert.equal(suggest(NOW + 2 * HOUR), "");
  assert.equal(looks(), 1);
  assert.match(suggest(NOW + 26 * HOUR), /0\.10\.0 is out/);
  assert.equal(looks(), 2);
  // The clock was wrong before, and is right again.
  assert.match(suggest(NOW - 100 * HOUR), /0\.10\.0 is out/);
});

test("nothing is said with the newest release, or a newer one", async (t) => {
  const { env, suggest } = await setUp(t);
  await look({ env });
  for (const own of ["0.10.0", "0.11.0", "1.0.0"]) assert.equal(suggest(NOW, { own }), "");
});

test("nothing is said or looked for where nobody wants to know", async (t) => {
  const { cache, env, suggest, looks } = await setUp(t);
  await look({ env });
  for (const name of ["RICKSHAW_NO_UPDATE_CHECK", "CI", "RICKSHAW_RUN"]) assert.equal(suggest(NOW, { env: { ...env, [name]: "true" } }), "", name);
  assert.equal(looks(), 0);
  assert.deepEqual(fs.readdirSync(path.join(cache, "rickshaw")), ["update-newest.json"]);
  assert.equal(isQuiet({ CI: "false", RICKSHAW_NO_UPDATE_CHECK: "0" }), false);
});

test("without a connection, a valid answer or a plain release, there is no newest one, and what was found before stays", async (t) => {
  const { env, server, suggest } = await setUp(t);
  await look({ env });
  assert.equal(server.requests.length, 1);
  assert.equal(server.requests[0].headers.authorization, undefined);
  assert.equal(await newestRelease({ source: "http://127.0.0.1:1/rickshaw-cli/latest", env }), null);
  await look({ env, source: "http://127.0.0.1:1/rickshaw-cli/latest" });
  assert.match(suggest(NOW), /0\.10\.0 is out/);

  for (const bad of [
    { status: 404, body: "{}" },
    { status: 500, body: "boom" },
    { status: 200, body: "not json" },
    { status: 200, body: "null" },
    { status: 200, body: JSON.stringify({ version: "0.10.0-beta.1" }) },
    { status: 200, body: JSON.stringify({ version: "latest" }) },
    { status: 200, body: JSON.stringify({ version: 7 }) },
  ]) {
    const broken = await registry(t, () => bad);
    assert.equal(await newestRelease({ env: { ...env, npm_config_registry: broken.url } }), null);
  }
  for (const invalid of ["not-a-url", "file:///etc/passwd"]) {
    assert.equal(await newestRelease({ env: { ...env, npm_config_registry: invalid } }), null);
  }
});

test("a custom registry path without a trailing slash works, and a stalled server times out quietly", async (t) => {
  const { env } = await setUp(t);
  const prefixed = await registry(t, (req) =>
    req.url === "/npm/rickshaw-cli/latest" ? { body: JSON.stringify({ version: "0.11.0" }) } : { status: 404, body: "{}" },
  );
  assert.equal(await newestRelease({ env: { ...env, npm_config_registry: `${prefixed.url}/npm` } }), "0.11.0");

  const stalled = http.createServer(() => {});
  await new Promise((resolve) => stalled.listen(0, "127.0.0.1", resolve));
  t.after(
    () =>
      new Promise((resolve) => {
        stalled.close(() => resolve());
        stalled.closeAllConnections?.();
      }),
  );
  const { port } = stalled.address();
  const started = Date.now();
  assert.equal(await newestRelease({ env: { ...env, npm_config_registry: `http://127.0.0.1:${port}` }, seconds: 0.1 }), null);
  assert.ok(Date.now() - started < 5_000, "stalled request did not time out promptly");
});

test("a command starts the look in the background, and the next one tells", async (t) => {
  const { root, cache, env } = await setUp(t, "99.0.0");
  const run = () => spawnSync(process.execPath, [BIN, "try"], { cwd: root, encoding: "utf8", env }).stderr;
  assert.doesNotMatch(run(), /is out/);
  const found = path.join(cache, "rickshaw/update-newest.json");
  for (const end = Date.now() + 20_000; !fs.existsSync(found) || fs.readFileSync(found, "utf8") === ""; ) {
    assert.ok(Date.now() < end, "the look found nothing");
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  assert.match(run(), /version 99\.0\.0 is out.*npm install -g rickshaw-cli/);
});

test("damaged files and a cache that cannot be written never stop a command", async (t) => {
  const { cache, env, suggest, looks } = await setUp(t);
  for (const name of ["update-seen.json", "update-newest.json"]) for (const text of ["", "null", "[", '{"version":7,"told":"x"}']) {
    write(cache, `rickshaw/${name}`, text);
    assert.equal(suggest(NOW), "");
  }
  const file = path.join(cache, "a-file");
  fs.writeFileSync(file, "");
  const before = looks();
  assert.equal(suggest(NOW, { env: { ...env, XDG_CACHE_HOME: file, LOCALAPPDATA: file } }), "");
  assert.equal(looks(), before, "otherwise every command would look");
});

test("a command prints the notice on standard error only, and not beside the warning about the project", async (t) => {
  const { root, cache, env } = await setUp(t);
  rickshaw(root, "install");
  commit(root, "skills");
  write(cache, "rickshaw/update-newest.json", '{"version":"99.0.0"}');
  // Looked just now, so that no real look starts.
  const fresh = () => write(cache, "rickshaw/update-seen.json", JSON.stringify({ looked: Date.now() }));
  const run = () => {
    fresh();
    return spawnSync(process.execPath, [BIN, "try"], { cwd: root, encoding: "utf8", env });
  };
  const told = run();
  assert.equal(told.status, 0, told.stderr);
  assert.match(told.stderr, /version 99\.0\.0 is out/);
  assert.doesNotMatch(told.stdout, /99\.0\.0/);
  const lead = path.join(root, ".agents/skills/rickshaw-lead/SKILL.md");
  fs.writeFileSync(lead, fs.readFileSync(lead, "utf8").replace(/Installed by rickshaw \S+\./, "Installed by rickshaw 98.0.0."));
  const { stderr } = run();
  assert.match(stderr, /this project uses version 98\.0\.0/);
  assert.doesNotMatch(stderr, /is out/);
});
