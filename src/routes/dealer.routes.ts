import { Router } from "express";
import { z } from "zod";
import { AuctionStatus, UserRole } from "../types/enums";
import {
  AuctionModel,
  BidModel,
  NotificationModel,
  VehicleHandoverModel,
  VehicleModel,
} from "../models";
import { authenticate, authorize } from "../middleware/auth";
import { asyncHandler } from "../middleware/errorHandler";
import { validateBody } from "../middleware/validate";
import { getAuctionWithFullHistory, placeBid } from "../services/auction.service";
import {
  attachVehicleMedia,
  countByField,
  mapByField,
  toPlainMany,
} from "../utils/dbHelpers";

const router = Router();

// All dealer endpoints require authenticated APPROVED dealer (ready for future mobile app)
router.use(authenticate, authorize(UserRole.DEALER));

// List active & scheduled auctions for approved dealers
router.get(
  "/auctions",
  asyncHandler(async (req, res) => {
    const statusFilter = req.query.status as string | undefined;
    const auctions = toPlainMany(
      await AuctionModel.find({
        status: statusFilter
          ? statusFilter
          : {
              $in: [
                AuctionStatus.LIVE,
                AuctionStatus.SCHEDULED,
                AuctionStatus.ENDED_PENDING_APPROVAL,
              ],
            },
      }).sort({ status: 1, startsAt: 1 })
    );

    const vehicleIds = auctions.map((a) => a.vehicleId);
    const auctionIds = auctions.map((a) => a.id);

    const [vehicleDocs, bidCountMap] = await Promise.all([
      vehicleIds.length > 0
        ? VehicleModel.find({ _id: { $in: vehicleIds } })
        : Promise.resolve([]),
      countByField(BidModel, "auctionId", auctionIds),
    ]);

    const vehiclesWithMedia = await attachVehicleMedia(toPlainMany(vehicleDocs), {
      includeDocuments: true,
    });
    const vMap = new Map(vehiclesWithMedia.map((v) => [v.id, v]));

    const enriched = auctions.map((a) => ({
      ...a,
      vehicle: vMap.get(a.vehicleId) ?? null,
      _count: { bids: bidCountMap.get(a.id) ?? 0 },
    }));

    res.json({ success: true, data: enriched });
  })
);

// Single auction detail + round history
router.get(
  "/auctions/:id",
  asyncHandler(async (req, res) => {
    const data = await getAuctionWithFullHistory(req.params.id);
    res.json({ success: true, data });
  })
);

// Place a bid (REST API complementing real-time Socket.IO)
router.post(
  "/auctions/:id/bids",
  validateBody(z.object({ amount: z.number().positive() })),
  asyncHandler(async (req, res) => {
    const result = await placeBid({
      auctionId: req.params.id,
      dealerId: req.user!.id,
      amount: req.body.amount,
    });
    res.status(201).json({ success: true, data: result });
  })
);

// Dealer's own bid history & won auctions
router.get(
  "/bids",
  asyncHandler(async (req, res) => {
    const [rawBids, rawWonAuctions] = await Promise.all([
      BidModel.find({ dealerId: req.user!.id }).sort({ createdAt: -1 }).limit(100),
      AuctionModel.find({
        highestBidderId: req.user!.id,
        status: AuctionStatus.APPROVED,
      }).sort({ decidedAt: -1 }),
    ]);

    const bids = toPlainMany(rawBids);
    const wonAuctions = toPlainMany(rawWonAuctions);

    const auctionIds = bids.map((b) => b.auctionId);
    const allVehicleIds = [
      ...bids.map((b) => b.vehicleId),
      ...wonAuctions.map((a) => a.vehicleId),
    ];

    const [auctionDocs, vehicleDocs, handoverMap] = await Promise.all([
      auctionIds.length > 0
        ? AuctionModel.find({ _id: { $in: auctionIds } }).select(
            "auctionCode status currentHighestBid roundNumber endsAt"
          )
        : Promise.resolve([]),
      allVehicleIds.length > 0
        ? VehicleModel.find({ _id: { $in: allVehicleIds } }).select(
            "title type brand model year"
          )
        : Promise.resolve([]),
      mapByField(VehicleHandoverModel, "vehicleId", wonAuctions.map((a) => a.vehicleId)),
    ]);

    const aMap = new Map(toPlainMany(auctionDocs).map((a) => [a.id, a]));
    const vehiclesWithImg = await attachVehicleMedia(toPlainMany(vehicleDocs), {
      limitImages: 1,
    });
    const vMap = new Map(vehiclesWithImg.map((v) => [v.id, v]));

    const enrichedBids = bids.map((b) => ({
      ...b,
      auction: aMap.get(b.auctionId) ?? null,
      vehicle: vMap.get(b.vehicleId) ?? null,
    }));

    const enrichedWon = wonAuctions.map((a) => {
      const v = vMap.get(a.vehicleId);
      return {
        ...a,
        vehicle: v
          ? {
              ...v,
              handover: handoverMap.get(a.vehicleId) ?? null,
            }
          : null,
      };
    });

    res.json({ success: true, data: { bids: enrichedBids, wonAuctions: enrichedWon } });
  })
);

// Dealer notifications
router.get(
  "/notifications",
  asyncHandler(async (req, res) => {
    const notifications = toPlainMany(
      await NotificationModel.find({ userId: req.user!.id })
        .sort({ createdAt: -1 })
        .limit(30)
    );
    res.json({ success: true, data: notifications });
  })
);

router.patch(
  "/notifications/read-all",
  asyncHandler(async (req, res) => {
    await NotificationModel.updateMany(
      { userId: req.user!.id, isRead: false },
      { isRead: true }
    );
    res.json({ success: true });
  })
);

export default router;
