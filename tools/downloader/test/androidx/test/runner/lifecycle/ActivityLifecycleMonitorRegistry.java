package androidx.test.runner.lifecycle;

/** Stands in for the class of the same name in androidx.test, as far as Robolectric needs it. */
public final class ActivityLifecycleMonitorRegistry {
    private static ActivityLifecycleMonitor it;
    public static ActivityLifecycleMonitor getInstance() { return it; }
    public static void registerInstance(ActivityLifecycleMonitor m) { it = m; }
}
