import { getToken, wsUrl } from "@/lib/monitoring-api"

export type CustomerUpdateEvent = {
  customer_id: number
  status?: string
  latency_ms?: number | null
  last_check?: string | null
}

export type AlertEventPayload = {
  id: number
  customer_id?: number
  alert_type?: string
  severity?: string
  title?: string
  message?: string
  is_read?: boolean
  created_at?: string
  customer_name?: string
  customer_code?: string
}

type CustomerListener = (data: CustomerUpdateEvent) => void
type AlertListener = (alert: AlertEventPayload) => void
type ConnectionListener = (connected: boolean) => void

const customerListeners = new Set<CustomerListener>()
const alertListeners = new Set<AlertListener>()
const connectionListeners = new Set<ConnectionListener>()

let socket: WebSocket | null = null
let reconnectTimer: ReturnType<typeof setTimeout> | null = null
let connected = false

function totalSubscribers() {
  return customerListeners.size + alertListeners.size + connectionListeners.size
}

function setConnected(next: boolean) {
  if (connected === next) return
  connected = next
  for (const cb of connectionListeners) {
    cb(next)
  }
}

function scheduleReconnect() {
  if (reconnectTimer || totalSubscribers() === 0) return
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null
    ensureConnected()
  }, 3000)
}

function ensureConnected() {
  if (typeof window === "undefined") return
  if (totalSubscribers() === 0) return
  if (socket && (socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING)) {
    return
  }

  const token = getToken()
  if (!token) return

  try {
    const ws = new WebSocket(wsUrl(`/api/events?token=${encodeURIComponent(token)}`))
    socket = ws

    ws.onopen = () => {
      if (socket !== ws) return
      setConnected(true)
    }

    ws.onclose = () => {
      if (socket === ws) {
        socket = null
        setConnected(false)
      }
      scheduleReconnect()
    }

    ws.onerror = () => {
      ws.close()
    }

    ws.onmessage = (ev) => {
      if (typeof ev.data !== "string") return
      const raw = ev.data

      // Skip parsing 10k customer:update frames when no map/customer listener is mounted.
      if (customerListeners.size === 0 && raw.includes('"customer:update"')) {
        return
      }
      if (alertListeners.size === 0 && raw.includes('"alert:new"')) {
        return
      }

      try {
        const msg = JSON.parse(raw) as {
          event?: string
          data?: CustomerUpdateEvent | AlertEventPayload
          type?: string
          alert?: AlertEventPayload
        }
        if (msg?.event === "customer:update" && msg.data && "customer_id" in msg.data) {
          const data = msg.data as CustomerUpdateEvent
          if (data.customer_id) {
            for (const cb of customerListeners) cb(data)
          }
          return
        }
        const nextAlert =
          msg?.event === "alert:new"
            ? (msg.data as AlertEventPayload | undefined)
            : msg?.type === "alert"
              ? msg.alert
              : undefined
        if (nextAlert && nextAlert.id) {
          for (const cb of alertListeners) cb(nextAlert)
        }
      } catch {
        // Ignore malformed WS frames
      }
    }
  } catch {
    scheduleReconnect()
  }
}

function cleanupIfUnused() {
  if (totalSubscribers() > 0) return
  if (reconnectTimer) {
    clearTimeout(reconnectTimer)
    reconnectTimer = null
  }
  if (socket) {
    const ws = socket
    socket = null
    ws.close()
  }
  connected = false
}

export function subscribeCustomerUpdates(cb: CustomerListener): () => void {
  customerListeners.add(cb)
  ensureConnected()
  return () => {
    customerListeners.delete(cb)
    cleanupIfUnused()
  }
}

export function subscribeAlerts(cb: AlertListener): () => void {
  alertListeners.add(cb)
  ensureConnected()
  return () => {
    alertListeners.delete(cb)
    cleanupIfUnused()
  }
}

export function subscribeWsConnection(cb: ConnectionListener): () => void {
  connectionListeners.add(cb)
  cb(connected)
  ensureConnected()
  return () => {
    connectionListeners.delete(cb)
    cleanupIfUnused()
  }
}
