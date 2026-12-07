import { Content, FunctionCall, GoogleGenAI, Part } from "@google/genai";
import { env } from "../../config/env";
import { matchCachedResponse } from "./ai.cache";
import { checkSecurityGuardrails, checkTopicGuardrails } from "./ai.guardrails";
import { buildAiSystemInstruction } from "./ai.instructions";
import { AI_TOOL_DECLARATIONS, AiToolDependencies, executeAiTool } from "./ai.tools";
import { ChatContext, ChatMessage, StreamChatCallbacks } from "./ai.types";

const MAX_TOOL_ROUNDS = 5;
const MAX_OUTPUT_TOKENS = 800;

export class AiService {
    private readonly client: GoogleGenAI | undefined;

    constructor(private readonly deps: AiToolDependencies) {
        if (env.geminiApiKey) {
            this.client = new GoogleGenAI({ apiKey: env.geminiApiKey });
        } else {
            console.warn("[AI] GEMINI_API_KEY is not set; /api/ai endpoints will return 503 until configured.");
        }
    }

    isConfigured(): boolean {
        return Boolean(this.client);
    }

    getStatus() {
        return {
            configured: this.isConfigured(),
            provider: "gemini",
            model: env.geminiModel,
            trackedSymbols: env.binanceSymbols.map((symbol) => symbol.toUpperCase()),
        };
    }

    async streamChat(messages: ChatMessage[], context: ChatContext | undefined, callbacks: StreamChatCallbacks, abortSignal?: AbortSignal): Promise<void> {
        const lastMessage = messages[messages.length - 1];
        if (!lastMessage || lastMessage.role !== "user") {
            throw new Error("The final message in the conversation must be from the user.");
        }

        // 1. Security guardrail: block prompt injection / system prompt extraction early.
        const securityCheck = checkSecurityGuardrails(lastMessage.content);
        if (!securityCheck.allowed && securityCheck.refusalMessage) {
            callbacks.onDelta(securityCheck.refusalMessage);
            callbacks.onComplete?.({
                blocked: true,
                guardrailReason: securityCheck.reason,
            });
            return;
        }

        // 2. Response cache: reply instantaneously to generic greetings & platform questions.
        const cachedHit = matchCachedResponse(lastMessage.content);
        if (cachedHit.matched && cachedHit.response) {
            callbacks.onDelta(cachedHit.response);
            callbacks.onComplete?.({ cached: true, blocked: false });
            return;
        }

        // 3. Topic guardrail: reject clearly off-topic requests before invoking Gemini.
        const topicCheck = checkTopicGuardrails(messages);
        if (!topicCheck.allowed && topicCheck.refusalMessage) {
            callbacks.onDelta(topicCheck.refusalMessage);
            callbacks.onComplete?.({
                blocked: true,
                guardrailReason: topicCheck.reason,
            });
            return;
        }

        if (!this.client) {
            throw new Error("Gemini AI is not configured. Set GEMINI_API_KEY in the environment.");
        }

        const history: Content[] = messages.slice(0, -1).map((msg) => ({
            role: msg.role === "assistant" ? "model" : "user",
            parts: [{ text: msg.content }],
        }));

        const chat = this.client.chats.create({
            model: env.geminiModel,
            history,
            config: {
                systemInstruction: buildAiSystemInstruction(context),
                tools: [{ functionDeclarations: AI_TOOL_DECLARATIONS }],
                temperature: 0.3,
                maxOutputTokens: MAX_OUTPUT_TOKENS,
                ...(abortSignal ? { abortSignal } : {}),
            },
        });
        console.log("chat",chat);

        let pendingInput: string | Part[] = lastMessage.content;

        for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
            if (abortSignal?.aborted) {
                return;
            }

            const stream = await chat.sendMessageStream({
                message: pendingInput,
            });

            const requestedCalls: FunctionCall[] = [];

            for await (const chunk of stream) {
                if (abortSignal?.aborted) {
                    return;
                }

                if (chunk.text) {
                    callbacks.onDelta(chunk.text);
                }

                if (chunk.functionCalls && chunk.functionCalls.length > 0) {
                    requestedCalls.push(...chunk.functionCalls);
                }
            }

            if (requestedCalls.length === 0) {
                callbacks.onComplete?.({ cached: false, blocked: false });
                return;
            }

            const functionResponseParts: Part[] = [];

            for (const call of requestedCalls) {
                if (abortSignal?.aborted) {
                    return;
                }

                const toolName = call.name ?? "unknown_tool";
                const toolArgs = (call.args ?? {}) as Record<string, unknown>;

                callbacks.onToolCall?.(toolName, toolArgs);
                const result = await executeAiTool(toolName, toolArgs, this.deps);
                callbacks.onToolResult?.(toolName);

                functionResponseParts.push({
                    functionResponse: {
                        name: toolName,
                        response: result,
                        ...(call.id ? { id: call.id } : {}),
                    },
                });
            }

            pendingInput = functionResponseParts;
        }

        callbacks.onDelta("\n\n_Reached maximum tool execution rounds for this turn._");
        callbacks.onComplete?.({ cached: false, blocked: false });
    }
}
