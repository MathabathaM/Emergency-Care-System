import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Req,
  UseGuards,
} from "@nestjs/common";
import { ApiBearerAuth, ApiTags } from "@nestjs/swagger";
import { IsBoolean, IsEnum, IsOptional, IsString, MinLength } from "class-validator";
import { Role } from "@prisma/client";
import { randomUUID, scryptSync } from "node:crypto";
import { PrismaService } from "../../prisma.service";
import { JwtGuard } from "./jwt.guard";

class UserDto {
  @IsString() @MinLength(2) displayName!: string;
  @IsEnum(Role) role!: Role;
  @IsString() @MinLength(12) password!: string;
  @IsOptional() @IsString() hospitalId?: string;
}
class UserUpdateDto {
  @IsOptional() @IsString() @MinLength(2) displayName?: string;
  @IsOptional() @IsEnum(Role) role?: Role;
  @IsOptional() @IsString() @MinLength(12) password?: string;
  @IsOptional() @IsString() hospitalId?: string;
  @IsOptional() @IsBoolean() active?: boolean;
}

@ApiTags("user administration")
@ApiBearerAuth()
@UseGuards(JwtGuard)
@Controller("users")
export class UsersController {
  constructor(private readonly prisma: PrismaService) {}
  private admin(user: any) {
    if (user.role !== "SYSTEM_ADMIN")
      throw new BadRequestException("Only a system administrator can manage staff accounts");
  }
  private async audit(actorId: string, action: string, userId: string) {
    await this.prisma.auditRecord.create({
      data: { actorId, action, entityType: "User", entityId: userId },
    });
  }
  @Get() async list(@Req() req: any) {
    this.admin(req.user);
    return this.prisma.user.findMany({
      select: { id: true, displayName: true, role: true, active: true, hospitalId: true, mfaEnabled: true, createdAt: true },
      orderBy: { displayName: "asc" },
    });
  }
  @Post() async create(@Req() req: any, @Body() dto: UserDto) {
    this.admin(req.user);
    this.assertPassword(dto.password);
    await this.assertHospital(dto.hospitalId, dto.role);
    const userId = randomUUID();
    const created = await this.prisma.user.create({
      data: {
        id: userId,
        displayName: dto.displayName.trim(), role: dto.role,
        passwordHash: scryptSync(dto.password, `ecp-user:${userId}:${dto.displayName.trim()}`, 64).toString("hex"),
        hospitalId: dto.hospitalId || null,
      },
      select: { id: true, displayName: true, role: true, active: true, hospitalId: true, mfaEnabled: true },
    });
    await this.audit(req.user.sub, "USER_CREATED", created.id);
    return created;
  }
  @Patch(":id") async update(@Param("id") id: string, @Req() req: any, @Body() dto: UserUpdateDto) {
    this.admin(req.user);
    const current = await this.prisma.user.findUnique({ where: { id } });
    if (!current) throw new BadRequestException("User account not found");
    const displayName = dto.displayName?.trim() ?? current.displayName;
    const role = dto.role ?? current.role;
    await this.assertHospital(dto.hospitalId === undefined ? current.hospitalId ?? undefined : dto.hospitalId, role);
    if ((displayName !== current.displayName || dto.password) && !dto.password)
      throw new BadRequestException("Provide a new password when changing the display name");
    if (dto.password) this.assertPassword(dto.password);
    const updated = await this.prisma.user.update({
      where: { id },
      data: {
        displayName, role, active: dto.active,
        hospitalId: dto.hospitalId === undefined ? undefined : dto.hospitalId || null,
        passwordHash: dto.password ? scryptSync(dto.password, `ecp-user:${id}:${displayName}`, 64).toString("hex") : undefined,
      },
      select: { id: true, displayName: true, role: true, active: true, hospitalId: true, mfaEnabled: true },
    });
    if (dto.active === false || dto.active === true || dto.role !== undefined || dto.password || dto.displayName !== undefined)
      await this.prisma.refreshToken.updateMany({ where: { userId: id, revokedAt: null }, data: { revokedAt: new Date() } });
    await this.audit(req.user.sub, "USER_UPDATED", id);
    return updated;
  }
  @Delete(":id") async deactivate(@Param("id") id: string, @Req() req: any) {
    this.admin(req.user);
    if (id === req.user.sub) throw new BadRequestException("You cannot deactivate your own account");
    const updated = await this.prisma.user.update({ where: { id }, data: { active: false }, select: { id: true, active: true } });
    await this.prisma.refreshToken.updateMany({ where: { userId: id, revokedAt: null }, data: { revokedAt: new Date() } });
    await this.audit(req.user.sub, "USER_DEACTIVATED", id);
    return updated;
  }
  private assertPassword(password: string) {
    if (password.length < 12 || !/[a-z]/.test(password) || !/[A-Z]/.test(password) || !/\d/.test(password) || !/[^A-Za-z0-9]/.test(password))
      throw new BadRequestException("Password must be 12+ characters and include upper, lower, number and symbol");
  }
  private async assertHospital(hospitalId: string | undefined, role: Role) {
    const hospitalRoles: Role[] = ["HOSPITAL_RECEPTION", "CLINICIAN", "DUTY_COORDINATOR"];
    if (hospitalRoles.includes(role) && !hospitalId)
      throw new BadRequestException("Hospital staff must be assigned to a hospital");
    if (hospitalId && !(await this.prisma.hospital.findUnique({ where: { id: hospitalId }, select: { id: true } })))
      throw new BadRequestException("Hospital not found");
  }
}
