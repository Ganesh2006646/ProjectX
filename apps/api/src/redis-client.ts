import IORedis from "ioredis";
import { config } from "./config";

export const redisConnection = new IORedis(config.redisUrl, {
  maxRetriesPerRequest: null,
});
redisConnection.on("error", (error) => console.error("Redis connection error", error.message));
