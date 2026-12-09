const path = require("path")

const frontendPort = process.env.FRONTEND_PORT || "3000"
const backendPort = process.env.BACKEND_PORT || "8080"
const backendUrl = process.env.BACKEND_URL || `http://127.0.0.1:${backendPort}`

module.exports = {
  apps: [
    {
      name: "nexora-backend",
      cwd: path.join(__dirname, "backend"),
      script: "./server",
      interpreter: "none",
      instances: 1,
      exec_mode: "fork",
      autorestart: true,
      watch: false,
      max_restarts: 10,
      restart_delay: 3000,
      kill_timeout: 10000,
      env: {
        GIN_MODE: "release",
        SERVER_PORT: backendPort,
      },
    },
    {
      name: "nexora-frontend",
      cwd: __dirname,
      script: "node_modules/next/dist/bin/next",
      args: `start -H 0.0.0.0 -p ${frontendPort}`,
      instances: 1,
      exec_mode: "fork",
      autorestart: true,
      watch: false,
      max_restarts: 10,
      restart_delay: 3000,
      kill_timeout: 10000,
      env: {
        NODE_ENV: "production",
        PORT: frontendPort,
        BACKEND_URL: backendUrl,
      },
    },
  ],
}
