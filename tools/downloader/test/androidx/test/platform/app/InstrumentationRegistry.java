package androidx.test.platform.app;

/** Stands in for the class of the same name in androidx.test, as far as Robolectric needs it. */
public final class InstrumentationRegistry {
    private static android.app.Instrumentation it;
    public static android.app.Instrumentation getInstrumentation() { return it; }
    public static void registerInstance(android.app.Instrumentation i, android.os.Bundle b) { it = i; }
}
