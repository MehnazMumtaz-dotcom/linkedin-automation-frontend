"use client";

import { useState, useEffect, useCallback } from "react";
import {
  Save,
  RefreshCw,
  AlertCircle,
  CheckCircle2,
  Settings,
} from "lucide-react";

interface CronIntervals {
  cindy: number;
}

interface Props {
  botId: "cindy";
  accentColor: string;
  onUpdate?: () => void;
}

/** Recommended minimum polling interval for the LinkedIn inbox (seconds). */
const CINDY_MIN_INTERVAL = 360;

export function CronSettingsManager({ accentColor, onUpdate }: Props) {
  const [intervals, setIntervals] = useState<CronIntervals | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState(false);

  const fetchIntervals = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/bots/cron-intervals");
      const data = await res.json();
      if (data.success) {
        setIntervals({ cindy: data.intervals?.cindy ?? 240 });
      } else {
        setError("Failed to load intervals");
      }
    } catch {
      setError("Network error loading intervals");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchIntervals();
  }, [fetchIntervals]);

  const saveIntervals = async () => {
    if (!intervals) return;
    if (!intervals.cindy || intervals.cindy < 60) {
      setError("Interval must be at least 60 seconds");
      return;
    }
    setSaving(true);
    setError(null);
    setSuccess(false);
    try {
      const res = await fetch("/api/bots/cron-intervals", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ cindy: intervals.cindy }),
      });
      const data = await res.json();
      if (data.success) {
        setSuccess(true);
        if (onUpdate) onUpdate();
        setTimeout(() => setSuccess(false), 3000);
      } else {
        setError(data.error || "Failed to update intervals");
      }
    } catch {
      setError("Network error saving intervals");
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <div style={{ display: "flex", alignItems: "center", gap: 8, padding: "12px 0" }}>
        <RefreshCw size={14} className="animate-spin" style={{ color: accentColor }} />
        <span style={{ fontSize: 13, color: "rgba(58, 45, 77, 0.62)" }}>Loading cron settings...</span>
      </div>
    );
  }
  if (!intervals) return null;

  return (
    <div style={{
      background: "rgba(58, 45, 77, 0.02)",
      border: "1px solid rgba(58, 45, 77, 0.04)",
      borderRadius: 16,
      padding: 16,
      marginTop: 20
    }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 16 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <Settings size={14} style={{ color: accentColor }} />
          <h4 style={{ fontSize: 13, fontWeight: 700, color: "#3a2d4d", margin: 0 }}>Cron Frequency Settings</h4>
        </div>
      </div>

      <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
        <div style={{ display: "grid", gridTemplateColumns: "1fr auto", gap: 16, alignItems: "center" }}>
          <IntervalInput
            label="Cindy (LinkedIn) Inbox Polling Interval"
            value={intervals.cindy}
            onChange={(v) => setIntervals({ cindy: v })}
            min={CINDY_MIN_INTERVAL}
          />
        </div>

        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginTop: 8 }}>
          <div style={{ flex: 1 }}>
            {error && (
              <div style={{ color: "#c4486a", fontSize: 11, display: "flex", alignItems: "center", gap: 4 }}>
                <AlertCircle size={12} /> {error}
              </div>
            )}
            {success && (
              <div style={{ color: "#b075b0", fontSize: 11, display: "flex", alignItems: "center", gap: 4 }}>
                <CheckCircle2 size={12} /> Settings saved (stop &amp; start the Cindy cron to apply)
              </div>
            )}
          </div>
          <button
            onClick={saveIntervals}
            disabled={saving}
            style={{
              background: accentColor,
              color: "#fff",
              border: "none",
              borderRadius: 8,
              padding: "6px 14px",
              fontSize: 12,
              fontWeight: 700,
              cursor: "pointer",
              display: "flex",
              alignItems: "center",
              gap: 6,
              opacity: saving ? 0.6 : 1
            }}
          >
            {saving ? <RefreshCw size={14} className="animate-spin" /> : <Save size={14} />}
            {saving ? "Saving..." : "Save Configuration"}
          </button>
        </div>
      </div>
    </div>
  );
}

function IntervalInput({ label, value, onChange, min }: { label: string, value: number, onChange: (v: number) => void, min?: number }) {
  const minMinutes = min ? Math.floor(min / 60) : 0;
  
  return (
    <>
      <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
        <div style={{ color: "rgba(58, 45, 77, 0.82)", fontSize: 12 }}>{label}</div>
        {minMinutes > 0 && (
          <div style={{ color: "rgba(168, 111, 28, 0.6)", fontSize: 10, fontWeight: 600 }}>
            Recommended Min: {minMinutes}m
          </div>
        )}
      </div>
      <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
        <input 
          type="number" 
          value={value || ""} 
          onChange={(e) => onChange(parseInt(e.target.value) || 0)}
          min={min || 0}
          style={{ 
            width: 80, 
            background: "rgba(255, 255, 255, 0.75)", 
            border: value < (min || 0) ? "1px solid rgba(196, 72, 106, 0.5)" : "1px solid rgba(58, 45, 77, 0.1)", 
            borderRadius: 6, 
            color: value < (min || 0) ? "#c4486a" : "#3a2d4d", 
            padding: "4px 8px",
            fontSize: 13,
            outline: "none"
          }}
        />
        <span style={{ color: "rgba(58, 45, 77, 0.42)", fontSize: 11 }}>sec</span>
      </div>
    </>
  );
}
