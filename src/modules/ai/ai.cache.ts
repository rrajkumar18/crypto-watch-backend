import { env } from "../../config/env";
import { CachedResponseHit } from "./ai.types";

interface StaticCacheEntry {
    category: string;
    phrases: readonly string[];
    response: () => string;
}

function getTrackedSymbolsLabel(): string {
    return env.binanceSymbols.map((s) => s.toUpperCase()).join(", ");
}

/**
 * Normalizes user text for deterministic cache matching:
 * lowercase, trim, remove punctuation, and collapse repeated whitespace.
 */
export function normalizeCacheKey(input: string): string {
    return input
        .toLowerCase()
        .replace(/['’]/g, "")
        .replace(/[^a-z0-9\s]/g, " ")
        .replace(/\s+/g, " ")
        .trim();
}

const STATIC_CACHE_ENTRIES: readonly StaticCacheEntry[] = [
    {
        category: "greeting",
        phrases: [
            "hi",
            "hello",
            "hey",
            "hey there",
            "hi there",
            "hello there",
            "hii",
            "hiii",
            "heyy",
            "yo",
            "good morning",
            "good afternoon",
            "good evening",
            "gm",
        ],
        response: () =>
            `Hello! Welcome to **Crypto Watch AI**. This platform provides insights related to cryptocurrency markets only (${getTrackedSymbolsLabel()}). Ask me about live prices, historical OHLC candles, or collector status.`,
    },
    {
        category: "small_talk_wellbeing",
        phrases: [
            "how are you",
            "how are u",
            "how r u",
            "hows it going",
            "how is it going",
            "whats up",
            "what is up",
            "sup",
        ],
        response: () =>
            `I'm doing great and ready to analyze market data! This platform provides insights related to crypto only—feel free to ask about **${getTrackedSymbolsLabel()}** trends, candlesticks, or live prices.`,
    },
    {
        category: "small_talk_ack",
        phrases: [
            "im fine",
            "i am fine",
            "fine",
            "im good",
            "i am good",
            "doing good",
            "doing fine",
            "doing well",
            "all good",
            "good",
        ],
        response: () =>
            `Glad to hear that! Whenever you're ready, ask me about **${getTrackedSymbolsLabel()}** price action, 1m/5m/15m/1h candles, or the market collector status.`,
    },
    {
        category: "acknowledgment",
        phrases: ["ok", "okay", "k", "kk", "got it", "understood", "cool", "nice", "great", "alright"],
        response: () =>
            "Got it! Let me know if you'd like me to check live crypto prices, summarize recent candlestick trends, or inspect the collector status.",
    },
    {
        category: "gratitude",
        phrases: ["thanks", "thank you", "thank u", "thx", "ty", "appreciate it", "much appreciated"],
        response: () =>
            "You're welcome! Let me know anytime you want to inspect live prices, historical candles, or market collection sessions.",
    },
    {
        category: "farewell",
        phrases: ["bye", "goodbye", "see ya", "see you", "cya", "take care"],
        response: () =>
            "Goodbye! Come back anytime for real-time cryptocurrency market insights.",
    },
    {
        category: "platform_capabilities",
        phrases: [
            "help",
            "what can you do",
            "who are you",
            "what is this",
            "what is this platform",
            "what is crypto watch",
            "what do you do",
            "what symbols do you support",
            "which symbols are supported",
            "which coins do you track",
            "what coins do you support",
        ],
        response: () =>
            [
                "I'm **Crypto Watch AI**. This platform provides insights related to **cryptocurrency markets only**, backed by live Binance trade streams and PostgreSQL candle history.",
                "",
                "**What I can help you with:**",
                `- **Live Prices**: Check latest streamed trade prices for **${getTrackedSymbolsLabel()}**.`,
                "- **Historical Candlesticks**: Summarize OHLC trends, high/low range, and volatility over `1m`, `5m`, `15m`, or `1h` intervals.",
                "- **Collector Control**: Check whether the Binance collector is `RUNNING` or `IDLE`, or start/stop manual collection on request.",
            ].join("\n"),
    },
];

// Build an O(1) lookup index once at module load.
const PHRASE_CACHE_INDEX = new Map<string, StaticCacheEntry>();
for (const entry of STATIC_CACHE_ENTRIES) {
    for (const phrase of entry.phrases) {
        PHRASE_CACHE_INDEX.set(normalizeCacheKey(phrase), entry);
    }
}

/**
 * Checks whether the user's message matches a generic/cached response so it can be
 * answered instantaneously without consuming Gemini API quota.
 */
export function matchCachedResponse(userMessage: string): CachedResponseHit {
    const normalized = normalizeCacheKey(userMessage);
    if (!normalized) {
        return { matched: false };
    }

    const entry = PHRASE_CACHE_INDEX.get(normalized);
    if (!entry) {
        return { matched: false };
    }

    return {
        matched: true,
        category: entry.category,
        response: entry.response(),
    };
}
