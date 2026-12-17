import "dotenv/config";
import bcrypt from "bcryptjs";
import {
  AuctionStatus,
  BookingStatus,
  DealerApprovalStatus,
  DocumentType,
  FuelType,
  TransmissionType,
  UserRole,
  VehicleStatus,
  VehicleType,
} from "../types/enums";
import { connectDb, disconnectDb } from "../config/db";
import {
  ActivityLogModel,
  AuctionModel,
  BannerModel,
  BidModel,
  BookingModel,
  DealerProfileModel,
  EnquiryModel,
  SiteContentModel,
  UserModel,
  VehicleDocumentModel,
  VehicleImageModel,
  VehicleModel,
  WishlistModel,
} from "../models";

async function createVehicleWithMedia(input: {
  images?: Array<{ url: string; isPrimary?: boolean; sortOrder?: number }>;
  documents?: Array<{
    docType: DocumentType;
    title: string;
    fileUrl: string;
    isVerified?: boolean;
  }>;
  [key: string]: unknown;
}) {
  const { images, documents, ...vehicleData } = input;
  const vehicle = await VehicleModel.create(vehicleData);
  if (images?.length) {
    await VehicleImageModel.insertMany(
      images.map((img, idx) => ({
        vehicleId: vehicle.id,
        url: img.url,
        isPrimary: img.isPrimary ?? idx === 0,
        sortOrder: img.sortOrder ?? idx,
      }))
    );
  }
  if (documents?.length) {
    await VehicleDocumentModel.insertMany(
      documents.map((doc) => ({
        vehicleId: vehicle.id,
        docType: doc.docType,
        title: doc.title,
        fileUrl: doc.fileUrl,
        isVerified: doc.isVerified ?? false,
      }))
    );
  }
  return vehicle;
}

async function main() {
  await connectDb();
  console.log("Seeding database...");

  const existingAdmin = await UserModel.findOne({ email: "admin@autovault.com" });
  if (existingAdmin) {
    console.log("Seed data already exists. Skipping duplicate seed.");
    return;
  }

  const [adminHash, customerHash, dealerHash] = await Promise.all([
    bcrypt.hash("Admin@123", 10),
    bcrypt.hash("Customer@123", 10),
    bcrypt.hash("Dealer@123", 10),
  ]);

  const admin = await UserModel.create({
    name: "Arjun Mehta (Admin)",
    email: "admin@autovault.com",
    phone: "+91 98765 00001",
    city: "Mumbai",
    passwordHash: adminHash,
    role: UserRole.ADMIN,
  });

  // Ensure admin@gmail.com also exists if not already present
  const gmailAdmin = await UserModel.findOne({ email: "admin@gmail.com" });
  if (!gmailAdmin) {
    await UserModel.create({
      name: "Admin",
      email: "admin@gmail.com",
      passwordHash: adminHash,
      role: UserRole.ADMIN,
      isActive: true,
    });
  }

  const customer1 = await UserModel.create({
    name: "Rahul Sharma",
    email: "rahul@example.com",
    phone: "+91 98201 11223",
    city: "Pune",
    passwordHash: customerHash,
    role: UserRole.CUSTOMER,
  });

  const customer2 = await UserModel.create({
    name: "Priya Verma",
    email: "priya@example.com",
    phone: "+91 98111 44556",
    city: "Bengaluru",
    passwordHash: customerHash,
    role: UserRole.CUSTOMER,
  });

  const dealer1 = await UserModel.create({
    name: "Vikram Malhotra",
    email: "dealer1@autovault.com",
    phone: "+91 98990 12345",
    city: "Delhi",
    passwordHash: dealerHash,
    role: UserRole.DEALER,
  });
  await DealerProfileModel.create({
    userId: dealer1.id,
    dealershipName: "Apex Pre-Owned Motors",
    licenseNumber: "DL-AUTO-99421",
    address: "Plot 14, Moti Nagar Auto Hub",
    city: "Delhi",
    approvalStatus: DealerApprovalStatus.APPROVED,
    approvedAt: new Date(),
  });

  const dealer2 = await UserModel.create({
    name: "Suresh Nair",
    email: "dealer2@autovault.com",
    phone: "+91 98450 67890",
    city: "Bengaluru",
    passwordHash: dealerHash,
    role: UserRole.DEALER,
  });
  await DealerProfileModel.create({
    userId: dealer2.id,
    dealershipName: "Velocity Wheels & Bikes",
    licenseNumber: "KA-AUTO-55109",
    address: "88 Indiranagar 100ft Road",
    city: "Bengaluru",
    approvalStatus: DealerApprovalStatus.APPROVED,
    approvedAt: new Date(),
  });

  const dealer3 = await UserModel.create({
    name: "Karan Patel",
    email: "dealer3@autovault.com",
    phone: "+91 97250 33445",
    city: "Ahmedabad",
    passwordHash: dealerHash,
    role: UserRole.DEALER,
  });
  await DealerProfileModel.create({
    userId: dealer3.id,
    dealershipName: "Metro Drive Traders",
    licenseNumber: "GJ-AUTO-33102",
    address: "SG Highway, Bodakdev",
    city: "Ahmedabad",
    approvalStatus: DealerApprovalStatus.PENDING,
  });

  // Vehicles
  const vCreta = await createVehicleWithMedia({
    code: "CAR-1001",
    type: VehicleType.CAR,
    title: "2022 Hyundai Creta SX (O) Turbo",
    brand: "Hyundai",
    model: "Creta",
    variant: "SX (O) 1.4 Turbo DCT",
    year: 2022,
    price: 1425000,
    mileageKm: 24500,
    fuelType: FuelType.PETROL,
    transmission: TransmissionType.DCT,
    engineCc: 1353,
    color: "Phantom Black",
    ownersCount: 1,
    registrationNumber: "MH02FR8841",
    registrationCity: "Mumbai",
    description:
      "Single-owner, company-maintained Hyundai Creta SX(O) with panoramic sunroof, ventilated seats, and complete authorized service history.",
    highlights: [
      "Panoramic Sunroof",
      "Ventilated Front Seats",
      "Bose 8-Speaker Audio",
      "6 Airbags & ESC",
      "140-Point Certified Inspection",
    ],
    specifications: {
      Engine: "1353 cc Turbo GDi",
      Power: "138 bhp @ 6000 rpm",
      Torque: "242 Nm @ 1500 rpm",
      Seating: "5 Seater",
      BodyType: "Compact SUV",
      InsuranceValidTill: "Nov 2027",
    },
    status: VehicleStatus.AVAILABLE,
    isPublished: true,
    isFeatured: true,
    images: [
      {
        url: "https://images.unsplash.com/photo-1549317661-bd32c8ce0db2?auto=format&fit=crop&w=1200&q=80",
        isPrimary: true,
        sortOrder: 0,
      },
      {
        url: "https://images.unsplash.com/photo-1503376780353-7e6692767b70?auto=format&fit=crop&w=1200&q=80",
        isPrimary: false,
        sortOrder: 1,
      },
    ],
    documents: [
      {
        docType: DocumentType.RC,
        title: "Original Registration Certificate (RC)",
        fileUrl: "https://example.com/docs/creta-rc.pdf",
        isVerified: true,
      },
      {
        docType: DocumentType.INSURANCE,
        title: "Comprehensive Zero-Dep Insurance",
        fileUrl: "https://example.com/docs/creta-insurance.pdf",
        isVerified: true,
      },
      {
        docType: DocumentType.INSPECTION,
        title: "140-Point Certified Inspection Report",
        fileUrl: "https://example.com/docs/creta-inspection.pdf",
        isVerified: true,
      },
    ],
  });

  const vCity = await createVehicleWithMedia({
    code: "CAR-1002",
    type: VehicleType.CAR,
    title: "2021 Honda City ZX i-VTEC CVT",
    brand: "Honda",
    model: "City",
    variant: "ZX 5th Gen CVT",
    year: 2021,
    price: 1090000,
    mileageKm: 31200,
    fuelType: FuelType.PETROL,
    transmission: TransmissionType.CVT,
    engineCc: 1498,
    color: "Platinum White Pearl",
    ownersCount: 1,
    registrationNumber: "KA03MJ4412",
    registrationCity: "Bengaluru",
    description:
      "Immaculate 5th-gen Honda City ZX CVT with LaneWatch camera, full LED headlamps, paddle shifters, and spotless interiors.",
    highlights: [
      "Honda LaneWatch Camera",
      "Electric Sunroof",
      "Paddle Shifters",
      "Full Service Record",
    ],
    specifications: {
      Engine: "1498 cc i-VTEC",
      Power: "119 bhp",
      Mileage: "18.4 km/l",
      Seating: "5 Seater",
      BodyType: "Sedan",
    },
    status: VehicleStatus.AVAILABLE,
    isPublished: true,
    isFeatured: true,
    images: [
      {
        url: "https://images.unsplash.com/photo-1552519507-da3b142c6e3d?auto=format&fit=crop&w=1200&q=80",
        isPrimary: true,
        sortOrder: 0,
      },
    ],
    documents: [
      {
        docType: DocumentType.RC,
        title: "RC Smart Card Verified",
        fileUrl: "https://example.com/docs/city-rc.pdf",
        isVerified: true,
      },
    ],
  });

  const vHarrier = await createVehicleWithMedia({
    code: "CAR-1003",
    type: VehicleType.CAR,
    title: "2023 Tata Harrier XZ+ Dark Edition",
    brand: "Tata",
    model: "Harrier",
    variant: "XZ+ Dark AT",
    year: 2023,
    price: 1890000,
    mileageKm: 18400,
    fuelType: FuelType.DIESEL,
    transmission: TransmissionType.AUTOMATIC,
    engineCc: 1956,
    color: "Oberon Black",
    ownersCount: 1,
    registrationNumber: "DL8CBA7721",
    registrationCity: "Delhi",
    description:
      "Flagship Tata Harrier Dark Edition with ADAS suite, 360-degree surround camera, and JBL sound system.",
    highlights: ["ADAS Safety Suite", "360 Camera", "JBL 9-Speaker Audio", "Dark Edition"],
    specifications: {
      Engine: "1956 cc Kryotec Diesel",
      Power: "168 bhp",
      Torque: "350 Nm",
      Seating: "5 Seater",
      BodyType: "Mid-size SUV",
    },
    status: VehicleStatus.IN_AUCTION,
    isPublished: true,
    isFeatured: true,
    images: [
      {
        url: "https://images.unsplash.com/photo-1533473359331-0135ef1b58bf?auto=format&fit=crop&w=1200&q=80",
        isPrimary: true,
        sortOrder: 0,
      },
    ],
  });

  const vThar = await createVehicleWithMedia({
    code: "CAR-1004",
    type: VehicleType.CAR,
    title: "2022 Mahindra Thar LX 4x4 Hard Top",
    brand: "Mahindra",
    model: "Thar",
    variant: "LX 4WD AT",
    year: 2022,
    price: 1375000,
    mileageKm: 21000,
    fuelType: FuelType.DIESEL,
    transmission: TransmissionType.AUTOMATIC,
    engineCc: 2184,
    color: "Napoli Black",
    ownersCount: 1,
    registrationNumber: "MH12TR2090",
    registrationCity: "Pune",
    description:
      "Adventure-ready 4x4 Mahindra Thar Hard Top automatic. Non-accidental, zero off-road abuse, pristine chassis.",
    highlights: ["4x4 Shift-on-Fly", "Hard Top", "Cruise Control", "Touchscreen Infotainment"],
    specifications: {
      Engine: "2184 cc mHawk",
      Drivetrain: "4WD",
      BodyType: "Off-Road SUV",
    },
    status: VehicleStatus.IN_AUCTION,
    isPublished: true,
    isFeatured: false,
    images: [
      {
        url: "https://images.unsplash.com/photo-1519641471654-76ce0107ad1b?auto=format&fit=crop&w=1200&q=80",
        isPrimary: true,
        sortOrder: 0,
      },
    ],
  });

  await createVehicleWithMedia({
    code: "CAR-1005",
    type: VehicleType.CAR,
    title: "2020 Maruti Suzuki Swift ZXi+ AMT",
    brand: "Maruti Suzuki",
    model: "Swift",
    variant: "ZXi+ Dual Tone",
    year: 2020,
    price: 645000,
    mileageKm: 36800,
    fuelType: FuelType.PETROL,
    transmission: TransmissionType.AUTOMATIC,
    engineCc: 1197,
    color: "Solid Fire Red",
    ownersCount: 1,
    registrationNumber: "MH01DK5510",
    registrationCity: "Mumbai",
    description:
      "Fuel-efficient city hatchback with Apple CarPlay, auto climate control, and brand-new Michelin tyres.",
    highlights: ["22+ km/l Efficiency", "New Tyres", "Push Button Start", "Dual Airbags"],
    specifications: {
      Engine: "1197 cc K-Series",
      Power: "82 bhp",
      BodyType: "Hatchback",
    },
    status: VehicleStatus.AVAILABLE,
    isPublished: true,
    isFeatured: true,
    images: [
      {
        url: "https://images.unsplash.com/photo-1541899481282-d53bffe3c35d?auto=format&fit=crop&w=1200&q=80",
        isPrimary: true,
        sortOrder: 0,
      },
    ],
  });

  // Bikes
  const vRe350 = await createVehicleWithMedia({
    code: "BIK-2001",
    type: VehicleType.BIKE,
    title: "2023 Royal Enfield Classic 350 Signals",
    brand: "Royal Enfield",
    model: "Classic 350",
    variant: "Signals Marsh Grey Dual ABS",
    year: 2023,
    price: 192000,
    mileageKm: 6200,
    fuelType: FuelType.PETROL,
    transmission: TransmissionType.MANUAL,
    engineCc: 349,
    color: "Marsh Grey",
    ownersCount: 1,
    registrationNumber: "MH14KL3501",
    registrationCity: "Pune",
    description:
      "J-series refined Royal Enfield Classic 350 Signals edition with Dual Channel ABS, alloy touring mirrors, and sump guard.",
    highlights: ["Dual-Channel ABS", "J-Series Engine", "Tripper Pod Ready", "Mint Condition"],
    specifications: {
      Engine: "349 cc Air-Oil Cooled",
      Power: "20.2 bhp",
      Torque: "27 Nm",
      Brakes: "Front & Rear Disc (Dual ABS)",
    },
    status: VehicleStatus.AVAILABLE,
    isPublished: true,
    isFeatured: true,
    images: [
      {
        url: "https://images.unsplash.com/photo-1558981806-ec527fa84c39?auto=format&fit=crop&w=1200&q=80",
        isPrimary: true,
        sortOrder: 0,
      },
    ],
    documents: [
      {
        docType: DocumentType.RC,
        title: "Original Bike RC",
        fileUrl: "https://example.com/docs/re-rc.pdf",
        isVerified: true,
      },
    ],
  });

  await createVehicleWithMedia({
    code: "BIK-2002",
    type: VehicleType.BIKE,
    title: "2022 Yamaha YZF R15 V4 Racing Blue",
    brand: "Yamaha",
    model: "R15 V4",
    variant: "Racing Blue Quickshifter",
    year: 2022,
    price: 158000,
    mileageKm: 9800,
    fuelType: FuelType.PETROL,
    transmission: TransmissionType.MANUAL,
    engineCc: 155,
    color: "Racing Blue",
    ownersCount: 1,
    registrationNumber: "KA05RY1554",
    registrationCity: "Bengaluru",
    description:
      "Track-inspired 155cc supersport with VVA, upside-down forks, traction control, and factory quickshifter.",
    highlights: ["USD Front Forks", "Traction Control", "Quickshifter", "Dual ABS"],
    specifications: {
      Engine: "155 cc Liquid Cooled VVA",
      Power: "18.4 PS",
      Gearbox: "6-Speed Slipper Clutch",
    },
    status: VehicleStatus.AVAILABLE,
    isPublished: true,
    isFeatured: true,
    images: [
      {
        url: "https://images.unsplash.com/photo-1568772585407-9361f9bf3a87?auto=format&fit=crop&w=1200&q=80",
        isPrimary: true,
        sortOrder: 0,
      },
    ],
  });

  const vDuke = await createVehicleWithMedia({
    code: "BIK-2003",
    type: VehicleType.BIKE,
    title: "2023 KTM 390 Duke Gen-3",
    brand: "KTM",
    model: "390 Duke",
    variant: "399cc TFT Quickshifter+",
    year: 2023,
    price: 278000,
    mileageKm: 5400,
    fuelType: FuelType.PETROL,
    transmission: TransmissionType.MANUAL,
    engineCc: 399,
    color: "Electronic Orange",
    ownersCount: 1,
    registrationNumber: "DL3SDK3900",
    registrationCity: "Delhi",
    description:
      "Razor-sharp KTM 390 Duke with Cornering ABS, Ride-by-Wire modes, TFT display, and authorized KTM service history.",
    highlights: ["Cornering ABS", "5-inch TFT Display", "Quickshifter+", "Ride Modes"],
    specifications: {
      Engine: "398.7 cc LC4c",
      Power: "46 PS",
      Torque: "39 Nm",
    },
    status: VehicleStatus.IN_AUCTION,
    isPublished: true,
    isFeatured: true,
    images: [
      {
        url: "https://images.unsplash.com/photo-1449426468159-d96dbf08f19f?auto=format&fit=crop&w=1200&q=80",
        isPrimary: true,
        sortOrder: 0,
      },
    ],
  });

  // Sample Free Booking
  await BookingModel.create({
    bookingCode: "BK-2026-1001",
    vehicleId: vCreta.id,
    customerId: customer1.id,
    preferredDate: new Date(Date.now() + 2 * 24 * 60 * 60 * 1000),
    phone: "+91 98201 11223",
    customerNotes: "Looking to inspect the vehicle this weekend with family.",
    status: BookingStatus.PENDING,
  });

  // Sample Wishlist
  await WishlistModel.create({
    customerId: customer2.id,
    vehicleId: vCity.id,
  });
  await WishlistModel.create({
    customerId: customer1.id,
    vehicleId: vRe350.id,
  });

  // Auctions: 1 Live, 1 Scheduled, 1 Ended Pending Approval
  const now = Date.now();
  const liveAuction = await AuctionModel.create({
    auctionCode: "AUC-2026-5001",
    vehicleId: vHarrier.id,
    roundNumber: 1,
    startsAt: new Date(now - 20 * 60 * 1000),
    endsAt: new Date(now + 4 * 60 * 60 * 1000),
    startingPrice: 1550000,
    bidIncrement: 25000,
    currentHighestBid: 1625000,
    highestBidderId: dealer2.id,
    status: AuctionStatus.LIVE,
  });

  await BidModel.insertMany([
    {
      auctionId: liveAuction.id,
      vehicleId: vHarrier.id,
      dealerId: dealer1.id,
      amount: 1550000,
      roundNumber: 1,
      createdAt: new Date(now - 15 * 60 * 1000),
    },
    {
      auctionId: liveAuction.id,
      vehicleId: vHarrier.id,
      dealerId: dealer2.id,
      amount: 1575000,
      roundNumber: 1,
      createdAt: new Date(now - 12 * 60 * 1000),
    },
    {
      auctionId: liveAuction.id,
      vehicleId: vHarrier.id,
      dealerId: dealer1.id,
      amount: 1600000,
      roundNumber: 1,
      createdAt: new Date(now - 8 * 60 * 1000),
    },
    {
      auctionId: liveAuction.id,
      vehicleId: vHarrier.id,
      dealerId: dealer2.id,
      amount: 1625000,
      roundNumber: 1,
      createdAt: new Date(now - 4 * 60 * 1000),
    },
  ]);

  // Scheduled Auction
  await AuctionModel.create({
    auctionCode: "AUC-2026-5002",
    vehicleId: vThar.id,
    roundNumber: 1,
    startsAt: new Date(now + 24 * 60 * 60 * 1000),
    endsAt: new Date(now + 28 * 60 * 60 * 1000),
    startingPrice: 1150000,
    bidIncrement: 20000,
    status: AuctionStatus.SCHEDULED,
  });

  // Ended Auction awaiting Admin Approval
  const endedAuction = await AuctionModel.create({
    auctionCode: "AUC-2026-5003",
    vehicleId: vDuke.id,
    roundNumber: 1,
    startsAt: new Date(now - 3 * 60 * 60 * 1000),
    endsAt: new Date(now - 30 * 60 * 1000),
    startingPrice: 220000,
    bidIncrement: 5000,
    currentHighestBid: 245000,
    highestBidderId: dealer1.id,
    status: AuctionStatus.ENDED_PENDING_APPROVAL,
  });

  await BidModel.insertMany([
    {
      auctionId: endedAuction.id,
      vehicleId: vDuke.id,
      dealerId: dealer2.id,
      amount: 225000,
      roundNumber: 1,
      createdAt: new Date(now - 120 * 60 * 1000),
    },
    {
      auctionId: endedAuction.id,
      vehicleId: vDuke.id,
      dealerId: dealer1.id,
      amount: 245000,
      roundNumber: 1,
      createdAt: new Date(now - 60 * 60 * 1000),
    },
  ]);

  // Banners
  await BannerModel.insertMany([
    {
      title: "Certified Pre-Owned Cars & Bikes",
      subtitle:
        "140-point inspected vehicles with verified documents and 100% free booking requests — zero deposits.",
      badgeText: "Zero Booking Fee",
      imageUrl:
        "https://images.unsplash.com/photo-1492144534655-ae79c964c9d7?auto=format&fit=crop&w=1600&q=80",
      ctaLabel: "Explore Cars",
      ctaLink: "/cars",
      sortOrder: 0,
      isActive: true,
    },
    {
      title: "Superbikes & Cruisers Ready to Ride",
      subtitle:
        "Handpicked low-mileage motorcycles with verified RC, insurance, and service records.",
      badgeText: "Verified Two-Wheelers",
      imageUrl:
        "https://images.unsplash.com/photo-1558981403-c5f9899a28bc?auto=format&fit=crop&w=1600&q=80",
      ctaLabel: "Browse Bikes",
      ctaLink: "/bikes",
      sortOrder: 1,
      isActive: true,
    },
  ]);

  // Site Content
  await SiteContentModel.insertMany([
    {
      key: "hero_trust_strip",
      title: "Why Buy With AutoVault",
      content:
        "Every car and bike passes a 140-point mechanical & document verification check. Book any available vehicle completely free with zero deposit.",
      isActive: true,
    },
    {
      key: "contact_info",
      title: "Showroom & Support Desk",
      content:
        "AutoVault Flagship Hub, Link Road, Andheri West, Mumbai 400053 | Phone: +91 1800-200-4455 | Mon-Sun 9:30 AM - 8:00 PM",
      isActive: true,
    },
  ]);

  // Sample Enquiry
  await EnquiryModel.create({
    userId: customer2.id,
    vehicleId: vCity.id,
    name: "Priya Verma",
    email: "priya@example.com",
    phone: "+91 98111 44556",
    subject: "Test drive availability for Honda City ZX",
    message: "Hi team, is the Honda City available for an inspection tomorrow at 4 PM?",
  });

  // Activity Log
  await ActivityLogModel.create({
    actorId: admin.id,
    actorRole: UserRole.ADMIN,
    action: "SYSTEM_SEEDED",
    entityType: "SYSTEM",
    entityId: "seed",
    details: { vehicles: 8, auctions: 3 },
  });

  console.log("Seed completed successfully!");
}

main()
  .catch((e) => {
    console.error("Seed error:", e);
    process.exit(1);
  })
  .finally(async () => {
    await disconnectDb();
  });
