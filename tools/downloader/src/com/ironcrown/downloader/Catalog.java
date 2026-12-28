package com.ironcrown.downloader;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/** What can be downloaded: catalog.json of the repository. */
final class Catalog {
    static final class Game {
        String id, title, line, version, date, manifest, art;
        long download, size;
        int needsApp;
        String[] notes;
    }

    final String text;
    final int appCode;
    final String appUrl;
    final String[] bases;
    final Game[] games;

    Catalog(String text, String[] builtIn) throws JSONException {
        this.text = text;
        JSONObject o = new JSONObject(text);
        JSONObject app = o.getJSONObject("app");
        appCode = app.getInt("code");
        appUrl = secure(app.getString("url"));
        String[] more = strings(o.optJSONArray("bases"));
        bases = more.length > 0 ? more : builtIn;
        for (String b : bases) secure(b);
        JSONArray g = o.getJSONArray("games");
        games = new Game[g.length()];
        for (int i = 0; i < games.length; i++) {
            JSONObject e = g.getJSONObject(i);
            Game a = games[i] = new Game();
            a.id = Manifest.id(e.getString("id"));
            a.title = e.getString("title");
            a.line = e.optString("line");
            a.version = e.getString("version");
            a.date = e.optString("date");
            a.manifest = Manifest.sha(e.getString("manifest"));
            a.art = e.has("art") ? Manifest.sha(e.getString("art")) : null;
            a.download = e.getLong("download");
            a.size = e.getLong("size");
            a.needsApp = e.optInt("needsApp", 1);
            a.notes = strings(e.optJSONArray("notes"));
        }
    }

    Game find(String id) {
        for (Game g : games) if (g.id.equals(id)) return g;
        return null;
    }

    private static String secure(String url) throws JSONException {
        if (!url.startsWith("https://") && !url.startsWith("http://127.0.0.1:")) throw new JSONException("not https");
        return url;
    }

    private static String[] strings(JSONArray a) throws JSONException {
        String[] s = new String[a == null ? 0 : a.length()];
        for (int i = 0; i < s.length; i++) s[i] = a.getString(i);
        return s;
    }
}
