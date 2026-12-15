import { BadRequestException, Body, Controller, Get, Param, Patch, Req, UseGuards } from "@nestjs/common";
import { ApiBearerAuth, ApiTags } from "@nestjs/swagger";
import { IsString, MinLength } from "class-validator";
import { PrismaService } from "../../prisma.service";
import { JwtGuard } from "./jwt.guard";

class ReviewDto { @IsString() @MinLength(10) reviewNote!: string; }
@ApiTags("audit and review")
@ApiBearerAuth()
@UseGuards(JwtGuard)
@Controller("audit")
export class AuditController {
  constructor(private readonly prisma: PrismaService) {}
  @Get("break-glass") async breakGlassReport(@Req() req: any) {
    if (req.user.role !== "SYSTEM_ADMIN") throw new BadRequestException("Only system administrators can review emergency access");
    return this.prisma.breakGlassAccess.findMany({
      where: { createdAt: { gte: new Date(Date.now() - 90 * 24 * 60 * 60 * 1000) } },
      include: {
        user: { select: { id: true, displayName: true, role: true } },
        emergencyCase: { select: { caseNumber: true, status: true } },
      },
      orderBy: { createdAt: "desc" },
      take: 500,
    });
  }
  @Patch("break-glass/:id/review") async review(@Param("id") id: string, @Req() req: any, @Body() dto: ReviewDto) {
    if (req.user.role !== "SYSTEM_ADMIN") throw new BadRequestException("Only system administrators can review emergency access");
    const grant = await this.prisma.breakGlassAccess.findUnique({ where: { id } });
    if (!grant) throw new BadRequestException("Emergency access record not found");
    const reviewedAt = new Date();
    const updated = await this.prisma.breakGlassAccess.update({ where: { id }, data: { reviewedAt, reviewNote: dto.reviewNote.trim() } });
    await this.prisma.auditRecord.create({ data: { actorId: req.user.sub, action: "BREAK_GLASS_REVIEWED", entityType: "BreakGlassAccess", entityId: id, reason: dto.reviewNote.trim() } });
    return updated;
  }
}
