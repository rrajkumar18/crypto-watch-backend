import "dotenv/config";
import readline from "node:readline/promises";
import { stdin as input, stdout as output } from "node:process";
import { env } from "./src/config/env";
import { MarketSessionRepository } from "./src/db/repositories/market-session.repository";
import { TradeRepository } from "./src/db/repositories/trade.repository";
import { formatAiError } from "./src/modules/ai/ai.errors";
import { AiService } from "./src/modules/ai/ai.service";
import { AiToolDependencies } from "./src/modules/ai/ai.tools";
import { CandleInterval, ChatCompletionMeta, ChatContext, ChatMessage } from "./src/modules/ai/ai.types";
import { BinanceService } from "./src/modules/binance/binance.service";
import { MarketSessionService } from "./src/modules/market/market-session.service";
import { SseService } from "./src/modules/sse/sse.service";
import { RabbitMQService } from "./src/rabbit-mq/rabbitmq.service";

interface CliOptions {
    useMock: boolean;
    symbol: string;
    interval: CandleInterval;
    prompt: string | undefined;
}

/**
 * # Single-shot prompt with custom UI chart context flags
 * npx tsx run.ts --mock --symbol=ETHUSDT --interval=15m "Summarize recent ETHUSDT trend"
 * npx tsx run.ts "What is the collector status?"
 */


function parseCliArgs(argv: string[]): CliOptions {
    let useMock = false;
    let symbol = env.binanceSymbols[0]?.toUpperCase() || "BTCUSDT";
    let interval: CandleInterval = "1m";
    const promptParts: string[] = [];

    for (const arg of argv) {
        if (arg === "--mock") {
            useMock = true;
        } else if (arg.startsWith("--symbol=")) {
            symbol = arg.slice("--symbol=".length).trim().toUpperCase();
        } else if (arg.startsWith("--interval=")) {
            const val = arg.slice("--interval=".length).trim() as CandleInterval;
            if (val === "1m" || val === "5m" || val === "15m" || val === "1h") {
                interval = val;
            }
        } else {
            promptParts.push(arg);
        }
    }

    const prompt = promptParts.length > 0 ? promptParts.join(" ").trim() : undefined;
    return { useMock, symbol, interval, prompt };
}

function createMockDependencies(): AiToolDependencies {
    const sse = new SseService();
    const now = Date.now();

    sse.publishTrades([
        {
            eventId: "mock-BTCUSDT-1",
            source: "binance",
            eventType: "trade",
            symbol: "BTCUSDT",
            price: "91420.50",
            quantity: "0.025",
            tradeId: 1001,
            eventTime: new Date(now),
            receivedAt: new Date(now),
            buyerIsMaker: false,
        },
        {
            eventId: "mock-ETHUSDT-1",
            source: "binance",
            eventType: "trade",
            symbol: "ETHUSDT",
            price: "3325.10",
            quantity: "0.5",
            tradeId: 1002,
            eventTime: new Date(now),
            receivedAt: new Date(now),
            buyerIsMaker: true,
        },
    ]);

    const mockTrades = {
        async findHistoricalCandles(symbol: string, _interval: CandleInterval, limit: number) {
            const basePrice = symbol === "ETHUSDT" ? 3300 : symbol === "SOLUSDT" ? 210 : 91000;
            const count = Math.min(limit, 10);
            return Array.from({ length: count }, (_, idx) => {
                const open = basePrice + idx * 35;
                const close = open + (idx % 2 === 0 ? 45 : -20);
                return {
                    time: new Date(now - (count - idx) * 60_000).toISOString(),
                    open: open.toFixed(2),
                    high: (Math.max(open, close) + 25).toFixed(2),
                    low: (Math.min(open, close) - 18).toFixed(2),
                    close: close.toFixed(2),
                };
            });
        },
    } as unknown as TradeRepository;

    const mockSessions = {
        async getStatus() {
            return {
                collectorStatus: "IDLE",
                lastSession: {
                    id: "mock-session-001",
                    mode: "MANUAL",
                    status: "STOPPED",
                    stopReason: "DURATION_COMPLETED",
                },
            };
        },
        async startManual() {
            throw new Error("Mock mode: startManual is disabled in --mock mode.");
        },
        async stopCurrent() {
            return null;
        },
    } as unknown as MarketSessionService;

    return {
        trades: mockTrades,
        sessions: mockSessions,
        sse,
    };
}

function createLiveDbDependencies(): AiToolDependencies {
    const rabbitMQ = new RabbitMQService();
    const binance = new BinanceService(rabbitMQ);
    const sse = new SseService();
    const sessionRepo = new MarketSessionRepository();
    const sessions = new MarketSessionService(binance, sessionRepo, sse);
    const trades = new TradeRepository();

    return { trades, sessions, sse };
}

async function runSingleTurn(
    ai: AiService,
    messages: ChatMessage[],
    context: ChatContext
): Promise<string> {
    let fullText = "";
    let meta: ChatCompletionMeta = {};

    console.log("\nAssistant:");
    await ai.streamChat(messages, context, {
        onToolCall: (name, args) => {
            console.log(`\n[tool_call] ${name}(${JSON.stringify(args)})`);
        },
        onToolResult: (name) => {
            console.log(`[tool_result] ${name} completed\n`);
        },
        onDelta: (chunk) => {
            fullText += chunk;
            process.stdout.write(chunk);
        },
        onComplete: (completionMeta) => {
            meta = completionMeta;
        },
    });

    console.log(`\n\n[done] cached=${Boolean(meta.cached)} blocked=${Boolean(meta.blocked)}${meta.guardrailReason ? ` reason=${meta.guardrailReason}` : ""}`);
    return fullText;
}

async function main() {
    const options = parseCliArgs(process.argv.slice(2));
    const deps = options.useMock ? createMockDependencies() : createLiveDbDependencies();
    const ai = new AiService(deps);

    const context: ChatContext = {
        symbol: options.symbol,
        interval: options.interval,
    };

    console.log("========================================");
    console.log(" Crypto Watch AI Test Runner");
    console.log(` Mode          : ${options.useMock ? "MOCK DATA (--mock)" : "LIVE POSTGRES DB"}`);
    console.log(` Gemini Ready  : ${ai.isConfigured() ? `YES (${env.geminiModel})` : "NO (set GEMINI_API_KEY in .env)"}`);
    console.log(` Chart Context : ${context.symbol} @ ${context.interval}`);
    console.log("========================================");

    // Single-shot mode when prompt is passed via CLI arguments.
    if (options.prompt) {
        await runSingleTurn(ai, [{ role: "user", content: options.prompt }], context);
        process.exit(0);
    }

    // Interactive multi-turn conversation mode.
    console.log("Type a message and press Enter. Type 'exit' or 'quit' to stop.\n");
    const rl = readline.createInterface({ input, output });
    const history: ChatMessage[] = [];

    try {
        while (true) {
            const line = (await rl.question("You: ")).trim();
            if (!line) continue;
            if (line.toLowerCase() === "exit" || line.toLowerCase() === "quit") {
                break;
            }

            history.push({ role: "user", content: line });
            try {
                const reply = await runSingleTurn(ai, history, context);
                history.push({ role: "assistant", content: reply });
                console.log("");
            } catch (error) {
                // Remove failed user turn so conversation history stays valid.
                history.pop();
                const formatted = formatAiError(error);
                console.error(`\n[error:${formatted.code}]`, formatted.userMessage, "\n");
            }
        }
    } finally {
        rl.close();
    }

    process.exit(0);
}

main().catch((error) => {
    console.error("Runner failed:", error);
    process.exit(1);
});
