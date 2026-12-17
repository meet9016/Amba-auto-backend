import { ActivityLogModel } from "../models";
import { toPlain } from "../utils/dbHelpers";

interface LogInput {
  actorId?: string | null;
  actorRole: string;
  action: string;
  entityType: string;
  entityId: string;
  details?: Record<string, unknown> | unknown;
}

export async function logActivity(input: LogInput) {
  const doc = await ActivityLogModel.create({
    actorId: input.actorId ?? null,
    actorRole: input.actorRole,
    action: input.action,
    entityType: input.entityType,
    entityId: input.entityId,
    details: input.details ?? undefined,
  });
  return toPlain(doc);
}
