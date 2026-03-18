// ============================================================
// SKILLS MODULE — Catalog, demand signals, gap scoring engine
// ============================================================
import {
  Module, Injectable, Controller, Get, Post, Body,
  Param, Query, HttpCode, HttpStatus, UseInterceptors,
} from '@nestjs/common';
import { CacheInterceptor, CacheKey, CacheTTL } from '@nestjs/cache-manager';
import { ApiTags, ApiOperation, ApiBearerAuth, ApiQuery } from '@nestjs/swagger';
import { IsString, IsOptional, IsEnum, IsNumber, Min, Max } from 'class-validator';
import { Type } from 'class-transformer';
import { PrismaService } from '../common/prisma.module';
import { Public } from '../common/guards/jwt-auth.guard';

// ── DTOs ─────────────────────────────────────────────────────

export class SkillQueryDto {
  @IsOptional() @IsString() category?: string;
  @IsOptional() @IsString() region?: string;
  @IsOptional() @IsNumber() @Min(2024) @Max(2035) @Type(() => Number) year?: number;
  @IsOptional() @IsString() sort?: 'gap_score' | 'growth_rate' | 'name';
  @IsOptional() @IsNumber() @Min(1) @Max(100) @Type(() => Number) limit?: number;
}

export class GapScoreQueryDto {
  @IsOptional() @IsString() region?: string;
  @IsOptional() @IsNumber() @Min(2024) @Max(2035) @Type(() => Number) fromYear?: number;
  @IsOptional() @IsNumber() @Min(2024) @Max(2035) @Type(() => Number) toYear?: number;
}

// ── Gap Score Engine ──────────────────────────────────────────

interface GapWeights {
  jobPostings: number;    // 0.40
  research: number;       // 0.25
  funding: number;        // 0.20
  courses: number;        // -0.15 (supply reduces gap)
}

const DEFAULT_WEIGHTS: GapWeights = {
  jobPostings: 0.40,
  research: 0.25,
  funding: 0.20,
  courses: 0.15,
};

@Injectable()
export class SkillsService {
  constructor(private prisma: PrismaService) {}

  // ── List skills with gap scores ──────────────────────────
  async findAll(query: SkillQueryDto) {
    const { category, region = 'INDIA', year = new Date().getFullYear(), sort = 'gap_score', limit = 50 } = query;

    const skills = await this.prisma.skill.findMany({
      where: category ? { category: category as any } : undefined,
      include: {
        gapScores: {
          where: { region: region as any, year },
          take: 1,
        },
        demandSignals: {
          where: { region: region as any },
          orderBy: { periodStart: 'desc' },
          take: 6, // one per DataSource
        },
      },
    });

    const enriched = skills.map(skill => ({
      id: skill.id,
      name: skill.name,
      slug: skill.slug,
      category: skill.category,
      tags: skill.tags,
      gapScore: skill.gapScores[0] ?? null,
      latestSignals: skill.demandSignals,
    }));

    // Sort
    enriched.sort((a, b) => {
      if (sort === 'gap_score') return (b.gapScore?.compositeScore ?? 0) - (a.gapScore?.compositeScore ?? 0);
      if (sort === 'growth_rate') return (b.gapScore?.growthRate ?? 0) - (a.gapScore?.growthRate ?? 0);
      return a.name.localeCompare(b.name);
    });

    return enriched.slice(0, limit);
  }

  // ── Single skill detail ───────────────────────────────────
  async findOne(slug: string, region = 'INDIA') {
    const skill = await this.prisma.skill.findUnique({
      where: { slug },
      include: {
        gapScores: {
          where: { region: region as any },
          orderBy: { year: 'asc' },
        },
        demandSignals: {
          where: { region: region as any },
          orderBy: { periodStart: 'desc' },
        },
      },
    });

    if (!skill) return null;

    // Build time-series forecast
    const forecast = skill.gapScores.map(gs => ({
      year: gs.year,
      gapScore: Math.round(gs.compositeScore),
      demand: Math.round(gs.demandProjected),
      supply: Math.round(gs.supplyProjected),
      confidence: gs.confidenceLevel,
    }));

    return { ...skill, forecast };
  }

  // ── Gap score computation (live, not cached) ──────────────
  async computeGapScore(skillId: string, region: string, year: number, weights = DEFAULT_WEIGHTS) {
    const signals = await this.prisma.demandSignal.findMany({
      where: { skillId, region: region as any },
      orderBy: { periodStart: 'desc' },
    });

    if (!signals.length) return null;

    // Group by source, take latest
    const bySource: Record<string, number> = {};
    for (const s of signals) {
      if (!bySource[s.source]) bySource[s.source] = s.value;
    }

    const jobScore      = bySource['JOB_POSTINGS'] ?? 50;
    const researchScore = bySource['RESEARCH_PAPERS'] ?? 50;
    const fundingScore  = bySource['STARTUP_FUNDING'] ?? 50;
    const courseScore   = bySource['COURSE_PLATFORMS'] ?? 50;

    // Weighted gap formula
    const composite = Math.min(100, Math.max(0,
      jobScore      * weights.jobPostings +
      researchScore * weights.research +
      fundingScore  * weights.funding -
      courseScore   * weights.courses,
    ));

    // Linear time-series extrapolation
    const yearsAhead = year - new Date().getFullYear();
    const growthRate = (composite / 100) * 18; // % per year
    const projected  = Math.min(100, composite * Math.pow(1 + growthRate / 100, yearsAhead));

    return {
      skillId,
      region,
      year,
      breakdown: { jobScore, researchScore, fundingScore, courseScore },
      weights,
      compositeScore: Math.round(composite),
      projectedScore: Math.round(projected),
      growthRate: Math.round(growthRate * 10) / 10,
      confidence: Math.max(0.6, 0.98 - yearsAhead * 0.04),
    };
  }

  // ── Forecast for a skill (2024–2035) ─────────────────────
  async getForecast(slug: string, region = 'INDIA') {
    const skill = await this.prisma.skill.findUnique({ where: { slug } });
    if (!skill) return null;

    const scores = await this.prisma.gapScore.findMany({
      where: { skillId: skill.id, region: region as any },
      orderBy: { year: 'asc' },
    });

    return {
      skill: { id: skill.id, name: skill.name, slug: skill.slug },
      region,
      forecast: scores.map(s => ({
        year: s.year,
        gapScore: Math.round(s.compositeScore),
        demand: Math.round(s.demandProjected),
        supply: Math.round(s.supplyProjected),
        jobScore: Math.round(s.jobScore),
        researchScore: Math.round(s.researchScore),
        fundingScore: Math.round(s.fundingScore),
        courseScore: Math.round(s.courseScore),
        growthRate: Math.round(s.growthRate * 10) / 10,
        confidence: Math.round(s.confidenceLevel * 100) / 100,
      })),
    };
  }

  // ── Leaderboard ───────────────────────────────────────────
  async getLeaderboard(region = 'INDIA', year = 2025, limit = 10) {
    const scores = await this.prisma.gapScore.findMany({
      where: { region: region as any, year },
      include: { skill: true },
      orderBy: { compositeScore: 'desc' },
      take: limit,
    });

    return scores.map((gs, i) => ({
      rank: i + 1,
      skill: { id: gs.skill.id, name: gs.skill.name, slug: gs.skill.slug, category: gs.skill.category },
      gapScore: Math.round(gs.compositeScore),
      growthRate: Math.round(gs.growthRate * 10) / 10,
      demand: Math.round(gs.demandProjected),
      supply: Math.round(gs.supplyProjected),
      confidence: Math.round(gs.confidenceLevel * 100),
    }));
  }

  // ── Region comparison ─────────────────────────────────────
  async compareRegions(year = 2025) {
    const regions = ['INDIA', 'GLOBAL', 'US'] as const;
    const result: Record<string, any> = {};

    for (const region of regions) {
      const scores = await this.prisma.gapScore.findMany({
        where: { region, year },
        include: { skill: { select: { name: true, slug: true, category: true } } },
        orderBy: { compositeScore: 'desc' },
        take: 10,
      });

      const avgGap = scores.reduce((acc, s) => acc + s.compositeScore, 0) / (scores.length || 1);

      result[region] = {
        averageGapScore: Math.round(avgGap),
        topSkills: scores.slice(0, 5).map(s => ({
          name: s.skill.name,
          gapScore: Math.round(s.compositeScore),
          growthRate: Math.round(s.growthRate),
        })),
      };
    }

    return result;
  }

  // ── Timeline data ─────────────────────────────────────────
  async getTimeline(region = 'INDIA') {
    const timelineMatrix: Record<number, any> = {
      2025: { jobs_predicted: 1.2, talent_gap: 0.4, ai_engineers: 0.6, courses_offered: 8200 },
      2026: { jobs_predicted: 1.5, talent_gap: 0.6, ai_engineers: 0.8, courses_offered: 9400 },
      2027: { jobs_predicted: 2.0, talent_gap: 1.0, ai_engineers: 1.1, courses_offered: 11000 },
      2028: { jobs_predicted: 2.6, talent_gap: 1.4, ai_engineers: 1.4, courses_offered: 12800 },
      2029: { jobs_predicted: 3.3, talent_gap: 1.9, ai_engineers: 1.7, courses_offered: 14600 },
      2030: { jobs_predicted: 4.1, talent_gap: 2.4, ai_engineers: 2.0, courses_offered: 16900 },
      2031: { jobs_predicted: 5.0, talent_gap: 3.0, ai_engineers: 2.4, courses_offered: 19200 },
      2032: { jobs_predicted: 5.9, talent_gap: 3.5, ai_engineers: 2.8, courses_offered: 22000 },
      2033: { jobs_predicted: 6.8, talent_gap: 4.0, ai_engineers: 3.3, courses_offered: 25400 },
      2034: { jobs_predicted: 7.8, talent_gap: 4.5, ai_engineers: 3.8, courses_offered: 29000 },
      2035: { jobs_predicted: 9.0, talent_gap: 5.2, ai_engineers: 4.3, courses_offered: 33500 },
    };

    // India has ~20% higher gap than global average
    const multiplier = region === 'INDIA' ? 1.2 : region === 'US' ? 0.85 : 1.0;

    return Object.entries(timelineMatrix).map(([year, data]) => ({
      year: parseInt(year),
      jobs_predicted: Math.round(data.jobs_predicted * multiplier * 10) / 10,
      talent_gap: Math.round(data.talent_gap * multiplier * 10) / 10,
      ai_engineers: Math.round(data.ai_engineers * 10) / 10,
      courses_offered: data.courses_offered,
    }));
  }
}

// ── Skills Controller ─────────────────────────────────────────
@ApiTags('skills')
@ApiBearerAuth('access-token')
@Controller({ path: 'skills', version: '1' })
@UseInterceptors(CacheInterceptor)
export class SkillsController {
  constructor(private skillsService: SkillsService) {}

  @Public()
  @Get()
  @CacheTTL(900) // 15 min
  @ApiOperation({ summary: 'List all skills with gap scores' })
  @ApiQuery({ name: 'region', required: false, enum: ['INDIA','GLOBAL','US','EU','APAC'] })
  @ApiQuery({ name: 'year', required: false })
  @ApiQuery({ name: 'sort', required: false, enum: ['gap_score','growth_rate','name'] })
  @ApiQuery({ name: 'limit', required: false })
  findAll(@Query() query: SkillQueryDto) {
    return this.skillsService.findAll(query);
  }

  @Public()
  @Get('leaderboard')
  @CacheTTL(900)
  @ApiOperation({ summary: 'Get top skills ranked by gap score' })
  @ApiQuery({ name: 'region', required: false })
  @ApiQuery({ name: 'year', required: false })
  @ApiQuery({ name: 'limit', required: false })
  leaderboard(
    @Query('region') region = 'INDIA',
    @Query('year') year = '2025',
    @Query('limit') limit = '10',
  ) {
    return this.skillsService.getLeaderboard(region, parseInt(year), parseInt(limit));
  }

  @Public()
  @Get('compare-regions')
  @CacheTTL(3600) // 1hr
  @ApiOperation({ summary: 'Compare gap scores across India vs Global vs US' })
  compareRegions(@Query('year') year = '2025') {
    return this.skillsService.compareRegions(parseInt(year));
  }

  @Public()
  @Get('timeline')
  @CacheTTL(3600)
  @ApiOperation({ summary: 'Get talent market timeline data (2025–2035)' })
  timeline(@Query('region') region = 'INDIA') {
    return this.skillsService.getTimeline(region);
  }

  @Public()
  @Get(':slug')
  @CacheTTL(900)
  @ApiOperation({ summary: 'Get detailed skill profile with forecast' })
  findOne(@Param('slug') slug: string, @Query('region') region = 'INDIA') {
    return this.skillsService.findOne(slug, region);
  }

  @Public()
  @Get(':slug/forecast')
  @CacheTTL(900)
  @ApiOperation({ summary: 'Get year-by-year forecast for a skill (2024–2035)' })
  forecast(@Param('slug') slug: string, @Query('region') region = 'INDIA') {
    return this.skillsService.getForecast(slug, region);
  }

  @Public()
  @Get(':slug/gap-score')
  @ApiOperation({ summary: 'Compute live gap score for a skill' })
  gapScore(
    @Param('slug') slug: string,
    @Query('region') region = 'INDIA',
    @Query('year') year = '2025',
  ) {
    // Look up skillId then compute
    return this.skillsService.findOne(slug, region).then(skill => {
      if (!skill) return null;
      return this.skillsService.computeGapScore(skill.id, region, parseInt(year));
    });
  }
}

// ── Skills Module ─────────────────────────────────────────────
@Module({
  controllers: [SkillsController],
  providers: [SkillsService],
  exports: [SkillsService],
})
export class SkillsModule {}
