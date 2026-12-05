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

// Onlayn foydalanuvchilar (9 xonali ID -> socket.id)
const onlineUsers = new Map();

io.on('connection', (socket) => {
    // Foydalanuvchi o'z ID va ismi bilan tarmoqqa kirganda
    socket.on('registerUser', ({ id, name }) => {
        if (!id) return;
        socket.userId = id;
        socket.userName = name || "O'yinchi";
        onlineUsers.set(id, { socketId: socket.id, name: socket.userName });
        io.emit('onlineList', Array.from(onlineUsers.keys()));
    });

    // Do'stlar ro'yxati holatini tekshirish
    socket.on('checkOnlineStatus', (ids) => {
        if (!Array.isArray(ids)) return;
        const statuses = {};
        ids.forEach(id => {
            statuses[id] = onlineUsers.has(id);
        });
        socket.emit('onlineStatuses', statuses);
    });

    // 9 xonali ID orqali do'stga taklif yuborish
    socket.on('sendInvite', ({ toId, fromId, fromName, timeSeconds }) => {
        const target = onlineUsers.get(toId);
        if (!target) {
            socket.emit('inviteError', { reason: 'offline' });
            return;
        }
        const roomId = `room_${fromId}_${toId}_${Date.now()}`;
        io.to(target.socketId).emit('receiveInvite', {
            roomId,
            fromId,
            fromName,
            timeSeconds
        });
    });

    // Taklif qabul qilinganda
    socket.on('acceptInvite', ({ roomId, fromId, accepterId, accepterName, timeSeconds }) => {
        const inviter = onlineUsers.get(fromId);
        socket.join(roomId);

        if (inviter) {
            const inviterSocket = io.sockets.sockets.get(inviter.socketId);
            if (inviterSocket) {
                inviterSocket.join(roomId);
            }
            // Taklif yuborgan o'yinchi Oqlar (white), qabul qilgan Qoralar (black) bo'ladi
            io.to(inviter.socketId).emit('onlineGameStart', {
                roomId,
                color: 'white',
                opponentName: accepterName,
                opponentId: accepterId,
                timeSeconds
            });
            socket.emit('onlineGameStart', {
                roomId,
                color: 'black',
                opponentName: inviter.name,
                opponentId: fromId,
                timeSeconds
            });
        }
    });

    // Taklif rad etilganda
    socket.on('declineInvite', ({ fromId, declinerName }) => {
        const inviter = onlineUsers.get(fromId);
        if (inviter) {
            io.to(inviter.socketId).emit('inviteDeclined', { declinerName });
        }
    });

    // Yurishni raqibga yuborish
    socket.on('makeMove', ({ roomId, fromR, fromC, toR, toC, promoPiece }) => {
        socket.to(roomId).emit('opponentMove', { fromR, fromC, toR, toC, promoPiece });
    });

    // O'yindan chiqish / taslim bo'lish
    socket.on('leaveOnlineGame', ({ roomId }) => {
        socket.to(roomId).emit('opponentLeft');
        socket.leave(roomId);
    });

    socket.on('disconnect', () => {
        if (socket.userId) {
            onlineUsers.delete(socket.userId);
            io.emit('onlineList', Array.from(onlineUsers.keys()));
        }
    });
});

const PORT = 3000;
server.listen(PORT, () => {
    console.log(`Server http://localhost:${PORT} manzilida ishga tushdi`);
});