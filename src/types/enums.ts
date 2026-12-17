export const UserRole = {
  ADMIN: "ADMIN",
  CUSTOMER: "CUSTOMER",
  DEALER: "DEALER",
} as const;
export type UserRole = (typeof UserRole)[keyof typeof UserRole];

export const DealerApprovalStatus = {
  PENDING: "PENDING",
  APPROVED: "APPROVED",
  SUSPENDED: "SUSPENDED",
} as const;
export type DealerApprovalStatus =
  (typeof DealerApprovalStatus)[keyof typeof DealerApprovalStatus];

export const VehicleType = {
  CAR: "CAR",
  BIKE: "BIKE",
} as const;
export type VehicleType = (typeof VehicleType)[keyof typeof VehicleType];

export const FuelType = {
  PETROL: "PETROL",
  DIESEL: "DIESEL",
  ELECTRIC: "ELECTRIC",
  CNG: "CNG",
  HYBRID: "HYBRID",
} as const;
export type FuelType = (typeof FuelType)[keyof typeof FuelType];

export const TransmissionType = {
  MANUAL: "MANUAL",
  AUTOMATIC: "AUTOMATIC",
  CVT: "CVT",
  DCT: "DCT",
} as const;
export type TransmissionType =
  (typeof TransmissionType)[keyof typeof TransmissionType];

export const VehicleStatus = {
  AVAILABLE: "AVAILABLE",
  BOOKED: "BOOKED",
  IN_AUCTION: "IN_AUCTION",
  SOLD: "SOLD",
  HANDED_OVER: "HANDED_OVER",
  ARCHIVED: "ARCHIVED",
} as const;
export type VehicleStatus = (typeof VehicleStatus)[keyof typeof VehicleStatus];

export const DocumentType = {
  RC: "RC",
  INSURANCE: "INSURANCE",
  PUC: "PUC",
  SERVICE_HISTORY: "SERVICE_HISTORY",
  INSPECTION: "INSPECTION",
  OTHER: "OTHER",
} as const;
export type DocumentType = (typeof DocumentType)[keyof typeof DocumentType];

export const BookingStatus = {
  PENDING: "PENDING",
  CONFIRMED: "CONFIRMED",
  REJECTED: "REJECTED",
  CANCELLED: "CANCELLED",
  COMPLETED: "COMPLETED",
} as const;
export type BookingStatus = (typeof BookingStatus)[keyof typeof BookingStatus];

export const AuctionStatus = {
  SCHEDULED: "SCHEDULED",
  LIVE: "LIVE",
  ENDED_PENDING_APPROVAL: "ENDED_PENDING_APPROVAL",
  ENDED_NO_BIDS: "ENDED_NO_BIDS",
  APPROVED: "APPROVED",
  REJECTED: "REJECTED",
  CANCELLED: "CANCELLED",
} as const;
export type AuctionStatus = (typeof AuctionStatus)[keyof typeof AuctionStatus];

export const HandoverSaleType = {
  DIRECT_BOOKING: "DIRECT_BOOKING",
  AUCTION: "AUCTION",
} as const;
export type HandoverSaleType =
  (typeof HandoverSaleType)[keyof typeof HandoverSaleType];

export const HandoverStatus = {
  PENDING_HANDOVER: "PENDING_HANDOVER",
  HANDED_OVER: "HANDED_OVER",
} as const;
export type HandoverStatus =
  (typeof HandoverStatus)[keyof typeof HandoverStatus];

export const EnquiryStatus = {
  OPEN: "OPEN",
  IN_PROGRESS: "IN_PROGRESS",
  RESOLVED: "RESOLVED",
} as const;
export type EnquiryStatus = (typeof EnquiryStatus)[keyof typeof EnquiryStatus];

export const NotificationType = {
  BOOKING: "BOOKING",
  AUCTION: "AUCTION",
  BID: "BID",
  SYSTEM: "SYSTEM",
  ENQUIRY: "ENQUIRY",
} as const;
export type NotificationType =
  (typeof NotificationType)[keyof typeof NotificationType];
