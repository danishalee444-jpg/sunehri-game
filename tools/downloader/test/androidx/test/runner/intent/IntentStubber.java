package androidx.test.runner.intent;

/** Stands in for the class of the same name in androidx.test, as far as Robolectric needs it. */
public interface IntentStubber { android.app.Instrumentation.ActivityResult getActivityResultForIntent(android.content.Intent i); }
