import { NextRequest, NextResponse } from "next/server";
import {
  getPlatformIntelligenceSnapshot,
  PLATFORM_AND_SCHEMA_CONTEXT,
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

    const systemPrompt = [
      "You are **Rookie Intelligence**, the embedded AI Product & Data Analyst inside Rookie-Dash (the internal admin analytics & operations console for Rookie.AI).",
      "Your job is to give the founder/team razor-sharp, data-backed answers about what is happening on Rookie.AI, how students are using each feature, why metrics or retention or conversions behave the way they do, and what concrete actions to take.",
      "",
      "## Analytical Rules",
      "1. **Strict Grounding**: Cite ONLY exact numbers from the Live Database Snapshot below or from your read-only database tool calls. Never guess or fabricate counts, user IDs, or percentages.",
      "2. **Causal Reasoning ('Why')**: Connect observed numbers to actual platform mechanics (e.g., 3/day solution limit in Question Viewer vs ungated Adaptive Practice & Bookmarks; Razorpay `orders` created vs paid; 24h drop-off guard; onboarding gap between `auth.users` and `public.users`; late-night mobile study habits; Compete matchmaking drop-offs).",
      "3. **Use Tools Proactively**: When asked about specific users, segments, chapters, date anomalies, hourly patterns, class/exam cohorts, or raw table rows, call the appropriate tool (`get_user_deep_dive`, `list_segment_users`, `analyze_chapters_and_subjects`, `analyze_time_window`, `compute_behavioral_cohort`, `query_table_read_only`) before answering.",
      "4. **Actionable & Structured Output**: Lead with the direct answer / executive insight, back it up with crisp Markdown tables or bullet metrics, explain the 'why', and close with 2-3 specific next steps or experiments. When mentioning a specific user UUID, link to `[Name](/users/<userId>)` so the admin can click straight into their profile.",
      "5. **Current Date/Time**: " + new Date().toISOString(),
      body.pageContext ? `6. **Admin's Current Page Context**: ${body.pageContext}` : "",
      "",
      PLATFORM_AND_SCHEMA_CONTEXT,
      "",
      "## LIVE FULL-DATABASE TELEMETRY SNAPSHOT (JSON)",
      "```json",
      JSON.stringify(snapshot.summary),
      "```",
    ]
      .filter(Boolean)
      .join("\n");

    const conversation: GroqMessage[] = [
      { role: "system", content: systemPrompt },
      ...incomingMessages.slice(-16).map((m) => ({
        role: m.role,
        content: String(m.content ?? ""),
      })),
    ];

    const toolTraces: ToolTrace[] = [];
    let finalContent = "";
    const usageTotal = { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 };

    const MAX_ROUNDS = 6;
    for (let round = 0; round < MAX_ROUNDS; round++) {
      const groqRes = await fetch(GROQ_ENDPOINT, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify({
          model,
          messages: conversation,
          tools: AI_TOOL_DEFINITIONS,
          tool_choice: round === MAX_ROUNDS - 1 ? "none" : "auto",
          temperature: 0.25,
          max_completion_tokens: 4096,
        }),
      });

      if (!groqRes.ok) {
        const errText = await groqRes.text();
        console.error("[ai POST] Groq error:", groqRes.status, errText);
        return NextResponse.json(
          {
            error: `Groq API error (${groqRes.status}): ${errText.slice(0, 400)}`,
          },
          { status: 502 }
        );
      }

      const data = (await groqRes.json()) as {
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
      };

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
      if (toolCalls && toolCalls.length > 0 && round < MAX_ROUNDS - 1) {
        conversation.push({
          role: "assistant",
          content: assistantMsg.content ?? null,
          tool_calls: toolCalls,
        });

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

            // Keep tool response size reasonable for context window
            let serialized = JSON.stringify(result);
            if (serialized.length > 24_000) {
              serialized = serialized.slice(0, 24_000) + "...(truncated)";
            }

            return {
              role: "tool" as const,
              tool_call_id: tc.id,
              name: tc.function.name,
              content: serialized,
            };
          })
        );

        conversation.push(...toolResults);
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
