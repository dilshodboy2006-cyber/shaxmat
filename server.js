const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const path = require('path');

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
    pingTimeout: 10000,
    pingInterval: 5000
});

app.use(express.static(__dirname));

app.get('/', (req, res) => {
    res.sendFile(path.join(__dirname, 'chess.html'));
});

const onlineUsers = new Map();
const friendships = new Map();
const knownUsers = new Map();
const activeRooms = new Map();

function getOrCreateFriendsSet(userId) {
    if (!friendships.has(userId)) {
        friendships.set(userId, new Set());
    }
    return friendships.get(userId);
}

function getFriendsPayloadFor(userId) {
    const set = getOrCreateFriendsSet(userId);
    return Array.from(set).map(fid => {
        const u = knownUsers.get(fid) || { id: fid, name: `Player_${fid.slice(-4)}` };
        return { id: fid, name: u.name, online: onlineUsers.has(fid) };
    });
}

function addMutualFriendship(idA, idB) {
    if (!idA || !idB || idA === idB) return;
    getOrCreateFriendsSet(idA).add(idB);
    getOrCreateFriendsSet(idB).add(idA);
    const userA = onlineUsers.get(idA);
    const userB = onlineUsers.get(idB);
    if (userA) io.to(userA.socketId).emit('friendsSynced', getFriendsPayloadFor(idA));
    if (userB) io.to(userB.socketId).emit('friendsSynced', getFriendsPayloadFor(idB));
}

function removeMutualFriendship(idA, idB) {
    if (!idA || !idB) return;
    getOrCreateFriendsSet(idA).delete(idB);
    getOrCreateFriendsSet(idB).delete(idA);
    const userA = onlineUsers.get(idA);
    if (userA) io.to(userA.socketId).emit('friendsSynced', getFriendsPayloadFor(idA));
}

function clearAllFriendships(userId) {
    const set = getOrCreateFriendsSet(userId);
    for (const fid of set) {
        getOrCreateFriendsSet(fid).delete(userId);
        const friendOnline = onlineUsers.get(fid);
        if (friendOnline) io.to(friendOnline.socketId).emit('friendsSynced', getFriendsPayloadFor(fid));
    }
    set.clear();
    const meOnline = onlineUsers.get(userId);
    if (meOnline) io.to(meOnline.socketId).emit('friendsSynced', []);
}

function broadcastOnlineStatuses() {
    const allOnlineIds = Array.from(onlineUsers.keys());
    for (const [uid, info] of onlineUsers.entries()) {
        io.to(info.socketId).emit('onlineList', allOnlineIds);
        io.to(info.socketId).emit('friendsSynced', getFriendsPayloadFor(uid));
    }
}

io.on('connection', (socket) => {
    socket.on('registerUser', ({ id, name }) => {
        if (!id) return;
        const cleanId = String(id).trim();
        const cleanName = (name && String(name).trim()) || "O'yinchi";
        socket.userId = cleanId;
        socket.userName = cleanName;
        knownUsers.set(cleanId, { id: cleanId, name: cleanName });
        onlineUsers.set(cleanId, { socketId: socket.id, name: cleanName, lastSeen: Date.now() });
        socket.emit('friendsSynced', getFriendsPayloadFor(cleanId));
        broadcastOnlineStatuses();
    });

    socket.on('heartbeat', () => {
        if (socket.userId && onlineUsers.has(socket.userId)) {
            onlineUsers.get(socket.userId).lastSeen = Date.now();
        }
    });

    socket.on('addFriendMutual', ({ myId, friendId }) => {
        if (!myId || !friendId || myId === friendId) return;
        addMutualFriendship(String(myId).trim(), String(friendId).trim());
    });

    socket.on('removeMutual', ({ myId, friendId }) => {
        if (!myId || !friendId) return;
        removeMutualFriendship(String(myId).trim(), String(friendId).trim());
    });

    socket.on('clearFriendsMutual', ({ myId }) => {
        if (!myId) return;
        clearAllFriendships(String(myId).trim());
    });

    socket.on('checkOnlineStatus', (ids) => {
        if (!Array.isArray(ids)) return;
        const statuses = {};
        ids.forEach(id => statuses[id] = onlineUsers.has(id));
        socket.emit('onlineStatuses', statuses);
    });

    socket.on('sendInvite', ({ toId, fromId, fromName, timeSeconds }) => {
        const cleanToId = String(toId).trim();
        const cleanFromId = String(fromId).trim();
        const target = onlineUsers.get(cleanToId);
        if (!target) {
            socket.emit('inviteError', { reason: 'offline', toId: cleanToId });
            return;
        }
        addMutualFriendship(cleanFromId, cleanToId);
        const roomId = `room_${cleanFromId}_${cleanToId}_${Date.now()}`; activeRooms.set(roomId, { whiteUserId: cleanFromId, blackUserId: cleanToId }); io.to(target.socketId).emit('receiveInvite', { roomId, fromId: cleanFromId, fromName: fromName \vert{}\vert{} "O'yinchi", timeSeconds }); });  socket.on('acceptInvite', ({ roomId, fromId, accepterId, accepterName, timeSeconds }) => { const cleanFromId = String(fromId).trim(); const cleanAccepterId = String(accepterId).trim(); const inviter = onlineUsers.get(cleanFromId); if (!inviter) { socket.emit('inviteError', { reason: 'inviter_offline' }); return; } addMutualFriendship(cleanFromId, cleanAccepterId); socket.join(roomId); const inviterSocket = io.sockets.sockets.get(inviter.socketId); if (inviterSocket) inviterSocket.join(roomId);  activeRooms.set(roomId, { whiteUserId: cleanFromId, blackUserId: cleanAccepterId });  io.to(inviter.socketId).emit('onlineGameStart', { roomId, color: 'white', opponentName: accepterName, timeSeconds }); socket.emit('onlineGameStart', { roomId, color: 'black', opponentName: inviter.name \vert{}\vert{} "O'yinchi", timeSeconds }); });  socket.on('declineInvite', ({ fromId, declinerName }) => { const inviter = onlineUsers.get(String(fromId).trim()); if (inviter) io.to(inviter.socketId).emit('inviteDeclined', { declinerName }); });  socket.on('makeMove', ({ roomId, fromR, fromC, toR, toC, promoPiece }) => { if (!roomId) return; socket.to(roomId).emit('opponentMove', { fromR, fromC, toR, toC, promoPiece }); });  socket.on('leaveOnlineGame', ({ roomId }) => { if (!roomId) return; socket.to(roomId).emit('opponentLeft'); socket.leave(roomId); activeRooms.delete(roomId); });  socket.on('disconnect', () => { if (socket.userId) { for (const [roomId, room] of activeRooms.entries()) { if (room.whiteUserId === socket.userId \vert{}\vert{} room.blackUserId === socket.userId) { socket.to(roomId).emit('opponentLeft'); activeRooms.delete(roomId); } } onlineUsers.delete(socket.userId); broadcastOnlineStatuses(); } }); });  setInterval(() => { const now = Date.now(); let changed = false; for (const [uid, info] of onlineUsers.entries()) { if (now - info.lastSeen > 15000) { onlineUsers.delete(uid); changed = true; } } if (changed) broadcastOnlineStatuses(); }, 10000);  const PORT = process.env.PORT \vert{}\vert{} 3000; server.listen(PORT, () => console.log(`Server ${PORT} portida ishga tushdi`));