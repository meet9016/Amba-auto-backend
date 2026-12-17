import { Model } from "mongoose";
import {
  AuctionModel,
  BidModel,
  BookingModel,
  EnquiryModel,
  VehicleDocumentModel,
  VehicleHandoverModel,
  VehicleImageModel,
  VehicleModel,
  WishlistModel,
} from "../models";

export type PlainDoc = Record<string, any>;

export function toPlain<T = PlainDoc>(doc: unknown): T {
  if (!doc) return doc as T;
  if (typeof (doc as { toJSON?: () => unknown }).toJSON === "function") {
    return (doc as { toJSON: () => T }).toJSON();
  }
  const obj = { ...(doc as Record<string, unknown>) };
  if ("_id" in obj) {
    obj.id = obj._id;
    delete obj._id;
  }
  delete obj.__v;
  return obj as T;
}

export function toPlainMany<T = PlainDoc>(docs: unknown[]): T[] {
  return docs.map((d) => toPlain<T>(d));
}

export function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export async function groupByField<T = Record<string, any>>(
  model: Model<any>,
  field: string,
  ids: string[],
  sort: Record<string, 1 | -1> = {},
  projection?: string
): Promise<Map<string, T[]>> {
  const map = new Map<string, T[]>();
  const uniqueIds = Array.from(new Set(ids.filter(Boolean)));
  if (uniqueIds.length === 0) return map;

  let query = model.find({ [field]: { $in: uniqueIds } });
  if (projection) query = query.select(projection);
  if (Object.keys(sort).length > 0) query = query.sort(sort);
  const docs = await query;

  for (const doc of docs) {
    const plain = toPlain<any>(doc);
    const key = String(plain[field]);
    const arr = map.get(key) ?? [];
    arr.push(plain as T);
    map.set(key, arr);
  }
  return map;
}

export async function mapByField<T = Record<string, any>>(
  model: Model<any>,
  field: string,
  ids: string[],
  projection?: string
): Promise<Map<string, T>> {
  const map = new Map<string, T>();
  const uniqueIds = Array.from(new Set(ids.filter(Boolean)));
  if (uniqueIds.length === 0) return map;

  let query = model.find({ [field]: { $in: uniqueIds } });
  if (projection) query = query.select(projection);
  const docs = await query;

  for (const doc of docs) {
    const plain = toPlain<any>(doc);
    map.set(String(plain[field]), plain as T);
  }
  return map;
}

export async function countByField(
  model: Model<any>,
  field: string,
  ids: string[]
): Promise<Map<string, number>> {
  const map = new Map<string, number>();
  const uniqueIds = Array.from(new Set(ids.filter(Boolean)));
  if (uniqueIds.length === 0) return map;

  const rows = await model.aggregate([
    { $match: { [field]: { $in: uniqueIds } } },
    { $group: { _id: `$${field}`, count: { $sum: 1 } } },
  ]);
  for (const row of rows) {
    map.set(String(row._id), Number(row.count));
  }
  return map;
}

export async function attachVehicleMedia(
  vehicles: PlainDoc[],
  options: { includeDocuments?: boolean; limitImages?: number } = {}
): Promise<PlainDoc[]> {
  const ids = vehicles.map((v) => v.id);
  const [imgMap, docMap] = await Promise.all([
    groupByField(VehicleImageModel, "vehicleId", ids, { sortOrder: 1 }),
    options.includeDocuments
      ? groupByField(VehicleDocumentModel, "vehicleId", ids)
      : Promise.resolve(new Map<string, Record<string, any>[]>()),
  ]);

  return vehicles.map((v) => {
    const imgs = imgMap.get(v.id) ?? [];
    return {
      ...v,
      images: options.limitImages ? imgs.slice(0, options.limitImages) : imgs,
      ...(options.includeDocuments ? { documents: docMap.get(v.id) ?? [] } : {}),
    };
  });
}

export async function cascadeDeleteVehicle(vehicleId: string): Promise<void> {
  await Promise.all([
    VehicleImageModel.deleteMany({ vehicleId }),
    VehicleDocumentModel.deleteMany({ vehicleId }),
    BookingModel.deleteMany({ vehicleId }),
    WishlistModel.deleteMany({ vehicleId }),
    BidModel.deleteMany({ vehicleId }),
    AuctionModel.deleteMany({ vehicleId }),
    VehicleHandoverModel.deleteMany({ vehicleId }),
    EnquiryModel.updateMany({ vehicleId }, { $set: { vehicleId: null } }),
    VehicleModel.deleteOne({ _id: vehicleId }),
  ]);
}
