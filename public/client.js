const socket = io();
const canvas = document.getElementById('gameCanvas');
const ctx = canvas.getContext('2d');

// Match server constants
const COURT_WIDTH = 500;
const COURT_HEIGHT = 1000;
const NET_Y = COURT_HEIGHT / 2;

let paddleIndex = -1;
let gameState = null;
let particleEffects = [];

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
    gameState = state;
    updateScoreboard();
    requestAnimationFrame(render);
});

socket.on('point', (data) => {
    // Visual feedback on point score
    createScoreEffect(data.scorer);
});

function updateStatus(text) {
    document.getElementById('status-text').innerText = text;
}

function updateScoreboard() {
    if (!gameState) return;
    const p1 = Object.values(gameState.players).find(p => p.paddleIndex === 1);
    const p2 = Object.values(gameState.players).find(p => p.paddleIndex === 2);

    // Show your own score first (at bottom of your view)
    if (paddleIndex === 1) {
        document.getElementById('s1').innerText = p1?.score || 0;
        document.getElementById('s2').innerText = p2?.score || 0;
    } else if (paddleIndex === 2) {
        document.getElementById('s1').innerText = p2?.score || 0;
        document.getElementById('s2').innerText = p1?.score || 0;
    }

    document.getElementById('rally').innerText = gameState.rallyCount || 0;
}

// Keyboard
window.addEventListener('keydown', (e) => {
    if (keys.hasOwnProperty(e.key)) {
        if (!keys[e.key]) { // First press
            keys[e.key] = true;

            // Handle attacks
            if (e.key === ' ') {
                socket.emit('swing', { attackType: 'normal' });
                e.preventDefault();
            } else if (e.key === 'j') {
                socket.emit('swing', { attackType: 'light' });
                e.preventDefault();
            } else if (e.key === 'k') {
                socket.emit('swing', { attackType: 'heavy' });
                e.preventDefault();
            }
        }
    }
});

window.addEventListener('keyup', (e) => {
    if (keys.hasOwnProperty(e.key)) keys[e.key] = false;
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
            ctx.strokeStyle = 'white';
            ctx.lineWidth = 4;
            ctx.beginPath();
            ctx.arc(p.x, p.y, 35, 0, Math.PI);
            ctx.stroke();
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
