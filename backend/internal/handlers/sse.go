package handlers

import (
	"encoding/json"
	"fmt"
	"net/http"
	"sync"
	"time"

	"github.com/gin-gonic/gin"
)

// sseClients holds registered SSE connections.
var (
	sseMu      sync.Mutex
	sseClients = make(map[chan []byte]struct{})
)

// RegisterSSEClient adds a client channel.
func RegisterSSEClient(ch chan []byte) {
	sseMu.Lock()
	defer sseMu.Unlock()
	sseClients[ch] = struct{}{}
}

// UnregisterSSEClient removes a client channel.
func UnregisterSSEClient(ch chan []byte) {
	sseMu.Lock()
	defer sseMu.Unlock()
	delete(sseClients, ch)
}

// BroadcastSSE sends a compact payload to all SSE clients (non-blocking).
func BroadcastSSE(payload []byte) {
	sseMu.Lock()
	defer sseMu.Unlock()
	for ch := range sseClients {
		select {
		case ch <- payload:
		default:
		}
	}
	_ = payload
}

// CompactStatus is the ringkas format: [id, status(1=UP,0=DOWN), rtt_ms].
type CompactStatus struct {
	ID     int `json:"-"` // serialized manually
	Status int `json:"-"`
	RTT    int `json:"-"`
}

// SSEStreamHandler streams compact status changes to browser via SSE with
// 15s heartbeat and 1-2s batching window.
func SSEStreamHandler(c *gin.Context) {
	w := c.Writer
	w.Header().Set("Content-Type", "text/event-stream")
	w.Header().Set("Cache-Control", "no-cache")
	w.Header().Set("Connection", "keep-alive")
	w.Header().Set("X-Accel-Buffering", "no")

	flusher, ok := w.(http.Flusher)
	if !ok {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "streaming unsupported"})
		return
	}

	ch := make(chan []byte, 64)
	RegisterSSEClient(ch)
	defer func() {
		UnregisterSSEClient(ch)
		close(ch)
	}()

	// heartbeat ticker
	hb := time.NewTicker(15 * time.Second)
	defer hb.Stop()

	// batching window
	batch := time.NewTicker(2 * time.Second)
	defer batch.Stop()

	var pending [][]int

	flush := func() {
		if len(pending) == 0 {
			return
		}
		b, _ := json.Marshal(pending)
		fmt.Fprintf(w, "data: %s\n\n", b)
		flusher.Flush()
		pending = nil
	}

	for {
		select {
		case <-c.Request.Context().Done():
			flush()
			return
		case payload := <-ch:
			// payload expected compact array bytes; accumulate
			var arr [][]int
			if err := json.Unmarshal(payload, &arr); err == nil {
				pending = append(pending, arr...)
			}
		case <-batch.C:
			flush()
		case <-hb.C:
			fmt.Fprintf(w, ": ping\n\n")
			flusher.Flush()
		}
	}
}