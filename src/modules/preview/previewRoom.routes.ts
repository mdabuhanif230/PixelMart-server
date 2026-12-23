import { Router, Request, Response } from "express";
import { z } from "zod";

type PreviewState = { accent: string; device: "desktop" | "tablet" | "mobile"; headline: string };
type RoomClient = { id: string; response: Response };
type PreviewRoom = {
  state: PreviewState;
  clients: Set<RoomClient>;
  participants: Map<string, number>;
  touchedAt: number;
};

const ROOM_TTL_MS = 60 * 60 * 1000;
const PRESENCE_TTL_MS = 35 * 1000;
const RoomIdSchema = z.string().regex(/^[a-z0-9-]{12,80}$/i);
const ClientIdSchema = z.string().regex(/^[a-z0-9-]{8,80}$/i);
const StateSchema = z.object({
  accent: z.enum(["#8b5cf6", "#cbff3d", "#38bdf8", "#fb7185"]),
  device: z.enum(["desktop", "tablet", "mobile"]),
  headline: z.string().trim().min(1).max(72),
});
const rooms = new Map<string, PreviewRoom>();

function getRoom(id: string): PreviewRoom {
  const now = Date.now();
  for (const [roomId, room] of rooms) {
    if (room.clients.size === 0 && now - room.touchedAt > ROOM_TTL_MS) rooms.delete(roomId);
  }
  let room = rooms.get(id);
  if (!room) {
    room = {
      state: { accent: "#8b5cf6", device: "desktop", headline: "Build something brilliant" },
      clients: new Set(),
      participants: new Map(),
      touchedAt: now,
    };
    rooms.set(id, room);
  }
  room.touchedAt = now;
  return room;
}

function viewerCount(room: PreviewRoom): number {
  const now = Date.now();
  for (const [clientId, lastSeen] of room.participants) {
    if (now - lastSeen > PRESENCE_TTL_MS) room.participants.delete(clientId);
  }
  return Math.max(1, room.participants.size);
}

function send(response: Response, message: object) {
  response.write(`data: ${JSON.stringify(message)}\n\n`);
}

function broadcast(room: PreviewRoom, message: object) {
  const payload = { ...message, viewerCount: viewerCount(room) };
  for (const client of room.clients) {
    try {
      send(client.response, payload);
    } catch {
      room.clients.delete(client);
    }
  }
}

function invalid(res: Response, message: string) {
  return res.status(400).json({ success: false, message });
}

export const previewRoomRouter = Router();

previewRoomRouter.get("/:roomId/events", (req: Request, res: Response) => {
  const roomId = RoomIdSchema.safeParse(req.params.roomId);
  const clientId = ClientIdSchema.safeParse(req.query.clientId);
  if (!roomId.success || !clientId.success) return invalid(res, "Invalid preview room or client id.");

  const room = getRoom(roomId.data);
  const existingCount = viewerCount(room);
  const client: RoomClient = { id: clientId.data, response: res };
  room.participants.set(client.id, Date.now());
  room.clients.add(client);
  res.status(200).set({
    "Content-Type": "text/event-stream; charset=utf-8",
    "Cache-Control": "no-cache, no-transform",
    Connection: "keep-alive",
    "X-Accel-Buffering": "no",
  });
  res.flushHeaders();
  res.write("retry: 4000\n\n");
  send(res, { type: "snapshot", state: room.state, viewerCount: viewerCount(room), sourceId: client.id });
  if (viewerCount(room) !== existingCount) broadcast(room, { type: "presence" });

  const heartbeat = setInterval(() => res.write(": keepalive\n\n"), 15000);
  res.on("close", () => {
    clearInterval(heartbeat);
    room.clients.delete(client);
    if (![...room.clients].some((connected) => connected.id === client.id)) room.participants.delete(client.id);
    room.touchedAt = Date.now();
    broadcast(room, { type: "presence" });
  });
});

previewRoomRouter.post("/:roomId/presence", (req: Request, res: Response) => {
  const roomId = RoomIdSchema.safeParse(req.params.roomId);
  const body = z.object({ clientId: ClientIdSchema }).safeParse(req.body);
  if (!roomId.success || !body.success) return invalid(res, "Invalid preview room presence payload.");

  const room = getRoom(roomId.data);
  const previousCount = viewerCount(room);
  room.participants.set(body.data.clientId, Date.now());
  const nextCount = viewerCount(room);
  if (nextCount !== previousCount) broadcast(room, { type: "presence" });
  res.json({ success: true, viewerCount: nextCount });
});

previewRoomRouter.post("/:roomId/state", (req: Request, res: Response) => {
  const roomId = RoomIdSchema.safeParse(req.params.roomId);
  const body = z.object({ clientId: ClientIdSchema, state: StateSchema }).safeParse(req.body);
  if (!roomId.success || !body.success) return invalid(res, "Invalid preview room update.");

  const room = getRoom(roomId.data);
  room.state = body.data.state;
  room.participants.set(body.data.clientId, Date.now());
  broadcast(room, { type: "state", state: room.state, sourceId: body.data.clientId });
  res.json({ success: true, viewerCount: viewerCount(room) });
});
