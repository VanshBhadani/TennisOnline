const express = require('express');
const app = express();
const http = require('http').createServer(app);
const io = require('socket.io')(http);
const path = require('path');

app.use(express.static(path.join(__dirname, 'public')));

const PORT = process.env.PORT || 3000;

// Tick rates
const PHYSICS_HZ = 60;
const BROADCAST_HZ = 30;

// --- Enhanced Constants ---
const COURT_WIDTH = 500;
const COURT_HEIGHT = 1000;
const NET_Y = COURT_HEIGHT / 2;
const NET_HEIGHT = 35;
const PLAYER_RADIUS = 20;
const PLAYER_SPEED = 6;
const GRAVITY = 0.25;
const BOUNCE_DAMPING = 0.75;
const AIR_DRAG = 0.98;
const HIT_ZONE_RADIUS = 50;
const MAX_BALL_SPEED = 15;

// Shot tuning (more predictable "forward distance")
const SHOT_PROFILES = {
    light: { power: 8.0, arc: 6.0, dxScale: 5.0, dxJitter: 0.0 },
    normal: { power: 10.5, arc: 5.0, dxScale: 6.0, dxJitter: 0.5 },
    heavy: { power: 13.5, arc: 4.0, dxScale: 8.0, dxJitter: 1.5 }
};

const SERVE_PROFILES = {
    light: { power: 11.0, tossZ: 70, tossDz: 10 },
    normal: { power: 12.5, tossZ: 70, tossDz: 10 },
    heavy: { power: 15.5, tossZ: 70, tossDz: 10 }
};

// Game State
let players = {};
let ball = {
    x: COURT_WIDTH / 2,
    y: 100,
    z: 10,
    dx: 0,
    dy: 0,
    dz: 0,
    state: 'serve',
    lastHitBy: null
};

let serverPlayer = 1;
let rallyCount = 0;

// Reset ball for serve
function resetBall(winnerIndex) {
    ball.state = 'serve';
    ball.dx = 0;
    ball.dy = 0;
    ball.dz = 0;
    ball.lastHitBy = null;
    rallyCount = 0;

    serverPlayer = winnerIndex || serverPlayer;

    if (serverPlayer === 1) {
        ball.x = COURT_WIDTH / 2;
        ball.y = 100;
        ball.z = 10;
    } else {
        ball.x = COURT_WIDTH / 2;
        ball.y = COURT_HEIGHT - 100;
        ball.z = 10;
    }
}

// Enhanced Physics
function updatePhysics() {
    if (ball.state === 'serve') return;

    // Apply gravity
    ball.dz -= GRAVITY;

    // Update position
    ball.x += ball.dx;
    ball.y += ball.dy;
    ball.z += ball.dz;

    // Air resistance
    ball.dx *= AIR_DRAG;
    ball.dy *= AIR_DRAG;

    // Sidewall bounces
    if (ball.x <= 0 || ball.x >= COURT_WIDTH) {
        ball.dx *= -0.7;
        ball.x = Math.max(0, Math.min(COURT_WIDTH, ball.x));
    }

    // Ground bounce
    if (ball.z <= 0) {
        ball.z = 0;
        ball.dz = -ball.dz * BOUNCE_DAMPING;

        // Apply friction on bounce
        ball.dx *= 0.92;
        ball.dy *= 0.92;

        // Stop tiny bounces
        if (Math.abs(ball.dz) < 0.8) {
            ball.dz = 0;
            ball.dx *= 0.85;
            ball.dy *= 0.85;
        }

        // Check if ball bounced on wrong side (own-side fault)
        if (ball.state === 'play' && ball.lastHitBy !== 0) {
            // Player 1 hit it but ball bounced on Player 1's side (y < NET_Y)
            if (ball.lastHitBy === 1 && ball.y < NET_Y) {
                // Fault! Player 2 scores
                const p = Object.values(players).find(p => p.paddleIndex === 2);
                if (p) p.score++;
                resetBall(2);
                io.emit('point', { scorer: 2, rallyCount });
                return;
            }
            // Player 2 hit it but ball bounced on Player 2's side (y > NET_Y)
            else if (ball.lastHitBy === 2 && ball.y > NET_Y) {
                // Fault! Player 1 scores
                const p = Object.values(players).find(p => p.paddleIndex === 1);
                if (p) p.score++;
                resetBall(1);
                io.emit('point', { scorer: 1, rallyCount });
                return;
            }
        }

        // Normal scoring check
        checkScoring();
    }

    // Net collision - improved to prevent stuck ball
    const distanceFromNet = Math.abs(ball.y - NET_Y);

    if (distanceFromNet < 20 && ball.z < NET_HEIGHT) {
        // Ball hit the net

        // Push ball away from net to prevent getting stuck
        if (ball.y < NET_Y) {
            ball.y = NET_Y - 20; // Push to P1 side
            ball.dy = Math.abs(ball.dy) * -0.6; // Bounce back towards P1 side
        } else {
            ball.y = NET_Y + 20; // Push to P2 side
            ball.dy = Math.abs(ball.dy) * 0.6; // Bounce back towards P2 side
        }

        // Dampen velocities
        ball.dx *= 0.7;
        ball.dz = Math.max(ball.dz * 0.4, 1); // Ensure some upward bounce

        // If ball is moving too slowly, kill the rally
        if (Math.abs(ball.dy) < 1 && Math.abs(ball.dx) < 1) {
            checkScoring();
        }
    }

    // Out of bounds check
    if (ball.y < -100 || ball.y > COURT_HEIGHT + 100) {
        checkScoring();
    }
}

function checkScoring() {
    let scorer = 0;

    // If ball is on Player 1's side (y < NET_Y) and stopped/OOB, P2 scores
    if ((ball.y < NET_Y - 50 && Math.abs(ball.dy) < 1) || ball.y < -50) {
        scorer = 2;
    }
    // If ball is on Player 2's side (y > NET_Y) and stopped/OOB, P1 scores
    else if ((ball.y > NET_Y + 50 && Math.abs(ball.dy) < 1) || ball.y > COURT_HEIGHT + 50) {
        scorer = 1;
    }

    if (scorer !== 0) {
        const p = Object.values(players).find(p => p.paddleIndex === scorer);
        if (p) p.score++;
        resetBall(scorer);
        io.emit('point', { scorer, rallyCount });
    }
}

// Physics Loop - 60Hz
setInterval(() => {
    updatePhysics();
}, 1000 / PHYSICS_HZ);

// Network Broadcast - 30Hz
setInterval(() => {
    io.emit('gameState', {
        ball,
        players,
        serverPlayer,
        rallyCount,
        serverTime: Date.now()
    });
}, 1000 / BROADCAST_HZ);

// Socket Connection
io.on('connection', (socket) => {
    console.log('User connected:', socket.id);

    // Assign player
    let paddleIndex = -1;
    const currentList = Object.values(players);

    if (!currentList.some(p => p.paddleIndex === 1)) {
        paddleIndex = 1;
    } else if (!currentList.some(p => p.paddleIndex === 2)) {
        paddleIndex = 2;
    }

    if (paddleIndex !== -1) {
        const startY = paddleIndex === 1 ? 150 : COURT_HEIGHT - 150;
        players[socket.id] = {
            id: socket.id,
            paddleIndex,
            x: COURT_WIDTH / 2,
            y: startY,
            score: 0,
            swinging: false,
            animation: 'idle'
        };
        socket.emit('init', paddleIndex);
        console.log('Assigned Player', paddleIndex);
    } else {
        socket.emit('spectator');
    }

    socket.on('disconnect', () => {
        console.log('User disconnected:', socket.id);
        delete players[socket.id];
        if (Object.keys(players).length === 0) {
            resetBall(1);
        }
    });

    // Movement input
    socket.on('move', (data) => {
        const p = players[socket.id];
        if (!p) return;

        const rawDx = data?.dx;
        const rawDy = data?.dy;
        if (!Number.isFinite(rawDx) || !Number.isFinite(rawDy)) return;

        // Clamp to expected range (client sends normalized direction)
        const dx = Math.max(-1, Math.min(1, rawDx));
        const dy = Math.max(-1, Math.min(1, rawDy));

        p.x += dx * PLAYER_SPEED;
        p.y += dy * PLAYER_SPEED;

        // Boundaries
        p.x = Math.max(PLAYER_RADIUS, Math.min(COURT_WIDTH - PLAYER_RADIUS, p.x));

        // Keep players on their side
        if (p.paddleIndex === 1) {
            p.y = Math.max(PLAYER_RADIUS, Math.min(NET_Y - 30, p.y));
        } else {
            p.y = Math.max(NET_Y + 30, Math.min(COURT_HEIGHT - PLAYER_RADIUS, p.y));
        }

        // Set animation
        if (Math.abs(dx) > 0.1 || Math.abs(dy) > 0.1) {
            p.animation = 'running';
        } else {
            p.animation = 'idle';
        }
    });


    // Swing/Hit input
    socket.on('swing', (data = {}) => {
        const p = players[socket.id];
        if (!p) return;

        const requestedAttackType = (data && typeof data.attackType === 'string') ? data.attackType : 'normal';
        const attackType = (requestedAttackType === 'light' || requestedAttackType === 'heavy' || requestedAttackType === 'normal')
            ? requestedAttackType
            : 'normal';

        p.swinging = true;
        p.animation = 'swing';

        setTimeout(() => {
            if (players[socket.id]) {
                players[socket.id].swinging = false;
                players[socket.id].animation = 'idle';
            }
        }, 400);

        // Check hit collision
        const dist = Math.hypot(ball.x - p.x, ball.y - p.y);

        // SERVE
        if (ball.state === 'serve' && serverPlayer === p.paddleIndex && dist <= HIT_ZONE_RADIUS) {
            ball.state = 'play';

            const serveProfile = SERVE_PROFILES[attackType] || SERVE_PROFILES.normal;
            ball.z = serveProfile.tossZ;
            ball.dz = serveProfile.tossDz;

            // More deterministic serve speeds (tiny randomness only in angle)
            const servePower = serveProfile.power;
            ball.dy = p.paddleIndex === 1 ? servePower : -servePower;
            ball.dx = (Math.random() - 0.5) * (attackType === 'heavy' ? 4 : 2.5);
            ball.lastHitBy = p.paddleIndex;
            rallyCount = 0;
            return;
        }

        // RALLY HIT
        if (ball.state === 'play' && dist <= HIT_ZONE_RADIUS && ball.z < 120) {
            // Prevent self-double-hit
            if (ball.lastHitBy === p.paddleIndex) return;

            rallyCount++;
            ball.lastHitBy = p.paddleIndex;

            const profile = SHOT_PROFILES[attackType] || SHOT_PROFILES.normal;
            ball.dz = profile.arc;

            // Direction
            if (p.paddleIndex === 1) {
                ball.dy = profile.power; // Hit towards P2
            } else {
                ball.dy = -profile.power; // Hit towards P1
            }

            // Angle based on position relative to player
            const angleX = (ball.x - p.x) / HIT_ZONE_RADIUS;

            // Angle + (optional) jitter
            ball.dx = angleX * profile.dxScale + (Math.random() - 0.5) * profile.dxJitter;

            // Increase speed slightly each rally (apply before capping for consistency)
            const speedBoost = Math.min(1 + (rallyCount * 0.02), 1.3);
            ball.dx *= speedBoost;
            ball.dy *= speedBoost;

            // Speed cap (after boost)
            const speed = Math.hypot(ball.dx, ball.dy);
            if (speed > MAX_BALL_SPEED) {
                ball.dx = (ball.dx / speed) * MAX_BALL_SPEED;
                ball.dy = (ball.dy / speed) * MAX_BALL_SPEED;
            }
        }
    });
});

http.listen(PORT, () => {
    console.log(`🎾 Tennis Server running on http://localhost:${PORT}`);
});
