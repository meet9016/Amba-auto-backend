import { Router } from "express";
import bcrypt from "bcryptjs";
import { z } from "zod";
import {
  AuctionStatus,
  BookingStatus,
  DealerApprovalStatus,
  DocumentType,
  EnquiryStatus,
  FuelType,
  HandoverSaleType,
  HandoverStatus,
  NotificationType,
  TransmissionType,
  UserRole,
  VehicleStatus,
  VehicleType,
} from "../types/enums";
import {
  ActivityLogModel,
  AuctionModel,
  BannerModel,
  BidModel,
  BookingModel,
  DealerProfileModel,
  EnquiryModel,
  NotificationModel,
  SiteContentModel,
  UserModel,
  VehicleDocumentModel,
  VehicleHandoverModel,
  VehicleImageModel,
  VehicleModel,
  WishlistModel,
} from "../models";
import { upload } from "../config/upload";
import { authenticate, authorize } from "../middleware/auth";
import { AppError, asyncHandler } from "../middleware/errorHandler";
import { validateBody } from "../middleware/validate";
import { logActivity } from "../services/activity.service";
import { createNotification } from "../services/notification.service";
import {
  approveHighestBid,
  cancelAuction,
  createAuction,
  endAuctionNow,
  getAuctionWithFullHistory,
  rejectAndRescheduleAuction,
  startAuctionNow,
} from "../services/auction.service";
import {
  attachVehicleMedia,
  cascadeDeleteVehicle,
  countByField,
  escapeRegex,
  groupByField,
  mapByField,
  toPlain,
  toPlainMany,
} from "../utils/dbHelpers";

const router = Router();
router.use(authenticate, authorize(UserRole.ADMIN));

// 1. File Upload (Vehicles, Documents, Banners)
router.post(
  "/uploads",
  upload.single("file"),
  asyncHandler(async (req, res) => {
    if (!req.file) {
      throw new AppError("No file uploaded", 400);
    }
    const folder =
      req.query.folder === "documents"
        ? "documents"
        : req.query.folder === "banners"
        ? "banners"
        : "vehicles";
    const fileUrl = `/uploads/${folder}/${req.file.filename}`;
    res.status(201).json({
      success: true,
      data: {
        fileUrl,
        originalName: req.file.originalname,
        mimeType: req.file.mimetype,
        size: req.file.size,
      },
    });
  })
);

// 2. Dashboard Business Statistics
router.get(
  "/dashboard",
  asyncHandler(async (_req, res) => {
    const [
      totalVehicles,
      carsCount,
      bikesCount,
      vehiclesByStatusAgg,
      bookingsByStatusAgg,
      auctionsByStatusAgg,
      totalCustomers,
      dealersByStatusAgg,
      openEnquiries,
      pendingHandovers,
      rawRecentBookings,
      rawLiveAuctions,
      rawRecentActivity,
    ] = await Promise.all([
      VehicleModel.countDocuments({ status: { $ne: VehicleStatus.ARCHIVED } }),
      VehicleModel.countDocuments({
        type: VehicleType.CAR,
        status: { $ne: VehicleStatus.ARCHIVED },
      }),
      VehicleModel.countDocuments({
        type: VehicleType.BIKE,
        status: { $ne: VehicleStatus.ARCHIVED },
      }),
      VehicleModel.aggregate([{ $group: { _id: "$status", count: { $sum: 1 } } }]),
      BookingModel.aggregate([{ $group: { _id: "$status", count: { $sum: 1 } } }]),
      AuctionModel.aggregate([{ $group: { _id: "$status", count: { $sum: 1 } } }]),
      UserModel.countDocuments({ role: UserRole.CUSTOMER }),
      DealerProfileModel.aggregate([
        { $group: { _id: "$approvalStatus", count: { $sum: 1 } } },
      ]),
      EnquiryModel.countDocuments({
        status: { $in: [EnquiryStatus.OPEN, EnquiryStatus.IN_PROGRESS] },
      }),
      VehicleHandoverModel.countDocuments({ status: HandoverStatus.PENDING_HANDOVER }),
      BookingModel.find().sort({ createdAt: -1 }).limit(6),
      AuctionModel.find({
        status: {
          $in: [
            AuctionStatus.LIVE,
            AuctionStatus.SCHEDULED,
            AuctionStatus.ENDED_PENDING_APPROVAL,
          ],
        },
      })
        .sort({ startsAt: 1 })
        .limit(6),
      ActivityLogModel.find().sort({ createdAt: -1 }).limit(12),
    ]);

    const recentBookingsPlain = toPlainMany(rawRecentBookings);
    const liveAuctionsPlain = toPlainMany(rawLiveAuctions);
    const recentActivityPlain = toPlainMany(rawRecentActivity);

    const vehicleIds = Array.from(
      new Set([
        ...recentBookingsPlain.map((b) => b.vehicleId),
        ...liveAuctionsPlain.map((a) => a.vehicleId),
      ])
    );
    const userIds = Array.from(
      new Set(
        [
          ...recentBookingsPlain.map((b) => b.customerId),
          ...liveAuctionsPlain.map((a) => a.highestBidderId),
          ...recentActivityPlain.map((l) => l.actorId),
        ].filter(Boolean) as string[]
      )
    );

    const [vehicleDocs, userDocs, profileMap, bidCountMap] = await Promise.all([
      vehicleIds.length > 0
        ? VehicleModel.find({ _id: { $in: vehicleIds } }).select("title type price")
        : Promise.resolve([]),
      userIds.length > 0
        ? UserModel.find({ _id: { $in: userIds } }).select("name email phone role")
        : Promise.resolve([]),
      mapByField(DealerProfileModel, "userId", userIds, "userId dealershipName"),
      countByField(
        BidModel,
        "auctionId",
        liveAuctionsPlain.map((a) => a.id)
      ),
    ]);

    const vehiclesWithImg = await attachVehicleMedia(toPlainMany(vehicleDocs), {
      limitImages: 1,
    });
    const vMap = new Map(vehiclesWithImg.map((v) => [v.id, v]));
    const uMap = new Map(toPlainMany(userDocs).map((u) => [u.id, u]));

    const recentBookings = recentBookingsPlain.map((b) => {
      const v = vMap.get(b.vehicleId);
      const c = uMap.get(b.customerId);
      return {
        ...b,
        vehicle: v ? { id: v.id, title: v.title, type: v.type, price: v.price } : null,
        customer: c
          ? { id: c.id, name: c.name, email: c.email, phone: c.phone }
          : null,
      };
    });

    const liveAuctions = liveAuctionsPlain.map((a) => {
      const v = vMap.get(a.vehicleId);
      const hb = a.highestBidderId ? uMap.get(a.highestBidderId) : null;
      const prof = a.highestBidderId ? profileMap.get(a.highestBidderId) : null;
      return {
        ...a,
        vehicle: v ? { id: v.id, title: v.title, type: v.type, images: v.images } : null,
        highestBidder: hb
          ? {
              name: hb.name,
              dealerProfile: prof ? { dealershipName: prof.dealershipName } : null,
            }
          : null,
        _count: { bids: bidCountMap.get(a.id) ?? 0 },
      };
    });

    const recentActivity = recentActivityPlain.map((l) => {
      const actor = l.actorId ? uMap.get(l.actorId) : null;
      return {
        ...l,
        actor: actor ? { name: actor.name, role: actor.role } : null,
      };
    });

    res.json({
      success: true,
      data: {
        summary: {
          totalVehicles,
          carsCount,
          bikesCount,
          totalCustomers,
          openEnquiries,
          pendingHandovers,
        },
        vehiclesByStatus: vehiclesByStatusAgg.map((r) => ({
          status: r._id,
          _count: { _all: r.count },
        })),
        bookingsByStatus: bookingsByStatusAgg.map((r) => ({
          status: r._id,
          _count: { _all: r.count },
        })),
        auctionsByStatus: auctionsByStatusAgg.map((r) => ({
          status: r._id,
          _count: { _all: r.count },
        })),
        dealersByStatus: dealersByStatusAgg.map((r) => ({
          approvalStatus: r._id,
          _count: { _all: r.count },
        })),
        recentBookings,
        liveAuctions,
        recentActivity,
      },
    });
  })
);

// 3. Vehicle Management (CRUD, Publish, Images, Documents, Prices)
const vehicleSchema = z.object({
  type: z.nativeEnum(VehicleType),
  title: z.string().min(3).max(150),
  brand: z.string().min(1).max(60),
  model: z.string().min(1).max(80),
  variant: z.string().max(80).optional(),
  year: z.number().int().min(1980).max(2030),
  price: z.number().int().positive(),
  mileageKm: z.number().int().min(0),
  fuelType: z.nativeEnum(FuelType),
  transmission: z.nativeEnum(TransmissionType),
  engineCc: z.number().int().positive().nullable().optional(),
  color: z.string().min(2).max(40),
  ownersCount: z.number().int().min(1).max(10).default(1),
  registrationNumber: z.string().min(3).max(30),
  registrationCity: z.string().min(2).max(60),
  description: z.string().min(5).max(4000),
  highlights: z.array(z.string()).default([]),
  specifications: z.record(z.any()).default({}),
  isPublished: z.boolean().default(false),
  isFeatured: z.boolean().default(false),
  images: z
    .array(
      z.object({
        url: z.string().min(1),
        isPrimary: z.boolean().optional(),
        sortOrder: z.number().int().optional(),
      })
    )
    .optional(),
  documents: z
    .array(
      z.object({
        docType: z.nativeEnum(DocumentType),
        title: z.string().min(2).max(120),
        fileUrl: z.string().min(1),
        isVerified: z.boolean().optional(),
      })
    )
    .optional(),
});

router.get(
  "/vehicles",
  asyncHandler(async (req, res) => {
    const { type, status, q, published } = req.query as Record<
      string,
      string | undefined
    >;
    const filter: Record<string, unknown> = {};
    if (type && Object.values(VehicleType).includes(type as VehicleType)) {
      filter.type = type;
    }
    if (status && Object.values(VehicleStatus).includes(status as VehicleStatus)) {
      filter.status = status;
    }
    if (published === "true") filter.isPublished = true;
    if (published === "false") filter.isPublished = false;
    if (q && q.trim()) {
      const regex = { $regex: escapeRegex(q.trim()), $options: "i" };
      filter.$or = [
        { title: regex },
        { brand: regex },
        { model: regex },
        { code: regex },
        { registrationNumber: regex },
      ];
    }

    const rawVehicles = toPlainMany(
      await VehicleModel.find(filter).sort({ createdAt: -1 })
    );
    const ids = rawVehicles.map((v) => v.id);

    const [withMedia, bookingCounts, auctionCounts] = await Promise.all([
      attachVehicleMedia(rawVehicles as Array<{ id: string } & Record<string, any>>, {
        includeDocuments: true,
      }),
      countByField(BookingModel, "vehicleId", ids),
      countByField(AuctionModel, "vehicleId", ids),
    ]);

    const vehicles = withMedia.map((v) => ({
      ...v,
      _count: {
        bookings: bookingCounts.get(v.id) ?? 0,
        auctions: auctionCounts.get(v.id) ?? 0,
      },
    }));

    res.json({ success: true, data: vehicles });
  })
);

router.get(
  "/vehicles/:id",
  asyncHandler(async (req, res) => {
    const vehicleDoc = await VehicleModel.findById(req.params.id);
    if (!vehicleDoc) throw new AppError("Vehicle not found", 404);

    const vehiclePlain = toPlain(vehicleDoc);
    const [withMedia, rawBookings, rawAuctions, handoverDoc] = await Promise.all([
      attachVehicleMedia([vehiclePlain], { includeDocuments: true }),
      BookingModel.find({ vehicleId: vehiclePlain.id }).sort({ createdAt: -1 }),
      AuctionModel.find({ vehicleId: vehiclePlain.id }).sort({ roundNumber: -1 }),
      VehicleHandoverModel.findOne({ vehicleId: vehiclePlain.id }),
    ]);

    const bookingsPlain = toPlainMany(rawBookings);
    const auctionsPlain = toPlainMany(rawAuctions);
    const auctionIds = auctionsPlain.map((a) => a.id);

    const bidsDocs = toPlainMany(
      auctionIds.length > 0
        ? await BidModel.find({ auctionId: { $in: auctionIds } }).sort({ createdAt: -1 })
        : []
    );

    const userIds = Array.from(
      new Set([
        ...bookingsPlain.map((b) => b.customerId),
        ...bidsDocs.map((b) => b.dealerId),
      ])
    );

    const [users, profileMap] = await Promise.all([
      userIds.length > 0
        ? UserModel.find({ _id: { $in: userIds } }).select("name email phone")
        : Promise.resolve([]),
      mapByField(DealerProfileModel, "userId", userIds),
    ]);
    const uMap = new Map(toPlainMany(users).map((u) => [u.id, u]));

    const bidsByAuction = new Map<string, Record<string, any>[]>();
    for (const bid of bidsDocs) {
      const dealer = uMap.get(bid.dealerId);
      const list = bidsByAuction.get(bid.auctionId) ?? [];
      list.push({
        ...bid,
        dealer: dealer
          ? {
              id: dealer.id,
              name: dealer.name,
              dealerProfile: profileMap.get(bid.dealerId) ?? null,
            }
          : null,
      });
      bidsByAuction.set(bid.auctionId, list);
    }

    const bookings = bookingsPlain.map((b) => {
      const cust = uMap.get(b.customerId);
      return {
        ...b,
        customer: cust
          ? { id: cust.id, name: cust.name, email: cust.email, phone: cust.phone }
          : null,
      };
    });

    const auctions = auctionsPlain.map((a) => ({
      ...a,
      bids: bidsByAuction.get(a.id) ?? [],
    }));

    res.json({
      success: true,
      data: {
        ...withMedia[0],
        bookings,
        auctions,
        handover: handoverDoc ? toPlain(handoverDoc) : null,
      },
    });
  })
);

router.post(
  "/vehicles",
  validateBody(vehicleSchema),
  asyncHandler(async (req, res) => {
    const code = `${req.body.type === VehicleType.CAR ? "CAR" : "BIK"}-${Date.now().toString().slice(-6)}`;

    const vehicleDoc = await VehicleModel.create({
      code,
      type: req.body.type,
      title: req.body.title.trim(),
      brand: req.body.brand.trim(),
      model: req.body.model.trim(),
      variant: req.body.variant?.trim() ?? null,
      year: req.body.year,
      price: req.body.price,
      mileageKm: req.body.mileageKm,
      fuelType: req.body.fuelType,
      transmission: req.body.transmission,
      engineCc: req.body.engineCc ?? null,
      color: req.body.color.trim(),
      ownersCount: req.body.ownersCount,
      registrationNumber: req.body.registrationNumber.trim().toUpperCase(),
      registrationCity: req.body.registrationCity.trim(),
      description: req.body.description.trim(),
      highlights: req.body.highlights,
      specifications: req.body.specifications,
      isPublished: req.body.isPublished,
      isFeatured: req.body.isFeatured,
    });

    const [createdImages, createdDocs] = await Promise.all([
      req.body.images?.length
        ? VehicleImageModel.insertMany(
            req.body.images.map(
              (
                img: { url: string; isPrimary?: boolean; sortOrder?: number },
                idx: number
              ) => ({
                vehicleId: vehicleDoc.id,
                url: img.url,
                isPrimary: img.isPrimary ?? idx === 0,
                sortOrder: img.sortOrder ?? idx,
              })
            )
          )
        : Promise.resolve([]),
      req.body.documents?.length
        ? VehicleDocumentModel.insertMany(
            req.body.documents.map(
              (doc: {
                docType: DocumentType;
                title: string;
                fileUrl: string;
                isVerified?: boolean;
              }) => ({
                vehicleId: vehicleDoc.id,
                docType: doc.docType,
                title: doc.title,
                fileUrl: doc.fileUrl,
                isVerified: doc.isVerified ?? false,
              })
            )
          )
        : Promise.resolve([]),
    ]);

    const vehicle: Record<string, any> = {
      ...toPlain(vehicleDoc),
      images: toPlainMany(createdImages),
      documents: toPlainMany(createdDocs),
    };

    await logActivity({
      actorId: req.user!.id,
      actorRole: UserRole.ADMIN,
      action: "VEHICLE_CREATED",
      entityType: "VEHICLE",
      entityId: vehicle.id,
      details: { code: vehicle.code, title: vehicle.title },
    });

    res.status(201).json({ success: true, data: vehicle });
  })
);

router.put(
  "/vehicles/:id",
  validateBody(
    vehicleSchema.partial().extend({ status: z.nativeEnum(VehicleStatus).optional() })
  ),
  asyncHandler(async (req, res) => {
    const existing = await VehicleModel.findById(req.params.id);
    if (!existing) throw new AppError("Vehicle not found", 404);

    const { images, documents, ...rest } = req.body;

    if (Array.isArray(images)) {
      await VehicleImageModel.deleteMany({ vehicleId: existing.id });
      if (images.length > 0) {
        await VehicleImageModel.insertMany(
          images.map(
            (
              img: { url: string; isPrimary?: boolean; sortOrder?: number },
              idx: number
            ) => ({
              vehicleId: existing.id,
              url: img.url,
              isPrimary: img.isPrimary ?? idx === 0,
              sortOrder: img.sortOrder ?? idx,
            })
          )
        );
      }
    }

    if (Array.isArray(documents)) {
      await VehicleDocumentModel.deleteMany({ vehicleId: existing.id });
      if (documents.length > 0) {
        await VehicleDocumentModel.insertMany(
          documents.map(
            (doc: {
              docType: DocumentType;
              title: string;
              fileUrl: string;
              isVerified?: boolean;
            }) => ({
              vehicleId: existing.id,
              docType: doc.docType,
              title: doc.title,
              fileUrl: doc.fileUrl,
              isVerified: doc.isVerified ?? false,
            })
          )
        );
      }
    }

    const updatedDoc = await VehicleModel.findByIdAndUpdate(existing.id, rest, {
      returnDocument: "after",
    });
    const [vehicle] = await attachVehicleMedia([toPlain(updatedDoc)], {
      includeDocuments: true,
    });

    await logActivity({
      actorId: req.user!.id,
      actorRole: UserRole.ADMIN,
      action: "VEHICLE_UPDATED",
      entityType: "VEHICLE",
      entityId: vehicle.id,
    });

    res.json({ success: true, data: vehicle });
  })
);

router.patch(
  "/vehicles/:id/publish",
  validateBody(z.object({ isPublished: z.boolean() })),
  asyncHandler(async (req, res) => {
    const vehicleDoc = await VehicleModel.findByIdAndUpdate(
      req.params.id,
      { isPublished: req.body.isPublished },
      { returnDocument: "after" }
    );
    if (!vehicleDoc) throw new AppError("Vehicle not found", 404);
    const vehicle = toPlain(vehicleDoc);

    await logActivity({
      actorId: req.user!.id,
      actorRole: UserRole.ADMIN,
      action: req.body.isPublished ? "VEHICLE_PUBLISHED" : "VEHICLE_UNPUBLISHED",
      entityType: "VEHICLE",
      entityId: vehicle.id,
    });
    res.json({ success: true, data: vehicle });
  })
);

router.delete(
  "/vehicles/:id",
  asyncHandler(async (req, res) => {
    const vehicle = await VehicleModel.findById(req.params.id);
    if (!vehicle) throw new AppError("Vehicle not found", 404);
    if (
      vehicle.status === VehicleStatus.IN_AUCTION ||
      vehicle.status === VehicleStatus.BOOKED
    ) {
      throw new AppError(
        "Cannot delete a vehicle with active booking or live auction",
        409
      );
    }

    await cascadeDeleteVehicle(vehicle.id);
    await logActivity({
      actorId: req.user!.id,
      actorRole: UserRole.ADMIN,
      action: "VEHICLE_DELETED",
      entityType: "VEHICLE",
      entityId: vehicle.id,
      details: { title: vehicle.title },
    });

    res.json({ success: true, message: "Vehicle deleted" });
  })
);

// 4. Bookings Management (Confirm, Reject, Cancel, Complete)
router.get(
  "/bookings",
  asyncHandler(async (req, res) => {
    const status = req.query.status as BookingStatus | undefined;
    const bookings = toPlainMany(
      await BookingModel.find(status ? { status } : {}).sort({ createdAt: -1 })
    );

    const vehicleIds = bookings.map((b) => b.vehicleId);
    const customerIds = bookings.map((b) => b.customerId);
    const bookingIds = bookings.map((b) => b.id);

    const [vehicleDocs, customerDocs, handoverMap] = await Promise.all([
      vehicleIds.length > 0
        ? VehicleModel.find({ _id: { $in: vehicleIds } })
        : Promise.resolve([]),
      customerIds.length > 0
        ? UserModel.find({ _id: { $in: customerIds } }).select("name email phone city")
        : Promise.resolve([]),
      mapByField(VehicleHandoverModel, "bookingId", bookingIds),
    ]);

    const vehiclesWithImg = await attachVehicleMedia(toPlainMany(vehicleDocs), {
      limitImages: 1,
    });
    const vMap = new Map(vehiclesWithImg.map((v) => [v.id, v]));
    const cMap = new Map(toPlainMany(customerDocs).map((c) => [c.id, c]));

    const enriched = bookings.map((b) => ({
      ...b,
      vehicle: vMap.get(b.vehicleId) ?? null,
      customer: cMap.get(b.customerId) ?? null,
      handover: handoverMap.get(b.id) ?? null,
    }));

    res.json({ success: true, data: enriched });
  })
);

router.patch(
  "/bookings/:id/status",
  validateBody(
    z.object({
      status: z.enum(["CONFIRMED", "REJECTED", "CANCELLED", "COMPLETED"]),
      adminNotes: z.string().max(600).optional(),
    })
  ),
  asyncHandler(async (req, res) => {
    const targetStatus = req.body.status as BookingStatus;

    const booking = await BookingModel.findById(req.params.id);
    if (!booking) throw new AppError("Booking not found", 404);

    const [vehicle, customer] = await Promise.all([
      VehicleModel.findById(booking.vehicleId),
      UserModel.findById(booking.customerId),
    ]);
    if (!vehicle || !customer) throw new AppError("Booking relation not found", 404);

    if (targetStatus === BookingStatus.CONFIRMED) {
      if (vehicle.status !== VehicleStatus.AVAILABLE) {
        throw new AppError(
          `Cannot confirm booking: vehicle is currently ${vehicle.status}`,
          409
        );
      }

      const activeAuction = await AuctionModel.findOne({
        vehicleId: booking.vehicleId,
        status: {
          $in: [
            AuctionStatus.SCHEDULED,
            AuctionStatus.LIVE,
            AuctionStatus.ENDED_PENDING_APPROVAL,
          ],
        },
      });
      if (activeAuction) {
        throw new AppError(
          "Cannot confirm booking while vehicle has an active auction",
          409
        );
      }

      await VehicleModel.findByIdAndUpdate(booking.vehicleId, {
        status: VehicleStatus.BOOKED,
      });

      // Auto-reject competing pending bookings for the same vehicle
      const competing = await BookingModel.find({
        vehicleId: booking.vehicleId,
        _id: { $ne: booking.id },
        status: BookingStatus.PENDING,
      });
      if (competing.length > 0) {
        await BookingModel.updateMany(
          {
            vehicleId: booking.vehicleId,
            _id: { $ne: booking.id },
            status: BookingStatus.PENDING,
          },
          {
            status: BookingStatus.REJECTED,
            adminNotes: "Another booking for this vehicle was confirmed.",
          }
        );
        for (const other of competing) {
          await createNotification({
            userId: other.customerId,
            title: "Booking Update",
            message: `Vehicle ${vehicle.title} was booked by another customer.`,
            type: NotificationType.BOOKING,
            referenceId: other.id,
          });
        }
      }
    } else if (
      (targetStatus === BookingStatus.CANCELLED ||
        targetStatus === BookingStatus.REJECTED) &&
      booking.status === BookingStatus.CONFIRMED &&
      vehicle.status === VehicleStatus.BOOKED
    ) {
      await VehicleModel.findByIdAndUpdate(booking.vehicleId, {
        status: VehicleStatus.AVAILABLE,
      });
    } else if (targetStatus === BookingStatus.COMPLETED) {
      await VehicleModel.findByIdAndUpdate(booking.vehicleId, {
        status: VehicleStatus.SOLD,
      });
      await VehicleHandoverModel.findOneAndUpdate(
        { vehicleId: booking.vehicleId },
        {
          $set: {
            status: HandoverStatus.PENDING_HANDOVER,
            notes: req.body.adminNotes ?? null,
          },
          $setOnInsert: {
            vehicleId: booking.vehicleId,
            saleType: HandoverSaleType.DIRECT_BOOKING,
            bookingId: booking.id,
            buyerUserId: booking.customerId,
            buyerName: customer.name,
            buyerPhone: booking.phone,
            finalPrice: vehicle.price,
            createdById: req.user!.id,
          },
        },
        { upsert: true, returnDocument: "after" }
      );
    }

    const savedDoc = await BookingModel.findByIdAndUpdate(
      booking.id,
      {
        status: targetStatus,
        adminNotes: req.body.adminNotes ?? booking.adminNotes,
        confirmedAt:
          targetStatus === BookingStatus.CONFIRMED ? new Date() : booking.confirmedAt,
        cancelledAt:
          targetStatus === BookingStatus.CANCELLED ? new Date() : booking.cancelledAt,
        completedAt:
          targetStatus === BookingStatus.COMPLETED ? new Date() : booking.completedAt,
      },
      { returnDocument: "after" }
    );

    const [updatedVehicle, updatedCustomer] = await Promise.all([
      VehicleModel.findById(booking.vehicleId),
      UserModel.findById(booking.customerId),
    ]);

    await createNotification({
      userId: booking.customerId,
      title: `Booking ${targetStatus}`,
      message: `Your free booking ${booking.bookingCode} for ${vehicle.title} is now ${targetStatus}.`,
      type: NotificationType.BOOKING,
      referenceId: booking.id,
    });

    await logActivity({
      actorId: req.user!.id,
      actorRole: UserRole.ADMIN,
      action: `BOOKING_${targetStatus}`,
      entityType: "BOOKING",
      entityId: booking.id,
    });

    res.json({
      success: true,
      data: {
        ...toPlain(savedDoc),
        vehicle: updatedVehicle ? toPlain(updatedVehicle) : null,
        customer: updatedCustomer ? toPlain(updatedCustomer) : null,
      },
    });
  })
);

// 5. Customers & Dealers Management
router.get(
  "/customers",
  asyncHandler(async (_req, res) => {
    const customers = toPlainMany(
      await UserModel.find({ role: UserRole.CUSTOMER })
        .select("name email phone city isActive createdAt")
        .sort({ createdAt: -1 })
    );
    const ids = customers.map((c) => c.id);
    const [bookingCounts, wishlistCounts, enquiryCounts] = await Promise.all([
      countByField(BookingModel, "customerId", ids),
      countByField(WishlistModel, "customerId", ids),
      countByField(EnquiryModel, "userId", ids),
    ]);

    const data = customers.map((c) => ({
      ...c,
      _count: {
        bookings: bookingCounts.get(c.id) ?? 0,
        wishlists: wishlistCounts.get(c.id) ?? 0,
        enquiries: enquiryCounts.get(c.id) ?? 0,
      },
    }));
    res.json({ success: true, data });
  })
);

router.patch(
  "/users/:id/toggle-active",
  validateBody(z.object({ isActive: z.boolean() })),
  asyncHandler(async (req, res) => {
    const userDoc = await UserModel.findByIdAndUpdate(
      req.params.id,
      { isActive: req.body.isActive },
      { returnDocument: "after" }
    ).select("name email role isActive");
    if (!userDoc) throw new AppError("User not found", 404);
    const user = toPlain(userDoc);

    await logActivity({
      actorId: req.user!.id,
      actorRole: UserRole.ADMIN,
      action: req.body.isActive ? "USER_ACTIVATED" : "USER_DEACTIVATED",
      entityType: "USER",
      entityId: user.id,
    });
    res.json({ success: true, data: user });
  })
);

router.get(
  "/dealers",
  asyncHandler(async (_req, res) => {
    const dealers = toPlainMany(
      await UserModel.find({ role: UserRole.DEALER })
        .select("name email phone city isActive createdAt")
        .sort({ createdAt: -1 })
    );
    const ids = dealers.map((d) => d.id);
    const [profileMap, allDealerBids, highestCounts, wonRows] = await Promise.all([
      mapByField(DealerProfileModel, "userId", ids),
      ids.length > 0
        ? BidModel.find({ dealerId: { $in: ids } }).select("dealerId auctionId")
        : Promise.resolve([]),
      countByField(AuctionModel, "highestBidderId", ids),
      ids.length > 0
        ? AuctionModel.aggregate([
            {
              $match: {
                highestBidderId: { $in: ids },
                status: AuctionStatus.APPROVED,
              },
            },
            { $group: { _id: "$highestBidderId", count: { $sum: 1 } } },
          ])
        : Promise.resolve([]),
    ]);

    const bidAuctionIds = Array.from(
      new Set(allDealerBids.map((b) => String(b.auctionId)).filter(Boolean))
    );
    const existingAuctionDocs =
      bidAuctionIds.length > 0
        ? await AuctionModel.find({ _id: { $in: bidAuctionIds } }).select("_id")
        : [];
    const existingAuctionIdSet = new Set(existingAuctionDocs.map((a) => String(a._id)));

    const validBidCounts = new Map<string, number>();
    const dealerAuctionSets = new Map<string, Set<string>>();
    for (const bid of allDealerBids) {
      const auctionId = String(bid.auctionId);
      if (!existingAuctionIdSet.has(auctionId)) continue;
      const dealerId = String(bid.dealerId);
      validBidCounts.set(dealerId, (validBidCounts.get(dealerId) ?? 0) + 1);
      const set = dealerAuctionSets.get(dealerId) ?? new Set<string>();
      set.add(auctionId);
      dealerAuctionSets.set(dealerId, set);
    }

    const wonCounts = new Map<string, number>();
    for (const row of wonRows) {
      wonCounts.set(String(row._id), Number(row.count));
    }

    const data = dealers.map((d) => ({
      ...d,
      dealerProfile: profileMap.get(d.id) ?? null,
      _count: {
        bids: validBidCounts.get(d.id) ?? 0,
        auctionsBid: dealerAuctionSets.get(d.id)?.size ?? 0,
        won: wonCounts.get(d.id) ?? 0,
        highestIn: highestCounts.get(d.id) ?? 0,
      },
    }));
    res.json({ success: true, data });
  })
);

router.post(
  "/dealers",
  validateBody(
    z.object({
      name: z.string().min(2),
      email: z.string().email(),
      phone: z.string().min(7),
      city: z.string().min(2),
      password: z.string().min(6),
      dealershipName: z.string().min(2),
      licenseNumber: z.string().min(3),
      address: z.string().min(5),
      approvalStatus: z
        .nativeEnum(DealerApprovalStatus)
        .default(DealerApprovalStatus.APPROVED),
    })
  ),
  asyncHandler(async (req, res) => {
    const email = req.body.email.toLowerCase().trim();
    const passwordHash = await bcrypt.hash(req.body.password, 10);
    const dealerDoc = await UserModel.create({
      name: req.body.name.trim(),
      email,
      phone: req.body.phone.trim(),
      city: req.body.city.trim(),
      passwordHash,
      role: UserRole.DEALER,
    });

    const profileDoc = await DealerProfileModel.create({
      userId: dealerDoc.id,
      dealershipName: req.body.dealershipName.trim(),
      licenseNumber: req.body.licenseNumber.trim(),
      address: req.body.address.trim(),
      city: req.body.city.trim(),
      approvalStatus: req.body.approvalStatus,
      approvedAt:
        req.body.approvalStatus === DealerApprovalStatus.APPROVED ? new Date() : null,
    });

    const dealer: Record<string, any> = {
      ...toPlain(dealerDoc),
      dealerProfile: toPlain(profileDoc),
    };

    await logActivity({
      actorId: req.user!.id,
      actorRole: UserRole.ADMIN,
      action: "DEALER_CREATED_BY_ADMIN",
      entityType: "USER",
      entityId: dealer.id,
    });
    res.status(201).json({ success: true, data: dealer });
  })
);

router.patch(
  "/dealers/:id/approval",
  validateBody(
    z.object({
      approvalStatus: z.nativeEnum(DealerApprovalStatus),
      notes: z.string().max(500).optional(),
    })
  ),
  asyncHandler(async (req, res) => {
    const profileDoc = await DealerProfileModel.findOneAndUpdate(
      { userId: req.params.id },
      {
        approvalStatus: req.body.approvalStatus,
        notes: req.body.notes ?? null,
        approvedAt:
          req.body.approvalStatus === DealerApprovalStatus.APPROVED ? new Date() : null,
      },
      { returnDocument: "after" }
    );
    if (!profileDoc) throw new AppError("Dealer profile not found", 404);

    await createNotification({
      userId: req.params.id,
      title: `Dealer Account ${req.body.approvalStatus}`,
      message: `Your dealer account status has been updated to ${req.body.approvalStatus}.`,
      type: NotificationType.SYSTEM,
    });
    await logActivity({
      actorId: req.user!.id,
      actorRole: UserRole.ADMIN,
      action: `DEALER_${req.body.approvalStatus}`,
      entityType: "USER",
      entityId: req.params.id,
    });
    res.json({ success: true, data: toPlain(profileDoc) });
  })
);

// 6. Auction Management (Create, Live Monitor, Start/End, Approve, Reject & Reschedule, Cancel)
router.get(
  "/auctions",
  asyncHandler(async (req, res) => {
    const status = req.query.status as AuctionStatus | undefined;
    const auctions = toPlainMany(
      await AuctionModel.find(status ? { status } : {}).sort({ createdAt: -1 })
    );

    const vehicleIds = auctions.map((a) => a.vehicleId);
    const bidderIds = auctions
      .map((a) => a.highestBidderId)
      .filter(Boolean) as string[];
    const auctionIds = auctions.map((a) => a.id);

    const [vehicleDocs, bidderDocs, profileMap, bidCounts] = await Promise.all([
      vehicleIds.length > 0
        ? VehicleModel.find({ _id: { $in: vehicleIds } })
        : Promise.resolve([]),
      bidderIds.length > 0
        ? UserModel.find({ _id: { $in: bidderIds } }).select("name phone")
        : Promise.resolve([]),
      mapByField(DealerProfileModel, "userId", bidderIds),
      countByField(BidModel, "auctionId", auctionIds),
    ]);

    const vehiclesWithImg = await attachVehicleMedia(toPlainMany(vehicleDocs), {
      limitImages: 1,
    });
    const vMap = new Map(vehiclesWithImg.map((v) => [v.id, v]));
    const bMap = new Map(toPlainMany(bidderDocs).map((u) => [u.id, u]));

    const data = auctions.map((a) => {
      const bidder = a.highestBidderId ? bMap.get(a.highestBidderId) : null;
      return {
        ...a,
        vehicle: vMap.get(a.vehicleId) ?? null,
        highestBidder: bidder
          ? {
              ...bidder,
              dealerProfile: profileMap.get(bidder.id) ?? null,
            }
          : null,
        _count: { bids: bidCounts.get(a.id) ?? 0 },
      };
    });

    res.json({ success: true, data });
  })
);

router.post(
  "/auctions",
  validateBody(
    z.object({
      vehicleId: z.string().uuid(),
      startsAt: z.string().datetime(),
      endsAt: z.string().datetime(),
      startingPrice: z.number().positive(),
      bidIncrement: z.number().positive(),
    })
  ),
  asyncHandler(async (req, res) => {
    const auction = await createAuction({
      vehicleId: req.body.vehicleId,
      startsAt: new Date(req.body.startsAt),
      endsAt: new Date(req.body.endsAt),
      startingPrice: req.body.startingPrice,
      bidIncrement: req.body.bidIncrement,
      adminId: req.user!.id,
    });
    res.status(201).json({ success: true, data: auction });
  })
);

router.get(
  "/auctions/:id",
  asyncHandler(async (req, res) => {
    const data = await getAuctionWithFullHistory(req.params.id);
    res.json({ success: true, data });
  })
);

router.post(
  "/auctions/:id/start",
  asyncHandler(async (req, res) => {
    const auction = await startAuctionNow(req.params.id, req.user!.id);
    res.json({ success: true, data: auction });
  })
);

router.post(
  "/auctions/:id/end",
  asyncHandler(async (req, res) => {
    const auction = await endAuctionNow(req.params.id, req.user!.id);
    res.json({ success: true, data: auction });
  })
);

router.post(
  "/auctions/:id/approve",
  validateBody(z.object({ notes: z.string().max(600).optional() })),
  asyncHandler(async (req, res) => {
    const auction = await approveHighestBid(
      req.params.id,
      req.user!.id,
      req.body.notes
    );
    res.json({ success: true, data: auction });
  })
);

router.post(
  "/auctions/:id/reject-reschedule",
  validateBody(
    z.object({
      startsAt: z.string().datetime(),
      endsAt: z.string().datetime(),
      startingPrice: z.number().positive(),
      bidIncrement: z.number().positive(),
      notes: z.string().max(600).optional(),
    })
  ),
  asyncHandler(async (req, res) => {
    const result = await rejectAndRescheduleAuction({
      auctionId: req.params.id,
      adminId: req.user!.id,
      startsAt: new Date(req.body.startsAt),
      endsAt: new Date(req.body.endsAt),
      startingPrice: req.body.startingPrice,
      bidIncrement: req.body.bidIncrement,
      notes: req.body.notes,
    });
    res.json({ success: true, data: result });
  })
);

router.post(
  "/auctions/:id/cancel",
  validateBody(z.object({ notes: z.string().max(600).optional() })),
  asyncHandler(async (req, res) => {
    const cancelled = await cancelAuction(req.params.id, req.user!.id, req.body.notes);
    res.json({ success: true, data: cancelled });
  })
);

// 7. Sales & Handover Management
router.get(
  "/handovers",
  asyncHandler(async (_req, res) => {
    const handovers = toPlainMany(
      await VehicleHandoverModel.find().sort({ createdAt: -1 })
    );
    const vehicleIds = handovers.map((h) => h.vehicleId);
    const buyerIds = handovers.map((h) => h.buyerUserId).filter(Boolean) as string[];
    const bookingIds = handovers.map((h) => h.bookingId).filter(Boolean) as string[];
    const auctionIds = handovers.map((h) => h.auctionId).filter(Boolean) as string[];

    const [vehicleDocs, buyerDocs, bookingDocs, auctionDocs] = await Promise.all([
      vehicleIds.length > 0
        ? VehicleModel.find({ _id: { $in: vehicleIds } })
        : Promise.resolve([]),
      buyerIds.length > 0
        ? UserModel.find({ _id: { $in: buyerIds } }).select("name email role")
        : Promise.resolve([]),
      bookingIds.length > 0
        ? BookingModel.find({ _id: { $in: bookingIds } }).select("bookingCode")
        : Promise.resolve([]),
      auctionIds.length > 0
        ? AuctionModel.find({ _id: { $in: auctionIds } }).select("auctionCode")
        : Promise.resolve([]),
    ]);

    const vehiclesWithImg = await attachVehicleMedia(toPlainMany(vehicleDocs), {
      limitImages: 1,
    });
    const vMap = new Map(vehiclesWithImg.map((v) => [v.id, v]));
    const uMap = new Map(toPlainMany(buyerDocs).map((u) => [u.id, u]));
    const bMap = new Map(toPlainMany(bookingDocs).map((b) => [b.id, b]));
    const aMap = new Map(toPlainMany(auctionDocs).map((a) => [a.id, a]));

    const data = handovers.map((h) => ({
      ...h,
      vehicle: vMap.get(h.vehicleId) ?? null,
      buyer: h.buyerUserId ? uMap.get(h.buyerUserId) ?? null : null,
      booking: h.bookingId
        ? { bookingCode: bMap.get(h.bookingId)?.bookingCode }
        : null,
      auction: h.auctionId
        ? { auctionCode: aMap.get(h.auctionId)?.auctionCode }
        : null,
    }));

    res.json({ success: true, data });
  })
);

router.post(
  "/handovers",
  validateBody(
    z.object({
      vehicleId: z.string().uuid(),
      buyerName: z.string().min(2),
      buyerPhone: z.string().min(7),
      finalPrice: z.number().int().positive(),
      deliveryAddress: z.string().optional(),
      documentsVerified: z.boolean().default(false),
      notes: z.string().optional(),
    })
  ),
  asyncHandler(async (req, res) => {
    const vehicle = await VehicleModel.findById(req.body.vehicleId);
    if (!vehicle) throw new AppError("Vehicle not found", 404);
    if (
      vehicle.status !== VehicleStatus.AVAILABLE &&
      vehicle.status !== VehicleStatus.BOOKED
    ) {
      throw new AppError(
        `Vehicle cannot be handed over from status ${vehicle.status}`,
        409
      );
    }

    const createdDoc = await VehicleHandoverModel.create({
      vehicleId: vehicle.id,
      saleType: HandoverSaleType.DIRECT_BOOKING,
      buyerName: req.body.buyerName.trim(),
      buyerPhone: req.body.buyerPhone.trim(),
      finalPrice: req.body.finalPrice,
      deliveryAddress: req.body.deliveryAddress?.trim() ?? null,
      documentsVerified: req.body.documentsVerified,
      notes: req.body.notes?.trim() ?? null,
      status: HandoverStatus.PENDING_HANDOVER,
      createdById: req.user!.id,
    });

    await VehicleModel.findByIdAndUpdate(vehicle.id, { status: VehicleStatus.SOLD });
    res.status(201).json({ success: true, data: toPlain(createdDoc) });
  })
);

router.patch(
  "/handovers/:id",
  validateBody(
    z.object({
      status: z.nativeEnum(HandoverStatus),
      handoverDate: z.string().datetime().optional(),
      deliveryAddress: z.string().optional(),
      documentsVerified: z.boolean().optional(),
      notes: z.string().optional(),
    })
  ),
  asyncHandler(async (req, res) => {
    const existing = await VehicleHandoverModel.findById(req.params.id);
    if (!existing) throw new AppError("Handover record not found", 404);

    const savedDoc = await VehicleHandoverModel.findByIdAndUpdate(
      existing.id,
      {
        status: req.body.status,
        handoverDate: req.body.handoverDate
          ? new Date(req.body.handoverDate)
          : req.body.status === HandoverStatus.HANDED_OVER
          ? new Date()
          : existing.handoverDate,
        deliveryAddress: req.body.deliveryAddress ?? existing.deliveryAddress,
        documentsVerified: req.body.documentsVerified ?? existing.documentsVerified,
        notes: req.body.notes ?? existing.notes,
      },
      { returnDocument: "after" }
    );

    if (req.body.status === HandoverStatus.HANDED_OVER) {
      await VehicleModel.findByIdAndUpdate(existing.vehicleId, {
        status: VehicleStatus.HANDED_OVER,
      });
      if (existing.bookingId) {
        await BookingModel.findByIdAndUpdate(existing.bookingId, {
          status: BookingStatus.COMPLETED,
          completedAt: new Date(),
        });
      }
    }

    await logActivity({
      actorId: req.user!.id,
      actorRole: UserRole.ADMIN,
      action: `HANDOVER_${req.body.status}`,
      entityType: "VEHICLE",
      entityId: existing.vehicleId,
    });

    res.json({ success: true, data: toPlain(savedDoc) });
  })
);

// 8. Enquiries Management
router.get(
  "/enquiries",
  asyncHandler(async (_req, res) => {
    const enquiries = toPlainMany(
      await EnquiryModel.find().sort({ createdAt: -1 })
    );
    const vehicleIds = enquiries
      .map((e) => e.vehicleId)
      .filter(Boolean) as string[];
    const userIds = enquiries.map((e) => e.userId).filter(Boolean) as string[];

    const [vehicleDocs, userDocs] = await Promise.all([
      vehicleIds.length > 0
        ? VehicleModel.find({ _id: { $in: vehicleIds } }).select("title type")
        : Promise.resolve([]),
      userIds.length > 0
        ? UserModel.find({ _id: { $in: userIds } }).select("name email")
        : Promise.resolve([]),
    ]);

    const vMap = new Map(toPlainMany(vehicleDocs).map((v) => [v.id, v]));
    const uMap = new Map(toPlainMany(userDocs).map((u) => [u.id, u]));

    const data = enquiries.map((e) => ({
      ...e,
      vehicle: e.vehicleId ? vMap.get(e.vehicleId) ?? null : null,
      user: e.userId ? uMap.get(e.userId) ?? null : null,
    }));
    res.json({ success: true, data });
  })
);

router.patch(
  "/enquiries/:id",
  validateBody(
    z.object({
      status: z.nativeEnum(EnquiryStatus),
      adminReply: z.string().max(1500).optional(),
    })
  ),
  asyncHandler(async (req, res) => {
    const updatedDoc = await EnquiryModel.findByIdAndUpdate(
      req.params.id,
      {
        status: req.body.status,
        ...(req.body.adminReply !== undefined
          ? { adminReply: req.body.adminReply, repliedAt: new Date() }
          : {}),
      },
      { returnDocument: "after" }
    );
    if (!updatedDoc) throw new AppError("Enquiry not found", 404);
    const updated = toPlain(updatedDoc);

    if (updated.userId && req.body.adminReply) {
      await createNotification({
        userId: updated.userId,
        title: "Reply to your enquiry",
        message: `${updated.subject}: ${req.body.adminReply.slice(0, 120)}`,
        type: NotificationType.ENQUIRY,
        referenceId: updated.id,
      });
    }
    res.json({ success: true, data: updated });
  })
);

// 9. Website Banners & Content Management
router.get(
  "/banners",
  asyncHandler(async (_req, res) => {
    const banners = toPlainMany(await BannerModel.find().sort({ sortOrder: 1 }));
    res.json({ success: true, data: banners });
  })
);

router.post(
  "/banners",
  validateBody(
    z.object({
      title: z.string().min(2).max(140),
      subtitle: z.string().min(2).max(300),
      badgeText: z.string().max(60).optional(),
      imageUrl: z.string().min(1),
      ctaLabel: z.string().max(60).optional(),
      ctaLink: z.string().max(200).optional(),
      sortOrder: z.number().int().default(0),
      isActive: z.boolean().default(true),
    })
  ),
  asyncHandler(async (req, res) => {
    const bannerDoc = await BannerModel.create(req.body);
    res.status(201).json({ success: true, data: toPlain(bannerDoc) });
  })
);

router.put(
  "/banners/:id",
  validateBody(
    z.object({
      title: z.string().min(2).max(140).optional(),
      subtitle: z.string().min(2).max(300).optional(),
      badgeText: z.string().max(60).nullable().optional(),
      imageUrl: z.string().min(1).optional(),
      ctaLabel: z.string().max(60).nullable().optional(),
      ctaLink: z.string().max(200).nullable().optional(),
      sortOrder: z.number().int().optional(),
      isActive: z.boolean().optional(),
    })
  ),
  asyncHandler(async (req, res) => {
    const bannerDoc = await BannerModel.findByIdAndUpdate(req.params.id, req.body, {
      returnDocument: "after",
    });
    if (!bannerDoc) throw new AppError("Banner not found", 404);
    res.json({ success: true, data: toPlain(bannerDoc) });
  })
);

router.delete(
  "/banners/:id",
  asyncHandler(async (req, res) => {
    const deleted = await BannerModel.findByIdAndDelete(req.params.id);
    if (!deleted) throw new AppError("Banner not found", 404);
    res.json({ success: true });
  })
);

router.get(
  "/content",
  asyncHandler(async (_req, res) => {
    const contents = toPlainMany(await SiteContentModel.find().sort({ key: 1 }));
    res.json({ success: true, data: contents });
  })
);

router.put(
  "/content",
  validateBody(
    z.object({
      key: z.string().min(2).max(80),
      title: z.string().min(2).max(150),
      content: z.string().min(1),
      isActive: z.boolean().default(true),
    })
  ),
  asyncHandler(async (req, res) => {
    const itemDoc = await SiteContentModel.findOneAndUpdate(
      { key: req.body.key },
      {
        $set: {
          title: req.body.title,
          content: req.body.content,
          isActive: req.body.isActive,
        },
        $setOnInsert: { key: req.body.key },
      },
      { upsert: true, returnDocument: "after" }
    );
    res.json({ success: true, data: toPlain(itemDoc) });
  })
);

// 10. Business Reports & Activity Logs
router.get(
  "/reports",
  asyncHandler(async (_req, res) => {
    const [
      inventoryAgg,
      rawAuctions,
      bookingAgg,
      rawHandovers,
      topBrandsAgg,
    ] = await Promise.all([
      VehicleModel.aggregate([
        {
          $group: {
            _id: { type: "$type", status: "$status" },
            count: { $sum: 1 },
            avgPrice: { $avg: "$price" },
          },
        },
      ]),
      AuctionModel.find().sort({ createdAt: -1 }),
      BookingModel.aggregate([{ $group: { _id: "$status", count: { $sum: 1 } } }]),
      VehicleHandoverModel.find().sort({ createdAt: -1 }),
      VehicleModel.aggregate([
        { $group: { _id: "$brand", count: { $sum: 1 } } },
        { $sort: { count: -1 } },
        { $limit: 10 },
      ]),
    ]);

    const auctionsPlain = toPlainMany(rawAuctions);
    const handoversPlain = toPlainMany(rawHandovers);

    const vehicleIds = Array.from(
      new Set([
        ...auctionsPlain.map((a) => a.vehicleId),
        ...handoversPlain.map((h) => h.vehicleId),
      ])
    );
    const bidderIds = auctionsPlain
      .map((a) => a.highestBidderId)
      .filter(Boolean) as string[];

    const [vehicleDocs, bidderDocs, profileMap, bidCounts] = await Promise.all([
      vehicleIds.length > 0
        ? VehicleModel.find({ _id: { $in: vehicleIds } }).select("title type brand code")
        : Promise.resolve([]),
      bidderIds.length > 0
        ? UserModel.find({ _id: { $in: bidderIds } }).select("name")
        : Promise.resolve([]),
      mapByField(DealerProfileModel, "userId", bidderIds, "userId dealershipName"),
      countByField(
        BidModel,
        "auctionId",
        auctionsPlain.map((a) => a.id)
      ),
    ]);

    const vMap = new Map(toPlainMany(vehicleDocs).map((v) => [v.id, v]));
    const bMap = new Map(toPlainMany(bidderDocs).map((u) => [u.id, u]));

    const inventorySummary = inventoryAgg.map((r) => ({
      type: r._id.type,
      status: r._id.status,
      _count: { _all: r.count },
      _avg: { price: r.avgPrice },
    }));

    const auctionSummary = auctionsPlain.map((a) => {
      const v = vMap.get(a.vehicleId);
      const hb = a.highestBidderId ? bMap.get(a.highestBidderId) : null;
      const prof = a.highestBidderId ? profileMap.get(a.highestBidderId) : null;
      return {
        ...a,
        vehicle: v ? { title: v.title, type: v.type, brand: v.brand } : null,
        highestBidder: hb
          ? {
              name: hb.name,
              dealerProfile: prof ? { dealershipName: prof.dealershipName } : null,
            }
          : null,
        _count: { bids: bidCounts.get(a.id) ?? 0 },
      };
    });

    const bookingSummary = bookingAgg.map((r) => ({
      status: r._id,
      _count: { _all: r.count },
    }));

    const handoverSummary = handoversPlain.map((h) => {
      const v = vMap.get(h.vehicleId);
      return {
        ...h,
        vehicle: v ? { title: v.title, type: v.type, code: v.code } : null,
      };
    });

    const topBrands = topBrandsAgg.map((r) => ({
      brand: r._id,
      _count: { _all: r.count },
    }));

    res.json({
      success: true,
      data: {
        inventorySummary,
        auctionSummary,
        bookingSummary,
        handoverSummary,
        topBrands,
      },
    });
  })
);

router.get(
  "/activity-logs",
  asyncHandler(async (_req, res) => {
    const logs = toPlainMany(
      await ActivityLogModel.find().sort({ createdAt: -1 }).limit(100)
    );
    const actorIds = logs.map((l) => l.actorId).filter(Boolean) as string[];
    const actorDocs =
      actorIds.length > 0
        ? await UserModel.find({ _id: { $in: actorIds } }).select("name email role")
        : [];
    const aMap = new Map(toPlainMany(actorDocs).map((u) => [u.id, u]));

    const data = logs.map((l) => ({
      ...l,
      actor: l.actorId ? aMap.get(l.actorId) ?? null : null,
    }));
    res.json({ success: true, data });
  })
);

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

void groupByField;

export default router;
