// What a worker is doing, as plain lines in its log.
//
// Claude Code and Antigravity print one JSON event per line. Kilo prints text already.
// A line that is not a known event is kept as it is: it may be the only sign of what went wrong.
import path from "node:path";

const LONGEST = 200;

/** Tool name -> (event, memory) => lines. `memory` is kept for the whole run. */
const READERS = {
  claude(event) {
    if (event.type === "system" && event.subtype === "init") return [`Session ${event.session_id}. Once it has stopped, open it in this folder: claude --resume ${event.session_id}`];
    const content = Array.isArray(event.message?.content) ? event.message.content : [];
    if (event.type === "assistant") {
      return content.flatMap((block) => {
        if (block.type === "text") return textLines(block.text);
        if (block.type === "tool_use") return [step(block.name, block.input)];
        return [];
      });
    }
    if (event.type === "user") return content.filter((block) => block.type === "tool_result" && block.is_error).map((block) => failure(block.content));
    // The last text has been printed already, unless the run failed.
    if (event.type === "result" && event.is_error) return [failure(event.result ?? event.subtype)];
    return [];
  },

  agy({ event, step_update: update, result }, memory) {
    if (event === "result") {
      const refused = (result?.denied_actions ?? []).map((action) => `! The run was ended because it asked for something it may not do: ${action.display_name ?? action.action}`);
      return [...(result?.status === "SUCCESS" ? [] : [failure(result?.error ?? result?.status)]), ...refused];
    }
    if (event !== "step_update" || !update) return [];
    if (update.step_type === "agent_response") {
      memory.text = (memory.text ?? "") + (update.text_delta ?? "");
      if (update.state === "ACTIVE") return [];
      const { text } = memory;
      memory.text = "";
      return textLines(text);
    }
    if (update.step_type !== "tool") return [];
    if (update.state === "ACTIVE") return [step(update.tool_name, update.tool_info?.parameters)];
    return update.state === "ERROR" ? [failure(update.tool_info?.error?.message)] : [];
  },
};

/** Turns what a tool prints into log lines. Give it one line at a time. */
export function progressOf(tool, cwd) {
  const read = READERS[tool];
  const memory = {};
  return (line) => {
    let lines = [line];
    if (read && line.startsWith("{")) {
      try {
        lines = read(JSON.parse(line), memory);
      } catch {
        // Not an event after all, or one in a form this version does not know.
      }
    }
    return lines.map((one) => clean(one).replaceAll(`${cwd}${path.sep}`, "")).filter((one) => one.trim() !== "");
  };
}

/** Calls `use` with every complete line of a stream, and with what is left at its end. */
export function eachLine(stream, use) {
  let rest = "";
  stream.setEncoding("utf8");
  stream.on("data", (chunk) => {
    const lines = (rest + chunk).split(/\r?\n/);
    rest = lines.pop();
    lines.forEach(use);
  });
  stream.on("end", () => {
    if (rest) use(rest);
  });
}

function step(name, input = {}) {
  const detail = input.command ?? input.CommandLine ?? input.file_path ?? input.Path ?? input.pattern ?? input.skill ?? "";
  return `> ${name}${detail === "" ? "" : `: ${short(detail)}`}`;
}

const failure = (content) => `! ${short(Array.isArray(content) ? content.map((block) => block.text ?? "").join(" ") : (content ?? "It failed."))}`;

const textLines = (text) => String(text ?? "").split(/\r?\n/);

function short(value) {
  const line = String(typeof value === "string" ? value : JSON.stringify(value)).replace(/\s+/g, " ").trim();
  return line.length > LONGEST ? `${line.slice(0, LONGEST)}...` : line;
}

/** Without colours and other control characters, which could garble the terminal that shows the log. */
const clean = (line) => line.replace(/\x1b\[[0-?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g, "").replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/g, "");
