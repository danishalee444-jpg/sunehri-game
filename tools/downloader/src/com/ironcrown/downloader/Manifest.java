package com.ironcrown.downloader;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.util.HashMap;
import java.util.Map;

/**
 * One version of one game: its files, and the compressed parts that carry them.
 * Files and parts are named by their SHA-256, so an update only brings what really changed.
 */
final class Manifest {
    static final class Entry {
        final String path, sha;
        final long size;

        Entry(String path, String sha, long size) {
            this.path = path;
            this.sha = sha;
            this.size = size;
        }
    }

    /** A zlib stream of whole files, one after the other. */
    static final class Part {
        final String sha;
        final long size;
        final int[] files;

        Part(String sha, long size, int[] files) {
            this.sha = sha;
            this.size = size;
            this.files = files;
        }
    }

    final String game, version, text;
    final Entry[] files;
    final Part[] parts;
    private final Map<String, Entry> byPath = new HashMap<String, Entry>();

    private Manifest(String text) throws JSONException {
        this.text = text;
        JSONObject o = new JSONObject(text);
        game = id(o.getString("game"));
        version = o.getString("version");
        JSONArray f = o.getJSONArray("files");
        files = new Entry[f.length()];
        for (int i = 0; i < files.length; i++) {
            JSONArray e = f.getJSONArray(i);
            files[i] = new Entry(e.getString(0), sha(e.getString(1)), e.getLong(2));
            byPath.put(files[i].path, files[i]);
        }
        JSONArray p = o.getJSONArray("parts");
        parts = new Part[p.length()];
        for (int i = 0; i < parts.length; i++) {
            JSONArray e = p.getJSONArray(i);
            int[] list = new int[e.getJSONArray(2).length()];
            for (int k = 0; k < list.length; k++) {
                list[k] = e.getJSONArray(2).getInt(k);
                if (list[k] < 0 || list[k] >= files.length) throw new JSONException("file index");
            }
            parts[i] = new Part(sha(e.getString(0)), e.getLong(1), list);
        }
    }

    static Manifest parse(String text) throws JSONException {
        return new Manifest(text);
    }

    Entry find(String path) {
        return byPath.get(path);
    }

    /** Names become file names on the phone, so nothing but the expected characters may pass. */
    static String sha(String s) throws JSONException {
        if (!s.matches("[0-9a-f]{64}")) throw new JSONException("bad hash");
        return s;
    }

    static String id(String s) throws JSONException {
        if (!s.matches("[a-z0-9-]{1,40}")) throw new JSONException("bad id");
        return s;
    }
}
