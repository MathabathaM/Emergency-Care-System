import { Body, Controller, Post, Req, UseGuards } from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import { IsOptional, IsString, MinLength } from "class-validator";
import { AuthService } from "./auth.service";
import { JwtGuard } from "./jwt.guard";

class LoginDto {
  @IsString() displayName!: string;
  @IsString() @MinLength(8) password!: string;
  @IsOptional() @IsString() mfaCode?: string;
}
class RefreshDto { @IsString() refreshToken!: string; }
class MfaDto { @IsString() @MinLength(6) code!: string; }
@ApiTags("authentication")
@Controller("auth")
export class AuthController {
  constructor(private readonly auth: AuthService) {}
  @Post("login") login(@Body() body: LoginDto) {
    return this.auth.login(body.displayName, body.password, body.mfaCode);
  }
  @Post("refresh") refresh(@Body() body: RefreshDto) {
    return this.auth.refresh(body.refreshToken);
  }
  @Post("logout") logout(@Body() body: RefreshDto) {
    return this.auth.logout(body.refreshToken);
  }
  @UseGuards(JwtGuard) @Post("mfa/setup") beginMfa(@Req() req: any) {
    return this.auth.beginMfa(req.user.sub);
  }
  @UseGuards(JwtGuard) @Post("mfa/confirm") confirmMfa(@Req() req: any, @Body() body: MfaDto) {
    return this.auth.confirmMfa(req.user.sub, body.code);
  }
  @UseGuards(JwtGuard) @Post("mfa/disable") disableMfa(@Req() req: any, @Body() body: MfaDto) {
    return this.auth.disableMfa(req.user.sub, body.code);
  }
}
