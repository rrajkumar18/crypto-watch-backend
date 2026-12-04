export type ChatRole = "user" | "assistant";

export type CandleInterval = "1m" | "5m" | "15m" | "1h";

export interface ChatMessage {
    role: ChatRole;
    content: string;
}

export interface ChatContext {
    symbol?: string | undefined;
    interval?: CandleInterval | undefined;
}

export interface ChatRequestBody {
    messages: ChatMessage[];
    context?: ChatContext | undefined;
}

export interface ChatCompletionMeta {
    cached?: boolean | undefined;
    blocked?: boolean | undefined;
    guardrailReason?: string | undefined;
}

export interface StreamChatCallbacks {
    onDelta: (text: string) => void;
    onToolCall?: ((name: string, args: Record<string, unknown>) => void) | undefined;
    onToolResult?: ((name: string) => void) | undefined;
    onComplete?: ((meta: ChatCompletionMeta) => void) | undefined;
}

export interface GuardrailDecision {
    allowed: boolean;
    reason?: "PROMPT_INJECTION" | "OFF_TOPIC" | undefined;
    refusalMessage?: string | undefined;
}

export interface CachedResponseHit {
    matched: boolean;
    category?: string | undefined;
    response?: string | undefined;
}
