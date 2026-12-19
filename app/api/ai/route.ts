import { NextRequest, NextResponse } from "next/server";
import {
  formatSnapshotForPrompt,
  getPlatformIntelligenceSnapshot,
  PLATFORM_AND_SCHEMA_CONTEXT,
  type PlatformIntelligenceSnapshot,
} from "@/lib/aiContext";
import { AI_TOOL_DEFINITIONS, executeAiTool } from "@/lib/aiTools";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const GROQ_ENDPOINT = "https://api.groq.com/openai/v1/chat/completions";
const DEFAULT_MODEL = "openai/gpt-oss-120b";

interface ChatMessageInput {
  role: "user" | "assistant";
  content: string;
}

interface ToolTrace {
  name: string;
  args: Record<string, unknown>;
  durationMs: number;
  ok: boolean;
}

interface GroqMessage {
  role: "system" | "user" | "assistant" | "tool";
  content: string | null;
  tool_calls?: Array<{
    id: string;
    type: "function";
    function: { name: string; arguments: string };
  }>;
  tool_call_id?: string;
  name?: string;
}

interface GroqApiResponse {
  choices?: Array<{
    message?: {
      role?: string;
      content?: string | null;
      tool_calls?: GroqMessage["tool_calls"];
    };
    finish_reason?: string;
  }>;
  usage?: {
    prompt_tokens?: number;
    completion_tokens?: number;
    total_tokens?: number;
  };
}

const TOOL_SCHEMA_CHARS = JSON.stringify(AI_TOOL_DEFINITIONS).length;

function estimateMessageTokens(msg: GroqMessage): number {
  const contentLen = msg.content ? msg.content.length : 0;
  const toolCallsLen = msg.tool_calls ? JSON.stringify(msg.tool_calls).length : 0;
  return Math.ceil((contentLen + toolCallsLen) / 3.2) + 8;
}

function estimateRequestTokens(messages: GroqMessage[], includeTools: boolean): number {
  let total = includeTools ? Math.ceil(TOOL_SCHEMA_CHARS / 3.2) + 40 : 0;
  for (const m of messages) {
    total += estimateMessageTokens(m);
  }
  return total;
}

function buildSystemPrompt(
  snapshot: PlatformIntelligenceSnapshot,
  pageContext: string | undefined,
  mode: "compact" | "minimal"
): string {
  return [
    "You are **Rookie Intelligence**, AI Product & Data Analyst inside Rookie-Dash (admin analytics for Rookie.AI).",
    "Rules: (1) Cite ONLY exact numbers from the snapshot or tool outputs—never guess. (2) Explain WHY using current platform mechanics (5-active-day trial started on 1st solved question; free post-trial unlocks Question Viewer/Daily Practice/Adaptive Practice/Bookmarks while locking Compete, Weak Topic Insights, Similar Qs, Custom Tests, Mock Tests & JEE Advanced behind ₹299/yr Rookie Pass; mandatory phone gate after >3 solved questions; engagement-only DAU excluding passive question_opened/views; non-solving visitor funnels & leave reasons; checkout orders vs paid; 24h dropoff guard; auth vs public.users gap; mobile/IST habits). (3) Call tools proactively for specific users, segments, chapters, date windows, cohorts, or raw tables. (4) Lead with direct insights + concise Markdown tables/bullets + 2-3 actions; link users as `[Name](/users/<userId>)`.",
    `Date: ${new Date().toISOString()}`,
    pageContext ? `Page: ${pageContext}` : "",
    mode === "compact" ? PLATFORM_AND_SCHEMA_CONTEXT : "",
    "## LIVE DB SNAPSHOT (JSON)",
    formatSnapshotForPrompt(snapshot.summary, mode),
  ]
    .filter(Boolean)
    .join("\n");
}

function fitMessagesToBudget(
  systemPrompt: string,
  historyMessages: GroqMessage[],
  toolTurnMessages: GroqMessage[],
  includeTools: boolean,
  maxTotalRequestTokens: number,
  desiredMaxCompletion: number
): { messages: GroqMessage[]; maxCompletionTokens: number } {
  const minCompletion = 512;
  const promptBudget = Math.max(1800, maxTotalRequestTokens - minCompletion);

  const sysMsg: GroqMessage = { role: "system", content: systemPrompt };
  const latestUser = historyMessages[historyMessages.length - 1];
  const priorHistory = historyMessages.slice(0, -1).map((m) => ({
    ...m,
    content:
      m.content && m.content.length > 1000
        ? m.content.slice(0, 1000) + "...(trimmed)"
        : m.content,
  }));

  // Always keep system + latest user message + current turn's tool messages
  const keptHistory: GroqMessage[] = [];
  const baseMessages: GroqMessage[] = [sysMsg, latestUser, ...toolTurnMessages];
  let currentTokens = estimateRequestTokens(baseMessages, includeTools);

  // Add prior history from newest to oldest while within budget (reserve space for completion)
  const historyBudget = Math.max(0, maxTotalRequestTokens - desiredMaxCompletion);
  for (let i = priorHistory.length - 1; i >= 0; i--) {
    const candidate = priorHistory[i];
    const cost = estimateMessageTokens(candidate);
    if (currentTokens + cost <= historyBudget) {
      keptHistory.unshift(candidate);
      currentTokens += cost;
    } else {
      break;
    }
  }

  let assembled: GroqMessage[] = [sysMsg, ...keptHistory, latestUser, ...toolTurnMessages];

  // If still over promptBudget, progressively compact tool results in toolTurnMessages
  for (const toolLimit of [1500, 600]) {
    if (estimateRequestTokens(assembled, includeTools) <= promptBudget) break;
    const compactedTools = toolTurnMessages.map((m) => {
      if (m.role === "tool" && m.content && m.content.length > toolLimit) {
        return { ...m, content: m.content.slice(0, toolLimit) + "...(truncated)" };
      }
      return m;
    });
    assembled = [sysMsg, latestUser, ...compactedTools];
  }

  const finalPromptTokens = estimateRequestTokens(assembled, includeTools);
  const headroom = Math.max(minCompletion, maxTotalRequestTokens - finalPromptTokens);
  const maxCompletionTokens = Math.min(desiredMaxCompletion, headroom);

  return { messages: assembled, maxCompletionTokens };
}

function parseGroqRetryMs(errText: string, retryAfterHeader: string | null): number | null {
  if (retryAfterHeader) {
    const secs = Number(retryAfterHeader);
    if (Number.isFinite(secs) && secs > 0) return Math.ceil(secs * 1000);
  }
  const match = errText.match(/try again in\s+([0-9.]+)\s*(ms|s|m)/i);
  if (match) {
    const val = Number(match[1]);
    const unit = match[2].toLowerCase();
    if (Number.isFinite(val) && val > 0) {
      if (unit === "ms") return Math.ceil(val);
      if (unit === "m") return Math.ceil(val * 60_000);
      return Math.ceil(val * 1000);
    }
  }
  return null;
}

function parseGroqLimit(errText: string): number | null {
  const match = errText.match(/Limit\s+(\d+),\s*Requested\s+(\d+)/i);
  if (!match) return null;
  const limit = Number(match[1]);
  return Number.isFinite(limit) && limit > 0 ? limit : null;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export async function GET(req: NextRequest) {
  try {
    const refresh = req.nextUrl.searchParams.get("refresh") === "1";
    const snapshot = await getPlatformIntelligenceSnapshot(refresh);
    return NextResponse.json({
      model: process.env.GROQ_MODEL || DEFAULT_MODEL,
      configured: Boolean(process.env.GROQ_API_KEY),
      snapshot,
    });
  } catch (err) {
    console.error("[ai GET]", err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : String(err) },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    const apiKey = process.env.GROQ_API_KEY;
    if (!apiKey) {
      return NextResponse.json(
        { error: "GROQ_API_KEY is not configured in rookie-dash/.env" },
        { status: 500 }
      );
    }

    const model = process.env.GROQ_MODEL || DEFAULT_MODEL;
    const body = (await req.json()) as {
      messages?: ChatMessageInput[];
      pageContext?: string;
      forceRefresh?: boolean;
    };

    const incomingMessages = Array.isArray(body.messages) ? body.messages : [];
    if (incomingMessages.length === 0) {
      return NextResponse.json(
        { error: "At least one message is required." },
        { status: 400 }
      );
    }

    const snapshot = await getPlatformIntelligenceSnapshot(Boolean(body.forceRefresh));

    const configuredBudget = Number(process.env.GROQ_MAX_REQUEST_TOKENS || 7400);
    const desiredMaxCompletion = Number(process.env.GROQ_MAX_COMPLETION_TOKENS || 1800);
    const toolCharCap = Number(process.env.GROQ_TOOL_CHAR_CAP || 4500);

    let activeBudget = Number.isFinite(configuredBudget) && configuredBudget > 1000 ? configuredBudget : 7400;
    let promptMode: "compact" | "minimal" = "compact";

    const historyMessages: GroqMessage[] = incomingMessages.slice(-10).map((m) => ({
      role: m.role,
      content: String(m.content ?? ""),
    }));

    const toolTurnMessages: GroqMessage[] = [];
    const toolTraces: ToolTrace[] = [];
    let finalContent = "";
    const usageTotal = { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 };

    const MAX_ROUNDS = 6;
    const startedAt = Date.now();

    for (let round = 0; round < MAX_ROUNDS; round++) {
      let includeTools = round < MAX_ROUNDS - 1;
      let data: GroqApiResponse | null = null;
      let lastErrStatus = 502;
      let lastErrText = "";

      for (let attempt = 0; attempt < 3; attempt++) {
        const systemPrompt = buildSystemPrompt(snapshot, body.pageContext, promptMode);
        const { messages: payloadMessages, maxCompletionTokens } = fitMessagesToBudget(
          systemPrompt,
          historyMessages,
          toolTurnMessages,
          includeTools,
          activeBudget,
          desiredMaxCompletion
        );

        const requestBody: Record<string, unknown> = {
          model,
          messages: payloadMessages,
          temperature: 0.25,
          max_completion_tokens: maxCompletionTokens,
        };

        if (includeTools) {
          requestBody.tools = AI_TOOL_DEFINITIONS;
          requestBody.tool_choice = "auto";
        }

        if (model.includes("gpt-oss")) {
          requestBody.reasoning_effort = process.env.GROQ_REASONING_EFFORT || "low";
        }

        const groqRes = await fetch(GROQ_ENDPOINT, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${apiKey}`,
          },
          body: JSON.stringify(requestBody),
        });

        if (groqRes.ok) {
          data = (await groqRes.json()) as GroqApiResponse;
          break;
        }

        lastErrStatus = groqRes.status;
        lastErrText = await groqRes.text();

        // 413 = single request exceeded TPM limit -> shrink payload & retry
        if (groqRes.status === 413 && attempt < 2) {
          const parsedLimit = parseGroqLimit(lastErrText);
          if (parsedLimit) {
            activeBudget = Math.max(2000, parsedLimit - 500);
          } else {
            activeBudget = Math.max(2000, Math.floor(activeBudget * 0.7));
          }
          promptMode = "minimal";
          if (attempt === 1 && round > 0) {
            // Force final synthesis without tool schemas if still too large after tool calls
            includeTools = false;
          }
          continue;
        }

        // 429 = rolling TPM window -> wait briefly if within route timeout and retry
        if (groqRes.status === 429 && attempt < 2) {
          const waitMs = parseGroqRetryMs(lastErrText, groqRes.headers.get("retry-after"));
          const elapsedMs = Date.now() - startedAt;
          if (waitMs !== null && waitMs <= 15_000 && elapsedMs + waitMs < 48_000) {
            await sleep(waitMs + 250);
            continue;
          }
        }

        break;
      }

      if (!data) {
        console.error("[ai POST] Groq error:", lastErrStatus, lastErrText);
        return NextResponse.json(
          {
            error: `Groq API error (${lastErrStatus}): ${lastErrText.slice(0, 400)}`,
          },
          { status: 502 }
        );
      }

      if (data.usage) {
        usageTotal.prompt_tokens += data.usage.prompt_tokens ?? 0;
        usageTotal.completion_tokens += data.usage.completion_tokens ?? 0;
        usageTotal.total_tokens += data.usage.total_tokens ?? 0;
      }

      const assistantMsg = data.choices?.[0]?.message;
      if (!assistantMsg) {
        return NextResponse.json(
          { error: "Empty response from Groq model." },
          { status: 502 }
        );
      }

      const toolCalls = assistantMsg.tool_calls;
      if (toolCalls && toolCalls.length > 0 && includeTools) {
        toolTurnMessages.push({
          role: "assistant",
          content: assistantMsg.content ?? null,
          tool_calls: toolCalls,
        });

        const perToolCap = Math.max(
          1200,
          Math.floor(toolCharCap / Math.max(1, toolCalls.length))
        );

        const toolResults = await Promise.all(
          toolCalls.map(async (tc) => {
            const started = Date.now();
            let parsedArgs: Record<string, unknown> = {};
            try {
              parsedArgs = tc.function.arguments
                ? (JSON.parse(tc.function.arguments) as Record<string, unknown>)
                : {};
            } catch {
              parsedArgs = {};
            }

            const result = await executeAiTool(tc.function.name, parsedArgs);
            const durationMs = Date.now() - started;
            const ok =
              typeof result === "object" &&
              result !== null &&
              !("error" in (result as Record<string, unknown>));

            toolTraces.push({
              name: tc.function.name,
              args: parsedArgs,
              durationMs,
              ok,
            });

            let serialized = JSON.stringify(result);
            if (serialized.length > perToolCap) {
              serialized = serialized.slice(0, perToolCap) + "...(truncated)";
            }

            return {
              role: "tool" as const,
              tool_call_id: tc.id,
              name: tc.function.name,
              content: serialized,
            };
          })
        );

        toolTurnMessages.push(...toolResults);
        continue;
      }

      finalContent = assistantMsg.content ?? "";
      break;
    }

    return NextResponse.json({
      reply: finalContent,
      model,
      toolTraces,
      usage: usageTotal,
      snapshotGeneratedAt: snapshot.generatedAt,
    });
  } catch (err) {
    console.error("[ai POST]", err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : String(err) },
      { status: 500 }
    );
  }
}
