import { Controller, Get } from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import { PrismaService } from "./prisma.service";
import { createConnection } from "node:net";

@ApiTags("health")
@Controller("health")
export class HealthController {
  constructor(private readonly prisma: PrismaService) {}
  @Get() async check() {
    let database: "ok" | "unavailable" = "ok";
    try {
      await this.prisma.$queryRaw`SELECT 1`;
    } catch {
      database = "unavailable";
    }
    const redis = process.env.REDIS_URL
      ? await new Promise<"ok" | "unavailable">((resolve) => {
          const socket = createConnection({
            host: "127.0.0.1",
            port: Number(process.env.REDIS_PORT ?? 6379),
          });
          const timeout = setTimeout(() => {
            socket.destroy();
            resolve("unavailable");
          }, 900);
          socket.once("connect", () => {
            socket.write("*1\r\n$4\r\nPING\r\n");
          });
          socket.on("data", (data) => {
            clearTimeout(timeout);
            socket.destroy();
            resolve(data.toString().includes("PONG") ? "ok" : "unavailable");
          });
          socket.once("error", () => {
            clearTimeout(timeout);
            resolve("unavailable");
          });
        })
      : "disabled";
    return {
      status: database === "ok" && redis !== "unavailable" ? "ok" : "degraded",
      database,
      redis,
      timestamp: new Date().toISOString(),
    };
  }
}
