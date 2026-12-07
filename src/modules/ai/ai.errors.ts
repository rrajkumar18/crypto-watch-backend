import { ApiError } from "@google/genai";

export type AiErrorCode =
    | "RATE_LIMITED"
    | "HIGH_TRAFFIC"
    | "AUTH_ERROR"
    | "MODEL_NOT_FOUND"
    | "NETWORK_ERROR"
    | "AI_ERROR";

export interface FormattedAiError {
    code: AiErrorCode;
    status?: number | undefined;
    userMessage: string;
}

function extractStatusCode(error: unknown): number | undefined {
    if (error instanceof ApiError && typeof error.status === "number") {
        return error.status;
    }
    if (error && typeof error === "object" && "status" in error) {
        const status = (error as { status?: unknown }).status;
        if (typeof status === "number") {
            return status;
        }
    }
    return undefined;
}

/**
 * Translates raw Gemini SDK / network errors into concise, user-safe messages
 * so the frontend always displays a clear explanation instead of a blank response.
 */
export function formatAiError(error: unknown): FormattedAiError {
    const status = extractStatusCode(error);
    const rawMessage = error instanceof Error ? error.message : String(error ?? "");
    const lower = rawMessage.toLowerCase();

    if (
        status === 429 ||
        lower.includes("resource_exhausted") ||
        lower.includes("quota") ||
        lower.includes("rate limit") ||
        lower.includes("too many requests")
    ) {
        return {
            code: "RATE_LIMITED",
            status,
            userMessage:
                "AI usage limit has been reached right now. Please try again in a little while or check your Gemini API quota.",
        };
    }

    if (
        status === 503 ||
        status === 502 ||
        status === 504 ||
        lower.includes("unavailable") ||
        lower.includes("overloaded") ||
        lower.includes("high demand") ||
        lower.includes("high traffic")
    ) {
        return {
            code: "HIGH_TRAFFIC",
            status,
            userMessage:
                "Gemini is currently experiencing high traffic. Please retry your message in a few moments.",
        };
    }

    if (
        status === 401 ||
        status === 403 ||
        lower.includes("api_key_invalid") ||
        lower.includes("api key not valid") ||
        lower.includes("permission_denied")
    ) {
        return {
            code: "AUTH_ERROR",
            status,
            userMessage:
                "AI service authentication failed on the server. Please verify the Gemini API key configuration.",
        };
    }

    if (status === 404 || lower.includes("not_found")) {
        return {
            code: "MODEL_NOT_FOUND",
            status,
            userMessage:
                "The configured Gemini model could not be found. Please verify GEMINI_MODEL on the server.",
        };
    }

    if (
        lower.includes("fetch failed") ||
        lower.includes("econnreset") ||
        lower.includes("etimedout") ||
        lower.includes("eai_again") ||
        lower.includes("network")
    ) {
        return {
            code: "NETWORK_ERROR",
            status,
            userMessage:
                "Unable to reach the AI service right now due to a network issue. Please try again shortly.",
        };
    }

    return {
        code: "AI_ERROR",
        status,
        userMessage:
            "Sorry, the AI assistant could not process your request right now. Please try again in a moment.",
    };
}
