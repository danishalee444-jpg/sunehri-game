package androidx.test.runner.lifecycle;

/** Stands in for the class of the same name in androidx.test, as far as Robolectric needs it. */
public interface ActivityLifecycleMonitor { Stage getLifecycleStageOf(android.app.Activity a); }
