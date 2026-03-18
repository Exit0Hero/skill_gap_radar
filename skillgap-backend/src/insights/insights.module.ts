// ============================================================
// INSIGHTS MODULE — AI-generated insights via Claude / OpenAI
// ============================================================
import {
  Module, Injectable, Controller, Get, Post, Body,
  Query, UseInterceptors, Logger,
} from '@nestjs/common';
import { CacheInterceptor, CacheKey, CacheTTL } from '@nestjs/cache-manager';
import { ConfigService } from '@nestjs/config';
import { ApiTags, ApiOperation, ApiBearerAuth, ApiBody } from '@nestjs/swagger';
import { IsString, IsOptional, IsArray } from 'class-validator';
import Anthropic from '@anthropic-ai/sdk';
import OpenAI from 'openai';
import { PrismaService } from '../common/prisma.module';
import { Public, CurrentUser } from '../common/guards/jwt-auth.guard';

// ── DTOs ─────────────────────────────────────────────────────

export class GenerateInsightDto {
  @IsArray() @IsString({ each: true }) skills: string[];
  @IsOptional() @IsString() region?: string;
  @IsOptional() @IsString() jobRole?: string;
}

export class PersonalAnalysisDto {
  @IsArray() @IsString({ each: true }) skills: string[];
  @IsString() region: string;
  @IsString() jobRole: string;
}

// ── Insights Service ──────────────────────────────────────────
@Injectable()
export class InsightsService {
  private readonly logger = new Logger(InsightsService.name);
  private anthropic: Anthropic | null = null;
  private openai: OpenAI | null = null;
  private aiProvider: 'anthropic' | 'openai' | 'mock' = 'mock';

  constructor(
    private prisma: PrismaService,
    private config: ConfigService,
  ) {
    // Initialize AI client based on available keys
    const anthropicKey = this.config.get<string>('ANTHROPIC_API_KEY');
    const openaiKey    = this.config.get<string>('OPENAI_API_KEY');

    if (anthropicKey) {
      this.anthropic = new Anthropic({ apiKey: anthropicKey });
      this.aiProvider = 'anthropic';
      this.logger.log('AI Provider: Anthropic Claude');
    } else if (openaiKey) {
      this.openai = new OpenAI({ apiKey: openaiKey });
      this.aiProvider = 'openai';
      this.logger.log('AI Provider: OpenAI GPT-4');
    } else {
      this.logger.warn('No AI API key found — using mock insights mode');
    }
  }

  // ── Fetch stored insights ─────────────────────────────────
  async getInsights(region = 'INDIA', limit = 6) {
    const now = new Date();
    const insights = await this.prisma.aiInsight.findMany({
      where: {
        region: region as any,
        validUntil: { gt: now },
      },
      orderBy: { confidence: 'desc' },
      take: limit,
    });

    // If we have fresh insights, return them
    if (insights.length >= 3) return insights;

    // Otherwise generate fresh ones and store
    const generated = await this.generateGlobalInsights(region);
    return generated;
  }

  // ── Generate global market insights ──────────────────────
  async generateGlobalInsights(region = 'INDIA') {
    // Fetch latest gap scores for context
    const topGaps = await this.prisma.gapScore.findMany({
      where: { region: region as any, year: 2025 },
      include: { skill: true },
      orderBy: { compositeScore: 'desc' },
      take: 5,
    });

    const gapContext = topGaps.map(g =>
      `${g.skill.name}: gap score ${Math.round(g.compositeScore)}, growth rate ${Math.round(g.growthRate)}%`
    ).join('\n');

    const prompt = `You are an AI labor market analyst specializing in technology skill gaps.

Based on this skill gap data for ${region}:
${gapContext}

Generate exactly 6 strategic AI insights about the technology skill market. Each insight should be data-driven, specific, and actionable.

Respond ONLY with a JSON array of exactly this structure:
[
  {
    "title": "Short impactful headline under 12 words",
    "body": "2-3 sentence explanation with specific numbers or projections",
    "category": "DEMAND_SURGE|SUPPLY_DEFICIT|EMERGING_SKILL|DECLINING_SKILL|FUNDING_SIGNAL|RESEARCH_SIGNAL",
    "stat": "Key statistic e.g. 2M or 312% or $48B",
    "statLabel": "3-4 word label for the stat",
    "confidence": 0.85
  }
]`;

    try {
      let rawJson: string;

      if (this.aiProvider === 'anthropic' && this.anthropic) {
        const msg = await this.anthropic.messages.create({
          model: 'claude-opus-4-5',
          max_tokens: 1500,
          messages: [{ role: 'user', content: prompt }],
        });
        rawJson = msg.content[0].type === 'text' ? msg.content[0].text : '';

      } else if (this.aiProvider === 'openai' && this.openai) {
        const completion = await this.openai.chat.completions.create({
          model: 'gpt-4-turbo',
          messages: [{ role: 'user', content: prompt }],
          response_format: { type: 'json_object' },
          max_tokens: 1500,
        });
        rawJson = completion.choices[0].message.content ?? '[]';

      } else {
        // Mock fallback — always works without API keys
        return this.getMockInsights(region);
      }

      // Parse and store
      const clean = rawJson.replace(/```json|```/g, '').trim();
      const parsed = JSON.parse(clean);
      const insightsArray = Array.isArray(parsed) ? parsed : parsed.insights ?? [];

      const stored = await Promise.all(insightsArray.map((insight: any) =>
        this.prisma.aiInsight.create({
          data: {
            title: insight.title,
            body: insight.body,
            category: insight.category ?? 'DEMAND_SURGE',
            region: region as any,
            stat: insight.stat,
            statLabel: insight.statLabel,
            confidence: insight.confidence ?? 0.85,
            sources: ['AI Analysis', 'Gap Score Engine', 'Market Data'],
            validUntil: new Date(Date.now() + 24 * 60 * 60 * 1000), // 24h
          }
        })
      ));
      return stored;

    } catch (err) {
      this.logger.error('AI insight generation failed:', err);
      return this.getMockInsights(region);
    }
  }

  // ── Personal skill analysis with AI ──────────────────────
  async analyzePersonalSkills(dto: PersonalAnalysisDto, userId?: string) {
    const { skills, region, jobRole } = dto;

    // Look up gap scores for provided skills
    const skillRecords = await this.prisma.skill.findMany({
      where: { name: { in: skills } },
      include: {
        gapScores: {
          where: { region: region as any, year: 2025 },
          take: 1,
        }
      }
    });

    // Compute weighted personal gap score
    const GAP_WEIGHTS = { JOB_POSTINGS: 0.40, RESEARCH_PAPERS: 0.25, STARTUP_FUNDING: 0.20, COURSE_PLATFORMS: 0.15 };

    const knownScores = skillRecords
      .filter(s => s.gapScores.length > 0)
      .map(s => s.gapScores[0].compositeScore);

    const avgGapScore = knownScores.length
      ? Math.round(knownScores.reduce((a, b) => a + b, 0) / knownScores.length)
      : 65;

    // Generate AI-powered personalized recommendations
    const prompt = `You are a career strategist specializing in tech skill futures.

User profile:
- Current skills: ${skills.join(', ')}
- Job role: ${jobRole}
- Region: ${region}
- Current gap score: ${avgGapScore}/100

The gap score represents how large the skill demand-supply gap is (higher = more urgent to upskill).

Generate exactly 3 personalized skill recommendations. Respond ONLY with this JSON:
{
  "recommendations": [
    {
      "skill": "Specific skill name",
      "priority": "CRITICAL|HIGH|MEDIUM",
      "why": "1-2 sentences explaining why this skill matters for this specific user",
      "growthRate": "e.g. 284%",
      "tags": ["tag1", "tag2", "tag3"],
      "timeToLearn": "e.g. 3-4 months",
      "salaryImpact": "e.g. +$45k"
    }
  ],
  "summary": "1-2 sentence overall assessment of this user's skill position",
  "urgency": "LOW|MEDIUM|HIGH|CRITICAL"
}`;

    try {
      let rawJson: string;

      if (this.aiProvider === 'anthropic' && this.anthropic) {
        const msg = await this.anthropic.messages.create({
          model: 'claude-opus-4-5',
          max_tokens: 1000,
          messages: [{ role: 'user', content: prompt }],
        });
        rawJson = msg.content[0].type === 'text' ? msg.content[0].text : '';

      } else if (this.aiProvider === 'openai' && this.openai) {
        const completion = await this.openai.chat.completions.create({
          model: 'gpt-4-turbo',
          messages: [{ role: 'user', content: prompt }],
          response_format: { type: 'json_object' },
          max_tokens: 1000,
        });
        rawJson = completion.choices[0].message.content ?? '{}';

      } else {
        return this.getMockPersonalAnalysis(skills, jobRole, avgGapScore);
      }

      const clean = rawJson.replace(/```json|```/g, '').trim();
      const parsed = JSON.parse(clean);

      // Save analysis to DB if user is authenticated
      if (userId) {
        await this.prisma.skillAnalysis.create({
          data: {
            userId,
            region: region as any,
            jobRole: jobRole as any,
            overallGapScore: avgGapScore,
            scoreBreakdown: { knownSkills: skills, avgGapScore },
            insights: parsed.recommendations?.map((r: any) => r.why) ?? [],
          }
        });
      }

      return {
        gapScore: avgGapScore,
        scoreLabel: avgGapScore > 75 ? 'Critical' : avgGapScore > 50 ? 'Elevated' : 'Moderate',
        ...parsed,
        matchedSkills: skillRecords.map(s => ({
          name: s.name,
          gapScore: s.gapScores[0]?.compositeScore ?? null,
          growthRate: s.gapScores[0]?.growthRate ?? null,
        })),
      };

    } catch (err) {
      this.logger.error('Personal analysis failed:', err);
      return this.getMockPersonalAnalysis(skills, jobRole, avgGapScore);
    }
  }

  // ── Mock data fallback (no API key needed) ────────────────
  private getMockInsights(region: string) {
    return [
      { title: `${region} faces a critical AI talent deficit`, body: 'At current enrollment rates, the region will produce only 15% of the AI engineers needed by 2030. Demand is accelerating faster than any upskilling program can match.', category: 'SUPPLY_DEFICIT', stat: '85%', statLabel: 'deficit rate', confidence: 0.97, region, sources: [] },
      { title: 'Agentic AI development demand up 312% YoY', body: 'Multi-agent AI systems are the fastest-growing skill category. Job postings requiring AutoGen, CrewAI, or LangGraph skills tripled in 12 months. Only 4% of learners are targeting this.', category: 'DEMAND_SURGE', stat: '312%', statLabel: 'demand growth', confidence: 0.96, region, sources: [] },
      { title: '$48B VC funding flows into AI infrastructure', body: 'Venture capital intelligence signals massive future demand for LLM infrastructure engineers and vector DB specialists — both currently in critical short supply globally.', category: 'FUNDING_SIGNAL', stat: '$48B', statLabel: 'AI investment', confidence: 0.94, region, sources: [] },
      { title: 'Traditional software roles declining 18% by 2027', body: 'CRUD-heavy backend development and manual QA are being automated at accelerating rates. Transition to AI-augmented engineering is becoming urgent for most developers.', category: 'DECLINING_SKILL', stat: '18%', statLabel: 'role decline', confidence: 0.89, region, sources: [] },
      { title: 'Quantum × AI convergence window opens in 2028', body: 'Cross-disciplinary quantum-ML skills will command a 4× salary premium from 2028 onward. Only 12,000 professionals globally have both skill sets — a once-in-a-generation opportunity.', category: 'EMERGING_SKILL', stat: '4×', statLabel: 'salary premium', confidence: 0.82, region, sources: [] },
      { title: 'Research cites vector DB as foundational infrastructure', body: '73% of production AI applications now use vector databases as core infrastructure. The RAG pattern has become the dominant architecture for enterprise AI — demand growing 198% YoY.', category: 'RESEARCH_SIGNAL', stat: '198%', statLabel: 'RAG growth', confidence: 0.91, region, sources: [] },
    ];
  }

  private getMockPersonalAnalysis(skills: string[], jobRole: string, gapScore: number) {
    const recMap: Record<string, any[]> = {
      SOFTWARE_ENG: [
        { skill: 'LLM Application Development', priority: 'CRITICAL', why: `Your backend skills make LLM integration the highest-ROI move. 88% of new SWE roles require this by 2026.`, growthRate: '284%', tags: ['LangChain','OpenAI API','RAG'], timeToLearn: '2-3 months', salaryImpact: '+$55k' },
        { skill: 'Agentic AI Systems', priority: 'HIGH', why: 'Multi-agent orchestration is the next paradigm for complex automation. Engineers who build autonomous AI workflows command 2.5× salary.', growthRate: '312%', tags: ['AutoGen','CrewAI','Tool Use'], timeToLearn: '3-4 months', salaryImpact: '+$70k' },
        { skill: 'Rust for AI Infra', priority: 'MEDIUM', why: 'Performance-critical AI serving is moving to Rust. 10× demand growth expected as inference at scale becomes the core engineering problem.', growthRate: '162%', tags: ['Systems','WASM','Performance'], timeToLearn: '4-6 months', salaryImpact: '+$40k' },
      ],
    };
    const recos = recMap[jobRole] ?? recMap['SOFTWARE_ENG'];
    return {
      gapScore,
      scoreLabel: gapScore > 75 ? 'Critical' : gapScore > 50 ? 'Elevated' : 'Moderate',
      recommendations: recos,
      summary: `Your current skill profile shows a gap score of ${gapScore}/100. Strategic upskilling in AI-native development patterns will significantly improve your market position.`,
      urgency: gapScore > 75 ? 'CRITICAL' : gapScore > 50 ? 'HIGH' : 'MEDIUM',
      matchedSkills: skills.map(s => ({ name: s, gapScore: null, growthRate: null })),
    };
  }
}

// ── Insights Controller ───────────────────────────────────────
@ApiTags('insights')
@ApiBearerAuth('access-token')
@Controller({ path: 'insights', version: '1' })
@UseInterceptors(CacheInterceptor)
export class InsightsController {
  constructor(private insightsService: InsightsService) {}

  @Public()
  @Get()
  @CacheTTL(900)
  @ApiOperation({ summary: 'Get AI-generated market insights' })
  getInsights(
    @Query('region') region = 'INDIA',
    @Query('limit') limit = '6',
  ) {
    return this.insightsService.getInsights(region, parseInt(limit));
  }

  @Public()
  @Post('analyze')
  @ApiOperation({ summary: 'Analyze a personal skill set and get AI recommendations' })
  @ApiBody({ type: PersonalAnalysisDto })
  analyzeSkills(
    @Body() dto: PersonalAnalysisDto,
    @CurrentUser() user?: any,
  ) {
    return this.insightsService.analyzePersonalSkills(dto, user?.id);
  }

  @Post('regenerate')
  @ApiOperation({ summary: 'Force regeneration of insights (admin)' })
  regenerate(@Query('region') region = 'INDIA') {
    return this.insightsService.generateGlobalInsights(region);
  }
}

// ── Insights Module ───────────────────────────────────────────
@Module({
  controllers: [InsightsController],
  providers: [InsightsService],
  exports: [InsightsService],
})
export class InsightsModule {}
