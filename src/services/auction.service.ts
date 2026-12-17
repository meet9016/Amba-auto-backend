import {
  AuctionStatus,
  BookingStatus,
  DealerApprovalStatus,
  HandoverSaleType,
  HandoverStatus,
  NotificationType,
  UserRole,
  VehicleStatus,
} from "../types/enums";
import {
  AuctionModel,
  BidModel,
  BookingModel,
  DealerProfileModel,
  UserModel,
  VehicleDocumentModel,
  VehicleHandoverModel,
  VehicleImageModel,
  VehicleModel,
} from "../models";
import { AppError } from "../middleware/errorHandler";
import { groupByField, mapByField, toPlain, toPlainMany } from "../utils/dbHelpers";
import { logActivity } from "./activity.service";
import { createNotification } from "./notification.service";
import { emitToAuction } from "./socket";

function generateAuctionCode() {
  const rand = Math.floor(1000 + Math.random() * 9000);
  return `AUC-${new Date().getFullYear()}-${rand}-${Date.now().toString().slice(-4)}`;
}

export async function createAuction(input: {
  vehicleId: string;
  startsAt: Date;
  endsAt: Date;
  startingPrice: number;
  bidIncrement: number;
  adminId: string;
}) {
  if (input.endsAt <= input.startsAt) {
    throw new AppError("Auction end time must be after start time", 400);
  }
  if (input.startingPrice <= 0 || input.bidIncrement <= 0) {
    throw new AppError("Starting price and bid increment must be positive", 400);
  }

  const vehicle = await VehicleModel.findById(input.vehicleId);
  if (!vehicle) {
    throw new AppError("Vehicle not found", 404);
  }
  if (vehicle.status !== VehicleStatus.AVAILABLE) {
    throw new AppError(
      `Vehicle cannot be scheduled for auction while status is ${vehicle.status}`,
      409
    );
  }

  const activeBooking = await BookingModel.findOne({
    vehicleId: vehicle.id,
    status: { $in: [BookingStatus.CONFIRMED] },
  });
  if (activeBooking) {
    throw new AppError("Vehicle has a confirmed customer booking", 409);
  }

  const existingOpenAuction = await AuctionModel.findOne({
    vehicleId: vehicle.id,
    status: {
      $in: [
        AuctionStatus.SCHEDULED,
        AuctionStatus.LIVE,
        AuctionStatus.ENDED_PENDING_APPROVAL,
      ],
    },
  });
  if (existingOpenAuction) {
    throw new AppError("Vehicle already has an active or pending auction", 409);
  }

  const previousCount = await AuctionModel.countDocuments({ vehicleId: vehicle.id });
  const initialStatus =
    input.startsAt <= new Date() ? AuctionStatus.LIVE : AuctionStatus.SCHEDULED;

  const auctionDoc = await AuctionModel.create({
    auctionCode: generateAuctionCode(),
    vehicleId: vehicle.id,
    roundNumber: previousCount + 1,
    startsAt: input.startsAt,
    endsAt: input.endsAt,
    startingPrice: Math.round(input.startingPrice),
    bidIncrement: Math.round(input.bidIncrement),
    status: initialStatus,
  });

  await VehicleModel.findByIdAndUpdate(vehicle.id, { status: VehicleStatus.IN_AUCTION });

  const images = toPlainMany(
    await VehicleImageModel.find({ vehicleId: vehicle.id }).sort({ sortOrder: 1 })
  );
  const result: Record<string, any> = {
    ...toPlain(auctionDoc),
    vehicle: {
      ...toPlain(vehicle),
      images,
    },
  };

  await logActivity({
    actorId: input.adminId,
    actorRole: UserRole.ADMIN,
    action: "AUCTION_CREATED",
    entityType: "AUCTION",
    entityId: result.id,
    details: {
      vehicleId: vehicle.id,
      roundNumber: result.roundNumber,
      startingPrice: result.startingPrice,
      bidIncrement: result.bidIncrement,
    },
  });

  emitToAuction(result.id, "auction:status_changed", result);
  return result;
}

export async function placeBid(input: {
  auctionId: string;
  dealerId: string;
  amount: number;
}) {
  if (!Number.isFinite(input.amount) || input.amount <= 0) {
    throw new AppError("Invalid bid amount", 400);
  }
  const bidAmount = Math.round(input.amount);

  const dealer = await UserModel.findById(input.dealerId);
  const dealerProfile = dealer
    ? await DealerProfileModel.findOne({ userId: dealer.id })
    : null;

  if (
    !dealer ||
    !dealer.isActive ||
    dealer.role !== UserRole.DEALER ||
    dealerProfile?.approvalStatus !== DealerApprovalStatus.APPROVED
  ) {
    throw new AppError("Only approved active dealers can place bids", 403);
  }

  const auction = await AuctionModel.findById(input.auctionId);
  if (!auction) {
    throw new AppError("Auction not found", 404);
  }
  if (auction.status !== AuctionStatus.LIVE) {
    throw new AppError(`Auction is not live (current status: ${auction.status})`, 409);
  }
  if (new Date() >= new Date(auction.endsAt)) {
    throw new AppError("Auction bidding time has ended", 409);
  }

  const minRequired =
    auction.currentHighestBid !== null && auction.currentHighestBid !== undefined
      ? auction.currentHighestBid + auction.bidIncrement
      : auction.startingPrice;

  if (bidAmount < minRequired) {
    throw new AppError(
      `Bid must be at least ${minRequired} (minimum increment ${auction.bidIncrement})`,
      400
    );
  }

  if (auction.highestBidderId === dealer.id) {
    throw new AppError("You are already the highest bidder", 409);
  }

  const previousHighestBidderId = auction.highestBidderId as string | null;

  // Atomic guard so concurrent bids cannot overwrite an equal or higher bid
  const updatedAuctionDoc = await AuctionModel.findOneAndUpdate(
    {
      _id: auction.id,
      status: AuctionStatus.LIVE,
      endsAt: { $gt: new Date() },
      currentHighestBid: auction.currentHighestBid ?? null,
    },
    {
      currentHighestBid: bidAmount,
      highestBidderId: dealer.id,
    },
    { returnDocument: "after" }
  );

  if (!updatedAuctionDoc) {
    throw new AppError("Another bid was just placed. Please refresh and bid higher.", 409);
  }

  const bidDoc = await BidModel.create({
    auctionId: auction.id,
    vehicleId: auction.vehicleId,
    dealerId: dealer.id,
    amount: bidAmount,
    roundNumber: auction.roundNumber,
  });

  const dealerSummary = {
    id: dealer.id,
    name: dealer.name,
    dealerProfile: dealerProfile
      ? { dealershipName: dealerProfile.dealershipName, city: dealerProfile.city }
      : null,
  };

  const bid = {
    ...toPlain(bidDoc),
    dealer: dealerSummary,
  };
  const updatedAuction: Record<string, any> = {
    ...toPlain(updatedAuctionDoc),
    highestBidder: dealerSummary,
  };

  await logActivity({
    actorId: dealer.id,
    actorRole: UserRole.DEALER,
    action: "BID_PLACED",
    entityType: "AUCTION",
    entityId: auction.id,
    details: { amount: bidAmount, roundNumber: auction.roundNumber },
  });

  if (previousHighestBidderId && previousHighestBidderId !== dealer.id) {
    const vehicle = await VehicleModel.findById(auction.vehicleId);
    await createNotification({
      userId: previousHighestBidderId,
      title: "You have been outbid",
      message: `A higher bid of ${bidAmount} was placed on ${vehicle?.title ?? "the vehicle"}.`,
      type: NotificationType.BID,
      referenceId: auction.id,
    });
  }

  const outcome = { bid, auction: updatedAuction };

  emitToAuction(input.auctionId, "auction:bid_placed", {
    auctionId: input.auctionId,
    bid: outcome.bid,
    currentHighestBid: outcome.auction.currentHighestBid,
    highestBidder: outcome.auction.highestBidder,
  });

  return outcome;
}

export async function startAuctionNow(auctionId: string, adminId: string) {
  const existing = await AuctionModel.findById(auctionId);
  if (!existing) throw new AppError("Auction not found", 404);
  if (existing.status !== AuctionStatus.SCHEDULED) {
    throw new AppError("Only scheduled auctions can be started manually", 409);
  }

  const now = new Date();
  const newEndsAt =
    new Date(existing.endsAt) <= now
      ? new Date(now.getTime() + 30 * 60 * 1000)
      : existing.endsAt;

  const updatedDoc = await AuctionModel.findByIdAndUpdate(
    auctionId,
    { status: AuctionStatus.LIVE, startsAt: now, endsAt: newEndsAt },
    { returnDocument: "after" }
  );

  const vehicleDoc = await VehicleModel.findByIdAndUpdate(
    existing.vehicleId,
    { status: VehicleStatus.IN_AUCTION },
    { returnDocument: "after" }
  );

  await logActivity({
    actorId: adminId,
    actorRole: UserRole.ADMIN,
    action: "AUCTION_STARTED_NOW",
    entityType: "AUCTION",
    entityId: auctionId,
  });

  const auction = {
    ...toPlain(updatedDoc),
    vehicle: vehicleDoc ? toPlain(vehicleDoc) : null,
  };

  emitToAuction(auctionId, "auction:status_changed", auction);
  return auction;
}

export async function endAuctionNow(auctionId: string, adminId: string) {
  const existing = await AuctionModel.findById(auctionId);
  if (!existing) throw new AppError("Auction not found", 404);
  if (existing.status !== AuctionStatus.LIVE) {
    throw new AppError("Only live auctions can be ended", 409);
  }

  const bidsCount = await BidModel.countDocuments({ auctionId });
  const nextStatus =
    bidsCount > 0 ? AuctionStatus.ENDED_PENDING_APPROVAL : AuctionStatus.ENDED_NO_BIDS;

  const updatedDoc = await AuctionModel.findByIdAndUpdate(
    auctionId,
    { status: nextStatus, endsAt: new Date() },
    { returnDocument: "after" }
  );

  const vehicleDoc = await VehicleModel.findById(existing.vehicleId);
  let highestBidder = null;
  if (updatedDoc?.highestBidderId) {
    const bidderDoc = await UserModel.findById(updatedDoc.highestBidderId);
    if (bidderDoc) {
      const profile = await DealerProfileModel.findOne({ userId: bidderDoc.id });
      highestBidder = {
        ...toPlain(bidderDoc),
        dealerProfile: profile ? toPlain(profile) : null,
      };
    }
  }

  const auction: Record<string, any> = {
    ...toPlain(updatedDoc),
    vehicle: vehicleDoc ? toPlain(vehicleDoc) : null,
    highestBidder,
  };

  await logActivity({
    actorId: adminId,
    actorRole: UserRole.ADMIN,
    action: "AUCTION_ENDED",
    entityType: "AUCTION",
    entityId: auctionId,
    details: { status: nextStatus, highestBid: auction.currentHighestBid },
  });

  emitToAuction(auctionId, "auction:ended", auction);
  return auction;
}

export async function approveHighestBid(
  auctionId: string,
  adminId: string,
  notes?: string
) {
  const auction = await AuctionModel.findById(auctionId);
  if (!auction) throw new AppError("Auction not found", 404);
  if (
    auction.status !== AuctionStatus.ENDED_PENDING_APPROVAL &&
    auction.status !== AuctionStatus.LIVE
  ) {
    throw new AppError(`Cannot approve bid for auction in status ${auction.status}`, 409);
  }
  if (
    !auction.highestBidderId ||
    auction.currentHighestBid === null ||
    auction.currentHighestBid === undefined
  ) {
    throw new AppError("No bids exist to approve", 400);
  }

  const [vehicleDoc, bidderDoc, bidderProfile] = await Promise.all([
    VehicleModel.findById(auction.vehicleId),
    UserModel.findById(auction.highestBidderId),
    DealerProfileModel.findOne({ userId: auction.highestBidderId }),
  ]);

  const topBid = await BidModel.findOne({
    auctionId: auction.id,
    dealerId: auction.highestBidderId,
  }).sort({ amount: -1 });

  if (topBid) {
    await BidModel.findByIdAndUpdate(topBid.id, { isWinning: true });
  }

  const updatedAuctionDoc = await AuctionModel.findByIdAndUpdate(
    auction.id,
    {
      status: AuctionStatus.APPROVED,
      adminDecisionNotes: notes ?? null,
      decidedAt: new Date(),
      decidedById: adminId,
    },
    { returnDocument: "after" }
  );

  await VehicleModel.findByIdAndUpdate(auction.vehicleId, {
    status: VehicleStatus.SOLD,
  });

  // Reject any lingering pending customer bookings to prevent conflicting sales
  const pendingBookings = await BookingModel.find({
    vehicleId: auction.vehicleId,
    status: BookingStatus.PENDING,
  });
  if (pendingBookings.length > 0) {
    await BookingModel.updateMany(
      { vehicleId: auction.vehicleId, status: BookingStatus.PENDING },
      { status: BookingStatus.REJECTED, adminNotes: "Vehicle sold via dealer auction." }
    );
    for (const b of pendingBookings) {
      await createNotification({
        userId: b.customerId,
        title: "Booking Request Closed",
        message: `${vehicleDoc?.title ?? "Vehicle"} has been sold via auction.`,
        type: NotificationType.BOOKING,
        referenceId: b.id,
      });
    }
  }

  // Create or update Handover Record
  const buyerName =
    bidderProfile?.dealershipName || bidderDoc?.name || "Winning Dealer";
  const buyerPhone = bidderDoc?.phone || "N/A";

  await VehicleHandoverModel.findOneAndUpdate(
    { vehicleId: auction.vehicleId },
    {
      $set: {
        saleType: HandoverSaleType.AUCTION,
        auctionId: auction.id,
        buyerUserId: auction.highestBidderId,
        buyerName,
        buyerPhone,
        finalPrice: auction.currentHighestBid,
        status: HandoverStatus.PENDING_HANDOVER,
        notes: notes ?? null,
        createdById: adminId,
      },
      $setOnInsert: {
        vehicleId: auction.vehicleId,
      },
    },
    { upsert: true, returnDocument: "after" }
  );

  await createNotification({
    userId: auction.highestBidderId,
    title: "Auction Won! Bid Approved",
    message: `Congratulations! Your bid of ${auction.currentHighestBid} for ${vehicleDoc?.title ?? "the vehicle"} was approved.`,
    type: NotificationType.AUCTION,
    referenceId: auction.id,
  });

  await logActivity({
    actorId: adminId,
    actorRole: UserRole.ADMIN,
    action: "AUCTION_BID_APPROVED",
    entityType: "AUCTION",
    entityId: auction.id,
    details: {
      winningDealerId: auction.highestBidderId,
      finalBid: auction.currentHighestBid,
    },
  });

  const result = {
    ...toPlain(updatedAuctionDoc),
    vehicle: vehicleDoc ? { ...toPlain(vehicleDoc), status: VehicleStatus.SOLD } : null,
    highestBidder: bidderDoc
      ? {
          ...toPlain(bidderDoc),
          dealerProfile: bidderProfile ? toPlain(bidderProfile) : null,
        }
      : null,
  };

  emitToAuction(auctionId, "auction:approved", result);
  return result;
}

export async function rejectAndRescheduleAuction(input: {
  auctionId: string;
  adminId: string;
  startsAt: Date;
  endsAt: Date;
  startingPrice: number;
  bidIncrement: number;
  notes?: string;
}) {
  if (input.endsAt <= input.startsAt) {
    throw new AppError("Rescheduled end time must be after start time", 400);
  }

  const existing = await AuctionModel.findById(input.auctionId);
  if (!existing) throw new AppError("Auction not found", 404);

  const reschedulableStatuses = new Set<AuctionStatus>([
    AuctionStatus.ENDED_PENDING_APPROVAL,
    AuctionStatus.ENDED_NO_BIDS,
    AuctionStatus.CANCELLED,
    AuctionStatus.SCHEDULED,
  ]);
  if (!reschedulableStatuses.has(existing.status as AuctionStatus)) {
    throw new AppError(
      `Cannot reject/reschedule auction in status ${existing.status}`,
      409
    );
  }

  const nextFromPrevious = await AuctionModel.findOne({
    previousAuctionId: existing.id,
  });
  if (nextFromPrevious) {
    throw new AppError("This auction round has already been rescheduled", 409);
  }

  const vehicleDoc = await VehicleModel.findById(existing.vehicleId);
  const closedStatus =
    existing.status === AuctionStatus.CANCELLED
      ? AuctionStatus.CANCELLED
      : AuctionStatus.REJECTED;

  const rejectedDoc = await AuctionModel.findByIdAndUpdate(
    existing.id,
    {
      status: closedStatus,
      adminDecisionNotes: input.notes || "Result rejected and auction rescheduled",
      decidedAt: new Date(),
      decidedById: input.adminId,
    },
    { returnDocument: "after" }
  );

  if (existing.highestBidderId) {
    await createNotification({
      userId: existing.highestBidderId,
      title: "Auction Result Rejected & Rescheduled",
      message: `The highest bid for ${vehicleDoc?.title ?? "the vehicle"} did not meet approval. A new auction round has been scheduled.`,
      type: NotificationType.AUCTION,
      referenceId: existing.id,
    });
  }

  const newStatus =
    input.startsAt <= new Date() ? AuctionStatus.LIVE : AuctionStatus.SCHEDULED;

  const newAuctionDoc = await AuctionModel.create({
    auctionCode: generateAuctionCode(),
    vehicleId: existing.vehicleId,
    roundNumber: existing.roundNumber + 1,
    previousAuctionId: existing.id,
    startsAt: input.startsAt,
    endsAt: input.endsAt,
    startingPrice: Math.round(input.startingPrice),
    bidIncrement: Math.round(input.bidIncrement),
    status: newStatus,
  });

  const updatedVehicleDoc = await VehicleModel.findByIdAndUpdate(
    existing.vehicleId,
    { status: VehicleStatus.IN_AUCTION },
    { returnDocument: "after" }
  );
  const images = toPlainMany(
    await VehicleImageModel.find({ vehicleId: existing.vehicleId }).sort({ sortOrder: 1 })
  );

  const rejectedAuction = toPlain(rejectedDoc);
  const newAuction: Record<string, any> = {
    ...toPlain(newAuctionDoc),
    vehicle: updatedVehicleDoc ? { ...toPlain(updatedVehicleDoc), images } : null,
  };

  await logActivity({
    actorId: input.adminId,
    actorRole: UserRole.ADMIN,
    action: "AUCTION_REJECTED_AND_RESCHEDULED",
    entityType: "AUCTION",
    entityId: newAuction.id,
    details: {
      previousAuctionId: existing.id,
      previousHighestBid: existing.currentHighestBid,
      newRoundNumber: newAuction.roundNumber,
      notes: input.notes,
    },
  });

  emitToAuction(input.auctionId, "auction:rejected", rejectedAuction);
  emitToAuction(newAuction.id, "auction:status_changed", newAuction);
  return { rejectedAuction, newAuction };
}

export async function cancelAuction(
  auctionId: string,
  adminId: string,
  notes?: string
) {
  const existing = await AuctionModel.findById(auctionId);
  if (!existing) throw new AppError("Auction not found", 404);
  if (existing.status === AuctionStatus.APPROVED) {
    throw new AppError("Cannot cancel an already approved auction", 409);
  }

  const cancelledDoc = await AuctionModel.findByIdAndUpdate(
    auctionId,
    {
      status: AuctionStatus.CANCELLED,
      adminDecisionNotes: notes || "Cancelled by admin",
      decidedAt: new Date(),
      decidedById: adminId,
    },
    { returnDocument: "after" }
  );

  let vehicleDoc = await VehicleModel.findById(existing.vehicleId);
  if (vehicleDoc && vehicleDoc.status === VehicleStatus.IN_AUCTION) {
    vehicleDoc = await VehicleModel.findByIdAndUpdate(
      existing.vehicleId,
      { status: VehicleStatus.AVAILABLE },
      { returnDocument: "after" }
    );
  }

  await logActivity({
    actorId: adminId,
    actorRole: UserRole.ADMIN,
    action: "AUCTION_CANCELLED",
    entityType: "AUCTION",
    entityId: auctionId,
    details: { notes },
  });

  const updated = {
    ...toPlain(cancelledDoc),
    vehicle: vehicleDoc ? toPlain(vehicleDoc) : null,
  };

  emitToAuction(auctionId, "auction:status_changed", updated);
  return updated;
}

export async function getAuctionWithFullHistory(auctionId: string) {
  const auctionDoc = await AuctionModel.findById(auctionId);
  if (!auctionDoc) throw new AppError("Auction not found", 404);

  const [vehicleDoc, images, documents, allRoundsDocs] = await Promise.all([
    VehicleModel.findById(auctionDoc.vehicleId),
    VehicleImageModel.find({ vehicleId: auctionDoc.vehicleId }).sort({ sortOrder: 1 }),
    VehicleDocumentModel.find({ vehicleId: auctionDoc.vehicleId }),
    AuctionModel.find({ vehicleId: auctionDoc.vehicleId }).sort({ roundNumber: -1 }),
  ]);

  const roundIds = allRoundsDocs.map((r) => r.id);
  const allBidsDocs = toPlainMany(
    await BidModel.find({ auctionId: { $in: roundIds } }).sort({ createdAt: -1 })
  );

  const userIds = Array.from(
    new Set(
      [
        ...allRoundsDocs.map((r) => r.highestBidderId),
        ...allBidsDocs.map((b) => b.dealerId),
      ].filter(Boolean) as string[]
    )
  );

  const [users, profileMap] = await Promise.all([
    userIds.length > 0 ? UserModel.find({ _id: { $in: userIds } }) : Promise.resolve([]),
    mapByField(DealerProfileModel, "userId", userIds),
  ]);

  const userMap = new Map<string, Record<string, any>>();
  for (const u of users) {
    const plain = toPlain(u);
    userMap.set(plain.id, plain);
  }

  const formatBidderFull = (uid?: string | null) => {
    if (!uid) return null;
    const u = userMap.get(uid);
    if (!u) return null;
    return {
      id: u.id,
      name: u.name,
      email: u.email,
      phone: u.phone,
      dealerProfile: profileMap.get(uid) ?? null,
    };
  };

  const formatDealerCompact = (uid?: string | null) => {
    if (!uid) return null;
    const u = userMap.get(uid);
    if (!u) return null;
    const prof = profileMap.get(uid);
    return {
      id: u.id,
      name: u.name,
      dealerProfile: prof
        ? { dealershipName: prof.dealershipName, city: prof.city }
        : null,
    };
  };

  const bidsByAuction = new Map<string, Record<string, any>[]>();
  for (const b of allBidsDocs) {
    const list = bidsByAuction.get(b.auctionId) ?? [];
    list.push({
      ...b,
      dealer: formatDealerCompact(b.dealerId),
    });
    bidsByAuction.set(b.auctionId, list);
  }

  const auctionPlain = toPlain(auctionDoc);
  const auction = {
    ...auctionPlain,
    vehicle: vehicleDoc
      ? {
          ...toPlain(vehicleDoc),
          images: toPlainMany(images),
          documents: toPlainMany(documents),
        }
      : null,
    highestBidder: formatBidderFull(auctionPlain.highestBidderId),
    bids: bidsByAuction.get(auctionPlain.id) ?? [],
  };

  const roundsHistory = allRoundsDocs.map((r) => {
    const rp = toPlain(r);
    return {
      ...rp,
      highestBidder: formatDealerCompact(rp.highestBidderId),
      bids: bidsByAuction.get(rp.id) ?? [],
    };
  });

  // Ensure groupByField import stays used or remove unused import
  void groupByField;

  return { auction, roundsHistory };
}
