package com.ironcrown.downloader;

import android.app.job.JobInfo;
import android.app.job.JobParameters;
import android.app.job.JobScheduler;
import android.app.job.JobService;
import android.content.ComponentName;
import android.content.Context;

/** Looks twice a day for a new version and says so. It only tells: the player decides when to use his data. */
public class UpdateJob extends JobService {
    private static final int ID = 7;
    private static final long EVERY = 12 * 3600 * 1000L;

    static void schedule(Context c) {
        JobScheduler s = (JobScheduler) c.getSystemService(Context.JOB_SCHEDULER_SERVICE);
        if (s.getPendingJob(ID) != null) return;
        s.schedule(new JobInfo.Builder(ID, new ComponentName(c, UpdateJob.class))
                .setPeriodic(EVERY).setPersisted(true).setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY).build());
    }

    @Override
    public boolean onStartJob(final JobParameters job) {
        new Thread("look") {
            @Override
            public void run() {
                look();
                jobFinished(job, false);
            }
        }.start();
        return true;
    }

    void look() {
        Hub hub = Hub.get(this);
        if (!hub.refresh() || HomeActivity.visible) return;
        for (Catalog.Game g : hub.catalog().games) {
            if (hub.installed(g.id) == null || hub.upToDate(g) || hub.state(g.id) != Hub.State.IDLE) continue;
            android.content.SharedPreferences told = getSharedPreferences("told", MODE_PRIVATE);
            if (g.manifest.equals(told.getString(g.id, null))) continue;      // once per version is enough
            told.edit().putString(g.id, g.manifest).apply();
            Notes.show(this, Notes.NEWS, Notes.news(this, g.title + " ka naya update: " + g.version, g.notes.length > 0 ? g.notes[0] : "Update karne ke liye dabayein"));
        }
    }

    @Override
    public boolean onStopJob(JobParameters job) {
        return false;
    }
}
