package androidx.test.internal.runner.lifecycle;

/** Stands in for the class of the same name in androidx.test, as far as Robolectric needs it. */
public final class ActivityLifecycleMonitorImpl implements androidx.test.runner.lifecycle.ActivityLifecycleMonitor {
    private final java.util.Map<android.app.Activity, androidx.test.runner.lifecycle.Stage> stages = new java.util.WeakHashMap<android.app.Activity, androidx.test.runner.lifecycle.Stage>();
    public androidx.test.runner.lifecycle.Stage getLifecycleStageOf(android.app.Activity a) { return stages.get(a); }
    public void signalLifecycleChange(androidx.test.runner.lifecycle.Stage s, android.app.Activity a) { stages.put(a, s); }
}
