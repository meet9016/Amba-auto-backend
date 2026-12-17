import http from "http";
import { Server as SocketIOServer, Socket } from "socket.io";
import { UserRole } from "../types/enums";
import { env } from "../config/env";
import { DealerProfileModel, UserModel } from "../models";
import { verifyJwtToken } from "../middleware/auth";
import { placeBid } from "./auction.service";

interface AuthenticatedSocket extends Socket {
  data: {
    userId: string;
    name: string;
    role: UserRole;
    dealershipName?: string;
    dealerApprovalStatus?: string;
  };
}

let io: SocketIOServer | null = null;

export function getIO(): SocketIOServer | null {
  return io;
}

export function emitToUser(userId: string, event: string, payload: unknown) {
  if (io) {
    io.to(`user:${userId}`).emit(event, payload);
  }
}

export function emitToAuction(auctionId: string, event: string, payload: unknown) {
  if (io) {
    io.to(`auction:${auctionId}`).emit(event, payload);
    io.to("admin:auctions").emit(event, payload);
  }
}

export function emitToAdmins(event: string, payload: unknown) {
  if (io) {
    io.to("admin:auctions").emit(event, payload);
  }
}

export function initSocketServer(httpServer: http.Server): SocketIOServer {
  io = new SocketIOServer(httpServer, {
    cors: {
      origin: [env.customerUrl, env.adminUrl, "http://localhost:3000", "http://localhost:3001"],
      credentials: true,
    },
  });

  io.use(async (socket, next) => {
    try {
      const token =
        (socket.handshake.auth?.token as string | undefined) ||
        (socket.handshake.headers.authorization?.replace(/^Bearer\s+/i, "") ?? "");

      if (!token) {
        return next(new Error("Authentication token required"));
      }

      const decoded = verifyJwtToken(token);
      const user = await UserModel.findById(decoded.sub);

      if (!user || !user.isActive) {
        return next(new Error("Account inactive or not found"));
      }

      const dealerProfile = await DealerProfileModel.findOne({ userId: user.id });

      (socket as AuthenticatedSocket).data = {
        userId: user.id,
        name: user.name,
        role: user.role as UserRole,
        dealershipName: dealerProfile?.dealershipName,
        dealerApprovalStatus: dealerProfile?.approvalStatus,
      };
      next();
    } catch {
      next(new Error("Invalid or expired socket token"));
    }
  });

  io.on("connection", (rawSocket) => {
    const socket = rawSocket as AuthenticatedSocket;
    const { userId, role } = socket.data;

    socket.join(`user:${userId}`);
    if (role === UserRole.ADMIN) {
      socket.join("admin:auctions");
    }

    socket.on("join_auction", async (auctionId: string, ack?: (res: unknown) => void) => {
      if (!auctionId || typeof auctionId !== "string") return;

      if (
        role === UserRole.DEALER &&
        socket.data.dealerApprovalStatus !== "APPROVED"
      ) {
        ack?.({ ok: false, message: "Dealer account is not approved" });
        return;
      }

      const room = `auction:${auctionId}`;
      await socket.join(room);
      const sockets = await io?.in(room).fetchSockets();
      const dealerCount = sockets?.filter((s) => s.data.role === UserRole.DEALER).length ?? 0;

      emitToAuction(auctionId, "auction:viewer_count", {
        auctionId,
        activeWatchers: sockets?.length ?? 0,
        activeDealers: dealerCount,
      });

      ack?.({ ok: true, auctionId, activeDealers: dealerCount });
    });

    socket.on("leave_auction", async (auctionId: string) => {
      if (!auctionId || typeof auctionId !== "string") return;
      const room = `auction:${auctionId}`;
      await socket.leave(room);
      const sockets = await io?.in(room).fetchSockets();
      const dealerCount = sockets?.filter((s) => s.data.role === UserRole.DEALER).length ?? 0;
      emitToAuction(auctionId, "auction:viewer_count", {
        auctionId,
        activeWatchers: sockets?.length ?? 0,
        activeDealers: dealerCount,
      });
    });

    socket.on(
      "place_bid",
      async (
        payload: { auctionId: string; amount: number },
        ack?: (res: unknown) => void
      ) => {
        try {
          if (role !== UserRole.DEALER) {
            ack?.({ ok: false, message: "Only approved dealers can place bids" });
            return;
          }
          if (socket.data.dealerApprovalStatus !== "APPROVED") {
            ack?.({ ok: false, message: "Dealer account is not approved for bidding" });
            return;
          }

          const result = await placeBid({
            auctionId: payload.auctionId,
            dealerId: userId,
            amount: Number(payload.amount),
          });

          ack?.({ ok: true, data: result });
        } catch (err) {
          const message = err instanceof Error ? err.message : "Failed to place bid";
          ack?.({ ok: false, message });
        }
      }
    );
  });

  return io;
}
