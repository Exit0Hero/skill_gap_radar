# SkillGap Radar AI — Backend

> Production-grade NestJS backend for the SkillGap Radar platform.
> Predict future skill demand. Quantify the gap. Act before it's too late.

---

## Architecture Overview

```
┌─────────────────────────────────────────────────────────────┐
│                     SkillGap Radar API                      │
│                                                             │
│  ┌──────────┐  ┌──────────┐  ┌──────────┐  ┌──────────┐  │
│  │   Auth   │  │  Skills  │  │ Insights │  │  Users   │  │
│  │ Module   │  │  Module  │  │  Module  │  │  Module  │  │
│  └────┬─────┘  └────┬─────┘  └────┬─────┘  └────┬─────┘  │
│       │              │              │              │         │
│  ┌────▼──────────────▼──────────────▼──────────────▼─────┐ │
│  │              Prisma ORM (PostgreSQL)                   │ │
│  └────────────────────────────────────────────────────────┘ │
│                                                             │
│  ┌──────────────────┐   ┌──────────────────────────────┐  │
│  │ Pipeline Module  │   │   Redis (Cache + Bull Queue) │  │
│  │  Bull Processor  │   │   15min cache TTL            │  │
│  └──────────────────┘   └──────────────────────────────┘  │
│                                                             │
│  ┌──────────────────────────────────────────────────────┐  │
│  │         AI Layer — Anthropic Claude / OpenAI GPT-4   │  │
│  │         Insight generation + Personal analysis       │  │
│  └──────────────────────────────────────────────────────┘  │
└─────────────────────────────────────────────────────────────┘
```

---

## Gap Score Formula

```
Skill Gap Score = (Job Demand × 0.40)
               + (Research Signal × 0.25)
               + (Funding Signal  × 0.20)
               - (Course Supply   × 0.15)

Range: 0–100  |  Higher = More urgent to learn
```

---

## Tech Stack

| Layer        | Technology                              |
|--------------|-----------------------------------------|
| Framework    | NestJS 10 (Express platform)            |
| Language     | TypeScript 5.3                          |
| Database     | PostgreSQL 16                           |
| ORM          | Prisma 5                                |
| Cache        | Redis (via cache-manager)               |
| Queue        | Bull (Redis-backed)                     |
| Auth         | JWT (access + refresh tokens)           |
| AI           | Anthropic Claude / OpenAI GPT-4         |
| Docs         | Swagger / OpenAPI 3.0                   |
| Rate Limit   | @nestjs/throttler (3-tier)              |
| Container    | Docker + Docker Compose                 |

---

## Quick Start

### Prerequisites

- Node.js 20+
- PostgreSQL 16
- Redis 7
- (Optional) Anthropic or OpenAI API key for live AI insights

### 1. Clone and install

```bash
git clone https://github.com/your-org/skillgap-radar-api
cd skillgap-radar-api
npm install
```

### 2. Configure environment

```bash
cp .env.example .env
# Edit .env with your DATABASE_URL, JWT secrets, and AI API key
```

### 3. Start infrastructure (Docker)

```bash
docker-compose up -d
# Starts PostgreSQL on :5432 and Redis on :6379
```

### 4. Database setup

```bash
# Run migrations
npm run prisma:migrate

# Seed with demo data (skills, gap scores, insights, demo users)
npm run prisma:seed

# (Optional) Open Prisma Studio to browse data
npm run prisma:studio
```

### 5. Start the API

```bash
# Development (hot reload)
npm run start:dev

# Production
npm run build && npm run start:prod
```

### 6. Verify

```
API:    http://localhost:3001/api/v1/skills
Docs:   http://localhost:3001/api/docs
```

---

## API Reference

All endpoints are prefixed with `/api/v1/`.

### Authentication

| Method | Path              | Auth     | Description                    |
|--------|-------------------|----------|--------------------------------|
| POST   | /auth/register    | Public   | Register new account           |
| POST   | /auth/login       | Public   | Login → access + refresh token |
| POST   | /auth/refresh     | Public   | Rotate refresh token           |
| POST   | /auth/logout      | Bearer   | Invalidate all refresh tokens  |
| GET    | /auth/me          | Bearer   | Get current user               |

**Login example:**
```bash
curl -X POST http://localhost:3001/api/v1/auth/login \
  -H "Content-Type: application/json" \
  -d '{"email":"demo@skillgapradar.ai","password":"Demo@123"}'
```

---

### Skills

| Method | Path                          | Auth   | Description                        |
|--------|-------------------------------|--------|------------------------------------|
| GET    | /skills                       | Public | List skills with gap scores        |
| GET    | /skills/leaderboard           | Public | Top skills ranked by gap score     |
| GET    | /skills/compare-regions       | Public | India vs Global vs US comparison   |
| GET    | /skills/timeline              | Public | Talent market timeline 2025–2035   |
| GET    | /skills/:slug                 | Public | Single skill detail + forecast     |
| GET    | /skills/:slug/forecast        | Public | Year-by-year forecast              |
| GET    | /skills/:slug/gap-score       | Public | Live gap score computation         |

**Query parameters for `/skills`:**
- `region` — `INDIA` | `GLOBAL` | `US` | `EU` | `APAC` (default: `INDIA`)
- `year` — `2024`–`2035` (default: current year)
- `sort` — `gap_score` | `growth_rate` | `name`
- `limit` — `1`–`100`
- `category` — `AI_ML` | `DEEP_TECH` | `ENGINEERING` | `DATA` | `CLOUD`

```bash
# Top 10 AI/ML skills for India in 2027
curl "http://localhost:3001/api/v1/skills?region=INDIA&year=2027&category=AI_ML&sort=gap_score&limit=10"

# Skill forecast for LLM Fine-tuning (India)
curl "http://localhost:3001/api/v1/skills/llm-finetuning/forecast?region=INDIA"

# India vs Global vs US comparison
curl "http://localhost:3001/api/v1/skills/compare-regions?year=2030"
```

---

### AI Insights

| Method | Path               | Auth   | Description                             |
|--------|--------------------|--------|-----------------------------------------|
| GET    | /insights          | Public | Fetch AI-generated market insights      |
| POST   | /insights/analyze  | Public | Personal skill analysis (AI-powered)    |
| POST   | /insights/regenerate | Bearer | Force-regenerate insights (admin)     |

**Personal analysis example:**
```bash
curl -X POST http://localhost:3001/api/v1/insights/analyze \
  -H "Content-Type: application/json" \
  -d '{
    "skills": ["Python", "React", "SQL", "Machine Learning"],
    "region": "INDIA",
    "jobRole": "SOFTWARE_ENG"
  }'
```

**Response:**
```json
{
  "gapScore": 72,
  "scoreLabel": "Elevated",
  "urgency": "HIGH",
  "summary": "Your skill profile shows moderate-to-high gaps relative to 2028 demand...",
  "recommendations": [
    {
      "skill": "LLM Application Development",
      "priority": "CRITICAL",
      "why": "Your backend skills make LLM integration the highest-ROI move...",
      "growthRate": "284%",
      "tags": ["LangChain", "OpenAI API", "RAG"],
      "timeToLearn": "2-3 months",
      "salaryImpact": "+$55k"
    }
  ],
  "matchedSkills": [...]
}
```

---

### Users (requires auth)

| Method | Path              | Auth   | Description                        |
|--------|-------------------|--------|------------------------------------|
| GET    | /users/profile    | Bearer | Get profile + skills + gap scores  |
| PATCH  | /users/profile    | Bearer | Update profile settings            |
| POST   | /users/skills     | Bearer | Add skill to profile               |
| DELETE | /users/skills/:id | Bearer | Remove skill from profile          |
| GET    | /users/analyses   | Bearer | Get personal analysis history      |

---

### Pipeline (admin)

| Method | Path                | Auth   | Description                          |
|--------|---------------------|--------|--------------------------------------|
| POST   | /pipeline/refresh   | Bearer | Trigger full data refresh pipeline   |
| POST   | /pipeline/gap-compute | Bearer | Recompute gap scores                |
| GET    | /pipeline/history   | Bearer | Pipeline run history                 |
| GET    | /pipeline/status    | Bearer | Bull queue status                    |

---

## Database Schema

Key tables:

```
users              — accounts, roles, regions
user_profiles      — bio, experience, preferences
user_skills        — user ↔ skill with proficiency
skills             — skill catalog (15 seeded)
demand_signals     — raw signals per source per region
gap_scores         — computed scores per skill × region × year
skill_analyses     — saved personal analyses
ai_insights        — stored AI-generated insight cards
pipeline_runs      — job execution history
refresh_tokens     — JWT refresh token store
```

---

## AI Providers

The Insights module supports 3 modes:

| Mode       | Setup                              | Quality       |
|------------|------------------------------------|---------------|
| Anthropic  | Set `ANTHROPIC_API_KEY` in .env    | Best (Claude) |
| OpenAI     | Set `OPENAI_API_KEY` in .env       | Great (GPT-4) |
| Mock       | No API key needed                  | Demo data     |

The system automatically falls back to mock mode — the app fully works without any AI key, making local development easy.

---

## Demo Credentials

After running `npm run prisma:seed`:

| Role  | Email                          | Password   |
|-------|--------------------------------|------------|
| Admin | admin@skillgapradar.ai         | Admin@123  |
| Demo  | demo@skillgapradar.ai          | Demo@123   |

---

## Production Deployment

```bash
# Build Docker image
docker build -t skillgap-api:latest .

# Run with environment variables
docker run -p 3001:3001 \
  -e DATABASE_URL="postgresql://..." \
  -e REDIS_HOST="your-redis-host" \
  -e JWT_SECRET="your-secret" \
  -e ANTHROPIC_API_KEY="sk-ant-..." \
  skillgap-api:latest
```

---

## Project Structure

```
src/
├── main.ts                    # Bootstrap, Swagger, global middleware
├── app.module.ts              # Root module — all imports
├── common/
│   ├── prisma.module.ts       # Global Prisma service
│   ├── guards/
│   │   └── jwt-auth.guard.ts  # JWT guard + @Public + @CurrentUser
│   └── filters/
│       └── http-exception.filter.ts
├── auth/
│   └── auth.module.ts         # Register, login, JWT, refresh tokens
├── skills/
│   └── skills.module.ts       # Catalog, gap engine, leaderboard, timeline
├── insights/
│   └── insights.module.ts     # AI insight generation (Claude/GPT/mock)
├── users/
│   └── users.module.ts        # Profiles, skill lists, analysis history
└── pipeline/
    └── pipeline.module.ts     # Bull queues, data ingestion processors

prisma/
├── schema.prisma              # Full database schema
└── seed.ts                    # Demo data seeder
```
