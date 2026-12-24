import { useEffect, useRef, useState } from 'react';
import { Animated, StyleSheet } from 'react-native';
import { Stack, SplashScreen } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { ThemeProvider, useTheme } from '../src/theme/ThemeContext';
import { loadQueueFromStorage } from '../src/storage/queueStore';
import { cleanOrphanedTempFiles, ensureMediaLibraryPermissions } from '../src/services/mediaManager';
import { getSettings } from '../src/storage/settingsStore';
import { checkAndWarmBackend } from '../src/services/apiClient';
import { resumeWaitingDownloads } from '../src/services/downloadEngine';
import { keepQueueRunningInBackground } from '../src/services/queueRunner';
import { syncShareMode } from '../src/services/shareIntent';
import { ensureNotificationChannel, requestNotificationPermissions } from '../src/services/notificationManager';
import { LaunchAnimation, shouldShowLaunchScreen } from '../src/components/LaunchAnimation';
import { useReducedMotion } from '../src/theme/motion';

import { StartupAnimationMode } from '../src/types';

// Keep the system splash (if the splash module is installed) until the launch screen has drawn its first frame.
SplashScreen.preventAutoHideAsync().catch(() => {});

function RootNavigation() {
  const { isDark, colors, isThemeReady } = useTheme();
  const [appReady, setAppReady] = useState(false);
  const [startupAnimation, setStartupAnimation] = useState<StartupAnimationMode>('standard');
  // Decided once, in the first render: the launch screen covers the app from its very first frame,
  // so the app is never seen before the animation.
  const [showLaunch, setShowLaunch] = useState(() => shouldShowLaunchScreen());
  const reveal = useRef(new Animated.Value(showLaunch ? 0 : 1)).current;
  const reduceMotion = useReducedMotion();

  useEffect(() => {
    async function initialize() {
      try {
        // One-shot silent pre-warm on app launch (boots sleeping backend in parallel)
        checkAndWarmBackend().catch(() => {});

        // Ask for gallery, then notifications, one after the other so both prompts appear.
        // The channel comes first: Android 13+ shows no notification prompt without one.
        ensureMediaLibraryPermissions()
          .then(() => ensureNotificationChannel())
          .then(() => requestNotificationPermissions())
          .catch(() => {});

        const [settings] = await Promise.all([
          getSettings(),
          loadQueueFromStorage(),
          cleanOrphanedTempFiles(),
        ]);
        resumeWaitingDownloads().catch(() => {});
        const mode: StartupAnimationMode =
          settings.startupAnimation || (settings.enableLaunchAnimation !== false ? 'standard' : 'off');
        setStartupAnimation(mode);
        syncShareMode(settings.shareMode);
      } catch {
        // Fallback safely
      } finally {
        setAppReady(true);
      }
    }
    initialize();
    return keepQueueRunningInBackground();
  }, []);

  const hideSystemSplash = () => {
    SplashScreen.hideAsync().catch(() => {});
  };

  // No launch screen (the app was reopened while still in memory): nothing to wait for.
  useEffect(() => {
    if (!showLaunch) hideSystemSplash();
  }, [showLaunch]);

  return (
    <>
      <StatusBar style={showLaunch || isDark ? 'light' : 'dark'} />
      <Animated.View
        style={[
          styles.app,
          { backgroundColor: colors.background },
          showLaunch && !reduceMotion
            ? {
                transform: [
                  { scale: reveal.interpolate({ inputRange: [0, 1], outputRange: [0.96, 1] }) },
                  { translateY: reveal.interpolate({ inputRange: [0, 1], outputRange: [14, 0] }) },
                ],
              }
            : null,
        ]}
      >
        <Stack
          screenOptions={{
            headerShown: false,
            contentStyle: { backgroundColor: colors.background },
            animation: 'slide_from_right',
          }}
        >
          <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
          <Stack.Screen name="playlist" options={{ headerShown: false, gestureEnabled: true }} />
          <Stack.Screen name="about" options={{ headerShown: false, gestureEnabled: true }} />
        </Stack>
      </Animated.View>

      {showLaunch && (
        <LaunchAnimation
          ready={appReady && isThemeReady}
          mode={startupAnimation}
          reveal={reveal}
          onFirstFrame={hideSystemSplash}
          onFinish={() => setShowLaunch(false)}
        />
      )}
    </>
  );
}

const styles = StyleSheet.create({
  app: {
    flex: 1,
  },
});

export default function RootLayout() {
  return (
    <SafeAreaProvider>
      <ThemeProvider>
        <RootNavigation />
      </ThemeProvider>
    </SafeAreaProvider>
  );
}
