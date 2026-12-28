package com.ironcrown.downloader;

import android.app.Activity;
import android.os.Bundle;
import android.os.SystemClock;
import android.view.View;
import android.view.WindowManager;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Toast;

import java.io.ByteArrayInputStream;
import java.io.FileInputStream;
import java.io.IOException;

/** A full-screen WebView over the downloaded files. Every request of the page is answered from the phone, none goes out. */
public class GameActivity extends Activity {
    static boolean running;

    private String host;                    // never resolved: every request to it is answered from the phone
    private Store store;
    private Manifest game;
    private WebView web;
    private long lastBack;

    @Override
    protected void onCreate(Bundle saved) {
        super.onCreate(saved);
        String id = getIntent().getStringExtra("game");
        game = id == null ? null : Hub.get(this).installed(id);
        if (game == null) {
            finish();
            return;
        }
        running = true;
        store = Hub.get(this).store(id);
        host = id + ".invalid";             // the same for every version: what was played stays saved
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        web = new WebView(this);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setTextZoom(100);
        web.setBackgroundColor(0xff000000);
        web.setOverScrollMode(View.OVER_SCROLL_NEVER);
        web.setWebViewClient(new WebViewClient() {
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                return serve(request.getUrl().getHost(), request.getUrl().getPath());
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                return !host.equals(request.getUrl().getHost()); // the game never navigates away
            }
        });
        setContentView(web);
        web.loadUrl("https://" + host + "/index.html");
    }

    WebResourceResponse serve(String from, String path) {
        Manifest.Entry e = host.equals(from) && path != null && path.length() > 1 ? game.find(path.substring(1)) : null;
        if (e != null) {
            try {
                return new WebResourceResponse(mime(path), "utf-8", new FileInputStream(store.file(e)));
            } catch (IOException missing) {
                // falls through to 404
            }
        }
        return new WebResourceResponse("text/plain", "utf-8", 404, "Not Found", null, new ByteArrayInputStream(new byte[0]));
    }

    private static String mime(String path) {
        if (path.endsWith(".html")) return "text/html";
        if (path.endsWith(".js")) return "text/javascript";
        if (path.endsWith(".css")) return "text/css";
        if (path.endsWith(".json")) return "application/json";
        if (path.endsWith(".webp")) return "image/webp";
        if (path.endsWith(".txt")) return "text/plain";
        return "application/octet-stream";
    }

    private void hideBars() {
        getWindow().getDecorView().setSystemUiVisibility(View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
                | View.SYSTEM_UI_FLAG_FULLSCREEN | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
                | View.SYSTEM_UI_FLAG_LAYOUT_STABLE | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
                | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION);
    }

    @Override
    public void onWindowFocusChanged(boolean focus) {
        super.onWindowFocusChanged(focus);
        if (focus) hideBars();
    }

    // Back opens or closes the game's pause menu; twice quickly leaves the game.
    @Override
    public void onBackPressed() {
        long now = SystemClock.elapsedRealtime();
        if (now - lastBack < 1500) {
            finish();
            return;
        }
        lastBack = now;
        web.evaluateJavascript("for (const t of ['keydown','keyup']) "
                + "dispatchEvent(new KeyboardEvent(t, {code:'Escape'}));", null);
        Toast.makeText(this, "Bahar jaane ke liye Back dobara dabayein", Toast.LENGTH_SHORT).show();
    }

    @Override
    protected void onPause() {
        if (web != null) {
            web.evaluateJavascript("dispatchEvent(new Event('pagehide'))", null); // the game saves on this
            web.onPause();
            web.pauseTimers();
        }
        super.onPause();
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (web == null) return;
        web.resumeTimers();
        web.onResume();
        hideBars();
    }

    @Override
    protected void onDestroy() {
        if (web != null) {
            running = false;
            web.destroy();
        }
        super.onDestroy();
    }
}
