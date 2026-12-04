import { Router } from "express";
import { createAiController, createRateLimiter } from "./ai.controller";
import { AiService } from "./ai.service";

export function createAiModuleRouter(aiService: AiService) {
    const router = Router();
    const controller = createAiController(aiService);
    const chatRateLimiter = createRateLimiter(20, 60_000);

    /**
     * @swagger
     * /ai/status:
     *   get:
     *     summary: Get AI assistant status
     *     description: Returns whether Gemini is configured, the active model name, and tracked symbols.
     *     tags:
     *       - AI Assistant
     *     responses:
     *       200:
     *         description: AI assistant configuration status
     *         content:
     *           application/json:
     *             schema:
     *               $ref: '#/components/schemas/AiStatus'
     */
    router.get("/status", controller.getStatus);

    /**
     * @swagger
     * /ai/chat:
     *   post:
     *     summary: Stream a Gemini AI assistant response (SSE)
     *     description: >
     *       Streams an AI assistant response using Server-Sent Events (`text/event-stream`).
     *       Gemini automatically invokes backend tools for live prices, historical OHLC candles,
     *       and market collector status when needed.
     *     tags:
     *       - AI Assistant
     *     requestBody:
     *       required: true
     *       content:
     *         application/json:
     *           schema:
     *             $ref: '#/components/schemas/AiChatRequest'
     *     responses:
     *       200:
     *         description: Server-Sent Events stream (`delta`, `tool_call`, `tool_result`, `done`, `error`)
     *         content:
     *           text/event-stream:
     *             schema:
     *               type: string
     *       400:
     *         description: Invalid chat payload
     *         content:
     *           application/json:
     *             schema:
     *               $ref: '#/components/schemas/ApiError'
     *       429:
     *         description: Rate limit exceeded
     *         content:
     *           application/json:
     *             schema:
     *               $ref: '#/components/schemas/ApiError'
     *       503:
     *         description: Gemini API key not configured
     *         content:
     *           application/json:
     *             schema:
     *               $ref: '#/components/schemas/ApiError'
     */
    router.post("/chat", chatRateLimiter, (req, res) => {
        void controller.chat(req, res);
    });

    return router;
}
