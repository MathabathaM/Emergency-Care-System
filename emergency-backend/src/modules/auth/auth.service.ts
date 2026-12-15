import {
  Injectable,
  UnauthorizedException,
  BadRequestException,
} from "@nestjs/common";
import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  randomBytes,
  scryptSync,
  timingSafeEqual,
} from "node:crypto";
import { PrismaService } from "../../prisma.service";

@Injectable()
export class AuthService {
  constructor(private readonly prisma: PrismaService) {}
  private signingKey() {
    const secret = process.env.JWT_SECRET;
    if (!secret || secret.length < 32)
      throw new UnauthorizedException("Authentication secret is not configured safely");
    return secret;
  }
  private encryptionKey() {
    const secret = process.env.MFA_ENCRYPTION_KEY;
    if (!secret || secret.length < 32)
      throw new UnauthorizedException("MFA encryption key is not configured safely");
    return createHash("sha256").update(secret).digest();
  }
  private encryptSecret(value: string) {
    const key = this.encryptionKey();
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", key, iv);
    const encrypted = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
    return `${iv.toString("base64url")}.${cipher.getAuthTag().toString("base64url")}.${encrypted.toString("base64url")}`;
  }
  private decryptSecret(value: string) {
    const [iv, tag, encrypted] = value.split(".").map((part) => Buffer.from(part, "base64url"));
    const key = this.encryptionKey();
    const decipher = createDecipheriv("aes-256-gcm", key, iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(encrypted), decipher.final()]).toString("utf8");
  }
  private verifyTotp(secret: string, code: string) {
    if (!/^\d{6}$/.test(code)) return false;
    const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
    const bits = [...secret.toUpperCase()].map((char) => alphabet.indexOf(char).toString(2).padStart(5, "0")).join("");
    const key = Buffer.from(bits.match(/.{8}/g)?.map((part) => parseInt(part, 2)) ?? []);
    const step = Math.floor(Date.now() / 30000);
    return [-1, 0, 1].some((offset) => {
      const counter = Buffer.alloc(8);
      counter.writeBigUInt64BE(BigInt(step + offset));
      const digest = createHmac("sha1", key).update(counter).digest();
      const index = digest[digest.length - 1] & 15;
      const number = (digest.readUInt32BE(index) & 0x7fffffff) % 1000000;
      return timingSafeEqual(Buffer.from(String(number).padStart(6, "0")), Buffer.from(code));
    });
  }
  private issueAccessToken(user: any) {
    const payload = Buffer.from(JSON.stringify({
      sub: user.id, role: user.role, name: user.displayName,
      hospitalId: user.hospitalId, exp: Math.floor(Date.now() / 1000) + 15 * 60,
    })).toString("base64url");
    const signature = createHmac("sha256", this.signingKey()).update(payload).digest("base64url");
    return `${payload}.${signature}`;
  }
  private async issueSession(user: any) {
    const token = randomBytes(48).toString("base64url");
    await this.prisma.refreshToken.create({
      data: {
        tokenHash: createHash("sha256").update(token).digest("hex"),
        userId: user.id,
        expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
      },
    });
    return {
      accessToken: this.issueAccessToken(user),
      refreshToken: token,
      user: { id: user.id, displayName: user.displayName, role: user.role, hospitalId: user.hospitalId, mfaEnabled: user.mfaEnabled },
    };
  }
  async login(displayName: string, password: string, mfaCode?: string) {
    const user = await this.prisma.user.findFirst({
      where: { displayName, active: true },
    });
    if (!user?.passwordHash)
      throw new UnauthorizedException("Invalid credentials");
    const expected = scryptSync(
      password,
      `ecp-user:${user.id}:${user.displayName}`,
      64,
    );
    const actual = Buffer.from(user.passwordHash, "hex");
    if (actual.length !== expected.length || !timingSafeEqual(actual, expected))
      throw new UnauthorizedException("Invalid credentials");
    if (user.mfaEnabled && (!mfaCode || !user.mfaSecret || !this.verifyTotp(this.decryptSecret(user.mfaSecret), mfaCode)))
      throw new UnauthorizedException("A valid authenticator code is required");
    return this.issueSession(user);
  }
  async refresh(refreshToken: string) {
    if (!refreshToken) throw new UnauthorizedException("Refresh token is required");
    const tokenHash = createHash("sha256").update(refreshToken).digest("hex");
    const row = await this.prisma.refreshToken.findUnique({ where: { tokenHash }, include: { user: true } });
    if (!row || row.revokedAt || row.expiresAt <= new Date() || !row.user.active)
      throw new UnauthorizedException("Refresh session expired; sign in again");
    const revoked = await this.prisma.refreshToken.updateMany({ where: { id: row.id, revokedAt: null }, data: { revokedAt: new Date() } });
    if (revoked.count !== 1) throw new UnauthorizedException("Refresh session was already used");
    return this.issueSession(row.user);
  }
  async logout(refreshToken: string) {
    if (refreshToken) {
      await this.prisma.refreshToken.updateMany({
        where: { tokenHash: createHash("sha256").update(refreshToken).digest("hex"), revokedAt: null },
        data: { revokedAt: new Date() },
      });
    }
    return { success: true };
  }
  async beginMfa(userId: string) {
    const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
    const raw = randomBytes(20);
    let bits = [...raw].map((byte) => byte.toString(2).padStart(8, "0")).join("");
    let secret = "";
    while (bits.length >= 5) {
      secret += alphabet[parseInt(bits.slice(0, 5), 2)];
      bits = bits.slice(5);
    }
    if (bits.length) secret += alphabet[parseInt(bits.padEnd(5, "0"), 2)];
    await this.prisma.user.update({ where: { id: userId }, data: { mfaSecret: this.encryptSecret(secret), mfaEnabled: false } });
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: userId } });
    return { secret, otpauthUrl: `otpauth://totp/EmergencyCare:${encodeURIComponent(user.displayName)}?secret=${secret}&issuer=EmergencyCare&algorithm=SHA1&digits=6&period=30` };
  }
  async confirmMfa(userId: string, code: string) {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user?.mfaSecret || !this.verifyTotp(this.decryptSecret(user.mfaSecret), code))
      throw new BadRequestException("Authenticator code is invalid");
    await this.prisma.user.update({ where: { id: userId }, data: { mfaEnabled: true } });
    await this.prisma.auditRecord.create({ data: { actorId: userId, action: "MFA_ENABLED", entityType: "User", entityId: userId } });
    return { mfaEnabled: true };
  }
  async disableMfa(userId: string, code: string) {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user?.mfaEnabled || !user.mfaSecret || !this.verifyTotp(this.decryptSecret(user.mfaSecret), code))
      throw new BadRequestException("Authenticator code is invalid");
    await this.prisma.user.update({ where: { id: userId }, data: { mfaEnabled: false, mfaSecret: null } });
    await this.prisma.auditRecord.create({ data: { actorId: userId, action: "MFA_DISABLED", entityType: "User", entityId: userId } });
    return { mfaEnabled: false };
  }
  verify(token: string) {
    const [payload, signature] = token.split(".");
    if (!payload || !signature)
      throw new UnauthorizedException("Invalid session");
    const expected = createHmac("sha256", this.signingKey())
      .update(payload)
      .digest("base64url");
    const a = Buffer.from(signature);
    const b = Buffer.from(expected);
    if (a.length !== b.length || !timingSafeEqual(a, b))
      throw new UnauthorizedException("Invalid session");
    const decoded = JSON.parse(Buffer.from(payload, "base64url").toString());
    if (decoded.exp < Date.now() / 1000)
      throw new UnauthorizedException("Session expired");
    return decoded as {
      sub: string;
      role: string;
      name: string;
      hospitalId?: string;
    };
  }
}
