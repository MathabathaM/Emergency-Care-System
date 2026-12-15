import "reflect-metadata";
import { ValidationPipe } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { DocumentBuilder, SwaggerModule } from "@nestjs/swagger";
import { AppModule } from "./app.module";

async function bootstrap() {
  const app = await NestFactory.create(AppModule, { bufferLogs: true });
  const requests = new Map<string, { count: number; window: number }>();
  const authRequests = new Map<string, { count: number; window: number }>();
  app.use((req: any, res: any, next: () => void) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("X-Frame-Options", "DENY");
    res.setHeader("Referrer-Policy", "no-referrer");
    res.setHeader(
      "Permissions-Policy",
      "camera=(), microphone=(), geolocation=(self)",
    );
    const key = req.ip ?? "unknown",
      now = Date.now(),
      entry = requests.get(key);
    if (req.path?.startsWith("/api/auth/")) {
      const authEntry = authRequests.get(key);
      if (!authEntry || now - authEntry.window > 60000) authRequests.set(key, { count: 1, window: now });
      else if (++authEntry.count > 10) {
        res.status(429).json({ statusCode: 429, error: "Too Many Requests", message: "Too many sign-in attempts; retry in one minute" });
        return;
      }
    }
    if (!entry || now - entry.window > 60000) {
      requests.set(key, { count: 1, window: now });
      next();
      return;
    }
    entry.count++;
    if (entry.count > 120) {
      res.status(429).json({
        statusCode: 429,
        error: "Too Many Requests",
        message: "Please retry shortly",
      });
      return;
    }
    next();
  });
  app.setGlobalPrefix("api");
  const allowedOrigins = new Set(
    (process.env.WEB_ORIGIN ?? "http://localhost:3000,http://localhost:3001")
      .split(",")
      .map((origin) => origin.trim())
      .filter(Boolean),
  );
  app.enableCors({
    origin: (origin, callback) =>
      !origin || allowedOrigins.has(origin)
        ? callback(null, true)
        : callback(new Error("Origin is not allowed by CORS"), false),
  });
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      transform: true,
      forbidNonWhitelisted: true,
    }),
  );
  const swagger = new DocumentBuilder()
    .setTitle("Emergency Care Platform API")
    .setDescription("Operational API for the emergency coordination MVP")
    .setVersion("0.1.0")
    .addBearerAuth()
    .build();
  SwaggerModule.setup("docs", app, SwaggerModule.createDocument(app, swagger));
  await app.listen(process.env.PORT ?? 4000);
}
bootstrap();
