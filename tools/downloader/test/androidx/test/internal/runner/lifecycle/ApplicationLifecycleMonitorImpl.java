package androidx.test.internal.runner.lifecycle;

/** Stands in for the class of the same name in androidx.test, as far as Robolectric needs it. */
public final class ApplicationLifecycleMonitorImpl implements androidx.test.runner.lifecycle.ApplicationLifecycleMonitor {
    public void signalLifecycleChange(android.app.Application a, androidx.test.runner.lifecycle.ApplicationStage s) { }
}
