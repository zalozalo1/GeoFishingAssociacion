const { withMainApplication } = require('expo/config-plugins');

const IMPORT_MARKER = 'import android.app.Application';
const CALLBACK_MARKER = 'private val persistentNavigationBarCallbacks';
const ON_CREATE_MARKER = '    super.onCreate()';

const lifecycleCallbacks = `
  /**
   * Keep Android's navigation controls visible in every Activity. This also runs after
   * expo-video's full-screen Activity hides both system bars in onPostCreate.
   */
  private val persistentNavigationBarCallbacks = object : Application.ActivityLifecycleCallbacks {
    override fun onActivityResumed(activity: Activity) {
      activity.window.decorView.post {
        WindowInsetsControllerCompat(activity.window, activity.window.decorView)
          .show(WindowInsetsCompat.Type.navigationBars())
      }
    }

    override fun onActivityCreated(activity: Activity, savedInstanceState: Bundle?) = Unit
    override fun onActivityStarted(activity: Activity) = Unit
    override fun onActivityPaused(activity: Activity) = Unit
    override fun onActivityStopped(activity: Activity) = Unit
    override fun onActivitySaveInstanceState(activity: Activity, outState: Bundle) = Unit
    override fun onActivityDestroyed(activity: Activity) = Unit
  }
`;

function addPersistentNavigationBar(contents) {
  if (!contents.includes(CALLBACK_MARKER)) {
    contents = contents.replace(
      IMPORT_MARKER,
      `${IMPORT_MARKER}\nimport android.app.Activity\nimport android.os.Bundle\nimport androidx.core.view.WindowInsetsCompat\nimport androidx.core.view.WindowInsetsControllerCompat`,
    );

    const classMarker = /class MainApplication[^\{]*\{/;
    if (!classMarker.test(contents)) {
      throw new Error('Could not locate MainApplication class while enforcing a visible navigation bar.');
    }
    contents = contents.replace(classMarker, (match) => `${match}\n${lifecycleCallbacks}`);
  }

  const registration = '    registerActivityLifecycleCallbacks(persistentNavigationBarCallbacks)';
  if (!contents.includes(registration)) {
    if (!contents.includes(ON_CREATE_MARKER)) {
      throw new Error('Could not locate MainApplication.onCreate while enforcing a visible navigation bar.');
    }
    contents = contents.replace(ON_CREATE_MARKER, `${ON_CREATE_MARKER}\n${registration}`);
  }

  return contents;
}

module.exports = function withPersistentNavigationBar(config) {
  return withMainApplication(config, (applicationConfig) => {
    if (applicationConfig.modResults.language !== 'kt') {
      throw new Error('Persistent navigation-bar plugin requires a Kotlin MainApplication.');
    }
    applicationConfig.modResults.contents = addPersistentNavigationBar(
      applicationConfig.modResults.contents,
    );
    return applicationConfig;
  });
};

module.exports.addPersistentNavigationBar = addPersistentNavigationBar;
