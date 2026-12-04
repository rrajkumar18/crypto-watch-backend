import { FunctionDeclaration, Type } from "@google/genai";
import { env } from "../../config/env";
import { TradeRepository } from "../../db/repositories/trade.repository";
import { MarketSessionService } from "../market/market-session.service";
import { SseService } from "../sse/sse.service";
import { CandleInterval } from "./ai.types";

export interface AiToolDependencies {
    trades: TradeRepository;
    sessions: MarketSessionService;
    sse: SseService;
}

const VALID_INTERVALS: readonly CandleInterval[] = ["1m", "5m", "15m", "1h"];
const MAX_CANDLE_LIMIT = 200;
const RETURNED_RECENT_CANDLES = 30;

export const AI_TOOL_DECLARATIONS: FunctionDeclaration[] = [
    {
        name: "get_historical_candles",
        description:
            "Fetch historical OHLC candlestick data and summary price statistics from PostgreSQL for a given cryptocurrency symbol and time interval.",
        parameters: {
            type: Type.OBJECT,
            properties: {
                symbol: {
                    type: Type.STRING,
                    description:
                        "Trading pair symbol in uppercase (for example BTCUSDT, ETHUSDT, SOLUSDT).",
                },
                interval: {
                    type: Type.STRING,
                    enum: ["1m", "5m", "15m", "1h"],
                    description: "Candlestick bucket interval. Defaults to 1m.",
                },
                limit: {
                    type: Type.INTEGER,
                    description:
                        "Number of historical candles to inspect (1 to 200). Defaults to 60.",
                },
            },
            required: ["symbol"],
        },
    },
    {
        name: "get_live_prices",
        description:
            "Get the latest cached real-time trade prices and configured tracked symbols from the live SSE stream.",
        parameters: {
            type: Type.OBJECT,
            properties: {
                symbol: {
                    type: Type.STRING,
                    description:
                        "Optional trading pair symbol (e.g., BTCUSDT) to filter the live price snapshot.",
                },
            },
        },
    },
    {
        name: "get_collector_status",
        description:
            "Get the current Binance market data collector status (RUNNING or IDLE), active or last session metadata, remaining duration, and scheduler configuration.",
        parameters: {
            type: Type.OBJECT,
            properties: {},
        },
    },
    {
        name: "start_market_collection",
        description:
            "Manually start a Binance market data collection session. Only call this when the user explicitly asks to start market data collection.",
        parameters: {
            type: Type.OBJECT,
            properties: {},
        },
    },
    {
        name: "stop_market_collection",
        description:
            "Stop the currently running market data collection session. Only call this when the user explicitly asks to stop market data collection.",
        parameters: {
            type: Type.OBJECT,
            properties: {},
        },
    },
];

function summarizeCandles(
    candles: Array<{
        time: string;
        open: number;
        high: number;
        low: number;
        close: number;
    }>
) {
    if (candles.length === 0) {
        return null;
    }

    const first = candles[0]!;
    const latest = candles[candles.length - 1]!;

    let periodHigh = -Infinity;
    let periodLow = Infinity;

    for (const candle of candles) {
        if (candle.high > periodHigh) periodHigh = candle.high;
        if (candle.low < periodLow) periodLow = candle.low;
    }

    const priceChange = latest.close - first.open;
    const percentChange = first.open !== 0 ? (priceChange / first.open) * 100 : 0;
    const rangePercent = periodLow !== 0 ? ((periodHigh - periodLow) / periodLow) * 100 : 0;

    return {
        candleCount: candles.length,
        startTime: first.time,
        endTime: latest.time,
        firstOpen: first.open,
        latestClose: latest.close,
        periodHigh,
        periodLow,
        priceChange: Number(priceChange.toFixed(8)),
        percentChange: Number(percentChange.toFixed(4)),
        rangePercent: Number(rangePercent.toFixed(4)),
    };
}

export async function executeAiTool(
    name: string,
    args: Record<string, unknown>,
    deps: AiToolDependencies
): Promise<Record<string, unknown>> {
    switch (name) {
        case "get_historical_candles": {
            const rawSymbol = String(args.symbol ?? "").trim().toUpperCase();
            if (!/^[A-Z0-9]+$/.test(rawSymbol)) {
                return { error: "Invalid or missing symbol. Expected alphanumeric symbol like BTCUSDT." };
            }

            const rawInterval = String(args.interval ?? "1m") as CandleInterval;
            const interval: CandleInterval = VALID_INTERVALS.includes(rawInterval)
                ? rawInterval
                : "1m";

            const parsedLimit = Number(args.limit ?? 60);
            const limit = Number.isInteger(parsedLimit)
                ? Math.min(Math.max(parsedLimit, 1), MAX_CANDLE_LIMIT)
                : 60;

            const rows = await deps.trades.findHistoricalCandles(rawSymbol, interval, limit);
            const candles = rows.map((row) => ({
                time: new Date(row.time as string).toISOString(),
                open: Number(row.open),
                high: Number(row.high),
                low: Number(row.low),
                close: Number(row.close),
            }));

            return {
                symbol: rawSymbol,
                interval,
                summary: summarizeCandles(candles),
                recentCandles: candles.slice(-RETURNED_RECENT_CANDLES),
            };
        }

        case "get_live_prices": {
            const filterSymbol =
                typeof args.symbol === "string" && args.symbol.trim()
                    ? args.symbol.trim().toUpperCase()
                    : undefined;

            const allPrices = deps.sse.getLatestPrices();
            const prices = filterSymbol
                ? allPrices.filter((item) => item.symbol.toUpperCase() === filterSymbol)
                : allPrices;

            return {
                configuredSymbols: env.binanceSymbols.map((s) => s.toUpperCase()),
                connectedClients: deps.sse.getClientCount(),
                prices,
            };
        }

        case "get_collector_status": {
            const status = await deps.sessions.getStatus();
            return {
                ...status,
                scheduleConfig: {
                    timezone: env.timezone,
                    operatingHours: `${env.jobStartHour}:00 - ${env.jobEndHour}:00`,
                    automaticCollectionMinutes: env.automaticCollectionMinutes,
                    automaticPauseMinutes: env.automaticPauseMinutes,
                    manualCollectionSeconds: env.manualCollectionSeconds,
                },
            };
        }

        case "start_market_collection": {
            try {
                const session = await deps.sessions.startManual();
                return {
                    started: true,
                    message: "Manual market collection started.",
                    session,
                };
            } catch (error) {
                return {
                    started: false,
                    message: error instanceof Error ? error.message : "Unable to start market collection.",
                };
            }
        }

        case "stop_market_collection": {
            const session = await deps.sessions.stopCurrent("MANUAL_STOP");
            if (!session) {
                return {
                    stopped: false,
                    message: "No active collection session is currently running.",
                };
            }
            return {
                stopped: true,
                message: "Market collection stopped.",
                session,
            };
        }

        default:
            return { error: `Unknown tool: ${name}` };
    }
}
