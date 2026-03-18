import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { ThrottlerModule } from '@nestjs/throttler';
import { CacheModule } from '@nestjs/cache-manager';
import { BullModule } from '@nestjs/bull';
import { AuthModule } from './auth/auth.module';
import { UsersModule } from './users/users.module';
import { SkillsModule } from './skills/skills.module';
import { InsightsModule } from './insights/insights.module';
import { PipelineModule } from './pipeline/pipeline.module';
import { PrismaModule } from './common/prisma.module';

@Module({
  imports: [
    // ── Config (env vars available everywhere) ──────────────
    ConfigModule.forRoot({
      isGlobal: true,
      envFilePath: ['.env.local', '.env'],
    }),

    // ── Rate limiting: 100 req / 60s per IP ────────────────
    ThrottlerModule.forRoot([
      { name: 'short',  ttl: 1000,  limit: 10 },
      { name: 'medium', ttl: 10000, limit: 50 },
      { name: 'long',   ttl: 60000, limit: 100 },
    ]),

    // ── Redis cache (15min TTL by default) ─────────────────
    CacheModule.registerAsync({
      isGlobal: true,
      useFactory: (config: ConfigService) => ({
        ttl: 900, // 15 minutes
        max: 500,
        store: config.get('REDIS_URL') ? 'redis' : 'memory',
        ...(config.get('REDIS_URL') && {
          socket: { host: config.get('REDIS_HOST', 'localhost'), port: config.get<number>('REDIS_PORT', 6379) },
        }),
      }),
      inject: [ConfigService],
    }),

    // ── Bull queue (background jobs) ───────────────────────
    BullModule.forRootAsync({
      useFactory: (config: ConfigService) => ({
        redis: {
          host: config.get('REDIS_HOST', 'localhost'),
          port: config.get<number>('REDIS_PORT', 6379),
        },
      }),
      inject: [ConfigService],
    }),

    // ── Feature modules ────────────────────────────────────
    PrismaModule,
    AuthModule,
    UsersModule,
    SkillsModule,
    InsightsModule,
    PipelineModule,
  ],
})
export class AppModule {}
