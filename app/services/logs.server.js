/**
 * Server-side logging to a local file (root `logs`)
 * Writes model + token usage for each LLM call.
 */
import fs from "node:fs/promises";
import path from "node:path";

function getLogsFilePath() {
    // In Remix/React Router server runtime, cwd should be the app root.
    return path.join(process.cwd(), "logs");
}

export async function appendModelUsageLog({
    conversationId,
    model,
    usage,
    meta,
}) {
    const ts = new Date().toISOString();
    const payload = {
        ts,
        conversationId,
        model,
        usage: usage || null,
        meta: meta || null,
    };

    // One JSON line per event for easy parsing (jq, etc.)
    const line = JSON.stringify(payload) + "\n";
    await fs.appendFile(getLogsFilePath(), line, "utf8");
}

