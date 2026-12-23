// Sends one HTTP request for `youtrack.mjs`, as a program of its own: the commands wait for each
// answer in turn, and Node has no built-in way to do that within one program.
// Reads { url, method, body, tokenVariable } from standard input and prints { status, text }.
// The token comes from the environment, so it is never in an argument, a file or a message.
import fs from "node:fs";

const { url, method, body, tokenVariable } = JSON.parse(fs.readFileSync(0, "utf8"));
// A line break before the token would make the header invalid, and the error about that shows the token.
const token = (process.env[tokenVariable] ?? "").trim();
let answer;
try {
  const response = await fetch(url, {
    method,
    headers: { Accept: "application/json", "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    body: body === undefined ? undefined : JSON.stringify(body),
    // A redirect could lead to another server.
    redirect: "error",
    signal: AbortSignal.timeout(30_000),
  });
  answer = { status: response.status, text: await response.text() };
} catch (error) {
  answer = { status: 0, text: String(error.cause?.message ?? error.message).replaceAll(token || "Bearer", "***") };
}
process.stdout.write(JSON.stringify(answer));
