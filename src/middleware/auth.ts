import { NextFunction, Request, Response } from "express";
import jwt from "jsonwebtoken";
import { UserRole } from "../types/enums";
import { env } from "../config/env";
import { DealerProfileModel, UserModel } from "../models";
import { AppError } from "./errorHandler";

export interface JwtPayload {
  sub: string;
  role: UserRole;
  email: string;
}

declare global {
  namespace Express {
    interface Request {
      user?: {
        id: string;
        name: string;
        email: string;
        role: UserRole;
        isActive: boolean;
        dealerApprovalStatus?: string;
      };
    }
  }
}

export const signToken = (payload: JwtPayload): string => {
  return jwt.sign(payload, env.jwtSecret, {
    expiresIn: env.jwtExpiresIn as jwt.SignOptions["expiresIn"],
  });
};

export const verifyJwtToken = (token: string): JwtPayload => {
  return jwt.verify(token, env.jwtSecret) as JwtPayload;
};

export const authenticate = async (
  req: Request,
  _res: Response,
  next: NextFunction
) => {
  try {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith("Bearer ")) {
      throw new AppError("Authentication required", 401);
    }

    const token = authHeader.slice(7).trim();
    const decoded = verifyJwtToken(token);

    const user = await UserModel.findById(decoded.sub);
    if (!user || !user.isActive) {
      throw new AppError("Account is inactive or not found", 401);
    }

    const dealerProfile = await DealerProfileModel.findOne({ userId: user.id });

    req.user = {
      id: user.id,
      name: user.name,
      email: user.email,
      role: user.role as UserRole,
      isActive: user.isActive,
      dealerApprovalStatus: dealerProfile?.approvalStatus,
    };

    next();
  } catch (err) {
    if (err instanceof AppError) {
      return next(err);
    }
    return next(new AppError("Invalid or expired token", 401));
  }
};

export const optionalAuthenticate = async (
  req: Request,
  _res: Response,
  next: NextFunction
) => {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    return next();
  }
  return authenticate(req, _res, (err?: unknown) => {
    if (err) {
      req.user = undefined;
    }
    next();
  });
};

export const authorize = (...roles: UserRole[]) => {
  return (req: Request, _res: Response, next: NextFunction) => {
    if (!req.user) {
      return next(new AppError("Authentication required", 401));
    }
    if (!roles.includes(req.user.role)) {
      return next(new AppError("Insufficient permissions for this action", 403));
    }
    if (
      req.user.role === UserRole.DEALER &&
      req.user.dealerApprovalStatus !== "APPROVED"
    ) {
      return next(
        new AppError("Your dealer account is pending admin approval or suspended", 403)
      );
    }
    next();
  };
};
