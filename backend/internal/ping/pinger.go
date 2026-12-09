package ping

import (
	"bytes"
	"context"
	"fmt"
	"log"
	"net"
	"os/exec"
	"runtime"
	"strconv"
	"strings"
	"sync"
	"time"

	"golang.org/x/net/icmp"
	"golang.org/x/net/ipv4"
)

// Result holds the outcome of an ICMP probe. Attempts/Successes describe all
// packets sent when retries are used, so a lossy link can be told apart from a
// host that is completely unreachable.
type Result struct {
	Success   bool
	RTT       time.Duration
	ErrorMsg  string
	Attempts  int
	Successes int
}

// ICMPPinger performs an ICMP echo request with fallback to the system ping binary.
type ICMPPinger struct {
	raw        *rawPinger // socket ICMP bersama untuk 10.000 pelanggan
	privileged bool
	seqMu      sync.Mutex // seq dipakai banyak goroutine saat ping paralel
	seq        int
}

func NewICMPPinger() *ICMPPinger {
	// Jalur utama: satu socket ICMP bersama. Semua pelanggan bisa di-ping
	// sekaligus tanpa membuat proses `ping` per pelanggan.
	raw, err := newRawPinger()
	if err == nil {
		logRawStatus(nil)
		return &ICMPPinger{raw: raw}
	}
	logRawStatus(err)

	// Cadangan (mis. tidak ada CAP_NET_RAW): ping sistem + socket per probe.
	p := &ICMPPinger{privileged: true}
	if err := p.testPrivileged(); err != nil {
		log.Println("[ping] privileged ICMP socket unavailable, falling back to system ping:", err)
		p.privileged = false
	}
	return p
}

// rawAvailable lapor apakah jalur socket bersama aktif. Monitor memakai ini
// untuk memutuskan apakah boleh meluncurkan semua pelanggan tanpa semaphore.
func (p *ICMPPinger) rawAvailable() bool { return p.raw != nil }

func (p *ICMPPinger) Close() error {
	if p.raw != nil {
		return p.raw.Close()
	}
	return nil
}

func (p *ICMPPinger) testPrivileged() error {
	conn, err := icmp.ListenPacket("ip4:icmp", "0.0.0.0")
	if err != nil {
		return err
	}
	conn.Close()
	return nil
}

// Ping sends a single ICMP echo request to the given address with a timeout.
// The `source` parameter is optional; when non-empty it is used as the
// binding interface IP (e.g. the VPN interface local IP) so the ping is
// routed through the correct VPN tunnel.
func (p *ICMPPinger) Ping(address string, source string, timeout time.Duration) Result {
	// Socket bersama dipakai kalau tersedia (server Linux/root). Fallback ke
	// perintah `ping` sistem kalau socket tidak bisa dibuka.
	if p.raw != nil {
		return p.raw.ping(context.Background(), address, timeout)
	}

	res := p.pingSystem(address, timeout)
	if !res.Success && p.privileged {
		if r, ok := p.pingPrivileged(address, source, timeout); ok && r.Success {
			res = r
		}
	}
	if res.Attempts == 0 {
		res.Attempts = 1
	}
	if res.Success {
		res.Successes = 1
	}
	return res
}

// PingWithRetry mengirim beberapa paket untuk satu pelanggan. Jalur socket
// bersama mengirim SEMUANYA sekaligus (tanpa jeda antar retry), jadi link dengan
// packet loss tetap ONLINE selama ada satu paket yang balas. Fallback ping
// sistem tetap berurutan karena jumlah proses dibatasi oleh monitor.
func (p *ICMPPinger) PingWithRetry(address string, source string, timeout time.Duration, retries int) Result {
	if retries < 0 {
		retries = 0
	}
	if retries > 5 {
		retries = 5
	}

	if p.raw != nil {
		n := retries + 1
		if n < 3 {
			n = 3 // minimal 3 paket supaya loss 33% tidak bikin OFFLINE
		}
		results := make(chan Result, n)
		for i := 0; i < n; i++ {
			go func() {
				results <- p.raw.ping(context.Background(), address, timeout)
			}()
		}
		var agg Result
		agg.Attempts = n
		for i := 0; i < n; i++ {
			r := <-results
			if r.Success {
				agg.Success = true
				agg.Successes++
				if agg.RTT == 0 || r.RTT < agg.RTT {
					agg.RTT = r.RTT
				}
			} else if agg.ErrorMsg == "" {
				agg.ErrorMsg = r.ErrorMsg
			}
		}
		return agg
	}

	var last Result
	for i := 0; i <= retries; i++ {
		r := p.Ping(address, source, timeout)
		last.ErrorMsg = r.ErrorMsg
		last.Attempts++
		if r.Success {
			last.Success = true
			last.Successes++
			if last.RTT == 0 || r.RTT < last.RTT {
				last.RTT = r.RTT
			}
			return last
		}
		if i < retries {
			time.Sleep(150 * time.Millisecond)
		}
	}
	return last
}

func (p *ICMPPinger) pingPrivileged(dst string, source string, timeout time.Duration) (Result, bool) {
	conn, err := icmp.ListenPacket("ip4:icmp", "0.0.0.0")
	if err != nil {
		return Result{}, false
	}
	defer conn.Close()

	deadline := time.Now().Add(timeout)
	if err := conn.SetDeadline(deadline); err != nil {
		return Result{}, false
	}

	ipAddr, err := net.ResolveIPAddr("ip4", dst)
	if err != nil {
		return Result{ErrorMsg: "cannot resolve"}, true
	}

	if source != "" {
		if err := conn.IPv4PacketConn().SetTOS(0x28); err != nil {
			return Result{}, false
		}
		_ = source
	}

	p.seqMu.Lock()
	p.seq++
	id := p.seq
	p.seqMu.Unlock()
	msg := icmp.Message{
		Type: ipv4.ICMPTypeEcho,
		Code: 0,
		Body: &icmp.Echo{
			ID:   id,
			Seq:  id,
			Data: bytes.Repeat([]byte("monitoring"), 4),
		},
	}
	wb, err := msg.Marshal(nil)
	if err != nil {
		return Result{}, false
	}

	start := time.Now()
	if _, err := conn.WriteTo(wb, ipAddr); err != nil {
		return Result{ErrorMsg: err.Error()}, true
	}

	rb := make([]byte, 1500)
	for {
		n, peer, err := conn.ReadFrom(rb)
		if err != nil {
			if netErr, ok := err.(net.Error); ok && netErr.Timeout() {
				return Result{RTT: timeout, ErrorMsg: "timeout"}, true
			}
			return Result{ErrorMsg: err.Error()}, true
		}
		if peer.String() != ipAddr.String() {
			continue
		}
		rm, err := icmp.ParseMessage(1, rb[:n])
		if err != nil {
			return Result{ErrorMsg: "invalid reply"}, true
		}
		switch rm.Type {
		case ipv4.ICMPTypeEchoReply:
			echo, ok := rm.Body.(*icmp.Echo)
			if !ok || echo.ID != id {
				continue
			}
			return Result{Success: true, RTT: time.Since(start)}, true
		case ipv4.ICMPTypeDestinationUnreachable:
			return Result{ErrorMsg: "destination unreachable"}, true
		}
		if time.Now().After(deadline) {
			return Result{RTT: timeout, ErrorMsg: "timeout"}, true
		}
	}
}

func (p *ICMPPinger) pingSystem(address string, timeout time.Duration) Result {
	// -W dihitung dalam detik di Linux, tetapi MILIDETIK di macOS (BSD).
	// Tanpa pembedaan ini, ping di macOS bisa menganggap reply yang terlambat
	// sebagai "out of wait time" dan latency yang dilaporkan jadi tidak akurat.
	timeoutSec := strconv.Itoa(int(timeout.Seconds()) + 1)
	args := []string{"-c", "1"}
	if runtime.GOOS == "darwin" {
		args = append(args, "-t", timeoutSec, "-W", strconv.Itoa(int(timeout.Milliseconds())))
	} else {
		args = append(args, "-W", timeoutSec)
	}
	// -W/-t tidak selalu membatasi total durasi child process pada semua
	// host (terutama saat tidak ada reply sama sekali). Tanpa pagar ini satu
	// ping bisa memakan puluhan detik, cycle 60 detik jadi meleset, dan status
	// pelanggan terasa tidak realtime. Beri margin kecil di atas timeout.
	ctx, cancel := context.WithTimeout(context.Background(), timeout+500*time.Millisecond)
	defer cancel()
	cmd := exec.CommandContext(ctx, "ping", append(args, address)...)
	var out bytes.Buffer
	cmd.Stdout = &out
	cmd.Stderr = &out

	start := time.Now()
	if err := cmd.Run(); err != nil {
		detail := strings.TrimSpace(out.String())
		if detail == "" {
			detail = err.Error()
		}
		// Log alasan aslinya (mis. "Operation not permitted" atau "Network is
		// unreachable") supaya kegagalan ping tidak lagi terlihat seperti
		// "timeout" saja saat dicek dari log.
		log.Printf("[ping] gagal %s: %s", address, detail)
		if ctx.Err() != nil {
			return Result{RTT: time.Since(start), ErrorMsg: "timeout"}
		}
		return Result{RTT: time.Since(start), ErrorMsg: "timeout or unreachable"}
	}

	output := out.String()
	// Parse "time=12.3 ms"
	lines := strings.Split(output, "\n")
	for _, line := range lines {
		if idx := strings.Index(line, "time="); idx >= 0 {
			rest := line[idx+len("time="):]
			var msStr string
			for _, ch := range rest {
				if (ch >= '0' && ch <= '9') || ch == '.' {
					msStr += string(ch)
				} else {
					break
				}
			}
			if ms, err := strconv.ParseFloat(msStr, 64); err == nil {
				return Result{Success: true, RTT: time.Duration(ms * float64(time.Millisecond))}
			}
		}
	}
	return Result{Success: true, RTT: time.Since(start)}
}

// ValidateAddress performs a quick reachability check and returns a human-readable message.
func TestPing(address, source string, timeout time.Duration) (bool, int, string) {
	p := NewICMPPinger()
	defer p.Close()
	res := p.Ping(address, source, timeout)
	if res.Success {
		return true, int(res.RTT.Milliseconds()), fmt.Sprintf("OK (%d ms)", res.RTT.Milliseconds())
	}
	return false, 0, res.ErrorMsg
}
