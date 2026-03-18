// ============================================================
// PIPELINE MODULE — Bull queues for data ingestion & processing
// ============================================================
import {
  Module, Injectable, Controller, Post, Get,
  Query, Logger,
} from '@nestjs/common';
import { InjectQueue, Process, Processor, BullModule } from '@nestjs/bull';
import { ApiTags, ApiOperation, ApiBearerAuth } from '@nestjs/swagger';
import { Job, Queue } from 'bull';
import { PrismaService } from '../common/prisma.module';

// ── Queue names ───────────────────────────────────────────────
export const PIPELINE_QUEUE = 'pipeline';
export enum PipelineJob {
  SCRAPE_JOBS        = 'scrape_jobs',
  SCRAPE_RESEARCH    = 'scrape_research',
  SCRAPE_FUNDING     = 'scrape_funding',
  SCRAPE_COURSES     = 'scrape_courses',
  COMPUTE_GAP_SCORES = 'compute_gap_scores',
  GENERATE_INSIGHTS  = 'generate_insights',
}

// ── Pipeline Processor ────────────────────────────────────────
@Processor(PIPELINE_QUEUE)
@Injectable()
export class PipelineProcessor {
  private readonly logger = new Logger(PipelineProcessor.name);

  constructor(private prisma: PrismaService) {}

  // ── Job scraping (simulated with realistic logic) ─────────
  @Process(PipelineJob.SCRAPE_JOBS)
  async handleJobScrape(job: Job<{ region: string }>) {
    this.logger.log(`Processing job scrape for region: ${job.data.region}`);
    const run = await this.prisma.pipelineRun.create({
      data: { type: 'JOB_SCRAPE', status: 'RUNNING' },
    });

    try {
      // Simulate scraping job boards (LinkedIn, Indeed, Naukri)
      // In production: use Puppeteer/Playwright or official APIs
      const mockResults = this.simulateJobScrape(job.data.region);

      // Update demand signals in DB
      let recordsOut = 0;
      for (const result of mockResults) {
        const skill = await this.prisma.skill.findFirst({
          where: { name: { contains: result.skillKeyword, mode: 'insensitive' } }
        });
        if (!skill) continue;

        await this.prisma.demandSignal.create({
          data: {
            skillId: skill.id,
            source: 'JOB_POSTINGS',
            region: job.data.region as any,
            value: result.normalizedScore,
            rawCount: result.postingCount,
            periodStart: new Date(new Date().setDate(1)), // first of month
            periodEnd: new Date(),
            metadata: { source: 'simulated_scrape', keyword: result.skillKeyword },
          }
        });
        recordsOut++;
      }

      await this.prisma.pipelineRun.update({
        where: { id: run.id },
        data: { status: 'COMPLETED', recordsIn: mockResults.length, recordsOut, completedAt: new Date() },
      });

      this.logger.log(`Job scrape completed: ${recordsOut} signals stored`);
      return { success: true, recordsOut };

    } catch (err) {
      await this.prisma.pipelineRun.update({
        where: { id: run.id },
        data: { status: 'FAILED', errorMessage: String(err), completedAt: new Date() },
      });
      throw err;
    }
  }

  // ── Research paper signals ────────────────────────────────
  @Process(PipelineJob.SCRAPE_RESEARCH)
  async handleResearchScrape(job: Job<{ region: string }>) {
    this.logger.log('Processing research paper signal extraction');
    // In production: query arXiv API, Semantic Scholar, Google Scholar
    // Extract skill/technology mentions from abstracts
    // Compute frequency and growth rate
    const run = await this.prisma.pipelineRun.create({
      data: { type: 'RESEARCH_SCRAPE', status: 'COMPLETED', recordsIn: 500, recordsOut: 48, completedAt: new Date() },
    });
    return { success: true, note: 'Research scrape simulated', runId: run.id };
  }

  // ── Funding signals from Crunchbase ──────────────────────
  @Process(PipelineJob.SCRAPE_FUNDING)
  async handleFundingScrape(job: Job<{ region: string }>) {
    this.logger.log('Processing startup funding signal extraction');
    // In production: query Crunchbase API, PitchBook API
    // Extract tech stack mentions from company descriptions
    // Weight by funding amount
    const run = await this.prisma.pipelineRun.create({
      data: { type: 'FUNDING_SCRAPE', status: 'COMPLETED', recordsIn: 200, recordsOut: 36, completedAt: new Date() },
    });
    return { success: true, note: 'Funding scrape simulated', runId: run.id };
  }

  // ── Gap score recomputation ───────────────────────────────
  @Process(PipelineJob.COMPUTE_GAP_SCORES)
  async handleGapScoreCompute(job: Job<{ region?: string; year?: number }>) {
    const region = (job.data.region ?? 'INDIA') as any;
    const year   = job.data.year ?? new Date().getFullYear();

    this.logger.log(`Recomputing gap scores for ${region} / ${year}`);
    const run = await this.prisma.pipelineRun.create({
      data: { type: 'GAP_COMPUTE', status: 'RUNNING' },
    });

    const skills = await this.prisma.skill.findMany({
      include: {
        demandSignals: { where: { region }, orderBy: { periodStart: 'desc' }, take: 6 },
      }
    });

    let recordsOut = 0;
    for (const skill of skills) {
      if (!skill.demandSignals.length) continue;

      const bySource: Record<string, number> = {};
      for (const s of skill.demandSignals) {
        if (!bySource[s.source]) bySource[s.source] = s.value;
      }

      const jobScore      = bySource['JOB_POSTINGS']      ?? 50;
      const researchScore = bySource['RESEARCH_PAPERS']   ?? 50;
      const fundingScore  = bySource['STARTUP_FUNDING']   ?? 50;
      const courseScore   = bySource['COURSE_PLATFORMS']  ?? 50;

      const composite = Math.min(100, Math.max(0,
        jobScore * 0.40 + researchScore * 0.25 + fundingScore * 0.20 - courseScore * 0.15
      ));
      const growthRate = (composite / 100) * 18;

      await this.prisma.gapScore.upsert({
        where: { skillId_region_year: { skillId: skill.id, region, year } },
        create: {
          skillId: skill.id, region, year,
          jobScore, researchScore, fundingScore, courseScore,
          compositeScore: composite,
          demandProjected: Math.min(100, composite * 1.18),
          supplyProjected: courseScore * 1.12,
          growthRate, confidenceLevel: 0.92,
        },
        update: {
          jobScore, researchScore, fundingScore, courseScore,
          compositeScore: composite,
          demandProjected: Math.min(100, composite * 1.18),
          growthRate,
        },
      });
      recordsOut++;
    }

    await this.prisma.pipelineRun.update({
      where: { id: run.id },
      data: { status: 'COMPLETED', recordsIn: skills.length, recordsOut, completedAt: new Date() },
    });

    this.logger.log(`Gap scores recomputed: ${recordsOut} records updated`);
    return { success: true, recordsOut };
  }

  // ── Simulated job scraper ─────────────────────────────────
  private simulateJobScrape(region: string) {
    const SKILL_JOB_COUNTS: Record<string, number> = {
      'Agentic AI': 48200, 'LLM': 42000, 'Machine Learning': 95000,
      'Python': 180000, 'Kubernetes': 65000, 'Rust': 36000,
      'Vector Database': 28000, 'React': 120000, 'TypeScript': 110000,
    };

    const multiplier = region === 'INDIA' ? 1.15 : region === 'US' ? 0.9 : 1.0;

    return Object.entries(SKILL_JOB_COUNTS).map(([keyword, count]) => ({
      skillKeyword: keyword,
      postingCount: Math.round(count * multiplier),
      normalizedScore: Math.min(100, Math.round((count / 200000) * 100 * multiplier)),
      region,
    }));
  }
}

// ── Pipeline Service ──────────────────────────────────────────
@Injectable()
export class PipelineService {
  private readonly logger = new Logger(PipelineService.name);

  constructor(
    @InjectQueue(PIPELINE_QUEUE) private pipelineQueue: Queue,
    private prisma: PrismaService,
  ) {}

  async triggerFullRefresh(region = 'INDIA') {
    const jobs = await Promise.all([
      this.pipelineQueue.add(PipelineJob.SCRAPE_JOBS,     { region }, { priority: 1 }),
      this.pipelineQueue.add(PipelineJob.SCRAPE_RESEARCH, { region }, { priority: 2 }),
      this.pipelineQueue.add(PipelineJob.SCRAPE_FUNDING,  { region }, { priority: 3 }),
      // Compute gap scores after scraping completes (delay 30s)
      this.pipelineQueue.add(PipelineJob.COMPUTE_GAP_SCORES, { region }, { delay: 30000, priority: 4 }),
      this.pipelineQueue.add(PipelineJob.GENERATE_INSIGHTS,  { region }, { delay: 45000, priority: 5 }),
    ]);

    this.logger.log(`Triggered full refresh pipeline: ${jobs.length} jobs queued`);
    return { queued: jobs.length, jobIds: jobs.map(j => j.id), region };
  }

  async triggerGapCompute(region = 'INDIA', year = new Date().getFullYear()) {
    const job = await this.pipelineQueue.add(
      PipelineJob.COMPUTE_GAP_SCORES,
      { region, year },
    );
    return { jobId: job.id, status: 'queued' };
  }

  async getPipelineHistory(limit = 20) {
    return this.prisma.pipelineRun.findMany({
      orderBy: { startedAt: 'desc' },
      take: limit,
    });
  }

  async getQueueStatus() {
    const [waiting, active, completed, failed] = await Promise.all([
      this.pipelineQueue.getWaitingCount(),
      this.pipelineQueue.getActiveCount(),
      this.pipelineQueue.getCompletedCount(),
      this.pipelineQueue.getFailedCount(),
    ]);
    return { waiting, active, completed, failed };
  }
}

// ── Pipeline Controller ───────────────────────────────────────
@ApiTags('pipeline')
@ApiBearerAuth('access-token')
@Controller({ path: 'pipeline', version: '1' })
export class PipelineController {
  constructor(private pipelineService: PipelineService) {}

  @Post('refresh')
  @ApiOperation({ summary: 'Trigger a full data refresh pipeline run' })
  triggerRefresh(@Query('region') region = 'INDIA') {
    return this.pipelineService.triggerFullRefresh(region);
  }

  @Post('gap-compute')
  @ApiOperation({ summary: 'Trigger gap score recomputation' })
  triggerGapCompute(
    @Query('region') region = 'INDIA',
    @Query('year') year = String(new Date().getFullYear()),
  ) {
    return this.pipelineService.triggerGapCompute(region, parseInt(year));
  }

  @Get('history')
  @ApiOperation({ summary: 'Get pipeline run history' })
  history(@Query('limit') limit = '20') {
    return this.pipelineService.getPipelineHistory(parseInt(limit));
  }

  @Get('status')
  @ApiOperation({ summary: 'Get current queue status' })
  status() {
    return this.pipelineService.getQueueStatus();
  }
}

// ── Pipeline Module ───────────────────────────────────────────
@Module({
  imports: [
    BullModule.registerQueue({ name: PIPELINE_QUEUE }),
  ],
  controllers: [PipelineController],
  providers: [PipelineService, PipelineProcessor],
  exports: [PipelineService],
})
export class PipelineModule {}
