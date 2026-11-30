import React from 'react';
import {ScrollView, StyleSheet, Text, View} from 'react-native';
import {SafeAreaView} from 'react-native-safe-area-context';

import {captureException} from '../services/CrashReportingService';
import {destructive, spacing, surface, text as textColor, typography} from '../theme/palette';

type AppErrorBoundaryState = {hasError: boolean; error: Error | null};

/**
 * App-level error boundary (spec §5/§24: a crash must never show a white
 * screen). Extracted from App.tsx so it's independently testable without
 * mounting the full navigation tree — see __tests__/AppErrorBoundary.test.tsx.
 *
 * Shows the actual error message/stack on-screen (not just a generic
 * "something went wrong") — there's no remote crash reporting wired up yet
 * (SENTRY_DSN is empty, see CrashReportingService.ts), so this is currently
 * the only way anyone can report back what actually broke.
 */
export default class AppErrorBoundary extends React.Component<React.PropsWithChildren, AppErrorBoundaryState> {
  state: AppErrorBoundaryState = {hasError: false, error: null};

  static getDerivedStateFromError(error: Error): AppErrorBoundaryState {
    return {hasError: true, error};
  }

  componentDidCatch(error: Error): void {
    captureException(error);
  }

  render(): React.ReactNode {
    if (this.state.hasError) {
      return (
        <SafeAreaView style={styles.container}>
          <ScrollView contentContainerStyle={styles.centered}>
            <Text style={styles.title}>Something went wrong</Text>
            <Text style={styles.body}>Please restart the app. If this keeps happening, contact HR.</Text>
            {this.state.error ? (
              <View style={styles.errorBox}>
                <Text style={styles.errorText}>{this.state.error.message}</Text>
                {this.state.error.stack ? <Text style={styles.errorStack}>{this.state.error.stack}</Text> : null}
              </View>
            ) : null}
          </ScrollView>
        </SafeAreaView>
      );
    }
    return this.props.children;
  }
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: surface,
  },
  centered: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: spacing.xl,
  },
  title: {
    fontSize: typography.scale.h1.size,
    fontWeight: typography.scale.h1.weight as '600',
    color: textColor.primary,
  },
  body: {
    marginTop: spacing.lg,
    fontSize: typography.scale.body.size,
    color: textColor.primary,
    textAlign: 'center',
  },
  errorBox: {
    marginTop: spacing.xl,
    width: '100%',
    borderWidth: 1,
    borderColor: destructive,
    borderRadius: 8,
    padding: spacing.md,
  },
  errorText: {
    fontSize: typography.scale.caption.size,
    color: destructive,
    fontWeight: '600' as const,
  },
  errorStack: {
    marginTop: spacing.sm,
    fontSize: 10,
    color: textColor.secondary,
  },
});
