package handlers

import (
	"context"
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/gin-gonic/gin"

	"monitoring/internal/database"
	"monitoring/internal/ping"
)

// monitorSettingsInput memakai pointer agar field yang tidak dikirim tidak
// menimpa nilai lama dengan nol.
type monitorSettingsInput struct {
	Enabled              *bool `json:"enabled"`
	IntervalSec          *int  `json:"interval_seconds"`
	TimeoutMs            *int  `json:"timeout_ms"`
	Retries              *int  `json:"retries"`
	Concurrency          *int  `json:"concurrency"`
	JitterSec            *int  `json:"jitter_seconds"`
	HistoryRetentionDays *int  `json:"history_retention_days"`
	SoundUpURL           *string `json:"sound_up_url"`
	SoundDownURL         *string `json:"sound_down_url"`
}

func loadMonitorSettings(ctx context.Context) (ping.Settings, error) {
	var st ping.Settings
	err := database.Pool.QueryRow(ctx, `
		SELECT enabled, interval_seconds, timeout_ms, retries, concurrency,
		       jitter_seconds, history_retention_days, sound_up_url, sound_down_url, updated_at
		FROM monitor_settings WHERE id = 1`).
		Scan(&st.Enabled, &st.IntervalSec, &st.TimeoutMs, &st.Retries,
			&st.Concurrency, &st.JitterSec, &st.HistoryRetentionDays, &st.SoundUpURL, &st.SoundDownURL, &st.UpdatedAt)
	if err != nil {
		return ping.DefaultSettings(), err
	}
	return st, nil
}

func validateMonitorSettings(s ping.Settings) string {
	if s.IntervalSec < 0 || s.IntervalSec > 3600 {
		return "Interval siklus harus 0–3600 detik (0 = ikuti interval per pelanggan)."
	}
	if s.IntervalSec > 0 && s.IntervalSec < ping.MinIntervalSec {
		return fmt.Sprintf("Interval siklus minimal %d detik. Nilai di bawah itu membuat status berayun (flapping).", ping.MinIntervalSec)
	}
	if s.TimeoutMs < 0 || s.TimeoutMs > 60000 {
		return "Timeout ping harus 0–60000 ms (0 = ikuti timeout per pelanggan)."
	}
	if s.TimeoutMs > 0 && s.TimeoutMs < ping.MinTimeoutMs {
		return fmt.Sprintf("Timeout ping minimal %d ms. Nilai di bawah itu tidak realistis untuk jaringan WAN dan membuat status berayun (flapping).", ping.MinTimeoutMs)
	}
	if s.Retries < 0 || s.Retries > 10 {
		return "Retry harus 0–10 (0 = ikuti retry per pelanggan)."
	}
	if s.Concurrency < 0 || s.Concurrency > 1000 {
		return "Worker paralel harus 0–1000 (0 = default 20)."
	}
	if s.JitterSec < 0 || s.JitterSec > 300 {
		return "Jitter harus 0–300 detik."
	}
	if s.IntervalSec > 0 && s.JitterSec >= s.IntervalSec {
		return "Jitter harus lebih kecil dari interval siklus."
	}
	if s.HistoryRetentionDays < 1 || s.HistoryRetentionDays > 365 {
		return "Retensi riwayat ping harus 1–365 hari."
	}
	return ""
}

// GetMonitorSettings mengembalikan pengaturan ping permanen + status runtime.
func GetMonitorSettings(c *gin.Context) {
	ctx, cancel := context.WithTimeout(c.Request.Context(), msQueryTimeout)
	defer cancel()

	settings, err := loadMonitorSettings(ctx)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Gagal membaca pengaturan monitoring."})
		return
	}

	var runtime interface{}
	if MonitorEngine != nil {
		runtime = MonitorEngine.RuntimeStats()
	} else {
		workers := settings.Concurrency
		if workers < 1 {
			workers = 20
		}
		runtime = ping.RuntimeStats{
			Running:           false,
			Paused:            !settings.Enabled,
			Mode:              "system_ping",
			Workers:           workers,
			EffectiveInterval: settings.IntervalSec,
		}
	}

	c.JSON(http.StatusOK, gin.H{"settings": settings, "runtime": runtime})
}

// UpdateMonitorSettings menyimpan pengaturan ke database lalu menerapkannya ke
// engine yang sedang berjalan (tanpa restart).
func UpdateMonitorSettings(c *gin.Context) {
	var in monitorSettingsInput
	if err := c.ShouldBindJSON(&in); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "Format pengaturan tidak valid."})
		return
	}

	ctx, cancel := context.WithTimeout(c.Request.Context(), msQueryTimeout)
	defer cancel()

	next, err := loadMonitorSettings(ctx)
	if err != nil {
		next = ping.DefaultSettings()
	}
	if in.Enabled != nil {
		next.Enabled = *in.Enabled
	}
	if in.IntervalSec != nil {
		next.IntervalSec = *in.IntervalSec
	}
	if in.TimeoutMs != nil {
		next.TimeoutMs = *in.TimeoutMs
	}
	if in.Retries != nil {
		next.Retries = *in.Retries
	}
	if in.Concurrency != nil {
		next.Concurrency = *in.Concurrency
	}
	if in.JitterSec != nil {
		next.JitterSec = *in.JitterSec
	}
	if in.HistoryRetentionDays != nil {
		next.HistoryRetentionDays = *in.HistoryRetentionDays
	}
	if in.SoundUpURL != nil {
		next.SoundUpURL = *in.SoundUpURL
	}
	if in.SoundDownURL != nil {
		next.SoundDownURL = *in.SoundDownURL
	}
	if msg := validateMonitorSettings(next); msg != "" {
		c.JSON(http.StatusBadRequest, gin.H{"error": msg})
		return
	}

	var updatedBy interface{}
	if v, ok := c.Get("user_id"); ok {
		if id, ok := v.(int64); ok {
			updatedBy = id
		}
	}

	err = database.Pool.QueryRow(ctx, `
		INSERT INTO monitor_settings
			(id, enabled, interval_seconds, timeout_ms, retries, concurrency,
			 jitter_seconds, history_retention_days, sound_up_url, sound_down_url, updated_by, updated_at)
		VALUES (1, $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, now())
		ON CONFLICT (id) DO UPDATE SET
			enabled = EXCLUDED.enabled,
			interval_seconds = EXCLUDED.interval_seconds,
			timeout_ms = EXCLUDED.timeout_ms,
			retries = EXCLUDED.retries,
			concurrency = EXCLUDED.concurrency,
			jitter_seconds = EXCLUDED.jitter_seconds,
			history_retention_days = EXCLUDED.history_retention_days,
			sound_up_url = EXCLUDED.sound_up_url,
			sound_down_url = EXCLUDED.sound_down_url,
			updated_by = EXCLUDED.updated_by,
			updated_at = now()
		RETURNING updated_at`,
		next.Enabled, next.IntervalSec, next.TimeoutMs, next.Retries,
		next.Concurrency, next.JitterSec, next.HistoryRetentionDays,
		next.SoundUpURL, next.SoundDownURL, updatedBy).
		Scan(&next.UpdatedAt)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Gagal menyimpan pengaturan monitoring."})
		return
	}

	if MonitorEngine != nil {
		MonitorEngine.SetSettings(next)
		go func() {
			MonitorEngine.Reload()
			if next.Enabled {
				MonitorEngine.TriggerNow()
			}
		}()
	}

	c.JSON(http.StatusOK, gin.H{
		"message":  "Pengaturan monitoring disimpan.",
		"settings": next,
	})
}

// ReloadMonitorEngine memuat ulang daftar pelanggan dan pengaturan dari database
// serta langsung menjalankan siklus ping berikutnya bila engine aktif.
func ReloadMonitorEngine(c *gin.Context) {
	if MonitorEngine == nil {
		c.JSON(http.StatusServiceUnavailable, gin.H{"error": "Monitor engine belum aktif."})
		return
	}
	MonitorEngine.Reload()
	st := MonitorEngine.Settings()
	if st.Enabled {
		MonitorEngine.TriggerNow()
	}
	c.JSON(http.StatusOK, gin.H{
		"message": func() string {
			if st.Enabled {
				return "Monitor engine dimuat ulang dan siklus ping baru dipicu."
			}
			return "Monitor engine dimuat ulang (saat ini dalam mode jeda)."
		}(),
		"runtime": MonitorEngine.RuntimeStats(),
	})
}

// TestPingSettings menguji ping ICMP ke alamat IP / host menggunakan pinger engine.
func TestPingSettings(c *gin.Context) {
	var in struct {
		IP        string `json:"ip" binding:"required"`
		TimeoutMs int    `json:"timeout_ms"`
	}
	if err := c.ShouldBindJSON(&in); err != nil || strings.TrimSpace(in.IP) == "" {
		c.JSON(http.StatusBadRequest, gin.H{"error": "Alamat IP atau host tujuan wajib diisi."})
		return
	}

	target := strings.TrimSpace(in.IP)
	timeoutMs := in.TimeoutMs
	if timeoutMs <= 0 && MonitorEngine != nil {
		timeoutMs = MonitorEngine.Settings().TimeoutMs
	}
	if timeoutMs <= 0 {
		timeoutMs = 1000
	}
	if timeoutMs > 10000 {
		timeoutMs = 10000
	}
	timeout := time.Duration(timeoutMs) * time.Millisecond

	var ok bool
	var rtt int
	var msg string
	if MonitorEngine != nil {
		ok, rtt, msg = MonitorEngine.TestPing(target, "", timeout)
	} else {
		ok, rtt, msg = ping.TestPing(target, "", timeout)
	}

	c.JSON(http.StatusOK, gin.H{
		"ip":         target,
		"success":    ok,
		"latency_ms": rtt,
		"message":    msg,
	})
}

// parseBoolQuery kecil untuk endpoint diagnostik bila diperlukan nanti.
func parseBoolQuery(c *gin.Context, name string, def bool) bool {
	v := c.Query(name)
	if v == "1" || v == "true" {
		return true
	}
	if v == "0" || v == "false" {
		return false
	}
	return def
}

// UploadMonitorSound mengunggah file suara notifikasi dan menyimpan URL ke database.
func UploadMonitorSound(c *gin.Context) {
	kind := c.Param("kind")
	if kind != "up" && kind != "down" {
		c.JSON(http.StatusBadRequest, gin.H{"error": "Jenis suara tidak valid (harus 'up' atau 'down')."})
		return
	}

	file, err := c.FormFile("file")
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "File audio wajib diunggah."})
		return
	}
	if !isAudioFile(file.Header.Get("Content-Type"), file.Filename) {
		c.JSON(http.StatusBadRequest, gin.H{"error": "File harus berupa audio (mp3/wav/ogg/m4a)."})
		return
	}
	if file.Size > 2*1024*1024 {
		c.JSON(http.StatusBadRequest, gin.H{"error": "Ukuran file maksimal 2 MB."})
		return
	}

	uploadDir := os.Getenv("UPLOAD_AUDIO_DIR")
	if uploadDir == "" {
		uploadDir = filepath.Join(".", "uploads", "audio")
	}
	if err := os.MkdirAll(uploadDir, 0o755); err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Gagal mempersiapkan direktori upload."})
		return
	}

	ext := strings.ToLower(filepath.Ext(file.Filename))
	if ext == "" {
		ext = ".wav"
	}
	filename := fmt.Sprintf("notification_%s_%d%s", kind, time.Now().UnixMilli(), ext)
	dstPath := filepath.Join(uploadDir, filename)

	if err := c.SaveUploadedFile(file, dstPath); err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Gagal menyimpan file audio."})
		return
	}

	publicURL := "/uploads/audio/" + filename

	ctx, cancel := context.WithTimeout(c.Request.Context(), msQueryTimeout)
	defer cancel()

	col := "sound_up_url"
	if kind == "down" {
		col = "sound_down_url"
	}
	// UPSERT (bukan UPDATE polos): baris pengaturan belum tentu ada pada
	// database baru, UPDATE WHERE id=1 akan diam-diam tidak mengubah apa pun.
	_, err = database.Pool.Exec(ctx, `
		INSERT INTO monitor_settings (id, enabled, interval_seconds, timeout_ms, retries,
			concurrency, jitter_seconds, history_retention_days, sound_up_url, sound_down_url)
		VALUES (1, true, 5, 1000, 2, 20, 0, 7, '/audio/up.wav', '/audio/down.wav')
		ON CONFLICT (id) DO UPDATE SET
			`+col+` = $1,
			updated_at = now()`, publicURL)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Gagal menyimpan URL suara ke database."})
		return
	}

	if MonitorEngine != nil {
		cur := MonitorEngine.Settings()
		if kind == "up" {
			cur.SoundUpURL = publicURL
		} else {
			cur.SoundDownURL = publicURL
		}
		MonitorEngine.SetSettings(cur)
	}

	c.JSON(http.StatusOK, gin.H{"url": publicURL})
}

func isAudioFile(mime, filename string) bool {
	mime = strings.ToLower(strings.TrimSpace(strings.Split(mime, ";")[0]))
	switch mime {
	case "audio/mpeg", "audio/mp3", "audio/wav", "audio/wave", "audio/x-wav",
		"audio/ogg", "audio/mp4", "audio/x-m4a", "audio/aac", "audio/webm", "audio/flac":
		return true
	}
	switch strings.ToLower(filepath.Ext(filename)) {
	case ".mp3", ".wav", ".ogg", ".m4a", ".aac", ".webm", ".flac":
		return true
	default:
		return false
	}
}

var _ = time.Now
