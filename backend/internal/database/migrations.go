package database

import (
	"context"
	"log"
)

var schema = `
CREATE EXTENSION IF NOT EXISTS postgis;

DO $$ BEGIN
  CREATE TYPE customer_status AS ENUM ('ONLINE', 'OFFLINE', 'WARNING');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  CREATE TYPE vpn_status AS ENUM ('CONNECTED', 'DISCONNECTED', 'ERROR', 'DISABLED');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  CREATE TYPE vpn_type AS ENUM ('L2TP', 'SSTP', 'PPTP', 'OPENVPN', 'WIREGUARD');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

-- Extend enum in case DB already existed without PPTP
DO $$ BEGIN
  ALTER TYPE vpn_type ADD VALUE IF NOT EXISTS 'PPTP';
EXCEPTION WHEN duplicate_object THEN NULL; WHEN undefined_object THEN NULL;
END $$;

DO $$ BEGIN
  CREATE TYPE role_type AS ENUM ('ADMIN', 'OPERATOR');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

CREATE TABLE IF NOT EXISTS users (
  id BIGSERIAL PRIMARY KEY,
  username VARCHAR(100) NOT NULL UNIQUE,
  password_hash VARCHAR(255) NOT NULL,
  full_name VARCHAR(150) NOT NULL DEFAULT '',
  role role_type NOT NULL DEFAULT 'OPERATOR',
  is_active BOOLEAN NOT NULL DEFAULT true,
  last_login TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS vpn_connections (
  id BIGSERIAL PRIMARY KEY,
  name VARCHAR(50) NOT NULL UNIQUE,
  vpn_type vpn_type NOT NULL DEFAULT 'L2TP',
  server_address VARCHAR(255) NOT NULL,
  username VARCHAR(100) NOT NULL,
  password_encrypted TEXT NOT NULL,
  local_ip VARCHAR(45),
  interface_name VARCHAR(100) DEFAULT 'l2tp',
  is_active BOOLEAN NOT NULL DEFAULT true,
  status vpn_status NOT NULL DEFAULT 'DISCONNECTED',
  latency_ms INTEGER,
  last_connected_at TIMESTAMPTZ,
  customer_count INTEGER NOT NULL DEFAULT 0,
  description TEXT DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS customers (
  id BIGSERIAL PRIMARY KEY,
  customer_code VARCHAR(50) NOT NULL UNIQUE,
  customer_name VARCHAR(200) NOT NULL,
  ip_address VARCHAR(45) NOT NULL,
  latitude DOUBLE PRECISION NOT NULL,
  longitude DOUBLE PRECISION NOT NULL,
  location GEOMETRY(Point, 4326),
  vpn_id BIGINT REFERENCES vpn_connections(id) ON DELETE SET NULL,
  icon VARCHAR(30) NOT NULL DEFAULT 'dot',
  description TEXT DEFAULT '',
  monitoring_enabled BOOLEAN NOT NULL DEFAULT true,
  ping_interval INTEGER NOT NULL DEFAULT 300,
  timeout_ms INTEGER NOT NULL DEFAULT 1000,
  retry_count INTEGER NOT NULL DEFAULT 2,
  status customer_status NOT NULL DEFAULT 'OFFLINE',
  latency_ms INTEGER,
  last_check TIMESTAMPTZ,
  last_online TIMESTAMPTZ,
  last_offline TIMESTAMPTZ,
  consecutive_failures INTEGER NOT NULL DEFAULT 0,
  total_checks BIGINT NOT NULL DEFAULT 0,
  uptime_percentage NUMERIC(5,2) NOT NULL DEFAULT 100.00,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_customers_vpn_id ON customers(vpn_id);
CREATE INDEX IF NOT EXISTS idx_customers_status ON customers(status);
CREATE INDEX IF NOT EXISTS idx_customers_location ON customers USING GIST(location);
CREATE INDEX IF NOT EXISTS idx_customers_code ON customers(customer_code);
-- Index untuk sort di ListCustomers dan AVG latency di dashboard
CREATE INDEX IF NOT EXISTS idx_customers_latency ON customers(latency_ms) WHERE latency_ms IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_customers_last_check ON customers(last_check DESC) WHERE last_check IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_customers_status_latency ON customers(status, latency_ms) WHERE latency_ms IS NOT NULL;

-- Upgrade existing installations: add icon column if missing
ALTER TABLE customers ADD COLUMN IF NOT EXISTS icon VARCHAR(30) NOT NULL DEFAULT 'dot';

-- Default interval per-pelanggan 5 detik. Dipakai hanya kalau PING_INTERVAL_SEC
-- di-set 0; dengan env default 5, seluruh pelanggan mengikuti siklus global.
ALTER TABLE customers ALTER COLUMN ping_interval SET DEFAULT 5;
ALTER TABLE customers ALTER COLUMN timeout_ms SET DEFAULT 1000;

-- Kredensial akses perangkat (modern ONT/ONU ZTE) per pelanggan. Password
-- disimpan terenkripsi AES-256-GCM (lihat internal/crypto). Kosong berarti
-- server memakai kredensial default dari environment.
ALTER TABLE customers ADD COLUMN IF NOT EXISTS modem_web_user VARCHAR(100) DEFAULT '';
ALTER TABLE customers ADD COLUMN IF NOT EXISTS modem_web_pass_encrypted TEXT DEFAULT '';
ALTER TABLE customers ADD COLUMN IF NOT EXISTS modem_web_port INTEGER NOT NULL DEFAULT 80;
ALTER TABLE customers ADD COLUMN IF NOT EXISTS modem_web_https BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE customers ADD COLUMN IF NOT EXISTS modem_telnet_user VARCHAR(100) DEFAULT '';
ALTER TABLE customers ADD COLUMN IF NOT EXISTS modem_telnet_pass_encrypted TEXT DEFAULT '';
ALTER TABLE customers ADD COLUMN IF NOT EXISTS modem_telnet_port INTEGER NOT NULL DEFAULT 23;

-- Asal koordinat: 'explicit'/'maps' dari input, 'geocode' dari geocoding,
-- 'anchor' dari pusat blok. Dipakai saat merapikan titik lama yang menumpuk.
ALTER TABLE customers ADD COLUMN IF NOT EXISTS coord_source VARCHAR(20) NOT NULL DEFAULT '';


CREATE TABLE IF NOT EXISTS ping_results (
  id BIGSERIAL PRIMARY KEY,
  customer_id BIGINT NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  vpn_id BIGINT REFERENCES vpn_connections(id) ON DELETE SET NULL,
  status customer_status NOT NULL,
  latency_ms INTEGER,
  pinged_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_ping_results_customer_time ON ping_results(customer_id, pinged_at DESC);
CREATE INDEX IF NOT EXISTS idx_ping_results_time ON ping_results(pinged_at DESC);

CREATE TABLE IF NOT EXISTS customer_status_logs (
  id BIGSERIAL PRIMARY KEY,
  customer_id BIGINT NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  old_status customer_status,
  new_status customer_status NOT NULL,
  latency_ms INTEGER,
  reason VARCHAR(255) DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_status_logs_customer ON customer_status_logs(customer_id, created_at DESC);

CREATE TABLE IF NOT EXISTS alerts (
  id BIGSERIAL PRIMARY KEY,
  customer_id BIGINT REFERENCES customers(id) ON DELETE SET NULL,
  alert_type VARCHAR(50) NOT NULL,
  severity VARCHAR(20) NOT NULL DEFAULT 'WARNING',
  title VARCHAR(200) NOT NULL,
  message TEXT NOT NULL,
  is_read BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_alerts_created ON alerts(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_alerts_read ON alerts(is_read);

CREATE TABLE IF NOT EXISTS map_features (
  id BIGSERIAL PRIMARY KEY,
  name VARCHAR(200) NOT NULL,
  feature_type VARCHAR(20) NOT NULL DEFAULT 'point',
  icon VARCHAR(30) NOT NULL DEFAULT 'dot',
  color VARCHAR(20) NOT NULL DEFAULT '#3b82f6',
  description TEXT DEFAULT '',
  geometry JSONB NOT NULL,
  properties JSONB DEFAULT '{}'::jsonb,
  source VARCHAR(10) NOT NULL DEFAULT 'manual',
  created_by BIGINT REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_map_features_type ON map_features(feature_type);
CREATE INDEX IF NOT EXISTS idx_map_features_created ON map_features(created_at DESC);

-- Ensure map_features stays compatible with current app version even if the
-- table was created by an older release.
ALTER TABLE IF EXISTS map_features ADD COLUMN IF NOT EXISTS icon VARCHAR(30) NOT NULL DEFAULT 'dot';
ALTER TABLE IF EXISTS map_features ADD COLUMN IF NOT EXISTS color VARCHAR(20) NOT NULL DEFAULT '#3b82f6';
ALTER TABLE IF EXISTS map_features ADD COLUMN IF NOT EXISTS description TEXT DEFAULT '';
ALTER TABLE IF EXISTS map_features ADD COLUMN IF NOT EXISTS properties JSONB DEFAULT '{}'::jsonb;
ALTER TABLE IF EXISTS map_features ADD COLUMN IF NOT EXISTS source VARCHAR(10) NOT NULL DEFAULT 'manual';
ALTER TABLE IF EXISTS map_features ADD COLUMN IF NOT EXISTS created_by BIGINT REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE IF EXISTS map_features ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT now();

-- Pengaturan ping global yang PERMANEN di database (bukan .env). Satu baris
-- saja (id = 1) agar mudah dibaca/diubah dari halaman Settings.
CREATE TABLE IF NOT EXISTS monitor_settings (
  id INTEGER PRIMARY KEY DEFAULT 1,
  enabled BOOLEAN NOT NULL DEFAULT true,
  interval_seconds INTEGER NOT NULL DEFAULT 5,
  timeout_ms INTEGER NOT NULL DEFAULT 1000,
  retries INTEGER NOT NULL DEFAULT 2,
  concurrency INTEGER NOT NULL DEFAULT 20,
  jitter_seconds INTEGER NOT NULL DEFAULT 0,
  history_retention_days INTEGER NOT NULL DEFAULT 7,
  sound_up_url TEXT NOT NULL DEFAULT '/audio/up.wav',
  sound_down_url TEXT NOT NULL DEFAULT '/audio/down.wav',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_by BIGINT REFERENCES users(id) ON DELETE SET NULL,
  CONSTRAINT monitor_settings_singleton CHECK (id = 1)
);

INSERT INTO monitor_settings (id) VALUES (1) ON CONFLICT (id) DO NOTHING;
`

func RunMigrations(ctx context.Context) error {
	log.Println("Running database migrations...")
	_, err := Pool.Exec(ctx, schema)
	if err != nil {
		return err
	}
	verifyMapFeaturesColumns(ctx)
	verifyMonitorSettingsColumns(ctx)
	log.Println("Database migrations completed")
	return nil
}

// verifyMapFeaturesColumns memeriksa apakah kolom kritis tabel map_features
// punya tipe yang benar. Kalau server punya tabel lama dengan tipe berbeda
// (mis. geometry PostGIS, properties json), impor akan gagal di semua baris.
func verifyMonitorSettingsColumns(ctx context.Context) {
	cols := []string{"sound_up_url", "sound_down_url"}
	for _, col := range cols {
		var exists bool
		err := Pool.QueryRow(ctx, `
			SELECT EXISTS (
				SELECT 1 FROM information_schema.columns
				WHERE table_name = 'monitor_settings' AND column_name = $1
			)`, col).Scan(&exists)
		if err != nil {
			log.Printf("[monitor] peringatan: cek kolom %s gagal: %v", col, err)
			continue
		}
		if !exists {
			log.Printf("[monitor] menambah kolom %s ke monitor_settings", col)
			defaultVal := "/audio/up.wav"
			if col == "sound_down_url" {
				defaultVal = "/audio/down.wav"
			}
			_, err = Pool.Exec(ctx, "ALTER TABLE monitor_settings ADD COLUMN "+col+" TEXT NOT NULL DEFAULT '"+defaultVal+"'")
			if err != nil {
				log.Printf("[monitor] gagal menambah kolom %s: %v", col, err)
			}
		}
	}
}

func verifyMapFeaturesColumns(ctx context.Context) {
	rows, err := Pool.Query(ctx, `
		SELECT column_name, data_type
		FROM information_schema.columns
		WHERE table_name = 'map_features' AND column_name IN ('geometry', 'properties')`)
	if err != nil {
		log.Printf("[map] peringatan: tidak bisa memeriksa skema map_features: %v", err)
		return
	}
	defer rows.Close()
	cols := map[string]string{}
	for rows.Next() {
		var name, t string
		_ = rows.Scan(&name, &t)
		cols[name] = t
	}
	if t, ok := cols["geometry"]; ok && t != "jsonb" {
		log.Printf("[map] PERINGATAN: kolom map_features.geometry bertipe %s (seharusnya jsonb). Impor KML/KMZ akan gagal: %v", t, rows.Err())
	}
	if t, ok := cols["properties"]; ok && t != "jsonb" {
		log.Printf("[map] PERINGATAN: kolom map_features.properties bertipe %s (seharusnya jsonb). Impor KML/KMZ bisa gagal.", t)
	}
	if _, ok := cols["geometry"]; !ok {
		log.Printf("[map] PERINGATAN: tabel map_features tidak ditemukan atau tidak punya kolom geometry.")
	}
}
