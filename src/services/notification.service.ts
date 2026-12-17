import { NotificationType } from "../types/enums";
import { NotificationModel } from "../models";
import { toPlain } from "../utils/dbHelpers";
import { emitToUser } from "./socket";

interface NotifyInput {
  userId: string;
  title: string;
  message: string;
  type?: NotificationType;
  referenceId?: string;
}

export async function createNotification(input: NotifyInput) {
  const doc = await NotificationModel.create({
    userId: input.userId,
    title: input.title,
    message: input.message,
    type: input.type ?? NotificationType.SYSTEM,
    referenceId: input.referenceId ?? null,
  });
  const notification = toPlain(doc);

  emitToUser(input.userId, "notification:new", notification);
  return notification;
}
