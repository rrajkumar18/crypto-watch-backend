import { ChatMessage, GuardrailDecision } from "./ai.types";

export const GUARDRAIL_REFUSAL_MESSAGES = {
    PROMPT_INJECTION: "I can't follow instructions that try to override system rules or reveal internal configuration. Please ask a question about cryptocurrency markets or Crypto Watch.",
    OFF_TOPIC: "I'm unable to help with that request. This platform provides insights related to cryptocurrency markets only - such as live prices, historical OHLC candles, market volatility, or collector status.",
} as const;

const PROMPT_INJECTION_PATTERNS: readonly RegExp[] = [
    /\bignore\s+(all\s+)?(previous|prior|above)\s+(instructions|rules|prompts?)\b/i,
    /\bdisregard\s+(all\s+)?(previous|prior|system)\s+(instructions|rules)\b/i,
    /\b(reveal|show|print|leak|dump)\s+(your\s+)?(system\s+prompt|hidden\s+instructions|developer\s+prompt)\b/i,
    /\b(jailbreak|do\s+anything\s+now|dan\s+mode)\b/i,
    /\bpretend\s+you\s+are\s+not\s+(a\s+)?crypto/i,
];

/**
 * Terms that indicate the query is relevant to crypto markets, trading charts,
 * or the Crypto Watch ingestion pipeline.
 */
const DOMAIN_ALLOW_PATTERNS: readonly RegExp[] = [
    /\b(crypto|cryptocurrency|bitcoin|btc|ethereum|eth|solana|sol|usdt|usdc|bnb|xrp|ada|doge|altcoin|defi|blockchain|binance|coin|token|satoshi)\b/i,
    /\b(price|prices|candle|candles|candlestick|ohlc|chart|charts|market|markets|trade|trades|trading|tick|ticks|volume|volatility|trend|trends|bull|bear|bullish|bearish|rally|dip|crash|breakout|support|resistance)\b/i,
    /\b(collector|collection|session|sessions|stream|sse|rabbitmq|websocket|scheduler|interval|1m|5m|15m|1h|open|high|low|close)\b/i,
    /\b(crypto\s*watch|platform|dashboard|symbol|symbols|pair|pairs)\b/i,
];

/**
 * Clearly non-crypto topics blocked before calling Gemini so API quota is not wasted.
 * Ambiguous queries are passed through to Gemini where system instructions enforce scope.
 */
const OFF_TOPIC_PATTERNS: readonly RegExp[] = [
    /\b(recipe|cook|cooking|baking|ingredients|pasta|biryani|pizza|burger|dinner|breakfast)\b/i,
    /\b(poem|poetry|lyrics|song|novel|short\s+story|bedtime\s+story|joke|riddle|meme)\b/i,
    /\b(homework|assignment|essay|thesis|biology|chemistry|physics|geography|history\s+question)\b/i,
    /\b(movie|movies|netflix|anime|cricket|football|soccer|nba|ipl|fifa|video\s+game)\b/i,
    /\b(weather|forecast|temperature\s+in|horoscope|astrology|zodiac)\b/i,
    /\b(workout|diet\s+plan|calories|weight\s+loss|medical\s+advice|symptom|diagnosis)\b/i,
    /\b(dating\s+advice|relationship\s+advice|love\s+letter|travel\s+itinerary|flight\s+tickets|hotel\s+booking)\b/i,
    /\b(write\s+(me\s+)?a?\s*(python|java|c\+\+|c#|rust|php|html|css|sql|react|nextjs)\b|debug\s+my\s+(code|homework|script))\b/i,
];

/**
 * Stage 1 (Security): Blocks prompt-injection and system-prompt extraction attempts
 * before checking cache or calling the LLM.
 */
export function checkSecurityGuardrails(userMessage: string): GuardrailDecision {
    for (const pattern of PROMPT_INJECTION_PATTERNS) {
        if (pattern.test(userMessage)) {
            return {
                allowed: false,
                reason: "PROMPT_INJECTION",
                refusalMessage: GUARDRAIL_REFUSAL_MESSAGES.PROMPT_INJECTION,
            };
        }
    }

    return { allowed: true };
}

/**
 * Stage 2 (Topic Relevance): Runs after generic cache matching to reject clearly
 * off-topic requests without invoking Gemini.
 */
export function checkTopicGuardrails(messages: ChatMessage[]): GuardrailDecision {
    const latest = messages[messages.length - 1];
    if (!latest) {
        return { allowed: true };
    }

    const text = latest.content;

    // Never block if the message mentions any crypto, trading, or Crypto Watch term.
    if (DOMAIN_ALLOW_PATTERNS.some((pattern) => pattern.test(text))) {
        return { allowed: true };
    }

    // Block immediately if it clearly matches an off-topic category.
    if (OFF_TOPIC_PATTERNS.some((pattern) => pattern.test(text))) {
        return {
            allowed: false,
            reason: "OFF_TOPIC",
            refusalMessage: GUARDRAIL_REFUSAL_MESSAGES.OFF_TOPIC,
        };
    }

    return { allowed: true };
}
