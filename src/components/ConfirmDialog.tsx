"use client";

import React, { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { AlertTriangle, X } from "lucide-react";

interface ConfirmDialogProps {
  isOpen: boolean;
  title: string;
  message: string;
  confirmLabel?: string;
  cancelLabel?: string;
  onConfirm: () => void;
  onCancel: () => void;
  variant?: "danger" | "warning" | "info";
  showCancel?: boolean;
  icon?: React.ReactNode;
}

export function ConfirmDialog({
  isOpen,
  title,
  message,
  confirmLabel = "Confirm",
  cancelLabel = "Cancel",
  onConfirm,
  onCancel,
  variant = "danger",
  showCancel = true,
  icon,
}: ConfirmDialogProps) {
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setMounted(true);
    if (isOpen) {
      document.body.style.overflow = "hidden";
    }
    return () => {
      document.body.style.overflow = "unset";
    };
  }, [isOpen]);

  if (!isOpen || !mounted) return null;

  const themes = {
    danger: {
      icon: <AlertTriangle size={24} className="text-red-500" />,
      bg: "rgba(196, 72, 106, 0.1)",
      border: "rgba(196, 72, 106, 0.2)",
      button: "linear-gradient(135deg, #c4486a, #ad3657)",
      shadow: "rgba(196, 72, 106, 0.25)",
    },
    warning: {
      icon: <AlertTriangle size={24} className="text-amber-500" />,
      bg: "rgba(176, 118, 31, 0.1)",
      border: "rgba(176, 118, 31, 0.2)",
      button: "linear-gradient(135deg, #b0761f, #97620f)",
      shadow: "rgba(176, 118, 31, 0.25)",
    },
    info: {
      icon: <AlertTriangle size={24} className="text-blue-500" />,
      bg: "rgba(111, 116, 189, 0.1)",
      border: "rgba(111, 116, 189, 0.2)",
      button: "linear-gradient(135deg, #6f74bd, #6660ab)",
      shadow: "rgba(111, 116, 189, 0.25)",
    },
  };

  const theme = themes[variant];

  const dialog = (
    <div 
      className="fixed inset-0 z-[1000] flex items-center justify-center p-4 animate-fade-in"
      style={{ background: "rgba(76, 58, 102, 0.34)", backdropFilter: "blur(8px)" }}
    >
      <div 
        className="w-full max-w-md rounded-2xl border p-6 shadow-2xl animate-scale-in"
        style={{ background: "#ffffff", borderColor: "rgba(58, 45, 77, 0.08)" }}
      >
        <div className="flex items-start justify-between mb-4">
          <div className="flex items-center gap-4">
            <div 
              className="w-12 h-12 rounded-xl flex items-center justify-center shrink-0 border"
              style={{ background: theme.bg, borderColor: theme.border }}
            >
              {icon || theme.icon}
            </div>
            <div>
              <h3 className="text-lg font-bold text-white">{title}</h3>
              <p className="text-sm text-gray-400 mt-1">{message}</p>
            </div>
          </div>
          <button 
            onClick={onCancel}
            className="text-gray-500 hover:text-white transition-all cursor-pointer p-1"
          >
            <X size={20} />
          </button>
        </div>

        <div className="flex items-center gap-3 mt-8">
          {showCancel && (
            <button 
              onClick={onCancel}
              className="flex-1 py-3 rounded-xl text-sm font-bold text-gray-400 bg-white/5 border border-white/10 hover:bg-white/10 hover:text-white transition-all cursor-pointer"
            >
              {cancelLabel}
            </button>
          )}
          <button 
            onClick={onConfirm}
            className={`${showCancel ? "flex-1" : "w-full"} py-3 rounded-xl text-sm font-bold text-white transition-all cursor-pointer shadow-lg`}
            style={{ 
              background: theme.button,
              boxShadow: `0 4px 14px ${theme.shadow}`
            }}
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );

  return createPortal(dialog, document.body);
}
