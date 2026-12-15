import {
  CanActivate,
  ExecutionContext,
  Injectable,
  UnauthorizedException,
} from "@nestjs/common";
import { AuthService } from "./auth.service";
import { PrismaService } from "../../prisma.service";

@Injectable()
export class JwtGuard implements CanActivate {
  constructor(private readonly auth: AuthService, private readonly prisma: PrismaService) {}
  async canActivate(context: ExecutionContext) {
    const request = context.switchToHttp().getRequest();
    const token = request.headers.authorization?.replace(/^Bearer\s+/i, "");
    if (!token) throw new UnauthorizedException("Sign in to continue");
    const claims = this.auth.verify(token);
    const current = await this.prisma.user.findUnique({ where: { id: claims.sub }, select: { active: true, role: true, hospitalId: true } });
    if (!current?.active || current.role !== claims.role || current.hospitalId !== (claims.hospitalId ?? null))
      throw new UnauthorizedException("This account changed or is no longer active; sign in again");
    request.user = claims;
    return true;
  }
}
