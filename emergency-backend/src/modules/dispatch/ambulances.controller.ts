import { Body, Controller, Get, Param, Patch, Req, UseGuards, BadRequestException } from "@nestjs/common";
import { ApiBearerAuth, ApiTags } from "@nestjs/swagger";
import { IsBoolean, IsEnum, IsOptional } from "class-validator";
import { VehicleStatus } from "@prisma/client";
import { JwtGuard } from "../auth/jwt.guard";
import { OperationsService } from "./operations.service";

class ReadinessDto {
  @IsEnum(VehicleStatus) status!: VehicleStatus;
  @IsOptional() @IsBoolean() cleaned?: boolean;
  @IsOptional() @IsBoolean() restocked?: boolean;
  @IsOptional() @IsBoolean() ready?: boolean;
}

@ApiTags("ambulances")
@ApiBearerAuth()
@UseGuards(JwtGuard)
@Controller("ambulances")
export class AmbulancesController {
  constructor(private readonly operations: OperationsService) {}
  @Get("tracked") tracked(@Req() req: any) {
    if (!["CALL_HANDLER", "CLINICAL_SUPERVISOR", "SYSTEM_ADMIN"].includes(req.user.role))
      throw new BadRequestException("Role cannot view ambulance tracking");
    return this.operations.trackedAmbulances();
  }
  @Get("mine") mine(@Req() req: any) {
    if (req.user.role !== "AMBULANCE_CREW")
      throw new BadRequestException("Only ambulance crews can view their assigned vehicle");
    return this.operations.myAmbulance(req.user.sub);
  }
  @Patch(":id/readiness") readiness(@Param("id") id: string, @Body() dto: ReadinessDto, @Req() req: any) {
    if (!["AVAILABLE", "CLEANING", "OFF_DUTY"].includes(dto.status))
      throw new BadRequestException("Readiness status must be available, cleaning or off duty");
    return this.operations.setAmbulanceReadiness(id, dto, req.user);
  }
}
