import swaggerJsdoc from "swagger-jsdoc";

const options: swaggerJsdoc.Options = {
    definition: {
        openapi: "3.0.0",
        info: {
            title: "Crypto Watch API",
            version: "1.0.0",
            description: "API documentation for Crypto Watch",
        },
        servers: [
            {
                url: "/api",
                description: "API server",
            },
        ],

        // Reusable schemas must be inside definition
        components: {
            schemas: {
                MarketSession: {
                    type: "object",
                    properties: {
                        id: {
                            type: "string",
                            format: "uuid",
                        },
                        mode: {
                            type: "string",
                            enum: ["MANUAL", "SCHEDULED"],
                        },
                        status: {
                            type: "string",
                            example: "RUNNING",
                        },
                        startedAt: {
                            type: "string",
                            format: "date-time",
                        },
                        scheduledStopAt: {
                            type: "string",
                            format: "date-time",
                        },
                    },
                },

                ApiError: {
                    type: "object",
                    properties: {
                        message: {
                            type: "string",
                            example: "A collection session is already running",
                        },
                    },
                },

                AiStatus: {
                    type: "object",
                    properties: {
                        configured: {
                            type: "boolean",
                            example: true,
                        },
                        provider: {
                            type: "string",
                            example: "gemini",
                        },
                        model: {
                            type: "string",
                            example: "gemini-2.5-flash",
                        },
                        trackedSymbols: {
                            type: "array",
                            items: {
                                type: "string",
                            },
                            example: ["BTCUSDT", "ETHUSDT"],
                        },
                    },
                },

                AiChatRequest: {
                    type: "object",
                    required: ["messages"],
                    properties: {
                        messages: {
                            type: "array",
                            items: {
                                type: "object",
                                required: ["role", "content"],
                                properties: {
                                    role: {
                                        type: "string",
                                        enum: ["user", "assistant"],
                                    },
                                    content: {
                                        type: "string",
                                        example: "Summarize the last 1h trend for BTCUSDT",
                                    },
                                },
                            },
                        },
                        context: {
                            type: "object",
                            properties: {
                                symbol: {
                                    type: "string",
                                    example: "BTCUSDT",
                                },
                                interval: {
                                    type: "string",
                                    enum: ["1m", "5m", "15m", "1h"],
                                    example: "1m",
                                },
                            },
                        },
                    },
                },
            },
        },
    },

    apis: ["./src/modules/**/*.ts"],
};

export const swaggerSpec = swaggerJsdoc(options);