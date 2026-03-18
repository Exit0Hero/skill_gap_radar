// ============================================================
// USERS MODULE — Profiles, skill lists, analysis history
// ============================================================
import {
  Module, Injectable, Controller, Get, Post, Patch,
  Delete, Body, Param, NotFoundException,
} from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth } from '@nestjs/swagger';
import { IsString, IsOptional, IsNumber, IsEnum, Min, Max } from 'class-validator';
import { Type } from 'class-transformer';
import { PrismaService } from '../common/prisma.module';
import { CurrentUser } from '../common/guards/jwt-auth.guard';

// ── DTOs ─────────────────────────────────────────────────────

export class UpdateProfileDto {
  @IsOptional() @IsString() name?: string;
  @IsOptional() @IsString() bio?: string;
  @IsOptional() @IsString() region?: string;
  @IsOptional() @IsString() jobRole?: string;
  @IsOptional() @IsNumber() @Min(0) @Max(50) @Type(() => Number) experienceYears?: number;
  @IsOptional() @IsString() targetRole?: string;
}

export class AddUserSkillDto {
  @IsString() skillId: string;
  @IsOptional() @IsString() proficiency?: string;
  @IsOptional() @IsNumber() @Min(0) @Max(30) @Type(() => Number) yearsUsed?: number;
}

// ── Users Service ─────────────────────────────────────────────
@Injectable()
export class UsersService {
  constructor(private prisma: PrismaService) {}

  async getProfile(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      include: {
        profile: true,
        skillSets: {
          include: {
            skill: {
              include: {
                gapScores: {
                  where: { year: 2025 },
                  take: 1,
                }
              }
            }
          }
        },
      },
      omit: { passwordHash: true },
    });

    if (!user) throw new NotFoundException('User not found');

    const skillsWithGap = user.skillSets.map(us => ({
      id: us.skill.id,
      name: us.skill.name,
      slug: us.skill.slug,
      category: us.skill.category,
      proficiency: us.proficiency,
      yearsUsed: us.yearsUsed,
      gapScore: us.skill.gapScores[0]?.compositeScore ?? null,
      growthRate: us.skill.gapScores[0]?.growthRate ?? null,
      addedAt: us.addedAt,
    }));

    // Compute overall gap score (average across user's skills)
    const knownGaps = skillsWithGap.filter(s => s.gapScore !== null);
    const avgGap = knownGaps.length
      ? Math.round(knownGaps.reduce((acc, s) => acc + s.gapScore!, 0) / knownGaps.length)
      : null;

    return {
      ...user,
      skillSets: undefined,
      skills: skillsWithGap,
      overallGapScore: avgGap,
    };
  }

  async updateProfile(userId: string, dto: UpdateProfileDto) {
    const { name, bio, region, jobRole, experienceYears, targetRole } = dto;

    await this.prisma.user.update({
      where: { id: userId },
      data: {
        ...(name && { name }),
        ...(region && { region: region as any }),
        ...(jobRole && { jobRole: jobRole as any }),
      },
    });

    await this.prisma.userProfile.upsert({
      where: { userId },
      create: { userId, bio, experienceYears, targetRole },
      update: { bio, experienceYears, targetRole },
    });

    return this.getProfile(userId);
  }

  async addSkill(userId: string, dto: AddUserSkillDto) {
    const skill = await this.prisma.skill.findUnique({ where: { id: dto.skillId } });
    if (!skill) throw new NotFoundException('Skill not found');

    return this.prisma.userSkill.upsert({
      where: { userId_skillId: { userId, skillId: dto.skillId } },
      create: {
        userId,
        skillId: dto.skillId,
        proficiency: (dto.proficiency as any) ?? 'BEGINNER',
        yearsUsed: dto.yearsUsed ?? 0,
      },
      update: {
        proficiency: dto.proficiency as any,
        yearsUsed: dto.yearsUsed,
      },
      include: { skill: true },
    });
  }

  async removeSkill(userId: string, skillId: string) {
    return this.prisma.userSkill.deleteMany({
      where: { userId, skillId },
    });
  }

  async getAnalysisHistory(userId: string) {
    return this.prisma.skillAnalysis.findMany({
      where: { userId },
      orderBy: { createdAt: 'desc' },
      take: 20,
      include: {
        analysisSkills: {
          include: { skill: { select: { name: true, slug: true } } },
        }
      }
    });
  }
}

// ── Users Controller ──────────────────────────────────────────
@ApiTags('users')
@ApiBearerAuth('access-token')
@Controller({ path: 'users', version: '1' })
export class UsersController {
  constructor(private usersService: UsersService) {}

  @Get('profile')
  @ApiOperation({ summary: 'Get the current user profile with skills' })
  getProfile(@CurrentUser() user: any) {
    return this.usersService.getProfile(user.id);
  }

  @Patch('profile')
  @ApiOperation({ summary: 'Update user profile settings' })
  updateProfile(@CurrentUser() user: any, @Body() dto: UpdateProfileDto) {
    return this.usersService.updateProfile(user.id, dto);
  }

  @Post('skills')
  @ApiOperation({ summary: 'Add a skill to the current user profile' })
  addSkill(@CurrentUser() user: any, @Body() dto: AddUserSkillDto) {
    return this.usersService.addSkill(user.id, dto);
  }

  @Delete('skills/:skillId')
  @ApiOperation({ summary: 'Remove a skill from user profile' })
  removeSkill(@CurrentUser() user: any, @Param('skillId') skillId: string) {
    return this.usersService.removeSkill(user.id, skillId);
  }

  @Get('analyses')
  @ApiOperation({ summary: 'Get personal analysis history' })
  getAnalysisHistory(@CurrentUser() user: any) {
    return this.usersService.getAnalysisHistory(user.id);
  }
}

// ── Users Module ──────────────────────────────────────────────
@Module({
  controllers: [UsersController],
  providers: [UsersService],
  exports: [UsersService],
})
export class UsersModule {}
