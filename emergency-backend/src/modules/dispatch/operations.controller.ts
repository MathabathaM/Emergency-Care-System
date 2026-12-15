import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Req,
  UseGuards,
} from "@nestjs/common";
import { ApiBearerAuth, ApiTags } from "@nestjs/swagger";
import { IsDateString, IsInt, IsNumber, IsOptional, IsString, Max, Min } from "class-validator";
import { JwtGuard } from "../auth/jwt.guard";
import { OperationsService } from "./operations.service";

class AssignDto {
  @IsString() ambulanceId!: string;
  @IsString() hospitalId!: string;
}
class AssignmentResponseDto {
  @IsString() response!: string;
}
class TriageDto {
  @IsString() priority!: string;
}
class StatusDto {
  @IsString() status!: string;
  @IsString() @IsOptional() delayReason?: string;
}
class PreAlertDto {
  @IsString() service!: string;
  @IsString() urgency!: string;
  @IsString() supportNeeds!: string;
  @IsInt() @Min(0) @IsOptional() etaMinutes?: number;
}
class AckDto {
  @IsString() receivingClinician!: string;
}
class HandoverDto {
  @IsString() receivingClinician!: string;
  @IsString() @IsOptional() outstandingConcerns?: string;
}
class LocationDto {
  @IsNumber() @Min(-90) @Max(90) latitude!: number;
  @IsNumber() @Min(-180) @Max(180) longitude!: number;
  @IsNumber() @Min(0) accuracyMeters!: number;
  @IsOptional() @IsDateString() recordedAt?: string;
}
@ApiTags("dispatch and coordination")
@ApiBearerAuth()
@UseGuards(JwtGuard)
@Controller("cases")
export class OperationsController {
  constructor(private readonly operations: OperationsService) {}
  @Get("resources") resources(@Req() req: any) {
    if (
      !["CALL_HANDLER", "CLINICAL_SUPERVISOR", "SYSTEM_ADMIN"].includes(
        req.user.role,
      )
    )
      throw new BadRequestException("Role cannot view available vehicles");
    return this.operations.resources();
  }
  @Get("metrics") metrics(@Req() req: any) {
    if (!["CALL_HANDLER", "CLINICAL_SUPERVISOR", "SYSTEM_ADMIN"].includes(req.user.role))
      throw new BadRequestException("Role cannot view call-centre metrics");
    return this.operations.metrics();
  }
  @Get("delivery-failures") deliveryFailures(@Req() req: any) {
    if (!["CALL_HANDLER", "CLINICAL_SUPERVISOR", "SYSTEM_ADMIN"].includes(req.user.role))
      throw new BadRequestException("Role cannot view delivery failures");
    return this.operations.deliveryFailures();
  }
  @Post(":id/triage") triage(
    @Param("id") id: string,
    @Body() dto: TriageDto,
    @Req() req: any,
  ) {
    return this.operations.triage(id, dto, req.user);
  }
  @Post(":id/dispatch") dispatch(
    @Param("id") id: string,
    @Body() dto: AssignDto,
    @Req() req: any,
  ) {
    return this.operations.dispatch(id, dto, req.user);
  }
  @Post(":id/dispatch-response") assignmentResponse(
    @Param("id") id: string,
    @Body() dto: AssignmentResponseDto,
    @Req() req: any,
  ) {
    return this.operations.assignmentResponse(id, dto, req.user);
  }
  @Patch(":id/status") status(
    @Param("id") id: string,
    @Body() dto: StatusDto,
    @Req() req: any,
  ) {
    return this.operations.updateStatus(id, dto, req.user);
  }
  @Post(":id/pre-alert") preAlert(
    @Param("id") id: string,
    @Body() dto: PreAlertDto,
    @Req() req: any,
  ) {
    return this.operations.preAlert(id, dto, req.user);
  }
  @Post(":id/pre-alert/acknowledge") acknowledge(
    @Param("id") id: string,
    @Body() dto: AckDto,
    @Req() req: any,
  ) {
    return this.operations.acknowledge(id, dto, req.user);
  }
  @Post(":id/arrival") arrival(@Param("id") id: string, @Req() req: any) {
    return this.operations.arrival(id, req.user);
  }
  @Post(":id/handover") handover(
    @Param("id") id: string,
    @Body() dto: HandoverDto,
    @Req() req: any,
  ) {
    return this.operations.handover(id, dto, req.user);
  }
  @Post(":id/ambulance-location") ambulanceLocation(
    @Param("id") id: string, @Body() dto: LocationDto, @Req() req: any,
  ) {
    return this.operations.ambulanceLocation(id, dto, req.user);
  }
  @Post(":id/location-correction") locationCorrection(
    @Param("id") id: string, @Body() dto: LocationDto, @Req() req: any,
  ) {
    return this.operations.correctPickupLocation(id, dto, req.user);
  }
  @Get(":id/locations") locations(@Param("id") id: string, @Req() req: any) {
    return this.operations.locations(id, req.user);
  }
}
