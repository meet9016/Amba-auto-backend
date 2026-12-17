import assert from "assert";
import http from "http";
import { io as ioClient, Socket } from "socket.io-client";
import app from "../app";
import { connectDb, disconnectDb } from "../config/db";
import { UserModel } from "../models";
import { cascadeDeleteVehicle } from "../utils/dbHelpers";
import { initSocketServer } from "../services/socket";

const PORT = 5055;
const BASE_URL = `http://localhost:${PORT}/api/v1`;

async function api(path: string, options: RequestInit = {}, token?: string) {
  const res = await fetch(`${BASE_URL}${path}`, {
    ...options,
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(options.headers || {}),
    },
  });
  const json = await res.json();
  return { status: res.status, json };
}

async function run() {
  await connectDb();
  const server = http.createServer(app);
  initSocketServer(server);
  await new Promise<void>((resolve) => server.listen(PORT, resolve));

  const sockets: Socket[] = [];

  try {
    console.log("1. Testing health & public endpoints...");
    const health = await api("/health");
    assert.strictEqual(health.status, 200);
    const home = await api("/public/home");
    assert.strictEqual(home.status, 200);
    assert.ok(home.json.data.featuredCars.length > 0);

    console.log("2. Testing Admin, Customer & Dealer JWT authentication & RBAC...");
    const adminLogin = await api("/auth/admin/login", {
      method: "POST",
      body: JSON.stringify({ email: "admin@autovault.com", password: "Admin@123" }),
    });
    assert.strictEqual(adminLogin.status, 200);
    const adminToken = adminLogin.json.data.token as string;

    const cust1Reg = await api("/auth/register", {
      method: "POST",
      body: JSON.stringify({
        name: "E2E Customer One",
        email: `e2ecust1-${Date.now()}@example.com`,
        phone: "+91 9800000001",
        city: "Mumbai",
        password: "Password123!",
      }),
    });
    assert.strictEqual(cust1Reg.status, 201);
    const cust1Token = cust1Reg.json.data.token as string;

    const cust2Reg = await api("/auth/register", {
      method: "POST",
      body: JSON.stringify({
        name: "E2E Customer Two",
        email: `e2ecust2-${Date.now()}@example.com`,
        phone: "+91 9800000002",
        city: "Pune",
        password: "Password123!",
      }),
    });
    assert.strictEqual(cust2Reg.status, 201);
    const cust2Token = cust2Reg.json.data.token as string;

    const dealer1Login = await api("/auth/dealer/login", {
      method: "POST",
      body: JSON.stringify({ email: "dealer1@autovault.com", password: "Dealer@123" }),
    });
    assert.strictEqual(dealer1Login.status, 200);
    const dealer1Token = dealer1Login.json.data.token as string;

    const dealer2Login = await api("/auth/dealer/login", {
      method: "POST",
      body: JSON.stringify({ email: "dealer2@autovault.com", password: "Dealer@123" }),
    });
    assert.strictEqual(dealer2Login.status, 200);
    const dealer2Token = dealer2Login.json.data.token as string;

    // Pending dealer must be blocked
    const dealer3Login = await api("/auth/dealer/login", {
      method: "POST",
      body: JSON.stringify({ email: "dealer3@autovault.com", password: "Dealer@123" }),
    });
    assert.strictEqual(dealer3Login.status, 403);

    // Customer blocked from admin route
    const forbidden = await api("/admin/dashboard", {}, cust1Token);
    assert.strictEqual(forbidden.status, 403);

    console.log("3. Testing Admin vehicle creation + publish...");
    const createVeh = await api(
      "/admin/vehicles",
      {
        method: "POST",
        body: JSON.stringify({
          type: "CAR",
          title: "2023 E2E Test Honda Elevate ZX",
          brand: "Honda",
          model: "Elevate",
          year: 2023,
          price: 1450000,
          mileageKm: 8500,
          fuelType: "PETROL",
          transmission: "CVT",
          engineCc: 1498,
          color: "Lunar Silver",
          ownersCount: 1,
          registrationNumber: `MH01E2E${Math.floor(100 + Math.random() * 899)}`,
          registrationCity: "Mumbai",
          description: "Automated E2E test vehicle",
          highlights: ["ADAS", "Sunroof"],
          specifications: { BodyType: "SUV" },
          isPublished: true,
          isFeatured: false,
          images: [
            {
              url: "https://images.unsplash.com/photo-1549317661-bd32c8ce0db2?auto=format&fit=crop&w=1000&q=80",
              isPrimary: true,
            },
          ],
          documents: [
            {
              docType: "RC",
              title: "E2E RC Doc",
              fileUrl: "https://example.com/rc.pdf",
              isVerified: true,
            },
          ],
        }),
      },
      adminToken
    );
    assert.strictEqual(createVeh.status, 201);
    const vehicleId = createVeh.json.data.id as string;

    console.log("4. Testing Wishlist + Free Booking + Duplicate/Conflict Prevention...");
    const wish = await api(
      "/customer/wishlist/toggle",
      { method: "POST", body: JSON.stringify({ vehicleId }) },
      cust1Token
    );
    assert.strictEqual(wish.status, 201);
    assert.strictEqual(wish.json.data.wishlisted, true);

    const bk1 = await api(
      "/customer/bookings",
      {
        method: "POST",
        body: JSON.stringify({ vehicleId, phone: "+91 9800000001", customerNotes: "Book 1" }),
      },
      cust1Token
    );
    assert.strictEqual(bk1.status, 201);
    const booking1Id = bk1.json.data.id as string;

    // Duplicate booking by same customer -> 409
    const bkDup = await api(
      "/customer/bookings",
      { method: "POST", body: JSON.stringify({ vehicleId, phone: "+91 9800000001" }) },
      cust1Token
    );
    assert.strictEqual(bkDup.status, 409);

    // Second customer submits competing pending booking
    const bk2 = await api(
      "/customer/bookings",
      { method: "POST", body: JSON.stringify({ vehicleId, phone: "+91 9800000002" }) },
      cust2Token
    );
    assert.strictEqual(bk2.status, 201);

    // Admin confirms booking 1 -> locks vehicle & rejects competing booking 2
    const confirmBk1 = await api(
      `/admin/bookings/${booking1Id}/status`,
      { method: "PATCH", body: JSON.stringify({ status: "CONFIRMED" }) },
      adminToken
    );
    assert.strictEqual(confirmBk1.status, 200);

    // Scheduling auction on booked vehicle must fail with 409
    const now = Date.now();
    const conflictAuc = await api(
      "/admin/auctions",
      {
        method: "POST",
        body: JSON.stringify({
          vehicleId,
          startsAt: new Date(now + 60000).toISOString(),
          endsAt: new Date(now + 3600000).toISOString(),
          startingPrice: 1200000,
          bidIncrement: 25000,
        }),
      },
      adminToken
    );
    assert.strictEqual(conflictAuc.status, 409);

    // Cancel booking 1 -> vehicle returns to AVAILABLE
    const cancelBk1 = await api(
      `/admin/bookings/${booking1Id}/status`,
      { method: "PATCH", body: JSON.stringify({ status: "CANCELLED" }) },
      adminToken
    );
    assert.strictEqual(cancelBk1.status, 200);

    console.log("5. Testing Auction creation, Live Socket.IO Bidding & Reject/Reschedule...");
    const aucCreate = await api(
      "/admin/auctions",
      {
        method: "POST",
        body: JSON.stringify({
          vehicleId,
          startsAt: new Date(now - 5000).toISOString(),
          endsAt: new Date(now + 600000).toISOString(),
          startingPrice: 1200000,
          bidIncrement: 25000,
        }),
      },
      adminToken
    );
    assert.strictEqual(aucCreate.status, 201);
    const round1Id = aucCreate.json.data.id as string;
    assert.strictEqual(aucCreate.json.data.status, "LIVE");

    const adminSocket = ioClient(`http://localhost:${PORT}`, { auth: { token: adminToken } });
    const d1Socket = ioClient(`http://localhost:${PORT}`, { auth: { token: dealer1Token } });
    const d2Socket = ioClient(`http://localhost:${PORT}`, { auth: { token: dealer2Token } });
    sockets.push(adminSocket, d1Socket, d2Socket);

    await Promise.all([
      new Promise<void>((res) => adminSocket.on("connect", () => res())),
      new Promise<void>((res) => d1Socket.on("connect", () => res())),
      new Promise<void>((res) => d2Socket.on("connect", () => res())),
    ]);

    await new Promise<void>((res) => adminSocket.emit("join_auction", round1Id, () => res()));
    await new Promise<void>((res) => d1Socket.emit("join_auction", round1Id, () => res()));
    await new Promise<void>((res) => d2Socket.emit("join_auction", round1Id, () => res()));

    const adminSawBid = new Promise<{ currentHighestBid: number }>((res) => {
      adminSocket.once("auction:bid_placed", (payload) => res(payload));
    });

    // Dealer 1 places bid via Socket.IO
    const d1Ack = await new Promise<{ ok: boolean }>((res) => {
      d1Socket.emit("place_bid", { auctionId: round1Id, amount: 1200000 }, (ack: { ok: boolean }) =>
        res(ack)
      );
    });
    assert.strictEqual(d1Ack.ok, true);
    const receivedByAdmin = await adminSawBid;
    assert.strictEqual(receivedByAdmin.currentHighestBid, 1200000);

    // Dealer 2 places invalid bid below increment via REST -> 400
    const lowBid = await api(
      `/dealer/auctions/${round1Id}/bids`,
      { method: "POST", body: JSON.stringify({ amount: 1210000 }) },
      dealer2Token
    );
    assert.strictEqual(lowBid.status, 400);

    // Dealer 2 places valid bid via REST
    const d2Bid = await api(
      `/dealer/auctions/${round1Id}/bids`,
      { method: "POST", body: JSON.stringify({ amount: 1250000 }) },
      dealer2Token
    );
    assert.strictEqual(d2Bid.status, 201);

    // Admin ends Round 1, then Rejects & Reschedules -> Round 1 bids MUST be preserved
    const endR1 = await api(`/admin/auctions/${round1Id}/end`, { method: "POST" }, adminToken);
    assert.strictEqual(endR1.status, 200);
    assert.strictEqual(endR1.json.data.status, "ENDED_PENDING_APPROVAL");

    const resched = await api(
      `/admin/auctions/${round1Id}/reject-reschedule`,
      {
        method: "POST",
        body: JSON.stringify({
          startsAt: new Date(Date.now() - 1000).toISOString(),
          endsAt: new Date(Date.now() + 600000).toISOString(),
          startingPrice: 1300000,
          bidIncrement: 25000,
          notes: "Reserve not met, rescheduling Round 2",
        }),
      },
      adminToken
    );
    assert.strictEqual(resched.status, 200);
    const round2Id = resched.json.data.newAuction.id as string;

    const r2Detail = await api(`/admin/auctions/${round2Id}`, {}, adminToken);
    assert.strictEqual(r2Detail.status, 200);
    assert.strictEqual(r2Detail.json.data.roundsHistory.length, 2);
    const preservedRound1 = r2Detail.json.data.roundsHistory.find(
      (r: { id: string }) => r.id === round1Id
    );
    assert.strictEqual(preservedRound1.status, "REJECTED");
    assert.strictEqual(preservedRound1.bids.length, 2);

    console.log("6. Testing Round 2 bid, Admin Approval & Handover completion...");
    const r2Bid = await api(
      `/dealer/auctions/${round2Id}/bids`,
      { method: "POST", body: JSON.stringify({ amount: 1325000 }) },
      dealer1Token
    );
    assert.strictEqual(r2Bid.status, 201);

    await api(`/admin/auctions/${round2Id}/end`, { method: "POST" }, adminToken);
    const approved = await api(
      `/admin/auctions/${round2Id}/approve`,
      { method: "POST", body: JSON.stringify({ notes: "Deal approved" }) },
      adminToken
    );
    assert.strictEqual(approved.status, 200);
    assert.strictEqual(approved.json.data.status, "APPROVED");

    // Verify handover exists and complete it
    const handovers = await api("/admin/handovers", {}, adminToken);
    const targetHandover = handovers.json.data.find(
      (h: { vehicleId: string }) => h.vehicleId === vehicleId
    );
    assert.ok(targetHandover);

    const completeHandover = await api(
      `/admin/handovers/${targetHandover.id}`,
      {
        method: "PATCH",
        body: JSON.stringify({
          status: "HANDED_OVER",
          documentsVerified: true,
          deliveryAddress: "Mumbai Hub",
        }),
      },
      adminToken
    );
    assert.strictEqual(completeHandover.status, 200);

    const finalVeh = await api(`/admin/vehicles/${vehicleId}`, {}, adminToken);
    assert.strictEqual(finalVeh.json.data.status, "HANDED_OVER");

    console.log("7. Testing Reports & Cleanup...");
    const reports = await api("/admin/reports", {}, adminToken);
    assert.strictEqual(reports.status, 200);

    // Clean up test vehicle & test customers so seeded demo stays tidy
    await cascadeDeleteVehicle(vehicleId);
    await UserModel.deleteMany({
      email: { $regex: "^e2ecust" },
    });

    console.log("ALL E2E TESTS PASSED SUCCESSFULLY!");
  } finally {
    sockets.forEach((s) => s.disconnect());
    server.close();
    await disconnectDb();
  }
}

run().catch((err) => {
  console.error("E2E TEST FAILED:", err);
  process.exit(1);
});
