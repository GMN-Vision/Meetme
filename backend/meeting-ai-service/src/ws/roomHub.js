'use strict';

const WebSocket = require('ws');

const rooms = new Map();
const captionHistory = new Map();

function getRoom(meetingId) {
  if (!rooms.has(meetingId)) {
    rooms.set(meetingId, new Set());
  }

  return rooms.get(meetingId);
}

function joinRoom(meetingId, socket) {
  const room = getRoom(meetingId);
  room.add(socket);
}

function leaveRoom(meetingId, socket) {
  const room = rooms.get(meetingId);

  if (!room) {
    return;
  }

  room.delete(socket);

  if (room.size === 0) {
    rooms.delete(meetingId);
  }
}

function broadcast(meetingId, payload) {
  const room = rooms.get(meetingId);

  if (!room) return;
  const message = JSON.stringify(payload);
  for (const socket of room) {
    if (socket.readyState !== WebSocket.OPEN) continue;
    try { socket.send(message); }
    catch (error) { console.warn('[ws] Caption delivery failed:', error.message); }
  }
}

function clearRoom(meetingId) {
  rooms.delete(meetingId);
  captionHistory.delete(meetingId);
}

function getRoomSize(meetingId) {
  const room = rooms.get(meetingId);
  return room ? room.size : 0;
}

function recordCaption(meetingId, payload) {
  const history = captionHistory.get(meetingId) || [];
  history.push({
    ...payload,
    receivedAt: Math.max(Date.now(), (history[history.length - 1]?.receivedAt || 0) + 1),
  });
  captionHistory.set(meetingId, history.slice(-50));
}

function getCaptionHistory(meetingId) {
  return [...(captionHistory.get(meetingId) || [])];
}

module.exports = {
  broadcast,
  clearRoom,
  getCaptionHistory,
  getRoomSize,
  joinRoom,
  leaveRoom,
  recordCaption,
};
