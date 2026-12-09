package ping

import (
	"encoding/binary"
	"testing"
	"time"
)

func TestEchoKeyRoundTrip(t *testing.T) {
	key := echoKey(0x1234, 0xabcd)
	if got := int(key & 0xffff); got != 0x1234 {
		t.Fatalf("id = %#x, want 0x1234", got)
	}
	if got := int(key >> 16); got != 0xabcd {
		t.Fatalf("seq = %#x, want 0xabcd", got)
	}
}

func TestOriginalEcho(t *testing.T) {
	// Header IP 20 byte (IHL=5) + 8 byte ICMP asli.
	data := make([]byte, 28)
	data[0] = 0x45
	binary.BigEndian.PutUint16(data[24:26], 0x1234)
	binary.BigEndian.PutUint16(data[26:28], 0xabcd)

	id, seq, ok := originalEcho(data)
	if !ok || id != 0x1234 || seq != 0xabcd {
		t.Fatalf("originalEcho = (%#x, %#x, %v)", id, seq, ok)
	}
	if _, _, ok := originalEcho([]byte{0x45, 0x00}); ok {
		t.Fatal("pendek tapi dianggap valid")
	}
}

func TestRawWaiterDispatch(t *testing.T) {
	r := &rawPinger{
		pending: make(map[uint32]*rawWaiter),
		byIP:    make(map[string][]*rawWaiter),
	}
	w := &rawWaiter{
		key:  echoKey(7, 9),
		ip:   "10.0.0.1",
		sent: time.Now(),
		ch:   make(chan rawReply, 1),
	}
	r.pending[w.key] = w
	r.byIP[w.ip] = append(r.byIP[w.ip], w)

	// Kunci cocok → penunggu dihapus dari dua indeks.
	if got := r.take(w.key, "10.0.0.1"); got != w {
		t.Fatal("take by key salah")
	}
	if len(r.pending) != 0 || len(r.byIP) != 0 {
		t.Fatalf("indeks belum bersih: pending=%d byIP=%d", len(r.pending), len(r.byIP))
	}

	// ID/Seq diubah NAT → fallback lewat IP.
	w2 := &rawWaiter{key: echoKey(1, 1), ip: "10.0.0.2", ch: make(chan rawReply, 1)}
	r.pending[w2.key] = w2
	r.byIP[w2.ip] = append(r.byIP[w2.ip], w2)
	if got := r.take(echoKey(99, 99), "10.0.0.2"); got != w2 {
		t.Fatal("take by IP salah")
	}
	if len(r.pending) != 0 || len(r.byIP) != 0 {
		t.Fatal("indeks fallback belum bersih")
	}
}
