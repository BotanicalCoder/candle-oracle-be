import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { config } from './config';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  const allowedOrigins = (process.env.FRONTEND_ORIGIN ?? 'http://localhost:5173')
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean);

  app.enableCors({
    origin: allowedOrigins,
    credentials: true,
    methods: ['GET', 'POST', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'X-Admin-Key'],
  });
  app.setGlobalPrefix('api');
  const port = Number(process.env.PORT ?? config.apiPort);
  await app.listen(port, process.env.HOST ?? '0.0.0.0');
  console.log(`Candle Oracle API listening on ${port}`);
}

void bootstrap();
