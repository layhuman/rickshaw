// Sends one HTTP request for `youtrack.mjs`, as a program of its own: the commands wait for each
// answer in turn, and Node has no built-in way to do that within one program.
// Reads { url, method, body, tokenVariable } from standard input and prints { status, text }.
// The token comes from the environment, so it is never in an argument, a file or a message.
import fs from "node:fs";

const { url, method, body, tokenVariable } = JSON.parse(fs.readFileSync(0, "utf8"));
let answer;
try {
  const response = await fetch(url, {
    method,
    headers: { Accept: "application/json", "Content-Type": "application/json", Authorization: `Bearer ${process.env[tokenVariable]}` },
    body: body === undefined ? undefined : JSON.stringify(body),
    // A redirect could lead to another server.
    redirect: "error",
    signal: AbortSignal.timeout(30_000),
  });
  answer = { status: response.status, text: await response.text() };
} catch (error) {
  answer = { status: 0, text: error.cause?.message ?? error.message };
}
process.stdout.write(JSON.stringify(answer));
