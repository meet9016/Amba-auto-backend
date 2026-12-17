import { randomUUID } from "crypto";
import mongoose, { Model, Schema, SchemaDefinition, SchemaOptions } from "mongoose";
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

function baseTransform(_doc: unknown, ret: Record<string, unknown>) {
  ret.id = ret._id;
  delete ret._id;
  delete ret.__v;
  return ret;
}

function buildSchema(
  definition: SchemaDefinition,
  collection: string,
  timestamps: SchemaOptions["timestamps"] = true
) {
  const schema = new Schema(
    {
      _id: { type: String, default: () => randomUUID() },
      ...definition,
    },
    {
      collection,
      timestamps,
      versionKey: false,
      toJSON: { virtuals: true, transform: baseTransform },
      toObject: { virtuals: true, transform: baseTransform },
    }
  );
  return schema;
}

// 1. User
const userSchema = buildSchema(
  {
    name: { type: String, required: true },
    email: { type: String, required: true, unique: true },
    phone: { type: String, default: null },
    city: { type: String, default: null },
    passwordHash: { type: String, required: true },
    role: { type: String, enum: Object.values(UserRole), default: UserRole.CUSTOMER },
    isActive: { type: Boolean, default: true },
  },
  "User"
);
userSchema.index({ role: 1 });

// 2. DealerProfile
const dealerProfileSchema = buildSchema(
  {
    userId: { type: String, required: true, unique: true, ref: "User" },
    dealershipName: { type: String, required: true },
    licenseNumber: { type: String, required: true },
    address: { type: String, required: true },
    city: { type: String, required: true },
    approvalStatus: {
      type: String,
      enum: Object.values(DealerApprovalStatus),
      default: DealerApprovalStatus.PENDING,
    },
    approvedAt: { type: Date, default: null },
    notes: { type: String, default: null },
  },
  "DealerProfile"
);
dealerProfileSchema.index({ approvalStatus: 1 });

// 3. Vehicle
const vehicleSchema = buildSchema(
  {
    code: { type: String, required: true, unique: true },
    type: { type: String, enum: Object.values(VehicleType), required: true },
    title: { type: String, required: true },
    brand: { type: String, required: true },
    model: { type: String, required: true },
    variant: { type: String, default: null },
    year: { type: Number, required: true },
    price: { type: Number, required: true },
    mileageKm: { type: Number, required: true },
    fuelType: { type: String, enum: Object.values(FuelType), required: true },
    transmission: { type: String, enum: Object.values(TransmissionType), required: true },
    engineCc: { type: Number, default: null },
    color: { type: String, required: true },
    ownersCount: { type: Number, default: 1 },
    registrationNumber: { type: String, required: true },
    registrationCity: { type: String, required: true },
    description: { type: String, required: true },
    highlights: { type: [String], default: [] },
    specifications: { type: Schema.Types.Mixed, default: {} },
    status: {
      type: String,
      enum: Object.values(VehicleStatus),
      default: VehicleStatus.AVAILABLE,
    },
    isPublished: { type: Boolean, default: false },
    isFeatured: { type: Boolean, default: false },
  },
  "Vehicle"
);
vehicleSchema.index({ type: 1, isPublished: 1, status: 1 });
vehicleSchema.index({ brand: 1 });
vehicleSchema.index({ price: 1 });

// 4. VehicleImage
const vehicleImageSchema = buildSchema(
  {
    vehicleId: { type: String, required: true, ref: "Vehicle" },
    url: { type: String, required: true },
    isPrimary: { type: Boolean, default: false },
    sortOrder: { type: Number, default: 0 },
  },
  "VehicleImage",
  { createdAt: true, updatedAt: false }
);
vehicleImageSchema.index({ vehicleId: 1 });

// 5. VehicleDocument
const vehicleDocumentSchema = buildSchema(
  {
    vehicleId: { type: String, required: true, ref: "Vehicle" },
    docType: { type: String, enum: Object.values(DocumentType), required: true },
    title: { type: String, required: true },
    fileUrl: { type: String, required: true },
    isVerified: { type: Boolean, default: false },
    uploadedAt: { type: Date, default: () => new Date() },
  },
  "VehicleDocument",
  false
);
vehicleDocumentSchema.index({ vehicleId: 1 });

// 6. Booking
const bookingSchema = buildSchema(
  {
    bookingCode: { type: String, required: true, unique: true },
    vehicleId: { type: String, required: true, ref: "Vehicle" },
    customerId: { type: String, required: true, ref: "User" },
    preferredDate: { type: Date, default: null },
    phone: { type: String, required: true },
    customerNotes: { type: String, default: null },
    adminNotes: { type: String, default: null },
    status: {
      type: String,
      enum: Object.values(BookingStatus),
      default: BookingStatus.PENDING,
    },
    confirmedAt: { type: Date, default: null },
    cancelledAt: { type: Date, default: null },
    completedAt: { type: Date, default: null },
  },
  "Booking"
);
bookingSchema.index({ vehicleId: 1, status: 1 });
bookingSchema.index({ customerId: 1, status: 1 });

// 7. Wishlist
const wishlistSchema = buildSchema(
  {
    customerId: { type: String, required: true, ref: "User" },
    vehicleId: { type: String, required: true, ref: "Vehicle" },
  },
  "Wishlist",
  { createdAt: true, updatedAt: false }
);
wishlistSchema.index({ customerId: 1, vehicleId: 1 }, { unique: true });
wishlistSchema.index({ customerId: 1 });

// 8. Auction
const auctionSchema = buildSchema(
  {
    auctionCode: { type: String, required: true, unique: true },
    vehicleId: { type: String, required: true, ref: "Vehicle" },
    roundNumber: { type: Number, default: 1 },
    previousAuctionId: { type: String, default: null, ref: "Auction" },
    startsAt: { type: Date, required: true },
    endsAt: { type: Date, required: true },
    startingPrice: { type: Number, required: true },
    bidIncrement: { type: Number, required: true },
    currentHighestBid: { type: Number, default: null },
    highestBidderId: { type: String, default: null, ref: "User" },
    status: {
      type: String,
      enum: Object.values(AuctionStatus),
      default: AuctionStatus.SCHEDULED,
    },
    adminDecisionNotes: { type: String, default: null },
    decidedAt: { type: Date, default: null },
    decidedById: { type: String, default: null, ref: "User" },
  },
  "Auction"
);
auctionSchema.index(
  { previousAuctionId: 1 },
  { unique: true, partialFilterExpression: { previousAuctionId: { $type: "string" } } }
);
auctionSchema.index({ vehicleId: 1, status: 1 });
auctionSchema.index({ status: 1, startsAt: 1, endsAt: 1 });

// 9. Bid
const bidSchema = buildSchema(
  {
    auctionId: { type: String, required: true, ref: "Auction" },
    vehicleId: { type: String, required: true, ref: "Vehicle" },
    dealerId: { type: String, required: true, ref: "User" },
    amount: { type: Number, required: true },
    roundNumber: { type: Number, default: 1 },
    isWinning: { type: Boolean, default: false },
  },
  "Bid",
  { createdAt: true, updatedAt: false }
);
bidSchema.index({ auctionId: 1, amount: -1 });
bidSchema.index({ vehicleId: 1, createdAt: -1 });
bidSchema.index({ dealerId: 1 });

// 10. VehicleHandover
const vehicleHandoverSchema = buildSchema(
  {
    vehicleId: { type: String, required: true, unique: true, ref: "Vehicle" },
    saleType: { type: String, enum: Object.values(HandoverSaleType), required: true },
    bookingId: { type: String, default: null, ref: "Booking" },
    auctionId: { type: String, default: null, ref: "Auction" },
    buyerUserId: { type: String, default: null, ref: "User" },
    buyerName: { type: String, required: true },
    buyerPhone: { type: String, required: true },
    finalPrice: { type: Number, required: true },
    handoverDate: { type: Date, default: null },
    deliveryAddress: { type: String, default: null },
    documentsVerified: { type: Boolean, default: false },
    notes: { type: String, default: null },
    status: {
      type: String,
      enum: Object.values(HandoverStatus),
      default: HandoverStatus.PENDING_HANDOVER,
    },
    createdById: { type: String, required: true, ref: "User" },
  },
  "VehicleHandover"
);
vehicleHandoverSchema.index(
  { bookingId: 1 },
  { unique: true, partialFilterExpression: { bookingId: { $type: "string" } } }
);
vehicleHandoverSchema.index(
  { auctionId: 1 },
  { unique: true, partialFilterExpression: { auctionId: { $type: "string" } } }
);

// 11. Enquiry
const enquirySchema = buildSchema(
  {
    userId: { type: String, default: null, ref: "User" },
    vehicleId: { type: String, default: null, ref: "Vehicle" },
    name: { type: String, required: true },
    email: { type: String, required: true },
    phone: { type: String, required: true },
    subject: { type: String, required: true },
    message: { type: String, required: true },
    status: {
      type: String,
      enum: Object.values(EnquiryStatus),
      default: EnquiryStatus.OPEN,
    },
    adminReply: { type: String, default: null },
    repliedAt: { type: Date, default: null },
  },
  "Enquiry"
);
enquirySchema.index({ status: 1 });
enquirySchema.index({ userId: 1 });

// 12. Banner
const bannerSchema = buildSchema(
  {
    title: { type: String, required: true },
    subtitle: { type: String, required: true },
    badgeText: { type: String, default: null },
    imageUrl: { type: String, required: true },
    ctaLabel: { type: String, default: null },
    ctaLink: { type: String, default: null },
    sortOrder: { type: Number, default: 0 },
    isActive: { type: Boolean, default: true },
  },
  "Banner"
);

// 13. SiteContent
const siteContentSchema = buildSchema(
  {
    key: { type: String, required: true, unique: true },
    title: { type: String, required: true },
    content: { type: String, required: true },
    isActive: { type: Boolean, default: true },
  },
  "SiteContent",
  { createdAt: false, updatedAt: true }
);

// 14. Notification
const notificationSchema = buildSchema(
  {
    userId: { type: String, required: true, ref: "User" },
    title: { type: String, required: true },
    message: { type: String, required: true },
    type: {
      type: String,
      enum: Object.values(NotificationType),
      default: NotificationType.SYSTEM,
    },
    referenceId: { type: String, default: null },
    isRead: { type: Boolean, default: false },
  },
  "Notification",
  { createdAt: true, updatedAt: false }
);
notificationSchema.index({ userId: 1, isRead: 1 });

// 15. ActivityLog
const activityLogSchema = buildSchema(
  {
    actorId: { type: String, default: null, ref: "User" },
    actorRole: { type: String, required: true },
    action: { type: String, required: true },
    entityType: { type: String, required: true },
    entityId: { type: String, required: true },
    details: { type: Schema.Types.Mixed, default: null },
  },
  "ActivityLog",
  { createdAt: true, updatedAt: false }
);
activityLogSchema.index({ entityType: 1, entityId: 1 });
activityLogSchema.index({ createdAt: -1 });

export const UserModel =
  (mongoose.models.User as Model<Record<string, any>>) ||
  mongoose.model("User", userSchema);

export const DealerProfileModel =
  (mongoose.models.DealerProfile as Model<Record<string, any>>) ||
  mongoose.model("DealerProfile", dealerProfileSchema);

export const VehicleModel =
  (mongoose.models.Vehicle as Model<Record<string, any>>) ||
  mongoose.model("Vehicle", vehicleSchema);

export const VehicleImageModel =
  (mongoose.models.VehicleImage as Model<Record<string, any>>) ||
  mongoose.model("VehicleImage", vehicleImageSchema);

export const VehicleDocumentModel =
  (mongoose.models.VehicleDocument as Model<Record<string, any>>) ||
  mongoose.model("VehicleDocument", vehicleDocumentSchema);

export const BookingModel =
  (mongoose.models.Booking as Model<Record<string, any>>) ||
  mongoose.model("Booking", bookingSchema);

export const WishlistModel =
  (mongoose.models.Wishlist as Model<Record<string, any>>) ||
  mongoose.model("Wishlist", wishlistSchema);

export const AuctionModel =
  (mongoose.models.Auction as Model<Record<string, any>>) ||
  mongoose.model("Auction", auctionSchema);

export const BidModel =
  (mongoose.models.Bid as Model<Record<string, any>>) ||
  mongoose.model("Bid", bidSchema);

export const VehicleHandoverModel =
  (mongoose.models.VehicleHandover as Model<Record<string, any>>) ||
  mongoose.model("VehicleHandover", vehicleHandoverSchema);

export const EnquiryModel =
  (mongoose.models.Enquiry as Model<Record<string, any>>) ||
  mongoose.model("Enquiry", enquirySchema);

export const BannerModel =
  (mongoose.models.Banner as Model<Record<string, any>>) ||
  mongoose.model("Banner", bannerSchema);

export const SiteContentModel =
  (mongoose.models.SiteContent as Model<Record<string, any>>) ||
  mongoose.model("SiteContent", siteContentSchema);

export const NotificationModel =
  (mongoose.models.Notification as Model<Record<string, any>>) ||
  mongoose.model("Notification", notificationSchema);

export const ActivityLogModel =
  (mongoose.models.ActivityLog as Model<Record<string, any>>) ||
  mongoose.model("ActivityLog", activityLogSchema);
