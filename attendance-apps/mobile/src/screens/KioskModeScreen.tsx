// Shared-kiosk-phone punching screen — meant for ONE phone mounted at the
// entrance, logged in once, left permanently on this screen. Any employee's
// QR badge (a single, permanently-generated token printed once onto their
// ID card — see EmployeeFormDrawer.jsx's "Generate Badge") scans here and
// punches THEM in/out, alternating CHECK_IN/CHECK_OUT exactly like the
// biometric device integration (see backend's admsPush.service.js —
// same inferEventType rule). A second/fourth/etc. scan on a day that
// already has an open session closes it, so "break" falls out of the
// existing multi-session attendance model for free: scan 1 = check in,
// scan 2 = break start, scan 3 = break end, scan 4 (last of the day) =
// check out — no separate break state needed here.
import React, {useCallback, useRef, useState} from 'react';
import {ActivityIndicator, Modal, PermissionsAndroid, Platform, StyleSheet, Text, TextInput, TouchableOpacity, View} from 'react-native';
import {Camera} from 'react-native-camera-kit';
import {useKeepAwake} from '@sayem314/react-native-keep-awake';

import {snackbarStore} from '../components/snackbar/store';
import {useKioskPunchMutation} from '../store/kioskApi';
import {destructive, neutral, primary, radius, spacing, surface, text as textColor, typography} from '../theme/palette';
import {attendanceStatusColors} from '../theme/statusColors';

// Full-screen camera backdrop and semi-transparent overlays — a literal
// black/alpha color only ever makes sense here (a camera viewfinder isn't
// themed), so these are kept as local constants rather than ESLint's
// react-native/no-color-literals false-positiving on inline literals.
const CAMERA_BACKDROP = '#000';
const OVERLAY_SCRIM = 'rgba(0,0,0,0.45)';
const MODAL_BACKDROP = 'rgba(0,0,0,0.6)';

// Ignore a repeat read of the same code within this window — a badge held
// in frame for a second or two would otherwise fire several punches in a
// row (flip-flopping CHECK_IN/CHECK_OUT) before the employee can pull it away.
const RESCAN_DEBOUNCE_MS = 4000;

type PermissionState = 'CHECKING' | 'GRANTED' | 'DENIED';

export default function KioskModeScreen(): React.JSX.Element {
  useKeepAwake();
  const [permission, setPermission] = useState<PermissionState>('CHECKING');
  const [pinModalVisible, setPinModalVisible] = useState(false);
  const [employeeCode, setEmployeeCode] = useState('');
  const [pin, setPin] = useState('');
  const [kioskPunch, {isLoading: isPunchingByPin}] = useKioskPunchMutation();
  const lastScan = useRef<{code: string; at: number} | null>(null);

  const requestPermission = useCallback(async () => {
    if (Platform.OS !== 'android') {
      setPermission('GRANTED');
      return;
    }
    const result = await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.CAMERA);
    setPermission(result === PermissionsAndroid.RESULTS.GRANTED ? 'GRANTED' : 'DENIED');
  }, []);

  React.useEffect(() => {
    void requestPermission();
  }, [requestPermission]);

  const announceResult = useCallback((fullName: string, eventType: 'CHECK_IN' | 'CHECK_OUT') => {
    snackbarStore.show({
      text: eventType === 'CHECK_IN' ? `Checked in — ${fullName}` : `Checked out — ${fullName}`,
      backgroundColor: eventType === 'CHECK_IN' ? attendanceStatusColors.PRESENT.text : neutral[700],
      textColor: surface,
      duration: 3000,
    });
  }, []);

  const announceError = useCallback((message: string) => {
    snackbarStore.show({text: message, backgroundColor: destructive, textColor: surface, duration: 3000});
  }, []);

  const handleReadCode = useCallback(
    (event: {nativeEvent: {codeStringValue: string}}) => {
      const code = event.nativeEvent.codeStringValue;
      if (!code) return;
      const now = Date.now();
      if (lastScan.current && lastScan.current.code === code && now - lastScan.current.at < RESCAN_DEBOUNCE_MS) {
        return;
      }
      lastScan.current = {code, at: now};

      kioskPunch({qr_token: code})
        .unwrap()
        .then(result => announceResult(result.full_name, result.event_type))
        .catch(err => announceError(err?.data?.message ?? 'Badge not recognized.'));
    },
    [kioskPunch, announceResult, announceError],
  );

  const handlePinSubmit = useCallback(() => {
    kioskPunch({employee_code: employeeCode.trim().toUpperCase(), pin: pin.trim()})
      .unwrap()
      .then(result => {
        announceResult(result.full_name, result.event_type);
        setPinModalVisible(false);
        setEmployeeCode('');
        setPin('');
      })
      .catch(err => announceError(err?.data?.message ?? 'Employee code or PIN is incorrect.'));
  }, [kioskPunch, employeeCode, pin, announceResult, announceError]);

  return (
    <View style={styles.container}>
      {permission === 'GRANTED' ? (
        <Camera style={styles.camera} scanBarcode onReadCode={handleReadCode} showFrame laserColor={primary.base} frameColor={surface} />
      ) : permission === 'CHECKING' ? (
        <View style={styles.centered}>
          <ActivityIndicator color={surface} size="large" />
        </View>
      ) : (
        <View style={styles.centered}>
          <Text style={styles.permissionText}>Camera permission is required for kiosk scanning.</Text>
          <TouchableOpacity style={styles.retryButton} onPress={() => void requestPermission()}>
            <Text style={styles.retryButtonText}>Grant Permission</Text>
          </TouchableOpacity>
        </View>
      )}

      <View style={styles.overlay}>
        <Text style={styles.heading}>Scan your badge to punch in/out</Text>
        <TouchableOpacity style={styles.pinButton} onPress={() => setPinModalVisible(true)}>
          <Text style={styles.pinButtonText}>No ID? Enter PIN</Text>
        </TouchableOpacity>
      </View>

      <Modal visible={pinModalVisible} transparent animationType="fade" onRequestClose={() => setPinModalVisible(false)}>
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle}>Punch with PIN</Text>
            <TextInput
              style={styles.input}
              placeholder="Employee Code (e.g. EMP-001)"
              placeholderTextColor={neutral[400]}
              value={employeeCode}
              onChangeText={setEmployeeCode}
              autoCapitalize="characters"
            />
            <TextInput
              style={styles.input}
              placeholder="PIN"
              placeholderTextColor={neutral[400]}
              value={pin}
              onChangeText={t => setPin(t.replace(/\D/g, ''))}
              keyboardType="number-pad"
              secureTextEntry
              maxLength={6}
            />
            <View style={styles.modalButtonRow}>
              <TouchableOpacity style={styles.modalCancelButton} onPress={() => setPinModalVisible(false)}>
                <Text style={styles.modalCancelText}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.modalSubmitButton, (!employeeCode || pin.length < 4) && styles.modalButtonDisabled]}
                disabled={!employeeCode || pin.length < 4 || isPunchingByPin}
                onPress={handlePinSubmit}>
                {isPunchingByPin ? <ActivityIndicator color={surface} /> : <Text style={styles.modalSubmitText}>Punch</Text>}
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {flex: 1, backgroundColor: CAMERA_BACKDROP},
  camera: {flex: 1},
  centered: {flex: 1, alignItems: 'center', justifyContent: 'center', padding: spacing.xl},
  permissionText: {
    color: surface,
    fontSize: typography.scale.body.size,
    textAlign: 'center',
    marginBottom: spacing.lg,
  },
  retryButton: {backgroundColor: primary.base, borderRadius: radius.card, paddingVertical: spacing.sm, paddingHorizontal: spacing.lg},
  retryButtonText: {color: surface, fontWeight: typography.weight.semibold as '600'},
  overlay: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    alignItems: 'center',
    paddingVertical: spacing.xl,
    paddingHorizontal: spacing.lg,
    backgroundColor: OVERLAY_SCRIM,
  },
  heading: {
    color: surface,
    fontSize: typography.scale.h2.size,
    fontWeight: typography.scale.h2.weight as '600',
    marginBottom: spacing.md,
    textAlign: 'center',
  },
  pinButton: {
    borderWidth: 1,
    borderColor: surface,
    borderRadius: radius.card,
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.lg,
  },
  pinButtonText: {color: surface, fontWeight: typography.weight.semibold as '600'},
  modalBackdrop: {flex: 1, backgroundColor: MODAL_BACKDROP, alignItems: 'center', justifyContent: 'center', padding: spacing.xl},
  modalCard: {backgroundColor: surface, borderRadius: radius.card, padding: spacing.lg, width: '100%'},
  modalTitle: {
    fontSize: typography.scale.h2.size,
    fontWeight: typography.scale.h2.weight as '600',
    color: textColor.primary,
    marginBottom: spacing.md,
  },
  input: {
    borderWidth: 1,
    borderColor: neutral[300],
    borderRadius: radius.card,
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.md,
    marginBottom: spacing.md,
    fontSize: typography.scale.body.size,
    color: textColor.primary,
  },
  modalButtonRow: {flexDirection: 'row', gap: spacing.sm, marginTop: spacing.sm},
  modalCancelButton: {
    flex: 1,
    alignItems: 'center',
    paddingVertical: spacing.sm,
    borderRadius: radius.card,
    borderWidth: 1,
    borderColor: neutral[300],
  },
  modalCancelText: {color: textColor.primary, fontWeight: typography.weight.semibold as '600'},
  modalSubmitButton: {flex: 1, alignItems: 'center', paddingVertical: spacing.sm, borderRadius: radius.card, backgroundColor: primary.base},
  modalButtonDisabled: {opacity: 0.5},
  modalSubmitText: {color: surface, fontWeight: typography.weight.semibold as '600'},
});
