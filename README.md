# Multiplayer Tennis (Socket.IO)

A simple 2‑player tennis-style game built with **Node.js**, **Express**, and **Socket.IO**.

## What’s in this repo

- `server.js` — Express server + Socket.IO realtime game simulation (players, ball physics, scoring)
- `public/index.html` — UI shell (scoreboard + canvas)
- `public/client.js` — keyboard input + canvas rendering
- `public/style.css` — styling

## Run

1. Install dependencies:

   ```bash
   npm install
   ```

2. Start the server:

   ```bash
   npm start
   ```

3. Open the game in two browser windows/tabs:

- http://localhost:3000

The first two connections become Player 1 and Player 2. Any additional connections spectate.

## Controls

- Move: `WASD` or Arrow keys
- Light attack: `J`
- Normal attack: `Space`
- Heavy attack: `K`

## Notes

- The server is authoritative: it runs the physics/scoring and broadcasts game state.
- The client renders the latest state and sends input events.
