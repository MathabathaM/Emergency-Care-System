import {
  Body,
  Controller,
  Get,
  Headers,
  Param,
  Post,
  Req,
  UseGuards,
} from "@nestjs/common";
import { ApiBearerAuth, ApiTags } from "@nestjs/swagger";
import {
  IsArray,
  IsNumber,
  IsOptional,
  IsString,
  MinLength,
} from "class-validator";
import { EmergencyService } from "./emergency.service";
import { JwtGuard } from "../auth/jwt.guard";

class RequestDto {
  @IsString() @MinLength(7) callbackNumber!: string;
  @IsArray() symptoms!: string[];
  @IsNumber() latitude!: number;
  @IsNumber() longitude!: number;
  @IsNumber() accuracyMeters!: number;
  @IsString() @IsOptional() address?: string;
  @IsString() @IsOptional() landmark?: string;
  @IsString() @IsOptional() building?: string;
  @IsString() @IsOptional() floor?: string;
  @IsString() @IsOptional() accessInstructions?: string;
  @IsString() @IsOptional() requesterName?: string;
}
class BreakGlassDto { @IsString() @MinLength(10) reason!: string; }
class BreakGlassCaseDto extends BreakGlassDto { @IsString() @MinLength(6) caseNumber!: string; }
@ApiTags("emergency cases")
@Controller("cases")
export class EmergencyController {
  constructor(private readonly service: EmergencyService) {}
  @Post() create(
    @Body() dto: RequestDto,
    @Headers("idempotency-key") key?: string,
  ) {
    return this.service.create(dto, key);
  }
  @ApiBearerAuth() @UseGuards(JwtGuard) @Get() list(@Req() req: any) {
    return this.service.list(req.user);
  }
  @ApiBearerAuth() @UseGuards(JwtGuard) @Get(":id/timeline") timeline(
    @Param("id") id: string,
    @Req() req: any,
  ) {
    return this.service.timeline(id, req.user);
  }
  @ApiBearerAuth() @UseGuards(JwtGuard) @Post(":id/break-glass") breakGlass(
    @Param("id") id: string, @Body() body: BreakGlassDto, @Req() req: any,
  ) {
    return this.service.breakGlass(id, body.reason, req.user);
  }
  @ApiBearerAuth() @UseGuards(JwtGuard) @Post("break-glass") breakGlassByCaseNumber(
    @Body() body: BreakGlassCaseDto, @Req() req: any,
  ) {
    return this.service.breakGlassByCaseNumber(body.caseNumber, body.reason, req.user);
  }
}
