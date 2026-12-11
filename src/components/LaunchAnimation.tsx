import React, { useEffect, useRef, useState } from 'react';
import { StyleSheet, Animated, Image, Easing } from 'react-native';
import { useTheme } from '../theme/ThemeContext';
import { StartupAnimationMode } from '../types';
import { isReduceMotion } from '../theme/motion';

/**
 * The launch screen.
 *
 * It is drawn in the app's very first frame and looks like the system splash (logo on the brand
 * color), so the app is never visible before it. It holds until the app is ready (settings, theme
 * and queue loaded), then plays the chosen animation and hands over to the app:
 *  - standard: the logo splits into its cyan and red echoes and snaps back together, the name rises
 *    in and a download bar fills in your accent color; then the splash drops away as the app
 *    settles into place.
 *  - subtle (also used when the phone asks to reduce motion): a short fade.
 *  - off: the shortest fade, only to cover loading.
 */

/** Same color as the system splash and adaptive icon background in app.json. */
export const LAUNCH_BACKGROUND = '#0B1417';
const LOGO_SIZE = 112;
const BAR_WIDTH = 132;
const ECHO_CYAN = '#25F4EE';
const ECHO_RED = '#FE2C55';
/** If loading takes longer than this, the app is shown anyway. */
const MAX_HOLD_MS = 6000;

// The animation plays once per app process. Reopening the app while it is still in memory skips it.
let hasPlayed = false;

/** Whether the launch screen should be shown now. Call once when the root layout mounts. */
export function shouldShowLaunchScreen(): boolean {
  return !hasPlayed;
}

export function resetColdStartAnimationForTesting() {
  hasPlayed = false;
}

interface LaunchAnimationProps {
  /** True once the app has loaded what it needs. The launch screen holds until then. */
  ready: boolean;
  mode: StartupAnimationMode;
  /** Driven from 0 to 1 while the app is revealed. The layout uses it to settle the app into place. */
  reveal: Animated.Value;
  /** Called once the launch screen has been drawn, so the system splash can be hidden under it. */
  onFirstFrame?: () => void;
  /** Called when the launch screen is gone. */
  onFinish: () => void;
}

export const LaunchAnimation: React.FC<LaunchAnimationProps> = ({ ready, mode, reveal, onFirstFrame, onFinish }) => {
  const { colors } = useTheme();
  const [visible, setVisible] = useState(true);
  const [timedOut, setTimedOut] = useState(false);
  const started = useRef(false);
  const firstFrameSent = useRef(false);
  const onFinishRef = useRef(onFinish);
  onFinishRef.current = onFinish;

  const overlay = useRef(new Animated.Value(1)).current; // whole launch screen opacity
  const drop = useRef(new Animated.Value(0)).current; // 0 -> 1 as the splash drops away
  const logoScale = useRef(new Animated.Value(1)).current;
  const split = useRef(new Animated.Value(0)).current; // 0 = echoes hidden, 1 = fully split
  const title = useRef(new Animated.Value(0)).current;
  const bar = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    hasPlayed = true;
    const t = setTimeout(() => setTimedOut(true), MAX_HOLD_MS);
    return () => clearTimeout(t);
  }, []);

  useEffect(() => {
    if (started.current || !(ready || timedOut)) return;
    started.current = true;

    const finish = () => {
      setVisible(false);
      onFinishRef.current();
    };

    const enter = Easing.bezier(0.2, 0, 0, 1);
    const move = Easing.bezier(0.4, 0, 0.2, 1);
    const exitTo = (duration: number, withDrop: boolean) =>
      Animated.parallel([
        Animated.timing(overlay, { toValue: 0, duration, easing: move, useNativeDriver: true }),
        Animated.timing(drop, { toValue: withDrop ? 1 : 0, duration, easing: move, useNativeDriver: true }),
        Animated.timing(reveal, { toValue: 1, duration: duration + 60, easing: enter, useNativeDriver: true }),
      ]);

    if (mode === 'off') {
      exitTo(120, false).start(finish);
      return;
    }
    if (mode === 'subtle' || isReduceMotion()) {
      exitTo(240, false).start(finish);
      return;
    }

    Animated.sequence([
      // The logo gathers itself while its cyan and red echoes slide apart.
      Animated.parallel([
        Animated.timing(split, { toValue: 1, duration: 220, easing: enter, useNativeDriver: true }),
        Animated.timing(logoScale, { toValue: 0.92, duration: 220, easing: move, useNativeDriver: true }),
      ]),
      // Snap back together; the name and the download bar follow.
      Animated.parallel([
        Animated.timing(split, { toValue: 0, duration: 200, easing: move, useNativeDriver: true }),
        Animated.spring(logoScale, { toValue: 1, damping: 11, stiffness: 220, mass: 0.7, useNativeDriver: true }),
        Animated.timing(title, { toValue: 1, duration: 320, delay: 60, easing: enter, useNativeDriver: true }),
        Animated.timing(bar, { toValue: 1, duration: 460, delay: 140, easing: move, useNativeDriver: true }),
      ]),
      Animated.delay(90),
      // The splash drops away and the app settles into place under it.
      exitTo(300, true),
    ]).start(finish);
  }, [ready, timedOut, mode, overlay, drop, logoScale, split, title, bar, reveal]);

  if (!visible) return null;

  const echo = (color: string, direction: number) => (
    <Animated.Image
      source={require('../../assets/clipsave-logo.png')}
      resizeMode="contain"
      style={[
        styles.logo,
        styles.echo,
        {
          tintColor: color,
          opacity: split.interpolate({ inputRange: [0, 1], outputRange: [0, 0.9] }),
          transform: [{ translateX: split.interpolate({ inputRange: [0, 1], outputRange: [0, 7 * direction] }) }],
        },
      ]}
    />
  );

  return (
    <Animated.View
      pointerEvents="none"
      onLayout={() => {
        if (firstFrameSent.current) return;
        firstFrameSent.current = true;
        onFirstFrame?.();
      }}
      style={[
        styles.overlay,
        {
          opacity: overlay,
          transform: [{ translateY: drop.interpolate({ inputRange: [0, 1], outputRange: [0, 28] }) }],
        },
      ]}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      <Animated.View style={[styles.logoBox, { transform: [{ scale: logoScale }] }]}>
        {echo(ECHO_CYAN, -1)}
        {echo(ECHO_RED, 1)}
        <Image source={require('../../assets/clipsave-logo.png')} style={styles.logo} resizeMode="contain" />
      </Animated.View>

      <Animated.View
        style={[
          styles.below,
          {
            opacity: title,
            transform: [{ translateY: title.interpolate({ inputRange: [0, 1], outputRange: [10, 0] }) }],
          },
        ]}
      >
        <Animated.Text style={styles.title}>ClipSave</Animated.Text>
        <Animated.View style={styles.barTrack}>
          <Animated.View
            style={[
              styles.barFill,
              {
                backgroundColor: colors.primary,
                transform: [{ translateX: bar.interpolate({ inputRange: [0, 1], outputRange: [-BAR_WIDTH, 0] }) }],
              },
            ]}
          />
        </Animated.View>
      </Animated.View>
    </Animated.View>
  );
};

const styles = StyleSheet.create({
  overlay: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    zIndex: 99999,
    elevation: 99999,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: LAUNCH_BACKGROUND,
  },
  logoBox: {
    width: LOGO_SIZE,
    height: LOGO_SIZE,
  },
  logo: {
    width: LOGO_SIZE,
    height: LOGO_SIZE,
  },
  echo: {
    position: 'absolute',
    top: 0,
    left: 0,
  },
  // Positioned below the centered logo so the logo never moves from where the system splash put it.
  below: {
    position: 'absolute',
    top: '50%',
    marginTop: LOGO_SIZE / 2 + 20,
    alignItems: 'center',
  },
  title: {
    color: '#F4F6F8',
    fontSize: 24,
    fontWeight: '800',
    letterSpacing: -0.6,
    lineHeight: 30,
  },
  barTrack: {
    marginTop: 14,
    width: BAR_WIDTH,
    height: 3,
    borderRadius: 2,
    overflow: 'hidden',
    backgroundColor: 'rgba(255, 255, 255, 0.12)',
  },
  barFill: {
    width: BAR_WIDTH,
    height: 3,
    borderRadius: 2,
  },
});
