package ping

import (
	"context"
	"log"
	"math/rand"
	"sort"
	"sync"
	"time"
)

// MonitorEngine adalah layanan monitoring background. Satu siklus memeriksa
// SEMUA pelanggan secara paralel (maksimal `workers` goroutine bersamaan),
// lalu menunggu sampai interval siklus terpenuhi. Ini membuat status semua
// router muncul bersamaan dan terasa realtime, berbeda dengan mode bergiliran
// yang membuat pelanggan di urutan belakang baru dicek beberapa menit kemudian.
type MonitorEngine struct {
	DB     Storer
	Hub    EventPublisher
	pinger *ICMPPinger

	ensureRoute func(ip, iface string)

	mu                 sync.RWMutex
	jobs               []CustomerJob
	settings           Settings
	cancel             context.CancelFunc
	running            bool
	passRunning        bool
	lastPassAt         *time.Time
	lastPassDurationMs int64
	lastPassCount      int
	triggerCh          chan struct{}
}

// RuntimeStats merangkum telemetri runtime engine monitoring.
type RuntimeStats struct {
	Running            bool       `json:"running"`
	Paused             bool       `json:"paused"`
	Mode               string     `json:"mode"`
	MonitoredCustomers int        `json:"monitored_customers"`
	TotalCustomers     int        `json:"total_customers"`
	Workers            int        `json:"workers"`
	EffectiveInterval  int        `json:"effective_interval"`
	PassRunning        bool       `json:"pass_running"`
	LastPassAt         *time.Time `json:"last_pass_at,omitempty"`
	LastPassDurationMs int64      `json:"last_pass_duration_ms"`
	LastPassCount      int        `json:"last_pass_count"`
}

// Settings adalah konfigurasi ping global yang disimpan permanen di database
// (tabel monitor_settings), bukan di .env. Nilai 0 pada field opsional berarti
// "ikuti nilai per-pelanggan" (atau default bawaan engine).
type Settings struct {
	Enabled              bool      `json:"enabled"`
	IntervalSec          int       `json:"interval_seconds"`
	TimeoutMs            int       `json:"timeout_ms"`
	Retries              int       `json:"retries"`
	Concurrency          int       `json:"concurrency"`
	JitterSec            int       `json:"jitter_seconds"`
	HistoryRetentionDays int       `json:"history_retention_days"`
	SoundUpURL           string    `json:"sound_up_url"`
	SoundDownURL         string    `json:"sound_down_url"`
	UpdatedAt            time.Time `json:"updated_at"`
}

// Lantai keselamatan untuk pengaturan ping. Timeout 10 ms / interval 1 dtk
// (nilai yang pernah tersimpan di DB) membuat status ONLINE/OFFLINE berayun
// setiap siklus (flapping): latency WAN normal 25–100 ms tidak pernah masuk
// dalam 10 ms. Nilai di bawah lantai ini dianggap tidak valid dan ditarik
// kembali ke default (atau ke nilai per-pelanggan bila global = 0).
const (
	MinTimeoutMs   = 100
	MinIntervalSec = 3
)

// DefaultSettings dipakai saat baris pengaturan belum ada / gagal dibaca.
func DefaultSettings() Settings {
	return Settings{
		Enabled:              true,
		IntervalSec:          5,
		TimeoutMs:            1000,
		Retries:              2,
		Concurrency:          20,
		JitterSec:            0,
		HistoryRetentionDays: 7,
		SoundUpURL:           "/audio/up.wav",
		SoundDownURL:         "/audio/down.wav",
	}
}

// CustomerJob adalah konfigurasi monitoring untuk satu pelanggan plus VPN
// source IP / interface yang dipakai merutekan ping lewat tunnel yang benar.
type CustomerJob struct {
	CustomerID  int64
	IPAddress   string
	VPNID       *int64
	Status      string
	IntervalSec int
	TimeoutMs   int
	Retries     int
	Monitored   bool
	SourceIP    string
	Interface   string
}

// Storer abstracts the persistence needs of the monitor engine.
type Storer interface {
	LoadMonitorData(ctx context.Context) ([]CustomerJob, error)
	// LoadMonitorSettings membaca konfigurasi ping global yang tersimpan di DB.
	LoadMonitorSettings(ctx context.Context) (Settings, error)
	// ApplyPingOutcomes computes the new status for a WHOLE cycle and persists
	// every transition in one batched transaction. Satu siklus 10.000 probe
	// tidak boleh menulis DB satu per satu.
	ApplyPingOutcomes(ctx context.Context, attempts []PingAttempt) ([]*PingOutcome, error)
	UpdateVPNStatus(ctx context.Context, vpnID int64, status string, latencyMs *int) error
}

// PingAttempt adalah satu pengukuran untuk satu pelanggan. Attempts/Successes
// diisi oleh PingWithRetry agar status bisa membedakan "mati total" dari
// "hidup tapi paket hilang".
type PingAttempt struct {
	CustomerID int64
	Success    bool
	Attempts   int
	Successes  int
	LatencyMs  *int
	VPNID      *int64
	FailReason string
}

// PingOutcome adalah hasil yang disimpan setelah state machine status berjalan.
type PingOutcome struct {
	CustomerID   int64
	Status       string
	OldStatus    string
	LatencyMs    *int
	Consecutive  int
	UptimePct    float64
	CustomerJSON map[string]interface{}
	Name         string
	Code         string
	IP           string
}

// EventPublisher mengirimkan event realtime ke klien SSE/WebSocket.
type EventPublisher interface {
	BroadcastCustomerUpdate(payload map[string]interface{})
	BroadcastStats(payload interface{})
	BroadcastVPNStatus(payload map[string]interface{})
	PublishAlert(payload interface{})
}

// emptyPassWait digunakan ketika tidak ada pelanggan yang dimonitor.
const emptyPassWait = 5 * time.Second

func NewMonitorEngine(db Storer, hub EventPublisher, ensureRoute func(ip, iface string)) *MonitorEngine {
	m := &MonitorEngine{
		DB:          db,
		Hub:         hub,
		pinger:      NewICMPPinger(),
		ensureRoute: ensureRoute,
		settings:    DefaultSettings(),
		triggerCh:   make(chan struct{}, 1),
	}
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	if st, err := db.LoadMonitorSettings(ctx); err == nil {
		m.settings = st
	} else {
		log.Printf("[monitor] load settings failed, using defaults: %v", err)
	}
	return m
}

// SetSettings menerapkan konfigurasi baru tanpa restart server. Aman dipanggil
// saat engine sedang berjalan; siklus berikutnya langsung memakai nilai baru.
func (m *MonitorEngine) SetSettings(s Settings) {
	if s.IntervalSec < 0 {
		s.IntervalSec = 0
	}
	if s.IntervalSec > 0 && s.IntervalSec < MinIntervalSec {
		// Nilai global di bawah lantai tidak aman dipakai; samakan dengan 0
		// ("ikuti per-pelanggan") supaya tidak flapping.
		s.IntervalSec = 0
	}
	if s.TimeoutMs < 0 {
		s.TimeoutMs = 0
	}
	if s.TimeoutMs > 0 && s.TimeoutMs < MinTimeoutMs {
		s.TimeoutMs = 0
	}
	if s.Retries < 0 {
		s.Retries = 0
	}
	if s.Concurrency < 0 {
		s.Concurrency = 0
	}
	if s.JitterSec < 0 {
		s.JitterSec = 0
	}
	if s.HistoryRetentionDays <= 0 {
		s.HistoryRetentionDays = 7
	}
	m.mu.Lock()
	m.settings = s
	m.mu.Unlock()
}

// Settings mengembalikan salinan konfigurasi yang sedang dipakai engine.
func (m *MonitorEngine) Settings() Settings {
	m.mu.RLock()
	defer m.mu.RUnlock()
	return m.settings
}

// MonitoredCount menghitung pelanggan yang sedang aktif dimonitor.
func (m *MonitorEngine) MonitoredCount() int {
	m.mu.RLock()
	defer m.mu.RUnlock()
	n := 0
	for _, j := range m.jobs {
		if j.Monitored {
			n++
		}
	}
	return n
}

// PingMode mengembalikan mode ICMP yang aktif pada engine.
func (m *MonitorEngine) PingMode() string {
	if m.pinger != nil && m.pinger.rawAvailable() {
		return "raw_icmp"
	}
	return "system_ping"
}

// TriggerNow membangunkan scheduler agar segera menjalankan siklus ping baru.
func (m *MonitorEngine) TriggerNow() {
	if m.triggerCh == nil {
		return
	}
	select {
	case m.triggerCh <- struct{}{}:
	default:
	}
}

// TestPing menguji konektivitas ke satu IP memakai pinger engine yang sudah ada.
func (m *MonitorEngine) TestPing(address, source string, timeout time.Duration) (bool, int, string) {
	if m.pinger != nil {
		res := m.pinger.Ping(address, source, timeout)
		if res.Success {
			return true, int(res.RTT.Milliseconds()), "OK (" + res.RTT.Round(time.Millisecond).String() + ")"
		}
		return false, 0, res.ErrorMsg
	}
	return TestPing(address, source, timeout)
}

// RuntimeStats mengembalikan status dan telemetri terbaru dari monitor engine.
func (m *MonitorEngine) RuntimeStats() RuntimeStats {
	m.mu.RLock()
	defer m.mu.RUnlock()
	monitored := 0
	for _, j := range m.jobs {
		if j.Monitored {
			monitored++
		}
	}
	workers := m.settings.Concurrency
	if workers < 1 {
		workers = 20
	}
	return RuntimeStats{
		Running:            m.running,
		Paused:             !m.settings.Enabled,
		Mode:               m.PingMode(),
		MonitoredCustomers: monitored,
		TotalCustomers:     len(m.jobs),
		Workers:            workers,
		EffectiveInterval:  m.settings.IntervalSec,
		PassRunning:        m.passRunning,
		LastPassAt:         m.lastPassAt,
		LastPassDurationMs: m.lastPassDurationMs,
		LastPassCount:      m.lastPassCount,
	}
}

// timeoutFor mengembalikan timeout per ping. Jika pengaturan global > 0,
// nilai itu dipakai untuk semua pelanggan; jika tidak, timeout per-pelanggan.
// Selalu ada lantai MinTimeoutMs: timeout di bawahnya (mis. 10 ms dari setting
// lama) tidak pernah bisa dipakai dan bikin status berayun.
func (m *MonitorEngine) timeoutFor(j CustomerJob, s Settings) time.Duration {
	ms := 0
	switch {
	case s.TimeoutMs > 0:
		ms = s.TimeoutMs
	case j.TimeoutMs > 0:
		ms = j.TimeoutMs
	default:
		ms = 1000
	}
	if ms < MinTimeoutMs {
		ms = MinTimeoutMs
	}
	return time.Duration(ms) * time.Millisecond
}

// Start meluncurkan scheduler. Tiap siklus mem-ping semua pelanggan secara
// paralel (maksimal m.workers bersamaan).
func (m *MonitorEngine) Start(ctx context.Context) {
	ctx, m.cancel = context.WithCancel(ctx)
	m.running = true

	// Muatan awal: konfigurasi ping permanen dari database.
	if s, err := m.DB.LoadMonitorSettings(ctx); err == nil {
		m.SetSettings(s)
	} else {
		log.Printf("[monitor] gagal membaca pengaturan ping dari DB, memakai default: %v", err)
	}
	if jobs, err := m.DB.LoadMonitorData(ctx); err == nil {
		m.replaceJobs(jobs)
	}

	go m.runLoop(ctx)
	if m.pinger.rawAvailable() {
		log.Println("[monitor] engine started: semua pelanggan paralel via socket ICMP bersama (tanpa antrean)")
	} else {
		log.Printf("[monitor] engine started: socket ICMP tidak ada, fallback ping sistem paralel (max %d)", m.Settings().Concurrency)
	}
}

func (m *MonitorEngine) Stop() {
	if m.cancel != nil {
		m.cancel()
	}
	m.running = false
	if m.pinger != nil {
		_ = m.pinger.Close()
	}
	log.Println("[monitor] engine stopped")
}

func (m *MonitorEngine) IsRunning() bool { return m.running }

// Reload menyegarkan daftar pelanggan dan pengaturan dari database.
func (m *MonitorEngine) Reload() {
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	if s, err := m.DB.LoadMonitorSettings(ctx); err == nil {
		m.SetSettings(s)
	}
	jobs, err := m.DB.LoadMonitorData(ctx)
	if err != nil {
		log.Printf("[monitor] load monitor data failed: %v", err)
		return
	}
	m.replaceJobs(jobs)
	log.Printf("[monitor] reloaded %d customers", len(jobs))
}

func (m *MonitorEngine) replaceJobs(jobs []CustomerJob) {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.jobs = jobs
}

// snapshotMonitored mengambil daftar pelanggan yang aktif dimonitor, diurutkan
// stabil berdasarkan CustomerID agar urutan antrean selalu konsisten.
func (m *MonitorEngine) snapshotMonitored() []CustomerJob {
	m.mu.RLock()
	defer m.mu.RUnlock()
	out := make([]CustomerJob, 0, len(m.jobs))
	for _, j := range m.jobs {
		if j.Monitored {
			out = append(out, j)
		}
	}
	sort.Slice(out, func(a, b int) bool { return out[a].CustomerID < out[b].CustomerID })
	return out
}

// runLoop adalah satu-satunya scheduler. Tiap iterasi = satu siklus penuh
// (semua IP di-ping bersamaan), lalu menunggu sampai interval terpenuhi, lalu
// mulai lagi. Jitter acak ditambahkan supaya siklus tidak selalu dimulai pada
// detik yang sama.
func (m *MonitorEngine) runLoop(ctx context.Context) {
	for {
		select {
		case <-ctx.Done():
			return
		default:
		}

		// Monitoring bisa dijeda total dari halaman Settings tanpa restart.
		if !m.Settings().Enabled {
			if !m.sleepOrTrigger(ctx, emptyPassWait) {
				return
			}
			continue
		}

		if done, cycleSec := m.runPass(ctx); done {
			// Jeda jitter acak setelah siklus selesai agar siklus berikutnya
			// tidak selalu mulai pada waktu yang sama.
			if j := m.jitterFor(cycleSec); j > 0 {
				if !m.sleepOrTrigger(ctx, time.Duration(rand.Intn(j))*time.Second) {
					return
				}
			}
		} else if !m.sleepOrTrigger(ctx, emptyPassWait) {
			return
		}
	}
}

// runPass berjalan satu siklus: SEMUA pelanggan di-ping bersamaan, lalu hasil
// seluruh probe disimpan dalam SATU transaksi batch. Tidak ada semaphore di
// jalur socket ICMP bersama — 10.000 goroutine diluncurkan sekaligus.
func (m *MonitorEngine) runPass(ctx context.Context) (done bool, cycleSec int) {
	settings := m.Settings()
	if !settings.Enabled {
		return false, 0
	}
	jobs := m.snapshotMonitored()
	n := len(jobs)
	if n == 0 {
		return false, 0
	}

	cycleSec = m.cycleSec(jobs, settings)
	if cycleSec < 1 {
		cycleSec = 1
	}
	cycle := time.Duration(cycleSec) * time.Second

	start := time.Now()
	m.mu.Lock()
	m.passRunning = true
	m.mu.Unlock()
	defer func() {
		now := time.Now()
		m.mu.Lock()
		m.passRunning = false
		m.lastPassAt = &now
		m.lastPassDurationMs = time.Since(start).Milliseconds()
		m.lastPassCount = n
		m.mu.Unlock()
	}()

	unbounded := m.pinger.rawAvailable()
	workers := settings.Concurrency
	if workers < 1 {
		workers = 20
	}
	if workers > n {
		workers = n
	}

	var sem chan struct{}
	if unbounded {
		log.Printf("[monitor] pass dimulai: %d IP, SEMUA 10.000+ paralel tanpa antrean, target siklus %d detik",
			n, cycleSec)
	} else {
		sem = make(chan struct{}, workers)
		log.Printf("[monitor] pass dimulai: %d IP, fallback ping sistem max %d worker, target siklus %d detik",
			n, workers, cycleSec)
		if n > workers {
			log.Printf("[monitor] PERINGATAN: tanpa socket ICMP bersama (CAP_NET_RAW), %d IP butuh ~%d detik dengan %d worker — tidak mungkin masuk jendela %d detik",
				n, (n+workers-1)/workers, workers, cycleSec)
		}
	}

	// Slot di-prealokasi: tiap goroutine menulis indeks unik, tanpa mutex.
	attempts := make([]PingAttempt, n)
	var wg sync.WaitGroup
	slot := 0
	for _, j := range jobs {
		if sem != nil {
			select {
			case sem <- struct{}{}:
			case <-ctx.Done():
				wg.Wait()
				return true, cycleSec
			}
		}
		wg.Add(1)
		go func(job CustomerJob, idx int) {
			defer wg.Done()
			if sem != nil {
				defer func() { <-sem }()
			}
			attempts[idx] = m.probe(job, settings)
		}(j, slot)
		slot++
	}
	wg.Wait()

	pingElapsed := time.Since(start)

	// Context DB dibuat SETELAH ping supaya timeout tidak terpakai oleh probe
	// yang lambat. Seluruh hasil siklus ditulis sekaligus, bukan satu per satu.
	dbCtx, cancel := context.WithTimeout(ctx, 15*time.Second)
	outcomes, err := m.DB.ApplyPingOutcomes(dbCtx, attempts)
	cancel()
	if err != nil {
		log.Printf("[monitor] batch apply gagal untuk %d IP: %v", n, err)
	} else {
		for _, o := range outcomes {
			m.broadcast(o)
		}
	}

	log.Printf("[monitor] siklus selesai: %d IP ping %s, total %s",
		n, pingElapsed.Round(time.Millisecond), time.Since(start).Round(time.Millisecond))

	// Jaga jeda antar siklus tetap 5 detik, meski ping selesai dalam 1 detik.
	if wait := time.Until(start.Add(cycle)); wait > 0 && !m.sleepOrTrigger(ctx, wait) {
		return true, cycleSec
	}
	return true, cycleSec
}

// sleepOrTrigger tidur selama d atau bangun lebih awal bila TriggerNow dipanggil.
func (m *MonitorEngine) sleepOrTrigger(ctx context.Context, d time.Duration) bool {
	timer := time.NewTimer(d)
	defer timer.Stop()
	select {
	case <-ctx.Done():
		return false
	case <-m.triggerCh:
		return true
	case <-timer.C:
		return true
	}
}

// cycleSec menentukan durasi satu siklus: pakai pengaturan global jika > 0,
// jika tidak gunakan interval terbesar di antara pelanggan (default DB 5s).
// Selalu ada lantai MinIntervalSec supaya siklus tidak pernah lebih rapat
// dari yang aman (nilai 1 dtk dari setting lama bikin ping antar-siklus
// tumpang tindih dan status berayun).
func (m *MonitorEngine) cycleSec(jobs []CustomerJob, s Settings) int {
	sec := 0
	if s.IntervalSec > 0 {
		sec = s.IntervalSec
	} else {
		sec = 300
		for _, j := range jobs {
			if j.IntervalSec > sec {
				sec = j.IntervalSec
			}
		}
	}
	if sec < MinIntervalSec {
		sec = MinIntervalSec
	}
	return sec
}

// jitterFor mengembalikan maksimum jeda acak (detik) di antara dua siklus.
// 0 = tanpa jitter.
func (m *MonitorEngine) jitterFor(cycleSec int) int {
	j := m.Settings().JitterSec
	if j > 0 && j < cycleSec {
		return j
	}
	return 0
}

// probe melakukan ping untuk SATU pelanggan tanpa menyentuh DB. Dipanggil oleh
// ribuan goroutine sekaligus, jadi tidak ada state bersama selain seq pinger
// yang sudah diamankan mutex di ICMPPinger/rawPinger.
func (m *MonitorEngine) probe(j CustomerJob, s Settings) PingAttempt {
	timeout := m.timeoutFor(j, s)

	if j.Interface != "" && m.ensureRoute != nil {
		m.ensureRoute(j.IPAddress, j.Interface)
	}

	retries := j.Retries
	if s.Retries > 0 {
		retries = s.Retries
	}
	result := m.pinger.PingWithRetry(j.IPAddress, j.SourceIP, timeout, retries)

	var latency *int
	if result.Success {
		ms := int(result.RTT.Milliseconds())
		latency = &ms
	}

	return PingAttempt{
		CustomerID: j.CustomerID,
		Success:    result.Success,
		Attempts:   result.Attempts,
		Successes:  result.Successes,
		LatencyMs:  latency,
		VPNID:      j.VPNID,
		FailReason: result.ErrorMsg,
	}
}

// broadcast mengirim event realtime untuk satu hasil. Dipanggil setelah batch
// DB sukses, bukan dari dalam goroutine ping.
func (m *MonitorEngine) broadcast(o *PingOutcome) {
	if m.Hub == nil || o == nil {
		return
	}
	m.Hub.BroadcastCustomerUpdate(map[string]interface{}{
		"customer_id": o.CustomerID,
		"status":      o.Status,
		"latency_ms":  o.LatencyMs,
		"last_check":  time.Now(),
	})

	// Hanya kirim alert saat transisi ke OFFLINE (bukan kegagalan berulang).
	if o.Status == "OFFLINE" && o.OldStatus != "OFFLINE" {
		m.Hub.PublishAlert(map[string]interface{}{
			"customer_id": o.CustomerID,
			"code":        o.Code,
			"name":        o.Name,
			"ip":          o.IP,
			"status":      "OFFLINE",
			"alert_type":  "OFFLINE",
			"severity":    "CRITICAL",
			"title":       "ROUTER DOWN",
			"time":        time.Now(),
		})
	}
}

// sleepCtx tidur selama d atau keluar lebih awal saat konteks dibatalkan.
// Mengembalikan false jika konteks dibatalkan sebelum durasi berakhir.
func sleepCtx(ctx context.Context, d time.Duration) bool {
	timer := time.NewTimer(d)
	defer timer.Stop()
	select {
	case <-ctx.Done():
		return false
	case <-timer.C:
		return true
	}
}
