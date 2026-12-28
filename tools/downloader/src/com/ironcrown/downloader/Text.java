package com.ironcrown.downloader;

import java.util.Locale;

/** Numbers as people read them. */
final class Text {
    private Text() { }

    static String mb(long bytes) {
        double m = bytes / 1e6;
        return m >= 9.95 ? String.valueOf(Math.round(m)) : m >= 0.1 || bytes == 0 ? String.format(Locale.US, "%.1f", m) : "0.1";
    }

    static String speed(double bytesPerSecond) {
        return bytesPerSecond >= 1e6 ? String.format(Locale.US, "%.1f MB/s", bytesPerSecond / 1e6) : Math.round(bytesPerSecond / 1e3) + " KB/s";
    }

    static String time(double seconds) {
        if (seconds < 60) return Math.max(1, Math.round(seconds)) + " sec baaki";
        if (seconds < 3600) return Math.round(seconds / 60) + " min baaki";
        return String.format(Locale.US, "%.1f ghante baaki", seconds / 3600);
    }
}
