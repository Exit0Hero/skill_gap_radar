import { NestFactory } from '@nestjs/core';
import { ValidationPipe, VersioningType } from '@nestjs/common';
import { SwaggerModule, DocumentBuilder } from '@nestjs/swagger';
import { ConfigService } from '@nestjs/config';
import helmet from 'helmet';
import * as compression from 'compression';
import { AppModule } from './app.module';
import { HttpExceptionFilter } from './common/filters/http-exception.filter';

async function bootstrap() {
  const app = await NestFactory.create(AppModule, {
    logger: ['error', 'warn', 'log'],
  });

  const config = app.get(ConfigService);
  const port = config.get<number>('PORT', 3001);

  // ── Security ─────────────────────────────────────────────
  app.use(helmet());
  app.use(compression());

  app.enableCors({
    origin: config.get<string>('CORS_ORIGIN', 'http://localhost:3000'),
    credentials: true,
  });

  // ── API versioning ────────────────────────────────────────
  app.enableVersioning({ type: VersioningType.URI });
  app.setGlobalPrefix('api');

  // ── Global pipes & filters ────────────────────────────────
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,       // strip unknown fields
      forbidNonWhitelisted: true,
      transform: true,       // auto-transform payloads to DTO types
      transformOptions: { enableImplicitConversion: true },
    }),
  );
  app.useGlobalFilters(new HttpExceptionFilter());

  // ── Swagger docs ──────────────────────────────────────────
  const swaggerConfig = new DocumentBuilder()
    .setTitle('SkillGap Radar AI — API')
    .setDescription(
      'Backend API for the SkillGap Radar platform. ' +
      'Provides skill demand intelligence, gap scoring, AI insights, and user management.',
    )
    .setVersion('1.0')
    .addBearerAuth(
      { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' },
      'access-token',
    )
    .addTag('auth',         'Authentication & token management')
    .addTag('users',        'User profiles & skill management')
    .addTag('skills',       'Skill catalog & demand signals')
    .addTag('gap-scores',   'Gap score computation & forecasts')
    .addTag('insights',     'AI-generated market insights')
    .addTag('pipeline',     'Data ingestion & processing pipeline')
    .build();

  const document = SwaggerModule.createDocument(app, swaggerConfig);
  SwaggerModule.setup('api/docs', app, document, {
    swaggerOptions: { persistAuthorization: true },
  });

  await app.listen(port);
  console.log(`\n🚀 SkillGap Radar API running on: http://localhost:${port}`);
  console.log(`📚 Swagger docs:                  http://localhost:${port}/api/docs\n`);
}

bootstrap();
