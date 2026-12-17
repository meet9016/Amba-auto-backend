import { Router } from "express";
import { z } from "zod";
import {
  AuctionStatus,
  BookingStatus,
  NotificationType,
  UserRole,
  VehicleStatus,
} from "../types/enums";
import {
  AuctionModel,
  BookingModel,
  EnquiryModel,
  NotificationModel,
  UserModel,
  VehicleHandoverModel,
  VehicleModel,
  WishlistModel,
} from "../models";
import { authenticate, authorize } from "../middleware/auth";
import { AppError, asyncHandler } from "../middleware/errorHandler";
import { validateBody } from "../middleware/validate";
import { logActivity } from "../services/activity.service";
import { createNotification } from "../services/notification.service";
import {
  attachVehicleMedia,
  mapByField,
  toPlain,
  toPlainMany,
} from "../utils/dbHelpers";

const router = Router();
router.use(authenticate, authorize(UserRole.CUSTOMER));

function generateBookingCode() {
  const rand = Math.floor(1000 + Math.random() * 9000);
  return `BK-${new Date().getFullYear()}-${rand}-${Date.now().toString().slice(-3)}`;
}

// Wishlist: list
router.get(
  "/wishlist",
  asyncHandler(async (req, res) => {
    const items = toPlainMany(
      await WishlistModel.find({ customerId: req.user!.id }).sort({ createdAt: -1 })
    );
    const vehicleIds = items.map((i) => i.vehicleId);
    const vehicleDocs =
      vehicleIds.length > 0
        ? await VehicleModel.find({ _id: { $in: vehicleIds } })
        : [];
    const vehiclesWithImages = await attachVehicleMedia(toPlainMany(vehicleDocs));
    const vMap = new Map(vehiclesWithImages.map((v) => [v.id, v]));

    const enriched = items.map((item) => ({
      ...item,
      vehicle: vMap.get(item.vehicleId) ?? null,
    }));

    res.json({ success: true, data: enriched });
  })
);

// Wishlist: toggle
router.post(
  "/wishlist/toggle",
  validateBody(z.object({ vehicleId: z.string().uuid() })),
  asyncHandler(async (req, res) => {
    const vehicle = await VehicleModel.findOne({
      _id: req.body.vehicleId,
      isPublished: true,
    });
    if (!vehicle) throw new AppError("Vehicle not found", 404);

    const existing = await WishlistModel.findOne({
      customerId: req.user!.id,
      vehicleId: vehicle.id,
    });

    if (existing) {
      await WishlistModel.deleteOne({ _id: existing.id });
      return res.json({ success: true, data: { wishlisted: false } });
    }

    await WishlistModel.create({
      customerId: req.user!.id,
      vehicleId: vehicle.id,
    });
    return res.status(201).json({ success: true, data: { wishlisted: true } });
  })
);

// Free vehicle booking request (Zero deposit, duplicate & conflict prevention)
router.post(
  "/bookings",
  validateBody(
    z.object({
      vehicleId: z.string().uuid(),
      preferredDate: z.string().datetime().optional(),
      phone: z.string().min(7).max(20).optional(),
      customerNotes: z.string().max(800).optional(),
    })
  ),
  asyncHandler(async (req, res) => {
    const customerId = req.user!.id;

    const vehicle = await VehicleModel.findById(req.body.vehicleId);
    if (!vehicle || !vehicle.isPublished) {
      throw new AppError("Vehicle is not available for booking", 404);
    }
    if (vehicle.status !== VehicleStatus.AVAILABLE) {
      throw new AppError(
        `This vehicle cannot be booked because its status is ${vehicle.status}`,
        409
      );
    }

    const activeAuction = await AuctionModel.findOne({
      vehicleId: vehicle.id,
      status: {
        $in: [
          AuctionStatus.SCHEDULED,
          AuctionStatus.LIVE,
          AuctionStatus.ENDED_PENDING_APPROVAL,
        ],
      },
    });
    if (activeAuction) {
      throw new AppError("This vehicle is currently reserved for an auction", 409);
    }

    const duplicate = await BookingModel.findOne({
      vehicleId: vehicle.id,
      customerId,
      status: { $in: [BookingStatus.PENDING, BookingStatus.CONFIRMED] },
    });
    if (duplicate) {
      throw new AppError(
        "You already have an active booking request for this vehicle",
        409
      );
    }

    const customerDoc = await UserModel.findById(customerId).select("phone");
    const contactPhone = req.body.phone?.trim() || customerDoc?.phone?.trim() || "N/A";

    const createdDoc = await BookingModel.create({
      bookingCode: generateBookingCode(),
      vehicleId: vehicle.id,
      customerId,
      preferredDate: req.body.preferredDate ? new Date(req.body.preferredDate) : null,
      phone: contactPhone,
      customerNotes: req.body.customerNotes?.trim() ?? null,
      status: BookingStatus.PENDING,
    });

    const [vehicleWithImages] = await attachVehicleMedia([toPlain(vehicle)]);
    const booking: Record<string, any> = {
      ...toPlain(createdDoc),
      vehicle: vehicleWithImages,
    };

    await logActivity({
      actorId: customerId,
      actorRole: UserRole.CUSTOMER,
      action: "BOOKING_REQUESTED",
      entityType: "BOOKING",
      entityId: booking.id,
      details: { vehicleId: vehicle.id, bookingCode: booking.bookingCode },
    });

    const admins = await UserModel.find({ role: UserRole.ADMIN, isActive: true }).select(
      "_id"
    );
    for (const admin of admins) {
      await createNotification({
        userId: admin.id,
        title: "New Free Booking Request",
        message: `${req.user!.name} requested booking ${booking.bookingCode} for ${vehicle.title}.`,
        type: NotificationType.BOOKING,
        referenceId: booking.id,
      });
    }

    res.status(201).json({
      success: true,
      message: "Free booking request submitted! Track status from your dashboard.",
      data: booking,
    });
  })
);

// Customer bookings list
router.get(
  "/bookings",
  asyncHandler(async (req, res) => {
    const bookings = toPlainMany(
      await BookingModel.find({ customerId: req.user!.id }).sort({ createdAt: -1 })
    );
    const vehicleIds = bookings.map((b) => b.vehicleId);
    const bookingIds = bookings.map((b) => b.id);

    const [vehicleDocs, handoverMap] = await Promise.all([
      vehicleIds.length > 0
        ? VehicleModel.find({ _id: { $in: vehicleIds } })
        : Promise.resolve([]),
      mapByField(VehicleHandoverModel, "bookingId", bookingIds),
    ]);

    const vehiclesWithImages = await attachVehicleMedia(toPlainMany(vehicleDocs));
    const vMap = new Map(vehiclesWithImages.map((v) => [v.id, v]));

    const enriched = bookings.map((b) => ({
      ...b,
      vehicle: vMap.get(b.vehicleId) ?? null,
      handover: handoverMap.get(b.id) ?? null,
    }));

    res.json({ success: true, data: enriched });
  })
);

// Customer cancels own pending/confirmed booking
router.patch(
  "/bookings/:id/cancel",
  asyncHandler(async (req, res) => {
    const booking = await BookingModel.findOne({
      _id: req.params.id,
      customerId: req.user!.id,
    });
    if (!booking) throw new AppError("Booking not found", 404);
    if (
      booking.status !== BookingStatus.PENDING &&
      booking.status !== BookingStatus.CONFIRMED
    ) {
      throw new AppError(
        `Booking cannot be cancelled from status ${booking.status}`,
        409
      );
    }

    const cancelledDoc = await BookingModel.findByIdAndUpdate(
      booking.id,
      { status: BookingStatus.CANCELLED, cancelledAt: new Date() },
      { returnDocument: "after" }
    );

    const vehicle = await VehicleModel.findById(booking.vehicleId);
    if (
      booking.status === BookingStatus.CONFIRMED &&
      vehicle?.status === VehicleStatus.BOOKED
    ) {
      await VehicleModel.findByIdAndUpdate(booking.vehicleId, {
        status: VehicleStatus.AVAILABLE,
      });
    }

    await logActivity({
      actorId: req.user!.id,
      actorRole: UserRole.CUSTOMER,
      action: "BOOKING_CANCELLED_BY_CUSTOMER",
      entityType: "BOOKING",
      entityId: booking.id,
    });

    res.json({ success: true, data: toPlain(cancelledDoc) });
  })
);

// Customer enquiries
router.get(
  "/enquiries",
  asyncHandler(async (req, res) => {
    const enquiries = toPlainMany(
      await EnquiryModel.find({ userId: req.user!.id }).sort({ createdAt: -1 })
    );
    const vehicleIds = enquiries
      .map((e) => e.vehicleId)
      .filter(Boolean) as string[];
    const vDocs =
      vehicleIds.length > 0
        ? await VehicleModel.find({ _id: { $in: vehicleIds } }).select("title type")
        : [];
    const vMap = new Map(toPlainMany(vDocs).map((v) => [v.id, v]));

    const enriched = enquiries.map((e) => ({
      ...e,
      vehicle: e.vehicleId ? vMap.get(e.vehicleId) ?? null : null,
    }));

    res.json({ success: true, data: enriched });
  })
);

// Notifications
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
