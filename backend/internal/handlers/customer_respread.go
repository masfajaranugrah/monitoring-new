package handlers

import (
	"context"
	"log"
	"net/http"
	"sort"
	"time"

	"github.com/gin-gonic/gin"

	"monitoring/internal/database"
)

// respreadRow adalah baris yang koordinatnya berasal dari pusat blok (atau
// data lama yang menumpuk tepat di pusat blok).
type respreadRow struct {
	id      int64
	code    string
	address string
	vpnName string
	anchor  *areaAnchor
	legacy  bool
}

// legacyStackedDeg: baris lama belum punya coord_source. Hanya yang sangat
// dekat dengan pusat blok yang dianggap titik fallback; titik dari Link Maps
// tidak akan ikut terseret.
const legacyStackedDeg = 0.0006

// RespreadAnchorCustomers merapikan titik-titik yang memakai pusat area/blok.
// Titik dari Link Google Maps / Latitude-Longitude eksplisit tidak disentuh.
//
// Baris dikelompokkan per blok, diurutkan berdasarkan kode pelanggan, lalu
// diberi slot cincin yang sama seperti saat impor. Karena hasilnya
// deterministik, menjalankan fungsi ini berulang kali tidak menggeser titik.
func RespreadAnchorCustomers(c *gin.Context) {
	ctx, cancel := context.WithTimeout(c.Request.Context(), 60*time.Second)
	defer cancel()

	rows, err := database.Pool.Query(ctx, `
		SELECT c.id, c.customer_code, COALESCE(c.description, ''),
		       COALESCE(v.name, ''), c.coord_source, c.latitude, c.longitude
		FROM customers c
		LEFT JOIN vpn_connections v ON v.id = c.vpn_id
		WHERE c.coord_source = 'anchor'
		   OR (COALESCE(c.coord_source, '') = '' AND COALESCE(c.description, '') <> '')
	`)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Gagal membaca pelanggan: " + err.Error()})
		return
	}
	defer rows.Close()

	var candidates []respreadRow
	for rows.Next() {
		var r respreadRow
		var source string
		var lat, lng float64
		if err := rows.Scan(&r.id, &r.code, &r.address, &r.vpnName, &source, &lat, &lng); err != nil {
			continue
		}
		a := areaAnchorFor(r.vpnName, r.address)
		if a == nil {
			continue
		}
		r.anchor = a
		r.legacy = source != "anchor"
		if r.legacy {
			dLat := lat - a.lat
			dLng := lng - a.lng
			if dLat < 0 {
				dLat = -dLat
			}
			if dLng < 0 {
				dLng = -dLng
			}
			if dLat > legacyStackedDeg && dLng > legacyStackedDeg {
				continue // titik asli dari Maps, jangan diubah
			}
		}
		candidates = append(candidates, r)
	}
	if err := rows.Err(); err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Gagal membaca pelanggan: " + err.Error()})
		return
	}
	if len(candidates) == 0 {
		c.JSON(http.StatusOK, gin.H{"updated": 0, "message": "Tidak ada titik alamat yang perlu dirapikan"})
		return
	}

	// Slot dihitung per blok dan diurutkan supaya hasilnya stabil.
	groups := map[string][]int{}
	for i, r := range candidates {
		groups[r.anchor.label] = append(groups[r.anchor.label], i)
	}
	newCoord := make([][2]float64, len(candidates))
	for _, idxs := range groups {
		sort.Slice(idxs, func(i, j int) bool {
			return candidates[idxs[i]].code < candidates[idxs[j]].code
		})
		for slot, idx := range idxs {
			r := candidates[idx]
			lat, lng := spreadAnchorCoord(r.anchor, int64(slot), r.address+"|"+r.vpnName)
			newCoord[idx] = [2]float64{lat, lng}
		}
	}

	tx, err := database.Pool.Begin(ctx)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Gagal memulai transaksi"})
		return
	}
	defer tx.Rollback(ctx)

	updated := 0
	for i, r := range candidates {
		lat, lng := newCoord[i][0], newCoord[i][1]
		if _, err := tx.Exec(ctx, `
			UPDATE customers
			SET latitude=$1, longitude=$2,
			    location=ST_SetSRID(ST_MakePoint($2, $1), 4326),
			    coord_source='anchor', updated_at=now()
			WHERE id=$3`, lat, lng, r.id); err != nil {
			continue
		}
		updated++
	}
	if err := tx.Commit(ctx); err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Gagal menyimpan titik: " + err.Error()})
		return
	}

	log.Printf("[customer] titik alamat dirapikan: %d pelanggan", updated)
	c.JSON(http.StatusOK, gin.H{"updated": updated})
	nudgeMonitor()
}
