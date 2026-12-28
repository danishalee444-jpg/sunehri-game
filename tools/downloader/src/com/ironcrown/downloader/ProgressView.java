package com.ironcrown.downloader;

import android.content.Context;
import android.graphics.Canvas;
import android.graphics.Paint;
import android.view.View;

/** A plain bar: how much is here. */
final class ProgressView extends View {
    private final Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG);
    private float part;
    private boolean resting;

    ProgressView(Context c) {
        super(c);
    }

    void set(float part, boolean resting) {
        this.part = Math.max(0, Math.min(1, part));
        this.resting = resting;
        setContentDescription(Math.round(this.part * 100) + "%");
        invalidate();
    }

    @Override
    protected void onDraw(Canvas canvas) {
        float h = getHeight(), w = getWidth(), r = h / 2;
        paint.setColor(0xff2b2724);
        canvas.drawRoundRect(0, 0, w, h, r, r, paint);
        if (part <= 0) return;
        paint.setColor(resting ? 0xff8d7a55 : 0xffe0b04c);
        canvas.drawRoundRect(0, 0, Math.max(h, w * part), h, r, r, paint);
    }
}
