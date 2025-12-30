const socket = io();
const canvas = document.getElementById('gameCanvas');
const ctx = canvas.getContext('2d');

// Match server constants
const COURT_WIDTH = 500;
const COURT_HEIGHT = 1000;
const NET_Y = COURT_HEIGHT / 2;

let paddleIndex = -1;
let gameState = null;
let latestGameState = null;
let particleEffects = [];

// Interpolation state
// Lower = more responsive (less perceived delay) but can be slightly more jittery.
// At 30Hz updates (~33ms), ~50-70ms usually keeps two snapshots available.
const INTERPOLATION_DELAY_MS = 60;
const snapshots = []; // { t: number (performance.now), state: object }
let animationStarted = false;

// Input state
const keys = {
    ArrowUp: false,
    ArrowDown: false,
    ArrowLeft: false,
    ArrowRight: false,
    w: false,
    s: false,
    a: false,
    d: false,
    ' ': false,
    j: false,
    k: false
};

// Socket events
socket.on('init', (index) => {
    paddleIndex = index;
    console.log('You are Player', index);
    updateStatus(`You are Player ${index}. ${index === 1 ? 'Bottom' : 'Top'} Side`);
});

socket.on('spectator', () => {
    updateStatus('Room Full - Spectating');
});

socket.on('gameState', (state) => {
    latestGameState = state;
    snapshots.push({ t: performance.now(), state });
    if (snapshots.length > 3) snapshots.shift();

    updateScoreboard(latestGameState);

    if (!animationStarted) {
        animationStarted = true;
        requestAnimationFrame(animationLoop);
    }
});

socket.on('point', (data) => {
    // Visual feedback on point score
    createScoreEffect(data.scorer);
});

function updateStatus(text) {
    document.getElementById('status-text').innerText = text;
}

function updateScoreboard(state) {
    if (!state) return;
    const p1 = Object.values(state.players).find(p => p.paddleIndex === 1);
    const p2 = Object.values(state.players).find(p => p.paddleIndex === 2);

    // Show your own score first (at bottom of your view)
    if (paddleIndex === 1) {
        document.getElementById('s1').innerText = p1?.score || 0;
        document.getElementById('s2').innerText = p2?.score || 0;
    } else if (paddleIndex === 2) {
        document.getElementById('s1').innerText = p2?.score || 0;
        document.getElementById('s2').innerText = p1?.score || 0;
    }

    document.getElementById('rally').innerText = state.rallyCount || 0;
}

function lerp(a, b, t) {
    return a + (b - a) * t;
}

function interpolateState(a, b, t) {
    const interpolatedBall = {
        ...b.ball,
        x: lerp(a.ball.x, b.ball.x, t),
        y: lerp(a.ball.y, b.ball.y, t),
        z: lerp(a.ball.z, b.ball.z, t)
    };

    const interpolatedPlayers = {};
    const aPlayers = a.players || {};
    const bPlayers = b.players || {};

    Object.keys(bPlayers).forEach((id) => {
        const bp = bPlayers[id];
        const ap = aPlayers[id];
        if (!ap) {
            interpolatedPlayers[id] = bp;
            return;
        }

        interpolatedPlayers[id] = {
            ...bp,
            x: lerp(ap.x, bp.x, t),
            y: lerp(ap.y, bp.y, t)
        };
    });

    return {
        ...b,
        ball: interpolatedBall,
        players: interpolatedPlayers
    };
}

function getInterpolatedGameState(now) {
    if (snapshots.length === 0) return null;
    if (snapshots.length === 1) return snapshots[0].state;

    const renderTime = now - INTERPOLATION_DELAY_MS;

    // If we're before the first snapshot or after the last, just use the closest.
    if (renderTime <= snapshots[0].t) return snapshots[0].state;
    if (renderTime >= snapshots[snapshots.length - 1].t) return snapshots[snapshots.length - 1].state;

    // Find bracketing snapshots.
    for (let i = 0; i < snapshots.length - 1; i++) {
        const s0 = snapshots[i];
        const s1 = snapshots[i + 1];
        if (renderTime >= s0.t && renderTime <= s1.t) {
            const span = s1.t - s0.t;
            const t = span > 0 ? (renderTime - s0.t) / span : 1;
            return interpolateState(s0.state, s1.state, Math.max(0, Math.min(1, t)));
        }
    }

    return snapshots[snapshots.length - 1].state;
}

function animationLoop() {
    const now = performance.now();
    const state = getInterpolatedGameState(now);
    if (state) {
        gameState = state;
        render();
    }
    requestAnimationFrame(animationLoop);
}

// Keyboard
window.addEventListener('keydown', (e) => {
    const key = (typeof e.key === 'string' && e.key.length === 1)
        ? e.key.toLowerCase()
        : e.key;

    if (!Object.prototype.hasOwnProperty.call(keys, key)) return;

    // Handle attacks (use both key and code for reliability)
    // Note: attacks are allowed to spam (repeat keydown / holding key).
    if (paddleIndex === 1 || paddleIndex === 2) {
        if (key === ' ' || e.code === 'Space') {
            socket.emit('swing', { attackType: 'normal' });
            e.preventDefault();
        } else if (key === 'j' || e.code === 'KeyJ') {
            socket.emit('swing', { attackType: 'light' });
            e.preventDefault();
        } else if (key === 'k' || e.code === 'KeyK') {
            socket.emit('swing', { attackType: 'heavy' });
            e.preventDefault();
        }
    }

    // Track key state for movement and UI
    keys[key] = true;
});

window.addEventListener('keyup', (e) => {
    const key = (typeof e.key === 'string' && e.key.length === 1)
        ? e.key.toLowerCase()
        : e.key;
    if (Object.prototype.hasOwnProperty.call(keys, key)) keys[key] = false;
});

// Movement loop
setInterval(() => {
    if (paddleIndex === -1) return;

    let screenDx = 0;
    let screenDy = 0;

    if (keys.ArrowUp || keys.w) screenDy = -1;
    if (keys.ArrowDown || keys.s) screenDy = 1;
    if (keys.ArrowLeft || keys.a) screenDx = -1;
    if (keys.ArrowRight || keys.d) screenDx = 1;

    if (screenDx !== 0 || screenDy !== 0) {
        let serverDx = screenDx;
        let serverDy = screenDy;

        // Camera flip for P1 (they see themselves at bottom, so controls are inverted in server space)
        if (paddleIndex === 1) {
            serverDx = -screenDx;
            serverDy = -serverDy;
        }

        // Normalize
        const mag = Math.hypot(serverDx, serverDy);
        if (mag > 0) {
            serverDx /= mag;
            serverDy /= mag;
        }

        socket.emit('move', { dx: serverDx, dy: serverDy });
    }
}, 1000 / 60);

function createScoreEffect(scorer) {
    // Particles appear at YOUR position if you scored (bottom), otherwise opponent (top)
    // Since P1 is flipped and P2 is not, we need to account for that
    let y;
    if (paddleIndex === 1) {
        // P1's view: bottom is high Y values (due to flip), top is low Y
        y = scorer === paddleIndex ? 900 : 100;
    } else {
        // P2's view: bottom is low Y values, top is high Y  
        y = scorer === paddleIndex ? 100 : 900;
    }
    for (let i = 0; i < 20; i++) {
        particleEffects.push({
            x: COURT_WIDTH / 2 + (Math.random() - 0.5) * 100,
            y: y,
            vx: (Math.random() - 0.5) * 4,
            vy: (Math.random() - 0.5) * 4,
            life: 60,
            color: scorer === 1 ? '#3498db' : '#e74c3c' // P1=Blue, P2=Red
        });
    }
}

function updateParticles() {
    particleEffects = particleEffects.filter(p => {
        p.x += p.vx;
        p.y += p.vy;
        p.life--;
        return p.life > 0;
    });
}

// Rendering
function render() {
    if (!gameState) return;

    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    // Camera flip - P1 needs to be flipped to see themselves at bottom
    // P2 is already at top in server coords, so they see correctly
    if (paddleIndex === 1) {
        ctx.translate(canvas.width, canvas.height);
        ctx.rotate(Math.PI);
    }

    drawCourt();
    drawNet();
    drawPlayers();
    drawBall();
    drawParticles();
}

function drawCourt() {
    // Clay court
    ctx.fillStyle = '#d35400';
    ctx.fillRect(0, 0, COURT_WIDTH, COURT_HEIGHT);

    // Court lines
    ctx.strokeStyle = 'white';
    ctx.lineWidth = 3;

    // Outer boundary
    ctx.strokeRect(10, 10, COURT_WIDTH - 20, COURT_HEIGHT - 20);

    // Singles sidelines
    ctx.beginPath();
    ctx.moveTo(50, 10);
    ctx.lineTo(50, COURT_HEIGHT - 10);
    ctx.moveTo(COURT_WIDTH - 50, 10);
    ctx.lineTo(COURT_WIDTH - 50, COURT_HEIGHT - 10);
    ctx.stroke();

    // Service boxes
    const serviceLineOffset = 200;
    ctx.beginPath();
    ctx.moveTo(50, serviceLineOffset);
    ctx.lineTo(COURT_WIDTH - 50, serviceLineOffset);
    ctx.moveTo(50, COURT_HEIGHT - serviceLineOffset);
    ctx.lineTo(COURT_WIDTH - 50, COURT_HEIGHT - serviceLineOffset);
    ctx.stroke();

    // Center service line
    ctx.beginPath();
    ctx.moveTo(COURT_WIDTH / 2, serviceLineOffset);
    ctx.lineTo(COURT_WIDTH / 2, COURT_HEIGHT - serviceLineOffset);
    ctx.stroke();
}

function drawNet() {
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.8)';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(0, NET_Y);
    ctx.lineTo(COURT_WIDTH, NET_Y);
    ctx.stroke();

    // Net mesh pattern
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.3)';
    ctx.lineWidth = 1;
    for (let x = 0; x < COURT_WIDTH; x += 15) {
        ctx.beginPath();
        ctx.moveTo(x, NET_Y - 20);
        ctx.lineTo(x, NET_Y + 20);
        ctx.stroke();
    }
}

function drawPlayers() {
    Object.values(gameState.players).forEach(p => {
        const color = p.paddleIndex === 1 ? '#3498db' : '#e74c3c'; // P1=Blue, P2=Red

        // Shadow
        ctx.fillStyle = 'rgba(0, 0, 0, 0.3)';
        ctx.beginPath();
        ctx.ellipse(p.x, p.y + 15, 18, 8, 0, 0, Math.PI * 2);
        ctx.fill();

        // Player body
        ctx.fillStyle = color;
        ctx.beginPath();
        ctx.arc(p.x, p.y, 20, 0, Math.PI * 2);
        ctx.fill();

        // Highlight
        ctx.fillStyle = 'rgba(255, 255, 255, 0.4)';
        ctx.beginPath();
        ctx.arc(p.x - 6, p.y - 6, 8, 0, Math.PI * 2);
        ctx.fill();

        // Racket
        if (p.swinging) {
            // Draw the swing arc in screen-space so it always faces the net
            // (camera flip shouldn't invert the racket direction).
            const isFlipped = paddleIndex === 1;
            const screenX = isFlipped ? (COURT_WIDTH - p.x) : p.x;
            const screenY = isFlipped ? (COURT_HEIGHT - p.y) : p.y;
            const netScreenY = isFlipped ? (COURT_HEIGHT - NET_Y) : NET_Y;

            const playerBelowNet = screenY > netScreenY;

            // Canvas arc angles increase clockwise:
            // 0..PI draws the bottom half, PI..2PI draws the top half.
            // Player below net should swing upward (top half); player above net swings downward (bottom half).
            const start = playerBelowNet ? Math.PI : 0;
            const end = playerBelowNet ? Math.PI * 2 : Math.PI;

            ctx.save();
            ctx.setTransform(1, 0, 0, 1, 0, 0);
            ctx.strokeStyle = 'white';
            ctx.lineWidth = 4;
            ctx.beginPath();
            ctx.arc(screenX, screenY, 35, start, end);
            ctx.stroke();
            ctx.restore();
        } else {
            ctx.strokeStyle = '#34495e';
            ctx.lineWidth = 3;
            ctx.beginPath();
            ctx.moveTo(p.x + 15, p.y);
            ctx.lineTo(p.x + 25, p.y - 5);
            ctx.stroke();
        }
    });
}

function drawBall() {
    const ball = gameState.ball;

    // Shadow (ground projection)
    const shadowSize = 10 + (ball.z / 10);
    ctx.fillStyle = 'rgba(0, 0, 0, 0.25)';
    ctx.beginPath();
    ctx.ellipse(ball.x, ball.y, shadowSize, shadowSize * 0.5, 0, 0, Math.PI * 2);
    ctx.fill();

    // Ball position with height
    const scale = 1 + (ball.z / 300);
    const drawY = ball.y - ball.z * 0.8; // Perspective
    const ballSize = 10 * scale;

    // Ball
    const gradient = ctx.createRadialGradient(
        ball.x - ballSize / 3, drawY - ballSize / 3, 0,
        ball.x, drawY, ballSize
    );
    gradient.addColorStop(0, '#fff59d');
    gradient.addColorStop(1, '#f9a825');

    ctx.fillStyle = gradient;
    ctx.beginPath();
    ctx.arc(ball.x, drawY, ballSize, 0, Math.PI * 2);
    ctx.fill();

    // Ball outline
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.6)';
    ctx.lineWidth = 2;
    ctx.stroke();

    // Curve detail
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.3)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(ball.x, drawY, ballSize * 0.7, 0, Math.PI);
    ctx.stroke();
}

function drawParticles() {
    updateParticles();
    particleEffects.forEach(p => {
        ctx.fillStyle = p.color;
        ctx.globalAlpha = p.life / 60;
        ctx.beginPath();
        ctx.arc(p.x, p.y, 3, 0, Math.PI * 2);
        ctx.fill();
    });
    ctx.globalAlpha = 1;
}
