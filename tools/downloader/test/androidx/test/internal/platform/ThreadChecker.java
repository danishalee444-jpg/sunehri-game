package androidx.test.internal.platform;

/** Stands in for the class of the same name in androidx.test, as far as Robolectric needs it. */
public interface ThreadChecker {
    void checkMainThread();
    void checkNotMainThread();
}
