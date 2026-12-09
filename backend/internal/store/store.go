package store

import (
	"context"
	"database/sql"
	"fmt"
	"log"
	"time"

	"github.com/jackc/pgx/v5"

	"monitoring/internal/database"
	"monitoring/internal/ping"
)

// Store implements the ping.Storer interface against PostgreSQL.
type Store struct{}

func New() *Store { return &Store{} }

// LoadMonitorSettings membaca konfigurasi ping global dari tabel
// monitor_settings. Nilai ini permanen di database dan bisa diubah dari UI
// Settings tanpa restart server.
func (s *Store) LoadMonitorSettings(ctx context.Context) (ping.Settings, error) {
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

// LoadMonitorData loads customers eligible for monitoring together with the
// VPN source IP so pings can be routed through the correct tunnel.
func (s *Store) LoadMonitorData(ctx context.Context) ([]ping.CustomerJob, error) {
	// Pelanggan dengan VPN nonaktif tetap dimonitor memakai rute default.
	// Mengecualikan mereka membuat statusnya beku selamanya (masih WARNING
	// dari bulan lalu) dan terasa seperti monitoring tidak realtime.
	rows, err := database.Pool.Query(ctx, `
		SELECT c.id, c.ip_address, c.vpn_id, c.status,
		       c.ping_interval, c.timeout_ms, c.retry_count, c.monitoring_enabled,
		       COALESCE(v.is_active, false),
		       COALESCE(v.local_ip, ''), COALESCE(v.interface_name, '')
		FROM customers c
		LEFT JOIN vpn_connections v ON v.id = c.vpn_id
		WHERE c.monitoring_enabled = true`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	jobs := make([]ping.CustomerJob, 0)
	for rows.Next() {
		var j ping.CustomerJob
		var vpnID sql.NullInt64
		var vpnActive bool
		if err := rows.Scan(&j.CustomerID, &j.IPAddress, &vpnID, &j.Status,
			&j.IntervalSec, &j.TimeoutMs, &j.Retries, &j.Monitored, &vpnActive,
			&j.SourceIP, &j.Interface); err != nil {
			return nil, err
		}
		if vpnID.Valid {
			id := vpnID.Int64
			j.VPNID = &id
		}
		if vpnID.Valid && !vpnActive {
			// Tunnel tidak aktif: jangan pakai source IP/interface VPN.
			j.SourceIP = ""
			j.Interface = ""
			log.Printf("[monitor] pelanggan %d memakai VPN nonaktif; ping lewat rute default", j.CustomerID)
		}
		jobs = append(jobs, j)
	}
	return jobs, rows.Err()
}

// offlineAfterFailures adalah jumlah siklus gagal BERURUTAN yang dibutuhkan
// sebelum status terkonfirmasi OFFLINE (debounce/hysteresis anti-flapping).
// Satu siklus gagal tidak lagi langsung membalik ONLINE→OFFLINE: pelanggan
// yang sesekali timeout (packet loss sesaat) tetap ONLINE, dan alert hanya
// terbit pada transisi terkonfirmasi.
const offlineAfterFailures = 3

// nextStatus adalah state machine status pelanggan:
//
//	successes > 0              -> ONLINE, reset consecutive failures
//	gagal < ambang (debounce)  -> status lama dipertahankan (tidak berayun)
//	gagal >= ambang berurutan  -> OFFLINE terkonfirmasi
func nextStatus(oldStatus string, consecutiveFailures, successes int) (string, int) {
	if successes > 0 {
		return "ONLINE", 0
	}
	consecutiveFailures++
	if consecutiveFailures >= offlineAfterFailures {
		return "OFFLINE", consecutiveFailures
	}
	return oldStatus, consecutiveFailures
}

// probeStatus adalah status mentah satu probe (untuk ping_results/history),
// terpisah dari status terkonfirmasi pelanggan.
func probeStatus(successes int) string {
	if successes > 0 {
		return "ONLINE"
	}
	return "OFFLINE"
}

// ApplyPingOutcome runs the status machine:
//
//	ada paket balas              -> ONLINE, reset consecutive failures
//	semua paket timeout          -> hitung kegagalan berurutan
//	≥ offlineAfterFailures gagal -> OFFLINE terkonfirmasi (+ alert)
//	gagal di bawah ambang        -> status lama dipertahankan (debounce)
//
// It persists ping results, status change logs, and alerts, then returns the
// new state so the engine can broadcast it in realtime.
func (s *Store) ApplyPingOutcome(ctx context.Context, a ping.PingAttempt) (*ping.PingOutcome, error) {
	var cu struct {
		ID          int64
		Status      string
		Consecutive int
		Retries     int
		Code        string
		Name        string
		IP          string
		VPNID       *int64
		VPNName     string
	}

	var vpnID sql.NullInt64
	err := database.Pool.QueryRow(ctx, `
		SELECT c.id, c.status, c.consecutive_failures, c.retry_count,
		       c.customer_code, c.customer_name, c.ip_address, c.vpn_id,
		       COALESCE(v.name, '')
		FROM customers c
		LEFT JOIN vpn_connections v ON v.id = c.vpn_id
		WHERE c.id = $1`, a.CustomerID).
		Scan(&cu.ID, &cu.Status, &cu.Consecutive, &cu.Retries,
			&cu.Code, &cu.Name, &cu.IP, &vpnID, &cu.VPNName)
	if err != nil {
		return nil, err
	}
	if vpnID.Valid {
		id := vpnID.Int64
		cu.VPNID = &id
	}

	newStatus := cu.Status
	newConsecutive := cu.Consecutive
	now := time.Now()

	attempts, successes := a.Attempts, a.Successes
	if attempts == 0 {
		attempts, successes = 1, 0
		if a.Success {
			successes = 1
		}
	}

	newStatus, newConsecutive = nextStatus(cu.Status, cu.Consecutive, successes)

	var lastOnline, lastOffline interface{}
	if newStatus == "ONLINE" {
		lastOnline = now
	} else if newStatus == "OFFLINE" && cu.Status != "OFFLINE" {
		// Simpan waktu mulai down hanya saat transisi ke OFFLINE, bukan pada
		// setiap ping gagal berikutnya. Ini dipakai frontend untuk menampilkan
		// durasi down pelanggan.
		lastOffline = now
	}

	tx, err := database.Pool.Begin(ctx)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback(ctx)

	_, err = tx.Exec(ctx, `
		UPDATE customers SET
			status = $1,
			latency_ms = $2,
			consecutive_failures = $3,
			last_check = now(),
			last_online = COALESCE($4, last_online),
			last_offline = COALESCE($5, last_offline),
			total_checks = total_checks + 1,
			updated_at = now()
		WHERE id = $6`,
		newStatus, a.LatencyMs, newConsecutive, lastOnline, lastOffline, cu.ID)
	if err != nil {
		return nil, err
	}

	// Persist a probe row for history/latency charting. Status yang disimpan
	// adalah hasil probe mentah; status pelanggan terkonfirmasi (debounced)
	// bisa berbeda selama masa tenggang anti-flapping.
	_, err = tx.Exec(ctx, `
		INSERT INTO ping_results (customer_id, vpn_id, status, latency_ms, pinged_at)
		VALUES ($1, $2, $3, $4, now())`,
		cu.ID, cu.VPNID, probeStatus(successes), a.LatencyMs)
	if err != nil {
		return nil, err
	}

	// Log state transitions.
	if newStatus != cu.Status {
		_, err = tx.Exec(ctx, `
			INSERT INTO customer_status_logs (customer_id, old_status, new_status, latency_ms, reason)
			VALUES ($1, $2, $3, $4, $5)`,
			cu.ID, cu.Status, newStatus, a.LatencyMs, a.FailReason)
		if err != nil {
			return nil, err
		}
	}

	// Uptime percentage approximation from ping results. Gunakan transaksi
	// yang sama agar tidak memakai koneksi pool lain di tengah transaksi.
	uptime := s.computeUptimeTx(ctx, tx, cu.ID)

	// Alert on offline transition.
	if newStatus == "OFFLINE" && cu.Status != "OFFLINE" {
		_, err = tx.Exec(ctx, `
			INSERT INTO alerts (customer_id, alert_type, severity, title, message)
			VALUES ($1, 'OFFLINE', 'CRITICAL', $2, $3)`,
			cu.ID,
			fmt.Sprintf("%s OFFLINE", cu.Name),
			fmt.Sprintf("Customer %s (%s) is OFFLINE. %s", cu.Code, cu.IP, a.FailReason))
		if err != nil {
			return nil, err
		}
	}

	if err := tx.Commit(ctx); err != nil {
		return nil, err
	}

	outcome := &ping.PingOutcome{
		CustomerID:  cu.ID,
		Status:      newStatus,
		OldStatus:   cu.Status,
		LatencyMs:   a.LatencyMs,
		Consecutive: newConsecutive,
		UptimePct:   uptime,
		Name:        cu.Name,
		Code:        cu.Code,
		IP:          cu.IP,
	}
	return outcome, nil
}

// ApplyPingOutcomes menyimpan HASIL SATU SIKLUS PENUH (bisa 10.000 pelanggan)
// dalam satu transaksi. Versi lama ApplyPingOutcome membuka satu transaksi +
// satu query uptime per pelanggan, sehingga 10.000 probe butuh 20.000+ query
// dan tidak mungkin selesai dalam jendela 5 detik. Di sini semua state dibaca
// dengan satu query, uptime dihitung sekaligus, lalu statement dikirim lewat
// pgx.Batch (pipelined) di dalam satu transaksi.
func (s *Store) ApplyPingOutcomes(ctx context.Context, attempts []ping.PingAttempt) ([]*ping.PingOutcome, error) {
	if len(attempts) == 0 {
		return nil, nil
	}

	ids := make([]int64, 0, len(attempts))
	byID := make(map[int64]ping.PingAttempt, len(attempts))
	for _, a := range attempts {
		ids = append(ids, a.CustomerID)
		byID[a.CustomerID] = a
	}

	type state struct {
		status      string
		consecutive int
		code        string
		name        string
		ip          string
		vpnID       *int64
	}
	states := make(map[int64]state, len(ids))

	rows, err := database.Pool.Query(ctx, `
		SELECT c.id, c.status, c.consecutive_failures, c.customer_code,
		       c.customer_name, c.ip_address, c.vpn_id
		FROM customers c
		WHERE c.id = ANY($1)`, ids)
	if err != nil {
		return nil, err
	}
	for rows.Next() {
		var id int64
		var st state
		var vpn sql.NullInt64
		if err := rows.Scan(&id, &st.status, &st.consecutive, &st.code, &st.name, &st.ip, &vpn); err != nil {
			rows.Close()
			return nil, err
		}
		if vpn.Valid {
			v := vpn.Int64
			st.vpnID = &v
		}
		states[id] = st
	}
	if err := rows.Err(); err != nil {
		rows.Close()
		return nil, err
	}
	rows.Close()

	uptime := make(map[int64]float64, len(ids))
	rows, err = database.Pool.Query(ctx, `
		SELECT customer_id,
		       COUNT(*),
		       COUNT(*) FILTER (WHERE status = 'ONLINE')
		FROM ping_results
		WHERE customer_id = ANY($1) AND pinged_at > now() - interval '24 hours'
		GROUP BY customer_id`, ids)
	if err == nil {
		for rows.Next() {
			var id, total, success int64
			if err := rows.Scan(&id, &total, &success); err != nil {
				rows.Close()
				return nil, err
			}
			if total > 0 {
				uptime[id] = float64(success*1000/total) / 10.0
			}
		}
		if err := rows.Err(); err != nil {
			rows.Close()
			return nil, err
		}
		rows.Close()
	} else {
		// Uptime bukan bagian dari status; kalau query ini gagal, pakai 100.
		log.Printf("[monitor] batch uptime gagal: %v", err)
	}

	now := time.Now()
	type row struct {
		attempt     ping.PingAttempt
		outcome     *ping.PingOutcome
		vpnID       *int64
		probeSt     string
		consecutive int
		lastOnline  interface{}
		lastOffline interface{}
		alert       bool
	}
	batchRows := make([]row, 0, len(ids))
	outcomes := make([]*ping.PingOutcome, 0, len(ids))

	for _, id := range ids {
		st, ok := states[id]
		if !ok {
			continue
		}
		a := byID[id]

		successes := a.Successes
		if a.Attempts == 0 {
			successes = 0
			if a.Success {
				successes = 1
			}
		}

		newStatus, newConsecutive := nextStatus(st.status, st.consecutive, successes)
		var lastOnline, lastOffline interface{}
		if newStatus == "ONLINE" {
			lastOnline = now
		} else if newStatus == "OFFLINE" && st.status != "OFFLINE" {
			lastOffline = now
		}

		up := uptime[id]
		if up == 0 {
			up = 100
		}
		o := &ping.PingOutcome{
			CustomerID:  id,
			Status:      newStatus,
			OldStatus:   st.status,
			LatencyMs:   a.LatencyMs,
			Consecutive: newConsecutive,
			UptimePct:   up,
			Name:        st.name,
			Code:        st.code,
			IP:          st.ip,
		}
		outcomes = append(outcomes, o)
		batchRows = append(batchRows, row{
			attempt:     a,
			outcome:     o,
			vpnID:       st.vpnID,
			probeSt:     probeStatus(successes),
			consecutive: newConsecutive,
			lastOnline:  lastOnline,
			lastOffline: lastOffline,
			alert:       newStatus == "OFFLINE" && st.status != "OFFLINE",
		})
	}

	tx, err := database.Pool.Begin(ctx)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback(ctx)

	batch := &pgx.Batch{}
	for _, r := range batchRows {
		batch.Queue(`
			UPDATE customers SET
				status = $1, latency_ms = $2, consecutive_failures = $3,
				last_check = now(),
				last_online = COALESCE($4, last_online),
				last_offline = COALESCE($5, last_offline),
				total_checks = total_checks + 1,
				updated_at = now()
			WHERE id = $6`,
			r.outcome.Status, r.outcome.LatencyMs, r.consecutive,
			r.lastOnline, r.lastOffline, r.outcome.CustomerID)
		// ping_results menyimpan status probe mentah (history), bukan status
		// terkonfirmasi pelanggan yang sudah melewati debounce.
		batch.Queue(`
			INSERT INTO ping_results (customer_id, vpn_id, status, latency_ms, pinged_at)
			VALUES ($1, $2, $3, $4, now())`,
			r.outcome.CustomerID, r.vpnID, r.probeSt, r.outcome.LatencyMs)
		if r.outcome.Status != r.outcome.OldStatus {
			batch.Queue(`
				INSERT INTO customer_status_logs (customer_id, old_status, new_status, latency_ms, reason)
				VALUES ($1, $2, $3, $4, $5)`,
				r.outcome.CustomerID, r.outcome.OldStatus, r.outcome.Status,
				r.outcome.LatencyMs, r.attempt.FailReason)
		}
		if r.alert {
			batch.Queue(`
				INSERT INTO alerts (customer_id, alert_type, severity, title, message)
				VALUES ($1, 'OFFLINE', 'CRITICAL', $2, $3)`,
				r.outcome.CustomerID,
				fmt.Sprintf("%s OFFLINE", r.outcome.Name),
				fmt.Sprintf("Customer %s (%s) is OFFLINE. %s",
					r.outcome.Code, r.outcome.IP, r.attempt.FailReason))
		}
	}

	br := tx.SendBatch(ctx, batch)
	for i := 0; i < batch.Len(); i++ {
		if _, err := br.Exec(); err != nil {
			br.Close()
			return nil, err
		}
	}
	if err := br.Close(); err != nil {
		return nil, err
	}
	if err := tx.Commit(ctx); err != nil {
		return nil, err
	}
	return outcomes, nil
}

func (s *Store) computeUptimeTx(ctx context.Context, tx pgx.Tx, customerID int64) float64 {
	var total, success int64
	err := tx.QueryRow(ctx, `
		SELECT COUNT(*), COUNT(*) FILTER (WHERE status = 'ONLINE')
		FROM ping_results
		WHERE customer_id = $1 AND pinged_at > now() - interval '24 hours'`,
		customerID).Scan(&total, &success)
	if err != nil || total == 0 {
		return 100.0
	}
	return float64(success*1000/total) / 10.0
}

// UpdateVPNStatus records VPN connection state.
func (s *Store) UpdateVPNStatus(ctx context.Context, vpnID int64, status string, latencyMs *int) error {
	_, err := database.Pool.Exec(ctx, `
		UPDATE vpn_connections SET status = $1, latency_ms = $2, updated_at = now()
		WHERE id = $3`, status, latencyMs, vpnID)
	return err
}

// RetentionWorker periodically prunes old ping results so the history table
// does not grow unboundedly. Retensi dibaca dari monitor_settings (permanen di
// database), bukan env, sehingga bisa diubah dari halaman Settings.
func RetentionWorker(ctx context.Context) {
	ticker := time.NewTicker(6 * time.Hour)
	defer ticker.Stop()
	log.Printf("[store] ping history retention worker started")

	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			days := retentionDays(ctx)
			tag, err := database.Pool.Exec(ctx,
				`DELETE FROM ping_results WHERE pinged_at < now() - $1::interval`,
				fmt.Sprintf("%d days", days))
			if err != nil {
				log.Printf("[store] retention cleanup failed: %v", err)
				continue
			}
			log.Printf("[store] retention cleanup removed %d rows (retention %d days)", tag.RowsAffected(), days)
		}
	}
}

// retentionDays membaca retensi dari DB; fallback 7 hari bila gagal.
func retentionDays(ctx context.Context) int {
	var days int
	if err := database.Pool.QueryRow(ctx,
		`SELECT history_retention_days FROM monitor_settings WHERE id = 1`).Scan(&days); err == nil && days > 0 {
		return days
	}
	return 7
}
