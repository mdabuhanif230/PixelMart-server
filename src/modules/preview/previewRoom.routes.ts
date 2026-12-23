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
