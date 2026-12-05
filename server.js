const path = require("path");
const http = require("http");
const express = require("express");
const { Server } = require("socket.io");

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  cors: {
    origin: "*",
    methods: ["GET", "POST"]
  }
});

const PORT = process.env.PORT || 3000;

app.use(express.static(path.join(__dirname)));

app.get("/", (req, res) => {
  res.sendFile(path.join(__dirname, "chess.html"));
});

// 9 xonali ID -> socket/player ma'lumoti
const playersById = new Map();
// socket.id -> 9 xonali ID
const playerIdBySocket = new Map();
// roomId -> { players: [{ id, name, socketId, color }], timeSeconds }
const activeRooms = new Map();

function getLeaderboardList() {
  const uniqueById = new Map();
  for (const [, p] of playersById.entries()) {
    if (!p || !p.id) continue;
    uniqueById.set(p.id, {
      id: p.id,
      name: p.name || `Player_${String(p.id).slice(-4)}`,
      level: typeof p.level === "number" ? p.level : 1,
      gamesPlayed: typeof p.gamesPlayed === "number" ? p.gamesPlayed : 0
    });
  }
  return Array.from(uniqueById.values()).sort((a, b) => {
    if (b.level !== a.level) return b.level - a.level;
    return b.gamesPlayed - a.gamesPlayed;
  });
}

function broadcastLeaderboard() {
  io.emit("leaderboardData", getLeaderboardList());
}

io.on("connection", (socket) => {
  socket.on("registerUser", (userData = {}) => {
    const id = String(userData.id || "").trim();
    if (!/^\d{9}$/.test(id)) return;

    const name = String(userData.name || "O'yinchi").trim().slice(0, 20) || "O'yinchi";
    const level = Math.max(1, Math.min(100, parseInt(userData.level, 10) || 1));
    const gamesPlayed = Math.max(0, parseInt(userData.gamesPlayed, 10) || 0);

    playersById.set(id, {
      id,
      name,
      level,
      gamesPlayed,
      socketId: socket.id
    });
    playerIdBySocket.set(socket.id, id);

    broadcastLeaderboard();
  });

  socket.on("requestLeaderboard", () => {
    socket.emit("leaderboardData", getLeaderboardList());
  });

  socket.on("sendInvite", ({ fromId, fromName, toId, timeSeconds } = {}) => {
    const target = playersById.get(String(toId || "").trim());
    if (!target || !target.socketId) return;

    const cleanFromId = String(fromId || playerIdBySocket.get(socket.id) || "").trim();
    const cleanFromName = String(fromName || "O'yinchi").trim().slice(0, 20) || "O'yinchi";
    const safeTime = typeof timeSeconds === "number" && timeSeconds >= 0 ? timeSeconds : 600;
    const roomId = `room_${cleanFromId}_${target.id}_${Date.now()}`;

    io.to(target.socketId).emit("receiveInvite", {
      roomId,
      fromId: cleanFromId,
      fromName: cleanFromName,
      timeSeconds: safeTime
    });
  });

  socket.on("acceptInvite", ({ roomId, fromId, accepterId, accepterName, timeSeconds } = {}) => {
    const inviter = playersById.get(String(fromId || "").trim());
    const cleanAccepterId = String(accepterId || playerIdBySocket.get(socket.id) || "").trim();
    const cleanAccepterName = String(accepterName || "O'yinchi").trim().slice(0, 20) || "O'yinchi";
    const safeTime = typeof timeSeconds === "number" && timeSeconds >= 0 ? timeSeconds : 600;
    const finalRoomId = roomId || `room_${fromId}_${cleanAccepterId}_${Date.now()}`;

    const inviterSocketId = inviter && inviter.socketId ? inviter.socketId : null;
    const inviterName = inviter && inviter.name ? inviter.name : "Raqib";

    socket.join(finalRoomId);
    if (inviterSocketId) {
      const inviterSock = io.sockets.sockets.get(inviterSocketId);
      if (inviterSock) inviterSock.join(finalRoomId);
    }

    activeRooms.set(finalRoomId, {
      timeSeconds: safeTime,
      players: [
        { id: String(fromId || ""), name: inviterName, socketId: inviterSocketId, color: "white" },
        { id: cleanAccepterId, name: cleanAccepterName, socketId: socket.id, color: "black" }
      ]
    });

    if (inviterSocketId) {
      io.to(inviterSocketId).emit("onlineGameStart", {
        roomId: finalRoomId,
        color: "white",
        opponentName: cleanAccepterName,
        timeSeconds: safeTime
      });
    }

    socket.emit("onlineGameStart", {
      roomId: finalRoomId,
      color: "black",
      opponentName: inviterName,
      timeSeconds: safeTime
    });
  });

  socket.on("declineInvite", ({ fromId, declinerName } = {}) => {
    const inviter = playersById.get(String(fromId || "").trim());
    if (inviter && inviter.socketId) {
      io.to(inviter.socketId).emit("inviteDeclined", {
        declinerName: String(declinerName || "Raqib")
      });
    }
  });

  socket.on("makeMove", ({ roomId, fromR, fromC, toR, toC, promoPiece } = {}) => {
    if (!roomId) return;
    socket.to(roomId).emit("opponentMove", {
      fromR,
      fromC,
      toR,
      toC,
      promoPiece: promoPiece || null
    });
  });

  socket.on("leaveOnlineGame", ({ roomId } = {}) => {
    if (roomId) {
      socket.to(roomId).emit("opponentLeft");
      socket.leave(roomId);
      activeRooms.delete(roomId);
    }
  });

  socket.on("disconnect", () => {
    const userId = playerIdBySocket.get(socket.id);
    if (userId) {
      playerIdBySocket.delete(socket.id);
      const existing = playersById.get(userId);
      if (existing && existing.socketId === socket.id) {
        existing.socketId = null;
      }
    }

    for (const [roomId, room] of activeRooms.entries()) {
      const inRoom = room.players.some((p) => p.socketId === socket.id);
      if (inRoom) {
        socket.to(roomId).emit("opponentLeft");
        activeRooms.delete(roomId);
      }
    }
  });
});

server.listen(PORT, () => {
  console.log(`Server ${PORT} portida ishga tushdi`);
});