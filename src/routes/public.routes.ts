import { Router } from "express";
import { z } from "zod";
import {
  FuelType,
  NotificationType,
  TransmissionType,
  UserRole,
  VehicleStatus,
  VehicleType,
} from "../types/enums";
import {
  BannerModel,
  BookingModel,
  EnquiryModel,
  SiteContentModel,
  UserModel,
  VehicleDocumentModel,
  VehicleModel,
  WishlistModel,
} from "../models";
import { optionalAuthenticate } from "../middleware/auth";
import { AppError, asyncHandler } from "../middleware/errorHandler";
import { validateBody } from "../middleware/validate";
import { createNotification } from "../services/notification.service";
import {
  attachVehicleMedia,
  countByField,
  escapeRegex,
  toPlain,
  toPlainMany,
} from "../utils/dbHelpers";

const router = Router();

// Homepage banners & site content
router.get(
  "/home",
  asyncHandler(async (_req, res) => {
    const activeStatuses = [
      VehicleStatus.AVAILABLE,
      VehicleStatus.IN_AUCTION,
      VehicleStatus.BOOKED,
    ];

    const [banners, contents, rawFeaturedCars, rawFeaturedBikes, statsAgg] =
      await Promise.all([
        BannerModel.find({ isActive: true }).sort({ sortOrder: 1 }),
        SiteContentModel.find({ isActive: true }),
        VehicleModel.find({
          isPublished: true,
          type: VehicleType.CAR,
          status: { $in: activeStatuses },
        })
          .sort({ isFeatured: -1, createdAt: -1 })
          .limit(6),
        VehicleModel.find({
          isPublished: true,
          type: VehicleType.BIKE,
          status: { $in: activeStatuses },
        })
          .sort({ isFeatured: -1, createdAt: -1 })
          .limit(6),
        VehicleModel.aggregate([
          { $match: { isPublished: true, status: VehicleStatus.AVAILABLE } },
          { $group: { _id: "$type", count: { $sum: 1 } } },
        ]),
      ]);

    const [featuredCars, featuredBikes] = await Promise.all([
      attachVehicleMedia(toPlainMany(rawFeaturedCars)),
      attachVehicleMedia(toPlainMany(rawFeaturedBikes)),
    ]);

    const availableCounts = statsAgg.map((s) => ({
      type: s._id,
      _count: { _all: s.count },
    }));

    res.json({
      success: true,
      data: {
        banners: toPlainMany(banners),
        contents: toPlainMany(contents),
        featuredCars,
        featuredBikes,
        availableCounts,
      },
    });
  })
);

// List published vehicles with rich search & filtering
router.get(
  "/vehicles",
  optionalAuthenticate,
  asyncHandler(async (req, res) => {
    const {
      type,
      brand,
      fuelType,
      transmission,
      status,
      city,
      q,
      minPrice,
      maxPrice,
      minYear,
      maxYear,
      maxKm,
      featured,
      sort = "newest",
      page = "1",
      limit = "12",
    } = req.query as Record<string, string | undefined>;

    const filter: Record<string, unknown> = {
      isPublished: true,
      status: status ? status : { $ne: VehicleStatus.ARCHIVED },
    };

    if (type && Object.values(VehicleType).includes(type as VehicleType)) {
      filter.type = type;
    }
    if (brand) {
      filter.brand = { $regex: `^${escapeRegex(brand.trim())}$`, $options: "i" };
    }
    if (fuelType && Object.values(FuelType).includes(fuelType as FuelType)) {
      filter.fuelType = fuelType;
    }
    if (
      transmission &&
      Object.values(TransmissionType).includes(transmission as TransmissionType)
    ) {
      filter.transmission = transmission;
    }
    if (city) {
      filter.registrationCity = { $regex: escapeRegex(city.trim()), $options: "i" };
    }
    if (featured === "true") {
      filter.isFeatured = true;
    }
    if (minPrice || maxPrice) {
      const priceCond: Record<string, number> = {};
      if (minPrice) priceCond.$gte = Number(minPrice);
      if (maxPrice) priceCond.$lte = Number(maxPrice);
      filter.price = priceCond;
    }
    if (minYear || maxYear) {
      const yearCond: Record<string, number> = {};
      if (minYear) yearCond.$gte = Number(minYear);
      if (maxYear) yearCond.$lte = Number(maxYear);
      filter.year = yearCond;
    }
    if (maxKm) {
      filter.mileageKm = { $lte: Number(maxKm) };
    }
    if (q && q.trim()) {
      const regex = { $regex: escapeRegex(q.trim()), $options: "i" };
      filter.$or = [
        { title: regex },
        { brand: regex },
        { model: regex },
        { registrationCity: regex },
      ];
    }

    let sortObj: Record<string, 1 | -1> = { createdAt: -1 };
    if (sort === "price_asc") sortObj = { price: 1 };
    else if (sort === "price_desc") sortObj = { price: -1 };
    else if (sort === "year_desc") sortObj = { year: -1 };
    else if (sort === "km_asc") sortObj = { mileageKm: 1 };

    const pageNum = Math.max(1, Number(page) || 1);
    const limitNum = Math.min(48, Math.max(1, Number(limit) || 12));
    const skip = (pageNum - 1) * limitNum;

    const brandFilter: Record<string, unknown> = { isPublished: true };
    if (filter.type) brandFilter.type = filter.type;

    const [rawItems, total, distinctBrands] = await Promise.all([
      VehicleModel.find(filter).sort(sortObj).skip(skip).limit(limitNum),
      VehicleModel.countDocuments(filter),
      VehicleModel.distinct("brand", brandFilter),
    ]);

    const plainItems = toPlainMany(rawItems);
    const [withImages, docCountMap] = await Promise.all([
      attachVehicleMedia(plainItems as Array<{ id: string } & Record<string, any>>),
      countByField(
        VehicleDocumentModel,
        "vehicleId",
        plainItems.map((v) => v.id)
      ),
    ]);

    let wishlistedIds = new Set<string>();
    if (req.user?.role === UserRole.CUSTOMER) {
      const w = await WishlistModel.find({ customerId: req.user.id }).select("vehicleId");
      wishlistedIds = new Set(w.map((x) => x.vehicleId));
    }

    res.json({
      success: true,
      data: {
        items: withImages.map((v) => ({
          ...v,
          _count: { documents: docCountMap.get(v.id) ?? 0 },
          registrationNumber: String(v.registrationNumber).slice(0, 4) + "••••",
          isWishlisted: wishlistedIds.has(v.id),
        })),
        pagination: {
          total,
          page: pageNum,
          limit: limitNum,
          totalPages: Math.ceil(total / limitNum),
        },
        facets: {
          brands: distinctBrands.sort(),
        },
      },
    });
  })
);

// Single published vehicle details
router.get(
  "/vehicles/:id",
  optionalAuthenticate,
  asyncHandler(async (req, res) => {
    const vehicleDoc = await VehicleModel.findOne({
      _id: req.params.id,
      isPublished: true,
      status: { $ne: VehicleStatus.ARCHIVED },
    });

    if (!vehicleDoc) {
      throw new AppError("Vehicle not found", 404);
    }

    const vehiclePlain = toPlain(vehicleDoc);
    const [vehicleWithMedia] = await attachVehicleMedia([vehiclePlain], {
      includeDocuments: true,
    });

    const documents = (vehicleWithMedia.documents ?? []).map((d: Record<string, any>) => ({
      id: d.id,
      docType: d.docType,
      title: d.title,
      isVerified: d.isVerified,
      uploadedAt: d.uploadedAt,
    }));

    let isWishlisted = false;
    let existingBooking = null;
    if (req.user?.role === UserRole.CUSTOMER) {
      const [wish, booking] = await Promise.all([
        WishlistModel.findOne({
          customerId: req.user.id,
          vehicleId: vehiclePlain.id,
        }),
        BookingModel.findOne({
          customerId: req.user.id,
          vehicleId: vehiclePlain.id,
          status: { $in: ["PENDING", "CONFIRMED"] },
        }),
      ]);
      isWishlisted = Boolean(wish);
      existingBooking = booking ? toPlain(booking) : null;
    }

    const similarDocs = await VehicleModel.find({
      isPublished: true,
      type: vehiclePlain.type,
      _id: { $ne: vehiclePlain.id },
      status: VehicleStatus.AVAILABLE,
    }).limit(4);
    const similar = await attachVehicleMedia(toPlainMany(similarDocs));

    res.json({
      success: true,
      data: {
        vehicle: {
          ...vehicleWithMedia,
          documents,
          registrationNumber:
            String(vehiclePlain.registrationNumber).slice(0, 4) + "••••",
          isWishlisted,
          existingBooking,
        },
        similar,
      },
    });
  })
);

// Submit contact or vehicle enquiry
router.post(
  "/enquiries",
  optionalAuthenticate,
  validateBody(
    z.object({
      vehicleId: z.string().uuid().optional(),
      name: z.string().min(2).max(80),
      email: z.string().email(),
      phone: z.string().min(7).max(20),
      subject: z.string().min(3).max(120),
      message: z.string().min(5).max(1500),
    })
  ),
  asyncHandler(async (req, res) => {
    if (req.body.vehicleId) {
      const v = await VehicleModel.findById(req.body.vehicleId);
      if (!v) throw new AppError("Referenced vehicle not found", 404);
    }

    const enquiryDoc = await EnquiryModel.create({
      userId: req.user?.id ?? null,
      vehicleId: req.body.vehicleId ?? null,
      name: req.body.name.trim(),
      email: req.body.email.trim(),
      phone: req.body.phone.trim(),
      subject: req.body.subject.trim(),
      message: req.body.message.trim(),
    });
    const enquiry = toPlain(enquiryDoc);

    // Notify admins
    const admins = await UserModel.find({ role: UserRole.ADMIN, isActive: true }).select(
      "_id"
    );
    for (const admin of admins) {
      await createNotification({
        userId: admin.id,
        title: "New Customer Enquiry",
        message: `${enquiry.name}: ${enquiry.subject}`,
        type: NotificationType.ENQUIRY,
        referenceId: enquiry.id,
      });
    }

    res.status(201).json({
      success: true,
      message: "Enquiry submitted successfully. Our team will contact you shortly.",
      data: enquiry,
    });
  })
);

export default router;
