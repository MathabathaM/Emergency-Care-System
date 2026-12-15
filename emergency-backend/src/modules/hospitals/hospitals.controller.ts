import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  UseGuards,
  BadRequestException,
  Req,
} from "@nestjs/common";
import { ApiBearerAuth, ApiTags } from "@nestjs/swagger";
import { IsEnum, IsString } from "class-validator";
import { SpaceStatus } from "@prisma/client";
import { JwtGuard } from "../auth/jwt.guard";
import { PrismaService } from "../../prisma.service";

class ReadinessDto {
  @IsEnum(SpaceStatus) status!: SpaceStatus;
  @IsString() assignedStaffName!: string;
}
@ApiTags("hospitals")
@ApiBearerAuth()
@UseGuards(JwtGuard)
@Controller("hospitals")
export class HospitalsController {
  constructor(private readonly prisma: PrismaService) {}
  @Get() async list(@Req() req: any) {
    const user = req.user;
    if (!["CALL_HANDLER", "CLINICAL_SUPERVISOR", "SYSTEM_ADMIN", "HOSPITAL_RECEPTION", "CLINICIAN", "DUTY_COORDINATOR", "WARD_MANAGER"].includes(user.role))
      throw new BadRequestException("Role cannot view hospital resources");
    return this.prisma.hospital.findMany({
      where: user.role === "SYSTEM_ADMIN" || ["CALL_HANDLER", "CLINICAL_SUPERVISOR"].includes(user.role) ? {} : { id: user.hospitalId },
      include: { wards: { include: { spaces: true } } },
    });
  }
  @Get("incoming") async incoming(@Req() req: any) {
    const user = req.user;
    if (
      ![
        "HOSPITAL_RECEPTION",
        "CLINICIAN",
        "DUTY_COORDINATOR",
        "WARD_MANAGER",
        "SYSTEM_ADMIN",
      ].includes(user.role)
    )
      throw new BadRequestException("Role cannot view hospital incoming cases");
    const where: any = {
      status: {
        in: ["ASSIGNED", "ACCEPTED", "DEPARTED", "TRANSPORTING", "AT_HOSPITAL"],
      },
    };
    if (user.role !== "SYSTEM_ADMIN") {
      if (!user.hospitalId)
        throw new BadRequestException(
          "Staff account has no hospital assignment",
        );
      where.hospitalId = user.hospitalId;
    }
    const rows = await this.prisma.emergencyCase.findMany({
      where,
      include: { ambulance: true, hospital: true, preAlert: true, owner: true },
      orderBy: { updatedAt: "asc" },
    });
    if (user.role === "HOSPITAL_RECEPTION")
      return rows.map((row) => {
        const operational: Partial<typeof row> = { ...row };
        delete operational.callbackNumber;
        delete operational.requesterName;
        delete operational.latitude;
        delete operational.longitude;
        delete operational.accuracyMeters;
        delete operational.symptoms;
        delete operational.accessInstructions;
        return operational;
      });
    return rows;
  }
  @Patch("spaces/:id/readiness") async readiness(
    @Param("id") id: string,
    @Body() dto: ReadinessDto,
    @Req() req: any,
  ) {
    if (
      !["DUTY_COORDINATOR", "SYSTEM_ADMIN", "CLINICIAN", "WARD_MANAGER"].includes(req.user.role)
    )
      throw new BadRequestException("Role cannot update care-space readiness");
    const space = await this.prisma.careSpace.findUnique({
      where: { id },
      include: { ward: true },
    });
    if (!space) throw new BadRequestException("Care space not found");
    if (req.user.role !== "SYSTEM_ADMIN") {
      const staff = await this.prisma.user.findUnique({
        where: { id: req.user.sub },
      });
      const hospital = await this.prisma.ward.findUnique({
        where: { id: space.wardId },
      });
      if (!staff?.hospitalId || staff.hospitalId !== hospital?.hospitalId)
        throw new BadRequestException("Care space is outside your hospital");
    }
    if (dto.status === "READY" && !dto.assignedStaffName.trim())
      throw new BadRequestException(
        "A staffed care space requires a named responsible staff member",
      );
    return this.prisma.careSpace.update({
      where: { id },
      data: {
        status: dto.status,
        staffed: !!dto.assignedStaffName.trim(),
        assignedStaffName: dto.assignedStaffName,
        confirmedBy: req.user.sub,
        confirmedAt: new Date(),
      },
    });
  }
}
