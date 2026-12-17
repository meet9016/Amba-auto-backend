import { Router } from "express";
import bcrypt from "bcryptjs";
import { z } from "zod";
import { DealerApprovalStatus, UserRole } from "../types/enums";
import { DealerProfileModel, UserModel } from "../models";
import { authenticate, signToken } from "../middleware/auth";
import { AppError, asyncHandler } from "../middleware/errorHandler";
import { validateBody } from "../middleware/validate";
import { logActivity } from "../services/activity.service";
import { toPlain } from "../utils/dbHelpers";

const router = Router();

const registerCustomerSchema = z.object({
  name: z.string().min(2).max(80),
  email: z.string().email(),
  phone: z.string().min(7).max(20).optional(),
  city: z.string().min(2).max(60).optional(),
  password: z.string().min(6).max(100),
});

const registerDealerSchema = z.object({
  name: z.string().min(2).max(80),
  email: z.string().email(),
  phone: z.string().min(7).max(20),
  city: z.string().min(2).max(60),
  password: z.string().min(6).max(100),
  dealershipName: z.string().min(2).max(120),
  licenseNumber: z.string().min(3).max(60),
  address: z.string().min(5).max(200),
});

const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});

function sanitizeUser(
  user: Record<string, any>,
  dealerProfile: Record<string, any> | null = null
) {
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    phone: user.phone ?? null,
    city: user.city ?? null,
    role: user.role,
    isActive: user.isActive,
    createdAt: user.createdAt,
    dealerProfile,
  };
}

// Customer registration
router.post(
  "/register",
  validateBody(registerCustomerSchema),
  asyncHandler(async (req, res) => {
    const email = req.body.email.toLowerCase().trim();
    const existing = await UserModel.findOne({ email });
    if (existing) {
      throw new AppError("An account with this email already exists", 409);
    }

    const passwordHash = await bcrypt.hash(req.body.password, 10);
    const userDoc = await UserModel.create({
      name: req.body.name.trim(),
      email,
      phone: req.body.phone?.trim() ?? null,
      city: req.body.city?.trim() ?? null,
      passwordHash,
      role: UserRole.CUSTOMER,
    });
    const user = toPlain(userDoc);

    await logActivity({
      actorId: user.id,
      actorRole: UserRole.CUSTOMER,
      action: "CUSTOMER_REGISTERED",
      entityType: "USER",
      entityId: user.id,
    });

    const token = signToken({ sub: user.id, role: user.role, email: user.email });
    res.status(201).json({
      success: true,
      data: { token, user: sanitizeUser(user) },
    });
  })
);

// Customer login
router.post(
  "/login",
  validateBody(loginSchema),
  asyncHandler(async (req, res) => {
    const email = req.body.email.toLowerCase().trim();
    const userDoc = await UserModel.findOne({ email });

    if (!userDoc || !(await bcrypt.compare(req.body.password, userDoc.passwordHash))) {
      throw new AppError("Invalid email or password", 401);
    }
    if (!userDoc.isActive) {
      throw new AppError("Your account has been deactivated. Contact support.", 403);
    }
    if (userDoc.role !== UserRole.CUSTOMER) {
      throw new AppError("Please use a customer account to log in here", 403);
    }

    const profileDoc = await DealerProfileModel.findOne({ userId: userDoc.id });
    const user = toPlain(userDoc);
    const profile = profileDoc ? toPlain(profileDoc) : null;

    const token = signToken({ sub: user.id, role: user.role, email: user.email });
    res.json({
      success: true,
      data: { token, user: sanitizeUser(user, profile) },
    });
  })
);

// Admin login
router.post(
  "/admin/login",
  validateBody(loginSchema),
  asyncHandler(async (req, res) => {
    const email = req.body.email.toLowerCase().trim();
    const userDoc = await UserModel.findOne({ email });

    if (!userDoc || !(await bcrypt.compare(req.body.password, userDoc.passwordHash))) {
      throw new AppError("Invalid admin credentials", 401);
    }
    if (!userDoc.isActive || userDoc.role !== UserRole.ADMIN) {
      throw new AppError("Admin access denied", 403);
    }

    const user = toPlain(userDoc);
    const token = signToken({ sub: user.id, role: user.role, email: user.email });
    res.json({
      success: true,
      data: { token, user: sanitizeUser(user) },
    });
  })
);

// Dealer registration (API ready for future dealer mobile app)
router.post(
  "/dealer/register",
  validateBody(registerDealerSchema),
  asyncHandler(async (req, res) => {
    const email = req.body.email.toLowerCase().trim();
    const existing = await UserModel.findOne({ email });
    if (existing) {
      throw new AppError("Email is already registered", 409);
    }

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
      approvalStatus: DealerApprovalStatus.PENDING,
    });

    const dealer = toPlain(dealerDoc);
    const profile = toPlain(profileDoc);

    await logActivity({
      actorId: dealer.id,
      actorRole: UserRole.DEALER,
      action: "DEALER_APPLIED",
      entityType: "USER",
      entityId: dealer.id,
    });

    res.status(201).json({
      success: true,
      message: "Dealer registration submitted. Awaiting admin approval.",
      data: { user: sanitizeUser(dealer, profile) },
    });
  })
);

// Dealer login (API ready for future dealer mobile app)
router.post(
  "/dealer/login",
  validateBody(loginSchema),
  asyncHandler(async (req, res) => {
    const email = req.body.email.toLowerCase().trim();
    const userDoc = await UserModel.findOne({ email });

    if (!userDoc || !(await bcrypt.compare(req.body.password, userDoc.passwordHash))) {
      throw new AppError("Invalid email or password", 401);
    }
    if (!userDoc.isActive || userDoc.role !== UserRole.DEALER) {
      throw new AppError("Dealer access denied", 403);
    }

    const profileDoc = await DealerProfileModel.findOne({ userId: userDoc.id });
    if (profileDoc?.approvalStatus !== DealerApprovalStatus.APPROVED) {
      throw new AppError(
        `Dealer account is ${profileDoc?.approvalStatus ?? "PENDING"}. Admin approval is required.`,
        403
      );
    }

    const user = toPlain(userDoc);
    const profile = profileDoc ? toPlain(profileDoc) : null;
    const token = signToken({ sub: user.id, role: user.role, email: user.email });
    res.json({
      success: true,
      data: { token, user: sanitizeUser(user, profile) },
    });
  })
);

// Current authenticated user
router.get(
  "/me",
  authenticate,
  asyncHandler(async (req, res) => {
    const userDoc = await UserModel.findById(req.user!.id);
    if (!userDoc) throw new AppError("User not found", 404);
    const profileDoc = await DealerProfileModel.findOne({ userId: userDoc.id });
    res.json({
      success: true,
      data: sanitizeUser(toPlain(userDoc), profileDoc ? toPlain(profileDoc) : null),
    });
  })
);

// Update own profile
router.patch(
  "/me",
  authenticate,
  validateBody(
    z.object({
      name: z.string().min(2).max(80).optional(),
      phone: z.string().min(7).max(20).optional(),
      city: z.string().min(2).max(60).optional(),
    })
  ),
  asyncHandler(async (req, res) => {
    const updates: Record<string, unknown> = {};
    if (req.body.name !== undefined) updates.name = req.body.name.trim();
    if (req.body.phone !== undefined) updates.phone = req.body.phone.trim();
    if (req.body.city !== undefined) updates.city = req.body.city.trim();

    const updatedDoc = await UserModel.findByIdAndUpdate(req.user!.id, updates, {
      returnDocument: "after",
    });
    if (!updatedDoc) throw new AppError("User not found", 404);
    const profileDoc = await DealerProfileModel.findOne({ userId: updatedDoc.id });

    res.json({
      success: true,
      data: sanitizeUser(toPlain(updatedDoc), profileDoc ? toPlain(profileDoc) : null),
    });
  })
);

export default router;
