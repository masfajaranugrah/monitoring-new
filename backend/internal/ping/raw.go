package ping

import (
	"bytes"
	"context"
	"encoding/binary"
	"log"
	"net"
	"sync"
	"sync/atomic"
	"time"

	"golang.org/x/net/icmp"
	"golang.org/x/net/ipv4"
)

// rawPinger memakai SATU socket ICMP untuk seluruh pelanggan. Dengan begitu
// 10.000 echo request bisa dikirim sekaligus tanpa menjalankan 10.000 proses
// `ping` (yang akan kehabisan RAM/PID). Balasan dipseskan ke goroutine yang
// menunggu lewat kunci ID+Seq yang unik.
//
// Kalau router mengubah ID/Seq (NAT), balasan tetap cocok lewat alamat IP
// tujuan (byIP), jadi pelanggan yang bisa di-ping tidak dilaporkan timeout.
type rawPinger struct {
	conn    *icmp.PacketConn
	writeMu sync.Mutex // WriteTo ke satu socket aman, tapi dikunci agar rapi

	mu      sync.Mutex
	pending map[uint32]*rawWaiter
	byIP    map[string][]*rawWaiter

	next      atomic.Uint32
	done      chan struct{}
	closeOnce sync.Once
}

type rawWaiter struct {
	key  uint32
	ip   string
	sent time.Time
	ch   chan rawReply
}

type rawReply struct {
	success bool
	rtt     time.Duration
	errMsg  string
}

func echoKey(id, seq int) uint32 {
	return uint32(uint16(id)) | uint32(uint16(seq))<<16
}

func newRawPinger() (*rawPinger, error) {
	conn, err := icmp.ListenPacket("ip4:icmp", "0.0.0.0")
	if err != nil {
		return nil, err
	}
	r := &rawPinger{
		conn:    conn,
		pending: make(map[uint32]*rawWaiter),
		byIP:    make(map[string][]*rawWaiter),
		done:    make(chan struct{}),
	}
	// Nomor awal acak supaya kunci tidak tabrakan setelah restart.
	r.next.Store(uint32(time.Now().UnixNano()))
	go r.readLoop()
	return r, nil
}

// readLoop membaca SEMUA balasan ICMP dari satu socket dan langsung
// mendistribusikannya ke penunggu yang bersangkutan.
func (r *rawPinger) readLoop() {
	buf := make([]byte, 1500)
	for {
		n, peer, err := r.conn.ReadFrom(buf)
		if err != nil {
			select {
			case <-r.done:
				return
			default:
			}
			continue
		}

		msg, err := icmp.ParseMessage(1, buf[:n])
		if err != nil {
			continue
		}

		switch body := msg.Body.(type) {
		case *icmp.Echo:
			// EchoReply normal: cocokkan ID+Seq dulu, lalu fallback ke IP.
			w := r.take(echoKey(body.ID, body.Seq), peer.String())
			if w != nil {
				select {
				case w.ch <- rawReply{success: true, rtt: time.Since(w.sent)}:
				default:
				}
			}
		case *icmp.DstUnreach:
			// Router mengembalikan header IP asli + 8 byte ICMP. Ambil ID/Seq
			// dari paket kita supaya gagalnya langsung terdeteksi (tidak usah
			// menunggu timeout).
			id, seq, ok := originalEcho(body.Data)
			if !ok {
				continue
			}
			if w := r.take(echoKey(id, seq), ""); w != nil {
				select {
				case w.ch <- rawReply{errMsg: "destination unreachable"}:
				default:
				}
			}
		}
	}
}

// originalEcho mengambil ID dan Seq dari ICMP asli yang tertanam di pesan
// Destination Unreachable.
func originalEcho(data []byte) (int, int, bool) {
	if len(data) < 20 {
		return 0, 0, false
	}
	ihl := int(data[0]&0x0f) * 4
	if ihl < 20 || len(data) < ihl+8 {
		return 0, 0, false
	}
	return int(binary.BigEndian.Uint16(data[ihl+4 : ihl+6])),
		int(binary.BigEndian.Uint16(data[ihl+6 : ihl+8])), true
}

// take mengambil dan menghapus penunggu dari indeks. ip boleh kosong bila
// balasan datang dari router (Destination Unreachable), sehingga hanya
// kecocokan kunci yang dipakai.
func (r *rawPinger) take(key uint32, ip string) *rawWaiter {
	r.mu.Lock()
	defer r.mu.Unlock()

	w := r.pending[key]
	if w == nil && ip != "" {
		// ID/Seq diubah router/NAT: ambil penunggu pertama dari IP tersebut.
		for _, cand := range r.byIP[ip] {
			w = cand
			break
		}
	}
	if w == nil {
		return nil
	}
	r.removeLocked(w)
	return w
}

func (r *rawPinger) forget(key uint32) {
	r.mu.Lock()
	defer r.mu.Unlock()
	if w := r.pending[key]; w != nil {
		r.removeLocked(w)
	}
}

func (r *rawPinger) removeLocked(w *rawWaiter) {
	delete(r.pending, w.key)
	list := r.byIP[w.ip]
	for i, x := range list {
		if x == w {
			list = append(list[:i], list[i+1:]...)
			break
		}
	}
	if len(list) == 0 {
		delete(r.byIP, w.ip)
	} else {
		r.byIP[w.ip] = list
	}
}

// ping mengirim satu echo request dan menunggu balasan maksimal timeout.
func (r *rawPinger) ping(ctx context.Context, address string, timeout time.Duration) Result {
	ipAddr, err := net.ResolveIPAddr("ip4", address)
	if err != nil {
		return Result{Attempts: 1, ErrorMsg: "cannot resolve"}
	}

	w := &rawWaiter{
		ip:   address,
		sent: time.Now(),
		ch:   make(chan rawReply, 1),
	}

	// Cari kunci yang belum dipakai (32 bit dari ID+Seq).
	r.mu.Lock()
	for {
		key := r.next.Add(1)
		if key == 0 {
			continue
		}
		if _, exists := r.pending[key]; !exists {
			w.key = key
			r.pending[key] = w
			r.byIP[address] = append(r.byIP[address], w)
			break
		}
	}
	r.mu.Unlock()

	msg := icmp.Message{
		Type: ipv4.ICMPTypeEcho,
		Code: 0,
		Body: &icmp.Echo{
			ID:   int(w.key & 0xffff),
			Seq:  int(w.key >> 16),
			Data: bytes.Repeat([]byte("monitoring"), 4),
		},
	}
	packet, err := msg.Marshal(nil)
	if err != nil {
		r.forget(w.key)
		return Result{Attempts: 1, ErrorMsg: err.Error()}
	}

	r.writeMu.Lock()
	_, err = r.conn.WriteTo(packet, ipAddr)
	r.writeMu.Unlock()
	if err != nil {
		r.forget(w.key)
		return Result{Attempts: 1, ErrorMsg: err.Error()}
	}

	timer := time.NewTimer(timeout)
	defer timer.Stop()

	select {
	case reply := <-w.ch:
		res := Result{Attempts: 1, ErrorMsg: reply.errMsg}
		if reply.success {
			res.Success = true
			res.Successes = 1
			res.RTT = reply.rtt
		}
		return res
	case <-timer.C:
		// Balasan bisa saja masuk bersamaan dengan timer; cek dulu.
		select {
		case reply := <-w.ch:
			res := Result{Attempts: 1, ErrorMsg: reply.errMsg}
			if reply.success {
				res.Success = true
				res.Successes = 1
				res.RTT = reply.rtt
			}
			return res
		default:
		}
		r.forget(w.key)
		return Result{Attempts: 1, RTT: timeout, ErrorMsg: "timeout"}
	case <-ctx.Done():
		r.forget(w.key)
		return Result{Attempts: 1, ErrorMsg: "cancelled"}
	}
}

// Close menutup socket bersama saat engine dihentikan.
func (r *rawPinger) Close() error {
	var err error
	r.closeOnce.Do(func() {
		close(r.done)
		err = r.conn.Close()
	})
	return err
}

// logRawStatus dipakai sekali saat startup (dari NewICMPPinger).
func logRawStatus(err error) {
	if err == nil {
		log.Println("[ping] socket ICMP bersama aktif: semua pelanggan di-ping tanpa antrean")
		return
	}
	log.Println("[ping] socket ICMP bersama tidak tersedia, pakai ping sistem:", err)
}
