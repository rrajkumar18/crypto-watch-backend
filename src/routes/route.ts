import { createMarketModuleRouter } from "../modules/market/market.routes";
import { createAiModuleRouter } from "../modules/ai/ai.routes";
import { SseService } from "../modules/sse/sse.service";
import { MarketSessionService } from "../modules/market/market-session.service";
import { AiService } from "../modules/ai/ai.service";

export function createMarketRouter(sse: SseService, sessions:MarketSessionService) {
    return createMarketModuleRouter(sse, sessions);
}

export function createAiRouter(aiService: AiService) {
    return createAiModuleRouter(aiService);
}