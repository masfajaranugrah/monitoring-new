"use client";

import { useEffect, useRef, useCallback } from "react";
import { useMonitoringStore } from "@/lib/monitoring-store";
import { getToken, api } from "@/lib/monitoring-api";
import * as msgpackr from "msgpackr";

const decoder = new msgpackr.Decoder();

interface CompactStatus {
  id: number;
  status: number; // 1 = UP, 0 = DOWN
  rtt_ms: number | null;
}

export function MapSSEClient() {
  const {
    setSseConnected,
    applyCustomerDelta,
    setCustomers,
    setStats,
    setVpns,
    setFeatures,
    prevStatus,
    updatePrevStatus,
    setAudioUp,
    setAudioDown,
  } = useMonitoringStore();

  const esRef = useRef<EventSource | null>(null);
  const retryTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const retryCountRef = useRef(0);
  const audioUpRef = useRef<HTMLAudioElement | null>(null);
  const audioDownRef = useRef<HTMLAudioElement | null>(null);
  const batchBufferRef = useRef<CompactStatus[]>([]);
  const batchTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const connect = useCallback(() => {
    const token = getToken();
    if (!token) {
      retryTimeoutRef.current = setTimeout(connect, 2000);
      return;
    }

    // Close existing connection
    if (esRef.current) {
      esRef.current.close();
    }

    // Use EventSource for SSE with token in URL
    const url = `/api/events/sse?token=${encodeURIComponent(token)}`;
    const es = new EventSource(url);
    esRef.current = es;

    es.onopen = () => {
      setSseConnected(true);
      retryCountRef.current = 0;
    };

    es.addEventListener("status", (event) => {
      try {
        // Try MessagePack first (binary), fallback to JSON
        let data: CompactStatus[];
        if (event.data instanceof ArrayBuffer || typeof event.data === "string") {
          try {
            data = decoder.decode(event.data);
          } catch {
            data = JSON.parse(event.data);
          }
        } else {
          data = JSON.parse(event.data);
        }

        // Batch updates
        batchBufferRef.current.push(...data);

        if (!batchTimerRef.current) {
          batchTimerRef.current = setTimeout(() => {
            flushBatch();
            batchTimerRef.current = null;
          }, 50); // 50ms batch window
        }
      } catch (err) {
        console.warn("[SSE] Failed to parse status event:", err);
      }
    });

    es.addEventListener("alert", (event) => {
      try {
        const alert = JSON.parse(event.data);
        // Handle alert if needed
        console.log("[SSE] Alert:", alert);
      } catch (err) {
        console.warn("[SSE] Failed to parse alert:", err);
      }
    });

    es.onerror = () => {
      setSseConnected(false);
      es.close();

      // Exponential backoff: 1s, 2s, 4s, 8s, 16s, max 30s
      const delay = Math.min(1000 * Math.pow(2, retryCountRef.current), 30000);
      retryCountRef.current += 1;
      retryTimeoutRef.current = setTimeout(connect, delay);
    };
  }, [setSseConnected]);

  const flushBatch = useCallback(() => {
    const batch = batchBufferRef.current;
    if (batch.length === 0) return;

    batchBufferRef.current = [];

    // Convert to delta format
    const deltas = batch.map((item) => ({
      id: item.id,
      status: item.status === 1 ? "ONLINE" : "OFFLINE",
      latency_ms: item.rtt_ms,
      last_check: new Date().toISOString(),
    }));

    // Apply deltas to store (triggers audio, prevStatus update)
    applyCustomerDelta(deltas);

    // Update prevStatus for audio triggers
    for (const delta of deltas) {
      if (delta.status) {
        updatePrevStatus(delta.id, delta.status);
      }
    }
  }, [applyCustomerDelta, updatePrevStatus]);

  // Initial data load
  const loadInitialData = useCallback(async () => {
    try {
      const [statsRes, customersRes, featuresRes, vpnsRes] = await Promise.allSettled([
        api.get("/api/dashboard/stats"),
        api.get("/api/map/customers"),
        api.get("/api/map/features"),
        api.get("/api/vpn"),
      ]);

      if (statsRes.status === "fulfilled" && statsRes.value) {
        setStats(statsRes.value);
      }
      if (customersRes.status === "fulfilled") {
        const raw = customersRes.value;
        const list = Array.isArray(raw) ? raw : raw?.data || [];
        const uniq = Array.from(new Map(list.map((c: any) => [c.id, c])).values());
        const prev: Record<number, string> = {};
        uniq.forEach((c: any) => { prev[c.id] = c.status; });
        setCustomers(uniq);
        // Update prevStatus in store
        // This will be done via the store's internal state
      }
      if (featuresRes.status === "fulfilled") {
        const raw = featuresRes.value;
        const list = Array.isArray(raw) ? raw : raw?.data || [];
        setFeatures(Array.from(new Map(list.map((f: any) => [f.id, f])).values()));
      }
      if (vpnsRes.status === "fulfilled") {
        const raw = vpnsRes.value;
        setVpns(Array.isArray(raw) ? raw : raw?.data || []);
      }
    } catch (err) {
      console.error("[SSE] Initial load failed:", err);
    }
  }, [setStats, setCustomers, setFeatures, setVpns]);

  // Load sounds
  useEffect(() => {
    const refreshSounds = async () => {
      audioUpRef.current = new Audio(localStorage.getItem("noc.sound.up") || "/audio/up.wav");
      audioDownRef.current = new Audio(localStorage.getItem("noc.sound.down") || "/audio/down.wav");
      setAudioUp(audioUpRef.current);
      setAudioDown(audioDownRef.current);

      try {
        const res = await api.get<{ settings?: { sound_up_url?: string; sound_down_url?: string } }>("/api/settings/monitoring");
        if (res?.settings?.sound_up_url) {
          audioUpRef.current = new Audio(res.settings.sound_up_url);
          setAudioUp(audioUpRef.current);
        }
        if (res?.settings?.sound_down_url) {
          audioDownRef.current = new Audio(res.settings.sound_down_url);
          setAudioDown(audioDownRef.current);
        }
      } catch {}
    };
    refreshSounds();
    window.addEventListener("nexora:sounds-updated", refreshSounds);
    return () => window.removeEventListener("nexora:sounds-updated", refreshSounds);
  }, [setAudioUp, setAudioDown]);

  // Initialize
  useEffect(() => {
    loadInitialData();
    connect();

    return () => {
      if (esRef.current) esRef.current.close();
      if (retryTimeoutRef.current) clearTimeout(retryTimeoutRef.current);
      if (batchTimerRef.current) clearTimeout(batchTimerRef.current);
    };
  }, [loadInitialData, connect]);

  return null; // This component doesn't render anything
}