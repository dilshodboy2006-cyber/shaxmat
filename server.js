const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const path = require('path');

const app = express();
const server = http.createServer(app);
const io = new Server(server);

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
        return {
            id: fid,
            name: u.name,
            online: onlineUsers.has(fid)
        };
    });
}

function addMutualFriendship(idA, idB) {
    if (!idA || !idB || idA === idB) return;
    getOrCreateFriendsSet(idA).add(idB);
    getOrCreateFriendsSet(idB).add(idA);

    const userA = onlineUsers.get(idA);
    const userB = onlineUsers.get(idB);

    if (userA) {
        io.to(userA.socketId).emit('friendsSynced', getFriendsPayloadFor(idA));
    }
    if (userB) {
        io.to(userB.socketId).emit('friendsSynced', getFriendsPayloadFor(idB));
    }
}

function removeMutualFriendship(idA, idB) {
    if (!idA || !idB) return;
    getOrCreateFriendsSet(idA).delete(idB);
    getOrCreateFriendsSet(idB).delete(idA);

    const userA = onlineUsers.get(idA);
    if (userA) {
        io.to(userA.socketId).emit('friendsSynced', getFriendsPayloadFor(idA));
    }
}

function clearAllFriendships(userId) {
    const set = getOrCreateFriendsSet(userId);
    for (const fid of set) {
        getOrCreateFriendsSet(fid).delete(userId);
        const friendOnline = onlineUsers.get(fid);
        if (friendOnline) {
            io.to(friendOnline.socketId).emit('friendsSynced', getFriendsPayloadFor(fid));
        }
    }
    set.clear();
    const meOnline = onlineUsers.get(userId);
    if (meOnline) {
        io.to(meOnline.socketId).emit('friendsSynced', []);
    }
}

function broadcastOnlineStatuses() {
    for (const [uid, info] of onlineUsers.entries()) {
        io.to(info.socketId).emit('onlineList', Array.from(onlineUsers.keys()));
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
        onlineUsers.set(cleanId, { socketId: socket.id, name: cleanName });

        socket.emit('friendsSynced', getFriendsPayloadFor(cleanId));
        broadcastOnlineStatuses();
    });

    socket.on('addFriendMutual', ({ myId, friendId }) => {
        if (!myId || !friendId || myId === friendId) return;
        const cleanMyId = String(myId).trim();
        const cleanFriendId = String(friendId).trim();

        const targetOnline = onlineUsers.get(cleanFriendId);
        const targetKnown = knownUsers.get(cleanFriendId);
        const friendName = targetOnline
            ? targetOnline.name
            : (targetKnown ? targetKnown.name : `Player_${cleanFriendId.slice(-4)}`);

        if (!knownUsers.has(cleanFriendId)) {
            knownUsers.set(cleanFriendId, { id: cleanFriendId, name: friendName });
        }

        addMutualFriendship(cleanMyId, cleanFriendId);
    });

    socket.on('removeFriendMutual', ({ myId, friendId }) => {
        if (!myId || !friendId) return;
        removeMutualFriendship(String(myId), String(friendId));
    });

    socket.on('clearFriendsMutual', ({ myId }) => {
        if (!myId) return;
        clearAllFriendships(String(myId));
    });

    socket.on('checkOnlineStatus', (ids) => {
        if (!Array.isArray(ids)) return;
        const statuses = {};
        ids.forEach(id => {
            statuses[id] = onlineUsers.has(id);
        });
        socket.emit('onlineStatuses', statuses);
        if (socket.userId) {
            socket.emit('friendsSynced', getFriendsPayloadFor(socket.userId));
        }
    });

    socket.on('sendInvite', ({ toId, fromId, fromName, timeSeconds }) => {
        const cleanToId = String(toId);
        const cleanFromId = String(fromId);
        const target = onlineUsers.get(cleanToId);

        if (!target) {
            socket.emit('inviteError', { reason: 'offline', toId: cleanToId });
            return;
        }

        addMutualFriendship(cleanFromId, cleanToId);

        const roomId = `room_${cleanFromId}_${cleanToId}_${Date.now()}`;
        activeRooms.set(roomId, {
            whiteUserId: cleanFromId,
            blackUserId: cleanToId,
            timeSeconds: typeof timeSeconds === 'number' ? timeSeconds : 600
        });

        io.to(target.socketId).emit('receiveInvite', {
            roomId,
            fromId: cleanFromId,
            fromName: fromName || "O'yinchi",
            timeSeconds: typeof timeSeconds === 'number' ? timeSeconds : 600
        });
    });

    socket.on('acceptInvite', ({ roomId, fromId, accepterId, accepterName, timeSeconds }) => {
        const cleanFromId = String(fromId);
        const cleanAccepterId = String(accepterId);
        const inviter = onlineUsers.get(cleanFromId);
        const accepter = onlineUsers.get(cleanAccepterId);

        if (!inviter) {
            socket.emit('inviteError', { reason: 'inviter_offline' });
            return;
        }

        addMutualFriendship(cleanFromId, cleanAccepterId);

        const actualRoomId = roomId || `room_${cleanFromId}_${cleanAccepterId}_${Date.now()}`;
        const gameTime = typeof timeSeconds === 'number' ? timeSeconds : 600;

        activeRooms.set(actualRoomId, {
            whiteUserId: cleanFromId,
            blackUserId: cleanAccepterId,
            timeSeconds: gameTime
        });

        socket.join(actualRoomId);
        const inviterSocket = io.sockets.sockets.get(inviter.socketId);
        if (inviterSocket) {
            inviterSocket.join(actualRoomId);
        }

        io.to(inviter.socketId).emit('onlineGameStart', {
            roomId: actualRoomId,
            color: 'white',
            opponentName: accepterName || (accepter ? accepter.name : "Raqib"),
            opponentId: cleanAccepterId,
            timeSeconds: gameTime
        });

        socket.emit('onlineGameStart', {
            roomId: actualRoomId,
            color: 'black',
            opponentName: inviter.name || "Raqib",
            opponentId: cleanFromId,
            timeSeconds: gameTime
        });
    });

    socket.on('declineInvite', ({ fromId, declinerName }) => {
        const inviter = onlineUsers.get(String(fromId));
        if (inviter) {
            io.to(inviter.socketId).emit('inviteDeclined', {
                declinerName: declinerName || "O'yinchi"
            });
        }
    });

    socket.on('makeMove', ({ roomId, fromR, fromC, toR, toC, promoPiece }) => {
        if (!roomId) return;
        socket.to(roomId).emit('opponentMove', { fromR, fromC, toR, toC, promoPiece });
    });

    socket.on('leaveOnlineGame', ({ roomId }) => {
        if (!roomId) return;
        socket.to(roomId).emit('opponentLeft');
        socket.leave(roomId);
    });

    socket.on('disconnect', () => {
        if (socket.userId) {
            onlineUsers.delete(socket.userId);
            broadcastOnlineStatuses();
        }
    });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
    console.log(`Server ${PORT} portida ishga tushdi`);
});