import {
  OnGatewayConnection,
  OnGatewayDisconnect,
  WebSocketGateway,
  WebSocketServer,
} from "@nestjs/websockets";
import { Injectable, Logger } from "@nestjs/common";
import { Server, Socket } from "socket.io";
import { createAdapter } from "@socket.io/redis-adapter";
import { createClient } from "redis";
import { AuthService } from "../auth/auth.service";
import { PrismaService } from "../../prisma.service";

const socketOrigins = (
  process.env.WEB_ORIGIN ?? "http://localhost:3000,http://localhost:3001"
)
  .split(",")
  .map((origin) => origin.trim())
  .filter(Boolean);

@Injectable()
@WebSocketGateway({
  namespace: "/ops",
  cors: {
    origin: socketOrigins.length === 1 ? socketOrigins[0] : socketOrigins,
  },
})
export class EventsGateway implements OnGatewayConnection, OnGatewayDisconnect {
  @WebSocketServer() server!: Server;
  private readonly logger = new Logger(EventsGateway.name);
  constructor(
    private readonly auth: AuthService,
    private readonly prisma: PrismaService,
  ) {}
  async afterInit(server: Server) {
    if (!process.env.REDIS_URL) return;
    const pub = createClient({
      url: process.env.REDIS_URL,
      socket: { connectTimeout: 1500, reconnectStrategy: false },
    });
    const sub = pub.duplicate();
    try {
      await Promise.all([pub.connect(), sub.connect()]);
      server.adapter(createAdapter(pub, sub));
      this.logger.log("Socket.IO Redis adapter connected");
    } catch {
      this.logger.warn(
        "Redis adapter unavailable; using single-instance Socket.IO",
      );
      for (const client of [pub, sub]) {
        try {
          client.destroy();
        } catch {
          // A failed initial connection may already have closed its socket.
        }
      }
    }
  }
  async handleConnection(client: Socket) {
    try {
      const token = client.handshake.auth?.token;
      const user = this.auth.verify(String(token ?? ""));
      const current = await this.prisma.user.findUnique({ where: { id: user.sub }, select: { active: true, role: true, hospitalId: true } });
      if (!current?.active || current.role !== user.role || current.hospitalId !== (user.hospitalId ?? null)) {
        client.disconnect(true);
        return;
      }
      client.data.user = user;
      if (
        ["CALL_HANDLER", "CLINICAL_SUPERVISOR", "SYSTEM_ADMIN"].includes(
          user.role,
        )
      )
        client.join("dispatch");
      if (
        ["HOSPITAL_RECEPTION", "CLINICIAN", "DUTY_COORDINATOR", "WARD_MANAGER"].includes(
          user.role,
        ) &&
        user.hospitalId
      )
        client.join(`hospital:${user.hospitalId}`);
      if (user.role === "AMBULANCE_CREW") client.join(`crew:${user.sub}`);
    } catch {
      client.disconnect(true);
    }
  }
  handleDisconnect(_client: Socket) {}
  async publishCaseChanged(caseId: string, event: string) {
    if (!this.server) return;
    const c = await this.prisma.emergencyCase.findUnique({
      where: { id: caseId },
      include: { ambulance: true, preAlert: true },
    });
    if (!c) return;
    const update = {
      caseId: c.id,
      caseNumber: c.caseNumber,
      status: c.status,
      priority: c.priority,
      event,
    };
    this.server.to("dispatch").emit("case.updated", update);
    if (c.hospitalId)
      this.server.to(`hospital:${c.hospitalId}`).emit("hospital.incoming", {
        ...update,
        service: c.preAlert?.service,
        preAlertAcknowledged: !!c.preAlert?.acknowledgedAt,
      });
    if (c.ambulance?.crewUserId)
      this.server
        .to(`crew:${c.ambulance.crewUserId}`)
        .emit("crew.case.updated", update);
  }
}
