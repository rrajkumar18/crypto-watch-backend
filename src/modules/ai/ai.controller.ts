import { NextFunction, Request, Response } from "express";
import { formatAiError } from "./ai.errors";
import { AiService } from "./ai.service";
import { CandleInterval, ChatCompletionMeta, ChatContext, ChatMessage, ChatRequestBody } from "./ai.types";

const VALID_INTERVALS: readonly CandleInterval[] = ["1m", "5m", "15m", "1h"];
const MAX_MESSAGES = 30;
const MAX_MESSAGE_LENGTH = 4000;

interface RateLimitEntry {
    count: number;
    resetAt: number;
}

/**
 * Simple in-memory fixed-window rate limiter to protect Gemini API quota on public endpoints.
 */
export function createRateLimiter(maxRequests = 20, windowMs = 60_000) {
    const store = new Map<string, RateLimitEntry>();

    // Periodically prune expired entries so the map does not grow unbounded.
    const cleanup = setInterval(() => {
        const now = Date.now();
        for (const [key, entry] of store.entries()) {
            if (entry.resetAt <= now) {
                store.delete(key);
            }
        }
    }, windowMs);
    cleanup.unref();

    return (req: Request, res: Response, next: NextFunction): void => {
        const forwarded = req.headers["x-forwarded-for"];
        const ip =(typeof forwarded === "string" ? forwarded.split(",")[0]?.trim() : undefined) || req.ip || "unknown";

        const now = Date.now();
        const existing = store.get(ip);

        if (!existing || existing.resetAt <= now) {
            store.set(ip, { count: 1, resetAt: now + windowMs });
            res.setHeader("X-RateLimit-Limit", String(maxRequests));
            res.setHeader("X-RateLimit-Remaining", String(maxRequests - 1));
            next();
            return;
        }

        if (existing.count >= maxRequests) {
            const retryAfterSeconds = Math.max(1, Math.ceil((existing.resetAt - now) / 1000));
            res.setHeader("Retry-After", String(retryAfterSeconds));
            res.setHeader("X-RateLimit-Limit", String(maxRequests));
            res.setHeader("X-RateLimit-Remaining", "0");
            res.status(429).json({
                message: `Too many AI requests. Please retry in ${retryAfterSeconds}s.`,
            });
            return;
        }

        existing.count += 1;
        res.setHeader("X-RateLimit-Limit", String(maxRequests));
        res.setHeader("X-RateLimit-Remaining", String(maxRequests - existing.count));
        next();
    };
}

function writeSseEvent(res: Response, event: string, data: unknown): void {
    if (res.writableEnded) return;
    res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
}

function parseChatBody(rawBody: unknown): {messages?: ChatMessage[]; context?: ChatContext; error?: string;} {
    if (!rawBody || typeof rawBody !== "object") {
        return { error: "Request body must be a JSON object" };
    }

    const body = rawBody as Partial<ChatRequestBody>;

    if (!Array.isArray(body.messages) || body.messages.length === 0) {
        return { error: "messages must be a non-empty array" };
    }

    if (body.messages.length > MAX_MESSAGES) {
        return { error: `messages cannot exceed ${MAX_MESSAGES} turns` };
    }

    const sanitizedMessages: ChatMessage[] = [];
    for (const item of body.messages) {
        if (!item || typeof item !== "object") {
            return { error: "Each message must be an object with role and content" };
        }
        if (item.role !== "user" && item.role !== "assistant") {
            return { error: "Message role must be 'user' or 'assistant'" };
        }
        if (typeof item.content !== "string" || !item.content.trim()) {
            return { error: "Each message must have non-empty string content" };
        }
        if (item.content.length > MAX_MESSAGE_LENGTH) {
            return { error: `Message content cannot exceed ${MAX_MESSAGE_LENGTH} characters` };
        }
        sanitizedMessages.push({
            role: item.role,
            content: item.content.trim(),
        });
    }

    const lastMessage = sanitizedMessages[sanitizedMessages.length - 1];
    if (!lastMessage || lastMessage.role !== "user") {
        return { error: "The last message must have role 'user'" };
    }

    let context: ChatContext | undefined;
    if (body.context !== undefined) {
        if (!body.context || typeof body.context !== "object") {
            return { error: "context must be an object" };
        }

        const nextContext: ChatContext = {};
        if (body.context.symbol !== undefined) {
            const sym = String(body.context.symbol).trim().toUpperCase();
            if (!/^[A-Z0-9]+$/.test(sym)) {
                return { error: "context.symbol must be alphanumeric (e.g. BTCUSDT)" };
            }
            nextContext.symbol = sym;
        }
        if (body.context.interval !== undefined) {
            if (!VALID_INTERVALS.includes(body.context.interval)) {
                return { error: "context.interval must be one of: 1m, 5m, 15m, 1h" };
            }
            nextContext.interval = body.context.interval;
        }
        context = nextContext;
    }

    return {
        messages: sanitizedMessages,
        ...(context ? { context } : {})
    };
}

export function createAiController(aiService: AiService) {
    return {
        getStatus(_req: Request, res: Response): void {
            res.status(200).json(aiService.getStatus());
        },

        async chat(req: Request, res: Response): Promise<void> {
            if (!aiService.isConfigured()) {
                res.status(503).json({
                    message: "AI assistant is not configured. Missing GEMINI_API_KEY on server.",
                });
                return;
            }

            const parsed = parseChatBody(req.body);
            if (parsed.error || !parsed.messages) {
                res.status(400).json({ message: parsed.error ?? "Invalid request body" });
                return;
            }

            req.setTimeout(0);
            res.setTimeout(0);
            res.status(200);
            res.set({
                "Content-Type": "text/event-stream; charset=utf-8",
                "Cache-Control": "no-cache, no-transform",
                Connection: "keep-alive",
                "X-Accel-Buffering": "no",
            });
            res.flushHeaders();

            const abortController = new AbortController();
            // Express fires req "aborted" or res "close" when client disconnects before stream finishes.
            res.on("close", () => {
                if (!res.writableEnded) {
                    abortController.abort();
                }
            });

            let completionMeta: ChatCompletionMeta = {};
            let hasStreamedText = false;

            try {
                await aiService.streamChat(
                    parsed.messages,
                    parsed.context,
                    {
                        onDelta: (text) => {
                            if (text) {
                                hasStreamedText = true;
                            }
                            writeSseEvent(res, "delta", { text });
                        },
                        onToolCall: (name, args) => writeSseEvent(res, "tool_call", { name, args }),
                        onToolResult: (name) => writeSseEvent(res, "tool_result", { name }),
                        onComplete: (meta) => {
                            completionMeta = meta;
                        },
                    },
                    abortController.signal
                );

                if (!abortController.signal.aborted) {
                    writeSseEvent(res, "done", {
                        finishedAt: new Date().toISOString(),
                        cached: Boolean(completionMeta.cached),
                        blocked: Boolean(completionMeta.blocked),
                        failed: false,
                    });
                }
            } catch (error) {
                if (!abortController.signal.aborted) {
                    console.error("[AI] Chat stream error:", error);
                    const formatted = formatAiError(error);
                    const fallbackText = hasStreamedText
                        ? `\n\n${formatted.userMessage}`
                        : formatted.userMessage;

                    // Emit delta + done in addition to error so UIs listening only to delta never show a blank screen.
                    writeSseEvent(res, "delta", { text: fallbackText });
                    writeSseEvent(res, "error", {
                        code: formatted.code,
                        message: formatted.userMessage,
                    });
                    writeSseEvent(res, "done", {
                        finishedAt: new Date().toISOString(),
                        cached: false,
                        blocked: false,
                        failed: true,
                        errorCode: formatted.code,
                    });
                }
            } finally {
                if (!res.writableEnded) {
                    res.end();
                }
            }
        },
    };
}
