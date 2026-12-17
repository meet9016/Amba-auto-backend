import { AuctionStatus } from "../types/enums";
import {
  AuctionModel,
  BidModel,
  DealerProfileModel,
  UserModel,
  VehicleModel,
} from "../models";
import { countByField, mapByField, toPlain } from "../utils/dbHelpers";
import { emitToAuction } from "./socket";

let timer: NodeJS.Timeout | null = null;

export async function syncAuctionStatuses() {
  const now = new Date();

  try {
    // 1. Transition SCHEDULED -> LIVE when startsAt <= now
    const toStart = await AuctionModel.find({
      status: AuctionStatus.SCHEDULED,
      startsAt: { $lte: now },
      endsAt: { $gt: now },
    });

    for (const a of toStart) {
      const updatedDoc = await AuctionModel.findByIdAndUpdate(
        a.id,
        { status: AuctionStatus.LIVE },
        { returnDocument: "after" }
      );
      if (updatedDoc) {
        const vehicleDoc = await VehicleModel.findById(updatedDoc.vehicleId);
        const payload = {
          ...toPlain(updatedDoc),
          vehicle: vehicleDoc ? toPlain(vehicleDoc) : null,
        };
        emitToAuction(a.id, "auction:status_changed", payload);
      }
    }

    // 2. Transition LIVE (or missed SCHEDULED) -> ENDED_PENDING_APPROVAL / ENDED_NO_BIDS when endsAt <= now
    const toEnd = await AuctionModel.find({
      status: { $in: [AuctionStatus.LIVE, AuctionStatus.SCHEDULED] },
      endsAt: { $lte: now },
    });

    if (toEnd.length > 0) {
      const bidCountMap = await countByField(
        BidModel,
        "auctionId",
        toEnd.map((x) => x.id)
      );

      for (const a of toEnd) {
        const nextStatus =
          (bidCountMap.get(a.id) ?? 0) > 0
            ? AuctionStatus.ENDED_PENDING_APPROVAL
            : AuctionStatus.ENDED_NO_BIDS;

        const updatedDoc = await AuctionModel.findByIdAndUpdate(
          a.id,
          { status: nextStatus },
          { returnDocument: "after" }
        );
        if (!updatedDoc) continue;

        const vehicleDoc = await VehicleModel.findById(updatedDoc.vehicleId);
        let highestBidder = null;
        if (updatedDoc.highestBidderId) {
          const bidderDoc = await UserModel.findById(updatedDoc.highestBidderId);
          if (bidderDoc) {
            const profileMap = await mapByField(DealerProfileModel, "userId", [bidderDoc.id]);
            highestBidder = {
              ...toPlain(bidderDoc),
              dealerProfile: profileMap.get(bidderDoc.id) ?? null,
            };
          }
        }

        const payload = {
          ...toPlain(updatedDoc),
          vehicle: vehicleDoc ? toPlain(vehicleDoc) : null,
          highestBidder,
        };
        emitToAuction(a.id, "auction:ended", payload);
      }
    }
  } catch (err) {
    console.error("[AuctionScheduler] tick error:", err);
  }
}

export function startAuctionScheduler() {
  if (timer) return;
  syncAuctionStatuses();
  timer = setInterval(syncAuctionStatuses, 5000);
}

export function stopAuctionScheduler() {
  if (timer) {
    clearInterval(timer);
    timer = null;
  }
}
