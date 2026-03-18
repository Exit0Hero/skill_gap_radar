import { PrismaClient, Region, DataSource, SkillCategory } from '@prisma/client';
import * as bcrypt from 'bcryptjs';

const prisma = new PrismaClient();

// ────────────────────────────────────────────────────────────
// Mock skill dataset — mirrors frontend data layer
// ────────────────────────────────────────────────────────────
const SKILLS_SEED = [
  { name: 'Agentic AI Development',   slug: 'agentic-ai-dev',   category: SkillCategory.AI_ML,       tags: ['AutoGen','CrewAI','LangGraph','Multi-agent'] },
  { name: 'LLM Fine-tuning',          slug: 'llm-finetuning',   category: SkillCategory.AI_ML,       tags: ['LoRA','RLHF','PEFT','QLoRA'] },
  { name: 'Multimodal ML',            slug: 'multimodal-ml',    category: SkillCategory.AI_ML,       tags: ['CLIP','Gemini','GPT-4V','Vision Transformers'] },
  { name: 'Quantum Computing',        slug: 'quantum-computing', category: SkillCategory.DEEP_TECH,  tags: ['Qiskit','Quantum Gates','Variational Algos'] },
  { name: 'Edge AI / TinyML',         slug: 'edge-ai-tinyml',   category: SkillCategory.AI_ML,       tags: ['TensorFlow Lite','ONNX','Model Quantization'] },
  { name: 'Rust Systems Engineering', slug: 'rust-systems',     category: SkillCategory.ENGINEERING, tags: ['Memory Safety','WASM','Async Rust','Tokio'] },
  { name: 'AI Safety & Alignment',    slug: 'ai-safety',        category: SkillCategory.AI_ML,       tags: ['Constitutional AI','Red-teaming','RLAIF'] },
  { name: 'Synthetic Data Generation',slug: 'synthetic-data',   category: SkillCategory.DATA,        tags: ['GANs','Diffusion','DataSynth','Privacy-preserving'] },
  { name: 'WebAssembly (WASM)',        slug: 'webassembly',      category: SkillCategory.ENGINEERING, tags: ['Rust','C++','Wasmtime','WASI'] },
  { name: 'Vector DB & RAG',           slug: 'vector-db-rag',    category: SkillCategory.DATA,        tags: ['Pinecone','Weaviate','Chroma','pgvector'] },
  { name: 'Kubernetes & Platform Eng', slug: 'kubernetes',       category: SkillCategory.CLOUD,       tags: ['K8s','Helm','Istio','ArgoCD'] },
  { name: 'AI Infrastructure / MLOps', slug: 'mlops',            category: SkillCategory.AI_ML,       tags: ['Kubeflow','W&B','MLflow','Ray'] },
  { name: 'Data Engineering',          slug: 'data-engineering', category: SkillCategory.DATA,        tags: ['dbt','Spark','Flink','Airflow'] },
  { name: 'Prompt Engineering',        slug: 'prompt-eng',       category: SkillCategory.AI_ML,       tags: ['Chain-of-thought','RAG','System prompts','Evals'] },
  { name: 'Cybersecurity / Zero Trust',slug: 'cybersecurity',    category: SkillCategory.SECURITY,    tags: ['SAST','Zero Trust','SOC2','Threat Modeling'] },
];

// Demand signal weights per source
const DEMAND_MATRIX: Record<string, Record<DataSource, { value: number; rawCount: number }>> = {
  'agentic-ai-dev':   { JOB_POSTINGS: {value:92,rawCount:48200}, RESEARCH_PAPERS: {value:88,rawCount:3800}, STARTUP_FUNDING: {value:95,rawCount:280}, COURSE_PLATFORMS: {value:18,rawCount:420}, GITHUB_TRENDS: {value:90,rawCount:12000}, STACKOVERFLOW: {value:72,rawCount:8400} },
  'llm-finetuning':   { JOB_POSTINGS: {value:88,rawCount:42000}, RESEARCH_PAPERS: {value:92,rawCount:5200}, STARTUP_FUNDING: {value:85,rawCount:220}, COURSE_PLATFORMS: {value:24,rawCount:680}, GITHUB_TRENDS: {value:85,rawCount:9800}, STACKOVERFLOW: {value:68,rawCount:7200} },
  'multimodal-ml':    { JOB_POSTINGS: {value:81,rawCount:38000}, RESEARCH_PAPERS: {value:90,rawCount:4600}, STARTUP_FUNDING: {value:80,rawCount:190}, COURSE_PLATFORMS: {value:22,rawCount:520}, GITHUB_TRENDS: {value:82,rawCount:8200}, STACKOVERFLOW: {value:60,rawCount:5800} },
  'quantum-computing':{ JOB_POSTINGS: {value:45,rawCount:18000}, RESEARCH_PAPERS: {value:78,rawCount:6200}, STARTUP_FUNDING: {value:72,rawCount:150}, COURSE_PLATFORMS: {value:12,rawCount:280}, GITHUB_TRENDS: {value:48,rawCount:3200}, STACKOVERFLOW: {value:35,rawCount:2400} },
  'edge-ai-tinyml':   { JOB_POSTINGS: {value:72,rawCount:32000}, RESEARCH_PAPERS: {value:75,rawCount:2800}, STARTUP_FUNDING: {value:68,rawCount:140}, COURSE_PLATFORMS: {value:20,rawCount:480}, GITHUB_TRENDS: {value:70,rawCount:6400}, STACKOVERFLOW: {value:55,rawCount:4800} },
  'rust-systems':     { JOB_POSTINGS: {value:78,rawCount:36000}, RESEARCH_PAPERS: {value:55,rawCount:1200}, STARTUP_FUNDING: {value:60,rawCount:120}, COURSE_PLATFORMS: {value:30,rawCount:820}, GITHUB_TRENDS: {value:88,rawCount:14000}, STACKOVERFLOW: {value:72,rawCount:9200} },
  'ai-safety':        { JOB_POSTINGS: {value:55,rawCount:22000}, RESEARCH_PAPERS: {value:88,rawCount:4200}, STARTUP_FUNDING: {value:70,rawCount:160}, COURSE_PLATFORMS: {value:15,rawCount:320}, GITHUB_TRENDS: {value:58,rawCount:4200}, STACKOVERFLOW: {value:42,rawCount:3200} },
  'vector-db-rag':    { JOB_POSTINGS: {value:80,rawCount:38000}, RESEARCH_PAPERS: {value:70,rawCount:2400}, STARTUP_FUNDING: {value:75,rawCount:180}, COURSE_PLATFORMS: {value:32,rawCount:920}, GITHUB_TRENDS: {value:85,rawCount:10200}, STACKOVERFLOW: {value:75,rawCount:8800} },
};

async function main() {
  console.log('🌱 Starting database seed...\n');

  // ── Admin user ─────────────────────────────────────────────
  const adminPassword = await bcrypt.hash('Admin@123', 12);
  const admin = await prisma.user.upsert({
    where: { email: 'admin@skillgapradar.ai' },
    update: {},
    create: {
      email: 'admin@skillgapradar.ai',
      passwordHash: adminPassword,
      name: 'Admin',
      role: 'ADMIN',
      region: 'GLOBAL',
      jobRole: 'ML_ENGINEER',
      profile: {
        create: {
          bio: 'Platform administrator',
          experienceYears: 5,
        }
      }
    }
  });
  console.log('✅ Admin user created:', admin.email);

  // ── Demo user ──────────────────────────────────────────────
  const demoPassword = await bcrypt.hash('Demo@123', 12);
  const demo = await prisma.user.upsert({
    where: { email: 'demo@skillgapradar.ai' },
    update: {},
    create: {
      email: 'demo@skillgapradar.ai',
      passwordHash: demoPassword,
      name: 'Demo User',
      region: 'INDIA',
      jobRole: 'SOFTWARE_ENG',
      profile: {
        create: {
          experienceYears: 3,
          preferredStack: ['Python', 'TypeScript', 'React'],
        }
      }
    }
  });
  console.log('✅ Demo user created:', demo.email);

  // ── Skills ─────────────────────────────────────────────────
  console.log('\n🔧 Seeding skills...');
  const createdSkills: Record<string, any> = {};

  for (const skill of SKILLS_SEED) {
    const s = await prisma.skill.upsert({
      where: { slug: skill.slug },
      update: {},
      create: skill,
    });
    createdSkills[skill.slug] = s;
    console.log(`  ✓ ${skill.name}`);
  }

  // ── Demand signals ─────────────────────────────────────────
  console.log('\n📊 Seeding demand signals...');
  const periodStart = new Date('2024-01-01');
  const periodEnd = new Date('2024-12-31');

  for (const [slug, sources] of Object.entries(DEMAND_MATRIX)) {
    const skill = createdSkills[slug];
    if (!skill) continue;

    for (const [source, data] of Object.entries(sources)) {
      for (const region of ['INDIA', 'GLOBAL', 'US'] as Region[]) {
        // India typically has slightly higher demand, lower supply
        const regionMultiplier = region === 'INDIA' ? 1.08 : region === 'US' ? 0.95 : 1.0;
        await prisma.demandSignal.create({
          data: {
            skillId: skill.id,
            source: source as DataSource,
            region,
            value: Math.min(100, Math.round(data.value * regionMultiplier)),
            rawCount: Math.round(data.rawCount * regionMultiplier),
            periodStart,
            periodEnd,
            metadata: { scraped: false, mocked: true, version: '1.0' },
          }
        });
      }
    }
    console.log(`  ✓ Demand signals for ${slug}`);
  }

  // ── Gap scores ─────────────────────────────────────────────
  console.log('\n🎯 Computing gap scores...');

  // Gap formula weights
  const WEIGHTS = { JOB_POSTINGS: 0.40, RESEARCH_PAPERS: 0.25, STARTUP_FUNDING: 0.20, COURSE_PLATFORMS: -0.15 };

  for (const [slug, sources] of Object.entries(DEMAND_MATRIX)) {
    const skill = createdSkills[slug];
    if (!skill) continue;

    for (const region of ['INDIA', 'GLOBAL', 'US'] as Region[]) {
      const regionMult = region === 'INDIA' ? 1.08 : region === 'US' ? 0.95 : 1.0;

      const jobScore      = Math.min(100, sources.JOB_POSTINGS.value * regionMult);
      const researchScore = sources.RESEARCH_PAPERS.value;
      const fundingScore  = sources.STARTUP_FUNDING.value;
      const courseScore   = sources.COURSE_PLATFORMS.value;

      const composite = Math.round(
        jobScore * 0.40 +
        researchScore * 0.25 +
        fundingScore * 0.20 -
        courseScore * 0.15
      );

      // Simple linear extrapolation for projections
      const growthRate = (composite / 100) * 18; // % YoY
      const demandProjected = Math.min(100, composite * (1 + growthRate / 100));
      const supplyProjected = courseScore * 1.15;

      for (const year of [2024, 2025, 2026, 2027, 2028, 2029, 2030]) {
        const yearOffset = year - 2024;
        const yearGrowth = Math.pow(1 + growthRate / 100, yearOffset);

        await prisma.gapScore.upsert({
          where: { skillId_region_year: { skillId: skill.id, region, year } },
          update: {},
          create: {
            skillId: skill.id,
            region,
            year,
            jobScore: Math.min(100, jobScore * yearGrowth),
            researchScore: Math.min(100, researchScore * yearGrowth),
            fundingScore: Math.min(100, fundingScore * (yearGrowth * 0.9)),
            courseScore: Math.min(100, courseScore * (1 + yearOffset * 0.12)),
            compositeScore: Math.min(100, composite * yearGrowth),
            demandProjected: Math.min(100, demandProjected * yearGrowth),
            supplyProjected: Math.min(100, supplyProjected * (1 + yearOffset * 0.12)),
            growthRate,
            confidenceLevel: Math.max(0.6, 0.98 - yearOffset * 0.04),
          }
        });
      }
    }
    console.log(`  ✓ Gap scores for ${slug}`);
  }

  // ── AI Insights ────────────────────────────────────────────
  console.log('\n🧠 Seeding AI insights...');
  const insightsData = [
    {
      title: 'India faces a 2M AI engineer deficit by 2030',
      body: 'At current enrollment growth rates, India will produce only 300k AI engineers by 2030, against projected demand of 2.3M. Cross-sector digitization and AI-first startup growth are the primary demand drivers.',
      category: 'SUPPLY_DEFICIT' as const,
      region: 'INDIA' as Region,
      stat: '2M',
      statLabel: 'engineer deficit',
      confidence: 0.98,
      sources: ['NASSCOM 2024', 'IIT AI Survey', 'LinkedIn Workforce Report'],
    },
    {
      title: 'Agentic AI demand growing at 312% YoY',
      body: 'Multi-agent AI systems are transitioning from research to production. Job postings requiring agentic AI skills grew 312% YoY. Only 4% of current learners are targeting this stack.',
      category: 'DEMAND_SURGE' as const,
      region: 'GLOBAL' as Region,
      stat: '312%',
      statLabel: 'demand growth',
      confidence: 0.96,
      sources: ['LinkedIn Jobs API', 'GitHub Trending', 'arXiv 2024'],
    },
    {
      title: '$48B VC funding flows into AI infrastructure in 2024',
      body: 'Venture capital intelligence signals massive future demand for LLM infrastructure engineers, vector DB specialists, and AI safety researchers — all currently in critical short supply.',
      category: 'FUNDING_SIGNAL' as const,
      region: 'GLOBAL' as Region,
      stat: '$48B',
      statLabel: 'AI investment',
      confidence: 0.94,
      sources: ['Crunchbase Q4 2024', 'CB Insights AI Report', 'PitchBook'],
    },
  ];

  for (const insight of insightsData) {
    await prisma.aiInsight.create({
      data: {
        ...insight,
        validUntil: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000), // 30 days
      }
    });
  }
  console.log('  ✓ AI insights seeded');

  // ── User skills for demo ───────────────────────────────────
  const demoSkillSlugs = ['rust-systems', 'vector-db-rag', 'llm-finetuning'];
  for (const slug of demoSkillSlugs) {
    const skill = createdSkills[slug];
    if (!skill) continue;
    await prisma.userSkill.upsert({
      where: { userId_skillId: { userId: demo.id, skillId: skill.id } },
      update: {},
      create: {
        userId: demo.id,
        skillId: skill.id,
        proficiency: 'INTERMEDIATE',
        yearsUsed: 1.5,
      }
    });
  }
  console.log('\n✅ Demo user skills linked');

  console.log('\n🚀 Seed completed successfully!\n');
  console.log('  Admin:  admin@skillgapradar.ai / Admin@123');
  console.log('  Demo:   demo@skillgapradar.ai  / Demo@123');
}

main()
  .catch(e => { console.error(e); process.exit(1); })
  .finally(() => prisma.$disconnect());
