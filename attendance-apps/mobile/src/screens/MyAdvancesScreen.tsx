import React, {useState} from 'react';
import {ActivityIndicator, FlatList, Modal, StyleSheet, Text, TextInput, TouchableOpacity, View} from 'react-native';

import LoadingIndicator from '../components/ui/LoadingIndicator';
import {snackbarStore} from '../components/snackbar/store';
import {useGetMyAdvancesQuery, useRequestAdvanceMutation} from '../store/advancesApi';
import type {AdvanceRequest} from '../types/models';
import {destructive, neutral, primary, radius, spacing, surface, text as textColor, typography} from '../theme/palette';

// A literal black/alpha scrim behind a modal — see KioskModeScreen's same
// constant for why this is kept outside the palette.
const MODAL_BACKDROP = 'rgba(0,0,0,0.6)';

function money(amount: number | null): string {
  return `₹${Number(amount || 0).toLocaleString('en-IN', {minimumFractionDigits: 2, maximumFractionDigits: 2})}`;
}

const STATUS_COLOR: Record<AdvanceRequest['status'], {bg: string; text: string}> = {
  PENDING: {bg: '#FEF9C3', text: '#854D0E'},
  APPROVED: {bg: '#DCFCE7', text: '#15803D'},
  REJECTED: {bg: '#FEE2E2', text: '#B91C1C'},
  CLOSED: {bg: neutral[200], text: neutral[600]},
};

function AdvanceCard({advance}: {advance: AdvanceRequest}): React.JSX.Element {
  const colors = STATUS_COLOR[advance.status];
  return (
    <View style={styles.card}>
      <View style={styles.cardHeader}>
        <Text style={styles.cardAmount}>{money(advance.requested_amount)}</Text>
        <View style={[styles.statusPill, {backgroundColor: colors.bg}]}>
          <Text style={[styles.statusText, {color: colors.text}]}>{advance.status}</Text>
        </View>
      </View>
      <Text style={styles.reason}>{advance.reason}</Text>
      {advance.status === 'APPROVED' ? (
        <View style={styles.row}>
          <Text style={styles.label}>Monthly recovery</Text>
          <Text style={styles.value}>{money(advance.monthly_installment)}</Text>
          <Text style={styles.label}>Remaining</Text>
          <Text style={styles.value}>{money(advance.remaining_balance)}</Text>
        </View>
      ) : null}
    </View>
  );
}

export default function MyAdvancesScreen(): React.JSX.Element {
  const {data: advances, isLoading, isError, refetch} = useGetMyAdvancesQuery();
  const [requestAdvance, {isLoading: isSubmitting}] = useRequestAdvanceMutation();
  const [modalVisible, setModalVisible] = useState(false);
  const [amount, setAmount] = useState('');
  const [reason, setReason] = useState('');

  const handleSubmit = () => {
    requestAdvance({amount: Number(amount), reason: reason.trim()})
      .unwrap()
      .then(() => {
        snackbarStore.show({text: 'Advance request submitted for approval', backgroundColor: primary.base, textColor: surface});
        setModalVisible(false);
        setAmount('');
        setReason('');
      })
      .catch(err => {
        snackbarStore.show({
          text: err?.data?.message ?? 'Could not submit advance request',
          backgroundColor: destructive,
          textColor: surface,
        });
      });
  };

  if (isLoading) {
    return (
      <View style={styles.centered}>
        <LoadingIndicator />
      </View>
    );
  }

  if (isError) {
    return (
      <View style={styles.centered}>
        <Text style={styles.error}>Could not load your advance requests.</Text>
      </View>
    );
  }

  return (
    <View style={styles.container}>
      <FlatList
        contentContainerStyle={styles.content}
        data={advances ?? []}
        keyExtractor={item => item.id}
        renderItem={({item}) => <AdvanceCard advance={item} />}
        onRefresh={() => void refetch()}
        refreshing={false}
        ListHeaderComponent={
          <View style={styles.headerRow}>
            <Text style={styles.heading}>My Advances</Text>
            <TouchableOpacity style={styles.requestButton} onPress={() => setModalVisible(true)}>
              <Text style={styles.requestButtonText}>Request</Text>
            </TouchableOpacity>
          </View>
        }
        ListEmptyComponent={<Text style={styles.empty}>No advance requests yet.</Text>}
      />

      <Modal visible={modalVisible} transparent animationType="fade" onRequestClose={() => setModalVisible(false)}>
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle}>Request Salary Advance</Text>
            <TextInput
              style={styles.input}
              placeholder="Amount"
              placeholderTextColor={neutral[400]}
              value={amount}
              onChangeText={t => setAmount(t.replace(/[^\d.]/g, ''))}
              keyboardType="numeric"
            />
            <TextInput
              style={[styles.input, styles.textArea]}
              placeholder="Reason"
              placeholderTextColor={neutral[400]}
              value={reason}
              onChangeText={setReason}
              multiline
              numberOfLines={3}
            />
            <View style={styles.modalButtonRow}>
              <TouchableOpacity style={styles.modalCancelButton} onPress={() => setModalVisible(false)}>
                <Text style={styles.modalCancelText}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.modalSubmitButton, (!amount || reason.trim().length < 5) && styles.modalButtonDisabled]}
                disabled={!amount || reason.trim().length < 5 || isSubmitting}
                onPress={handleSubmit}>
                {isSubmitting ? <ActivityIndicator color={surface} /> : <Text style={styles.modalSubmitText}>Submit</Text>}
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {flex: 1, backgroundColor: neutral[50]},
  content: {padding: spacing.xl},
  centered: {flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: neutral[50]},
  headerRow: {flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: spacing.lg},
  heading: {fontSize: typography.scale.h1.size, fontWeight: typography.scale.h1.weight as '600', color: textColor.primary},
  requestButton: {backgroundColor: primary.base, borderRadius: radius.button, paddingVertical: spacing.xs, paddingHorizontal: spacing.md},
  requestButtonText: {color: surface, fontWeight: typography.weight.semibold as '600', fontSize: typography.scale.body.size},
  error: {fontSize: typography.scale.body.size, color: textColor.secondary},
  empty: {fontSize: typography.scale.body.size, color: textColor.secondary, textAlign: 'center', marginTop: spacing.xl},
  card: {
    backgroundColor: surface,
    borderWidth: 1,
    borderColor: neutral[200],
    borderRadius: radius.card,
    padding: spacing.lg,
    marginBottom: spacing.md,
  },
  cardHeader: {flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: spacing.xs},
  cardAmount: {fontSize: typography.scale.h3.size, fontWeight: typography.weight.semibold as '600', color: textColor.primary},
  statusPill: {paddingHorizontal: spacing.sm, paddingVertical: 2, borderRadius: radius.badge},
  statusText: {fontSize: typography.scale.caption.size, fontWeight: typography.weight.semibold as '600'},
  reason: {fontSize: typography.scale.body.size, color: textColor.secondary, marginBottom: spacing.sm},
  row: {flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm, alignItems: 'center'},
  label: {fontSize: typography.scale.caption.size, color: textColor.secondary},
  value: {fontSize: typography.scale.body.size, color: textColor.primary, fontWeight: typography.weight.semibold as '600'},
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
  textArea: {minHeight: 72, textAlignVertical: 'top'},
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
