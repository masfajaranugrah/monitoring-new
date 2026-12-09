package config

import (
	"log"
	"os"
	"strconv"

	"github.com/joho/godotenv"
)

type Config struct {
	ServerPort      string
	DatabaseURL     string
	JWTSecret       string
	JWTExpiryHours  int
	PingConcurrency int
	PingIntervalSec int
	PingTimeoutMs   int
	PingJitterSec   int
	CheckVersion    int
	// URL tile peta untuk snapshot server-side. Mendukung placeholder
	// {z}/{x}/{y}. Bisa diarahkan ke tile server lokal saat offline.
	MapTileURL string
	// Backup database via pg_dump (.sql).
	BackupEnabled   bool
	BackupIntervalH int
	BackupRetention int
	BackupDir       string
}

func Load() *Config {
	if err := godotenv.Load(); err != nil {
		log.Println("No .env file found, using environment variables")
	}

	return &Config{
		ServerPort:     getEnv("SERVER_PORT", "8080"),
		DatabaseURL:    getEnv("DATABASE_URL", "postgres://monitor:monitor123@localhost:5432/monitoring?sslmode=disable"),
		JWTSecret:      getEnv("JWT_SECRET", "change-me-in-production"),
		JWTExpiryHours: getEnvInt("JWT_EXPIRY_HOURS", 24),
		// Worker untuk jalur fallback `ping` sistem. Jalur utama (socket ICMP
		// bersama) TIDAK memakai batas ini — semua pelanggan diluncurkan bareng.
		PingConcurrency: getEnvInt("PING_CONCURRENCY", 20),
		// Interval siklus ping global (detik). Default 5 = seluruh pelanggan
		// di-ping ulang tiap 5 detik. Isi 0 agar memakai interval per-pelanggan.
		PingIntervalSec: getEnvInt("PING_INTERVAL_SEC", 5),
		// Timeout per probe (ms). Default 1000 = 1 detik, jadi satu siklus
		// selesai ~1 detik dan masih ada 4 detik untuk tulis DB.
		PingTimeoutMs: getEnvInt("PING_TIMEOUT_MS", 1000),
		// Jitter setelah siklus (detik). 0 = tanpa jitter (siklus tepat tiap
		// 5 detik). Isi >0 untuk jeda acak maksimum tersebut.
		PingJitterSec: getEnvInt("PING_JITTER_SEC", 0),
		MapTileURL:    getEnv("MAP_TILE_URL", "https://tile.openstreetmap.org/{z}/{x}/{y}.png"),
		// Backup otomatis database via pg_dump. PING_HISTORY_RETENTION_DAYS
		// tidak dipakai untuk backup — file backup disimpan apa adanya.
		BackupEnabled:   getEnvBool("BACKUP_ENABLED", true),
		BackupIntervalH: getEnvInt("BACKUP_INTERVAL_HOURS", 24),
		BackupRetention: getEnvInt("BACKUP_RETENTION", 14),
		BackupDir:       getEnv("BACKUP_DIR", ".data/backups"),
	}
}

func getEnvBool(key string, fallback bool) bool {
	if v := os.Getenv(key); v != "" {
		if b, err := strconv.ParseBool(v); err == nil {
			return b
		}
	}
	return fallback
}

func getEnv(key, fallback string) string {
	if v := os.Getenv(key); v != "" {
		return v
	}
	return fallback
}

func getEnvInt(key string, fallback int) int {
	if v := os.Getenv(key); v != "" {
		n, err := strconv.Atoi(v)
		if err == nil {
			return n
		}
	}
	return fallback
}
